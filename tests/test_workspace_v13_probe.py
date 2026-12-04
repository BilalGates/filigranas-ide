"""Deterministic unit tests for scripts/workspace_v13_probe.py (VT-01).

All tests simulate shutil.which and subprocess.Popen without invoking host
binaries, network endpoints, credentials, or the Docker daemon.
"""

from __future__ import annotations

import contextlib
from datetime import datetime, timezone
import io
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import threading
import tempfile
import unittest
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts import workspace_v13_probe as probe  # noqa: E402


GENERIC_DOCKER_HELP = b"""
Usage:  docker [OPTIONS] COMMAND

A self-sufficient runtime for containers

Common Commands:
  run         Create and run a new container from an image
  exec        Execute a command in a running container
  ps          List containers

Management Commands:
  container   Manage containers
  image       Manage images
"""

VALID_DOCKER_SANDBOX_HELP = b"""
Usage:  docker sandbox [OPTIONS] COMMAND

Create and manage isolated Docker Sandboxes microVMs

Commands:
  create      Create a new sandbox environment
  ls          List sandboxes
  rm          Remove one or more sandboxes
"""


class FakePopen:
    """Deterministic in-memory stand-in for subprocess.Popen."""

    def __init__(
        self,
        argv: list[str],
        *,
        stdout_bytes: bytes = b"",
        stderr_bytes: bytes = b"",
        returncode: int = 0,
        raise_timeout: bool = False,
        pid: int | None = None,
        kwargs: dict | None = None,
    ) -> None:
        self.argv = argv
        self.pid = pid
        self.kwargs = kwargs or {}
        self.stdout = io.BytesIO(stdout_bytes)
        self.stderr = io.BytesIO(stderr_bytes)
        self._returncode = returncode
        self._raise_timeout = raise_timeout
        self.killed = False

    def poll(self) -> int | None:
        if self._raise_timeout and not self.killed:
            return None
        return self._returncode

    def wait(self, timeout: float | None = None) -> int:
        if self._raise_timeout and not self.killed:
            raise subprocess.TimeoutExpired(cmd=self.argv, timeout=timeout or 1.0)
        return self._returncode

    def kill(self) -> None:
        self.killed = True


class BlockingAfterFirstReadStream:
    """Synthetic non-fd stream reproducing Sol Medium's audit fixture."""

    def __init__(self, first_chunk: bytes, gate: threading.Event) -> None:
        self._first_chunk = first_chunk
        self._gate = gate
        self._calls = 0
        self.closed = False

    def read(self, _size: int = -1) -> bytes:
        self._calls += 1
        if self._calls == 1:
            return self._first_chunk
        self._gate.wait(timeout=5.0)
        return b""

    def close(self) -> None:
        self.closed = True


class WorkspaceV13ProbeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.fixed_now = lambda: datetime(2026, 12, 3, 16, 30, 0, tzinfo=timezone.utc)

    def test_timeout_validation_rejects_nan_inf_zero_negative_and_overflow(self) -> None:
        invalid_values = [
            float("nan"),
            float("inf"),
            float("-inf"),
            0,
            0.0,
            -0.0,
            -1.5,
            probe.MAX_TIMEOUT_SECONDS + 0.1,
            True,
            False,
            "3.0",
        ]
        for bad in invalid_values:
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    probe.validate_timeout(bad)
                with self.assertRaises(ValueError):
                    probe.run_probe(timeout_seconds=bad)  # type: ignore[arg-type]
                with self.assertRaises(ValueError):
                    probe.execute_bounded_command(
                        ["node", "--version"],
                        timeout_seconds=bad,  # type: ignore[arg-type]
                        probe_env={"PATH": "/usr/bin"},
                    )

        for cli_bad in ("nan", "NaN", "inf", "+inf", "-inf", "0", "-2", "35"):
            with self.subTest(cli_bad=cli_bad):
                with (
                    contextlib.redirect_stderr(io.StringIO()),
                    self.assertRaises(SystemExit) as ctx,
                ):
                    probe.main(["--timeout", cli_bad])
                self.assertEqual(ctx.exception.code, 2)

    def test_all_binaries_absent_marks_dependent_capabilities_blocked(self) -> None:
        with (
            mock.patch.object(probe.shutil, "which", return_value=None) as which_mock,
            mock.patch.object(probe.subprocess, "Popen") as popen_mock,
        ):
            report = probe.run_probe(
                now_fn=self.fixed_now,
                base_env={"PATH": "/usr/bin", "GITHUB_TOKEN": "secret-tok"},
            )

        self.assertGreaterEqual(which_mock.call_count, 11)
        popen_mock.assert_not_called()
        self.assertEqual(report["schema_version"], probe.SCHEMA_VERSION)
        self.assertEqual(report["collected_at_utc"], "2026-12-03T16:30:00Z")

        for tool_name, entry in report["tools"].items():
            self.assertFalse(entry["binary_present"], msg=tool_name)
            self.assertFalse(entry["product_confirmed"], msg=tool_name)
            self.assertEqual(entry["status"], "absent", msg=tool_name)
            self.assertIsNone(entry["version"], msg=tool_name)
            self.assertNotIn("output_excerpt", entry, msg=tool_name)

        caps = report["capabilities"]
        self.assertEqual(caps["host_toolchain"]["status"], "bloqueada")
        self.assertEqual(
            caps["host_toolchain"]["blocking_tools"],
            ["node", "pnpm", "cargo", "rustc", "git"],
        )
        self.assertEqual(caps["provider_claude"]["status"], "bloqueada")
        self.assertEqual(caps["provider_codex"]["status"], "bloqueada")
        self.assertEqual(caps["provider_agy"]["status"], "bloqueada")
        self.assertEqual(caps["docker_sandboxes"]["status"], "bloqueada")
        self.assertEqual(caps["github_integration"]["status"], "bloqueada")

        for cap_id, cap in caps.items():
            self.assertFalse(cap["integration_verified"], msg=cap_id)
            self.assertNotEqual(cap["status"], "verificada", msg=cap_id)

    def test_timeout_kills_probe_process_group_only_and_never_certifies(self) -> None:
        created: list[FakePopen] = []

        def fake_which(binary: str) -> str | None:
            return (
                f"/Users/Other Person/.local/bin/{binary}"
                if binary in {"claude", "docker"}
                else None
            )

        def fake_popen(argv: list[str], **kwargs: object) -> FakePopen:
            proc = FakePopen(
                argv,
                stdout_bytes=b"starting /Users/Other Person/.local/bin/claude ...",
                raise_timeout=True,
                pid=54321 + len(created),
                kwargs=kwargs,
            )
            created.append(proc)
            return proc

        with (
            mock.patch.object(probe.os, "killpg") as killpg_mock,
            mock.patch.object(probe.os, "getpgid", return_value=999),
        ):
            report = probe.run_probe(
                timeout_seconds=0.5,
                which_fn=fake_which,
                popen_cls=fake_popen,
                now_fn=self.fixed_now,
                base_env={"PATH": "/usr/bin", "ANTHROPIC_API_KEY": "sk-ant-secret"},
            )

            # Verify safety guard never kills PID 1, own PID, or own PGID.
            for protected_pid in (1, os.getpid(), 999):
                guard_proc = FakePopen(["x"], pid=protected_pid)
                probe._cleanup_probe_process_group(
                    guard_proc, started_new_session=True
                )

        self.assertEqual(len(created), 2)
        for proc in created:
            self.assertTrue(proc.killed)
            self.assertFalse(proc.kwargs["shell"])
            self.assertEqual(proc.kwargs["stdin"], subprocess.DEVNULL)
            self.assertNotIn("ANTHROPIC_API_KEY", proc.kwargs["env"])
            if os.name == "posix":
                self.assertTrue(proc.kwargs.get("start_new_session"))

        if os.name == "posix":
            self.assertEqual(
                killpg_mock.call_args_list,
                [
                    mock.call(54321, signal.SIGKILL),
                    mock.call(54322, signal.SIGKILL),
                ],
            )

        claude_entry = report["tools"]["claude"]
        self.assertEqual(claude_entry["status"], "timeout")
        self.assertTrue(claude_entry["timed_out"])
        self.assertFalse(claude_entry["product_confirmed"])
        self.assertEqual(claude_entry["command"], ["claude", "--version"])
        self.assertEqual(report["capabilities"]["provider_claude"]["status"], "bloqueada")

        serialized = json.dumps(report, ensure_ascii=False)
        self.assertNotIn("Other Person", serialized)

    @unittest.skipUnless(os.name == "posix", "POSIX non-blocking pipe test")
    def test_descendant_holding_posix_pipe_marks_incomplete_read_with_zero_threads(
        self,
    ) -> None:
        out_r, out_w = os.pipe()
        err_r, err_w = os.pipe()
        leaked_descendant_w = os.dup(out_w)
        leaked_open = [True]

        def close_if_open(fd: int) -> None:
            try:
                os.close(fd)
            except OSError:
                pass

        self.addCleanup(lambda: close_if_open(leaked_descendant_w) if leaked_open[0] else None)

        os.write(out_w, b"sbx version 1.2.3\n")
        os.close(out_w)
        os.close(err_w)

        class PipeBackedFakePopen:
            def __init__(self, argv: list[str], **kwargs: object) -> None:
                self.argv = argv
                self.pid = 65432
                self.kwargs = kwargs
                self.stdout = os.fdopen(out_r, "rb", buffering=0)
                self.stderr = os.fdopen(err_r, "rb", buffering=0)
                self.killed = False

            def poll(self) -> int:
                return 0

            def wait(self, timeout: float | None = None) -> int:
                return 0

            def kill(self) -> None:
                self.killed = True

        def fake_killpg(pgid: int, sig: int) -> None:
            self.assertEqual(pgid, 65432)
            self.assertEqual(sig, signal.SIGKILL)
            if leaked_open[0]:
                os.close(leaked_descendant_w)
                leaked_open[0] = False

        threads_before = threading.active_count()
        with (
            mock.patch.object(probe.os, "killpg", side_effect=fake_killpg) as killpg_mock,
            mock.patch.object(probe.os, "getpgid", return_value=1000),
        ):
            report = probe.run_probe(
                timeout_seconds=1.0,
                which_fn=lambda b: "/opt/bin/sbx" if b == "sbx" else None,
                popen_cls=PipeBackedFakePopen,
                now_fn=self.fixed_now,
                base_env={"PATH": "/opt/bin"},
            )
        threads_after = threading.active_count()

        self.assertEqual(threads_before, threads_after)
        killpg_mock.assert_called_once_with(65432, signal.SIGKILL)
        self.assertFalse(leaked_open[0])

        sbx_entry = report["tools"]["sbx"]
        self.assertEqual(sbx_entry["status"], "incomplete_read")
        self.assertTrue(sbx_entry["incomplete_read"])
        self.assertFalse(sbx_entry["output_truncated"])
        self.assertFalse(sbx_entry["product_confirmed"])
        self.assertIsNone(sbx_entry["version"])
        self.assertEqual(report["capabilities"]["docker_sandboxes"]["status"], "bloqueada")

    def test_synthetic_blocking_non_fd_stream_does_not_spawn_or_leak_threads(
        self,
    ) -> None:
        gate = threading.Event()
        stream_holder: list[BlockingAfterFirstReadStream] = []

        class EventBlockingPopen:
            def __init__(self, argv: list[str], **_kwargs: object) -> None:
                self.argv = argv
                self.pid = None
                self.stdout = BlockingAfterFirstReadStream(b"sbx version 1.2.3\n", gate)
                self.stderr = io.BytesIO(b"")
                stream_holder.append(self.stdout)

            def wait(self, timeout: float | None = None) -> int:
                return 0

            def kill(self) -> None:
                pass

        threads_before = threading.active_count()
        res = probe.execute_bounded_command(
            ["/opt/bin/sbx", "--version"],
            timeout_seconds=0.5,
            probe_env={"PATH": "/opt/bin"},
            popen_cls=EventBlockingPopen,
        )
        threads_after = threading.active_count()

        self.assertEqual(threads_before, threads_after)
        self.assertTrue(res["incomplete_read"])
        self.assertFalse(res["output_truncated"])
        self.assertEqual(len(stream_holder), 1)
        self.assertTrue(stream_holder[0].closed)

    def test_non_utf8_and_oversized_stream_are_bounded_without_raw_stdout_leak(
        self,
    ) -> None:
        oversized_payload = (
            b"\x1b[32mnode v22.14.0\x1b[0m \xff\xfe /Users/Other Person/private.txt\n"
            + (b"X" * (probe.MAX_OUTPUT_BYTES * 3))
        )

        def fake_popen(argv: list[str], **kwargs: object) -> FakePopen:
            return FakePopen(
                argv, stdout_bytes=oversized_payload, returncode=0, kwargs=kwargs
            )

        exec_res = probe.execute_bounded_command(
            ["/usr/bin/node", "--version"],
            timeout_seconds=1.0,
            probe_env=probe.build_probe_env({"PATH": "/usr/bin"}),
            popen_cls=fake_popen,
        )
        self.assertEqual(len(exec_res["stdout"]), probe.MAX_OUTPUT_BYTES)
        self.assertTrue(exec_res["output_truncated"])

        report = probe.run_probe(
            which_fn=lambda b: "/Users/Other Person/bin/node" if b == "node" else None,
            popen_cls=fake_popen,
            now_fn=self.fixed_now,
            base_env={"PATH": "/usr/bin"},
        )
        node_entry = report["tools"]["node"]
        self.assertEqual(node_entry["status"], "present")
        self.assertTrue(node_entry["product_confirmed"])
        self.assertEqual(node_entry["version"], "v22.14.0")
        self.assertTrue(node_entry["non_utf8_detected"])
        self.assertTrue(node_entry["output_truncated"])
        self.assertNotIn("output_excerpt", node_entry)

        serialized = json.dumps(report, ensure_ascii=False)
        self.assertNotIn("Other Person", serialized)
        self.assertNotIn("private.txt", serialized)
        self.assertNotIn("\x00", serialized)
        self.assertNotIn("\x07", serialized)
        self.assertNotIn("\x1b", serialized)

    def test_sanitize_text_strips_nul_osc_bel_and_spaces_in_mac_linux_windows_paths(
        self,
    ) -> None:
        dirty = (
            "hdr\x00mid\x07"
            "\x1b]0;Term Title /Users/Other Person/secret.txt\x07"
            "\x1b]8;;https://example.invalid\x1b\\linked\x1b]8;;\x1b\\ "
            "mac=/Users/Other Person/private.txt "
            "mac2=/Users/Other Person/My Folder/secret file.json "
            "lin=/home/Other Person/keys/id_ed25519 "
            "win1=C:\\Users\\Other Person\\AppData\\Local\\token.json "
            "win2=D:/Users/Other Person/My Documents/private note.md end"
        )
        cleaned = probe.sanitize_text(dirty, max_chars=500)

        self.assertNotIn("\x00", cleaned)
        self.assertNotIn("\x07", cleaned)
        self.assertNotIn("\x1b", cleaned)
        self.assertNotIn("Term Title", cleaned)
        self.assertNotIn("Other Person", cleaned)
        self.assertNotIn("private.txt", cleaned)
        self.assertNotIn("secret file.json", cleaned)
        self.assertNotIn("id_ed25519", cleaned)
        self.assertNotIn("AppData", cleaned)
        self.assertNotIn("token.json", cleaned)
        self.assertNotIn("private note.md", cleaned)
        self.assertIn("hdr", cleaned)
        self.assertIn("linked", cleaned)
        self.assertIn("<REDACTED_PATH>", cleaned)
        self.assertTrue(cleaned.endswith("end"))

    def test_unrelated_executable_exit_zero_leaves_sbx_unconfirmed_and_blocked(
        self,
    ) -> None:
        for bogus_stdout in (b"unrelated executable\n", b"unrelated executable 1.2.3\n"):
            with self.subTest(bogus_stdout=bogus_stdout):
                report = probe.run_probe(
                    which_fn=lambda b: "/usr/local/bin/sbx" if b == "sbx" else None,
                    popen_cls=lambda argv, **kw: FakePopen(
                        argv, stdout_bytes=bogus_stdout, returncode=0, kwargs=kw
                    ),
                    now_fn=self.fixed_now,
                    base_env={"PATH": "/usr/local/bin"},
                )
                sbx_entry = report["tools"]["sbx"]
                self.assertTrue(sbx_entry["binary_present"])
                self.assertFalse(sbx_entry["product_confirmed"])
                self.assertEqual(sbx_entry["status"], "unconfirmed")
                self.assertEqual(sbx_entry["reason_code"], "unconfirmed_product_output")
                self.assertIsNone(sbx_entry["version"])

                ds_summary = report["docker_sandboxes"]
                self.assertTrue(ds_summary["sbx_binary_present"])
                self.assertFalse(ds_summary["sbx_cli_confirmed"])
                self.assertIsNone(ds_summary["preferred_cli"])
                self.assertFalse(ds_summary["sandbox_runtime_verified"])

                ds_cap = report["capabilities"]["docker_sandboxes"]
                self.assertEqual(ds_cap["status"], "bloqueada")
                self.assertFalse(ds_cap["product_confirmed"])
                self.assertFalse(ds_cap["integration_verified"])

    def test_docker_generic_help_exit_zero_is_rejected_as_false_positive(self) -> None:
        def fake_which(binary: str) -> str | None:
            return "/usr/local/bin/docker" if binary == "docker" else None

        def fake_popen(argv: list[str], **kwargs: object) -> FakePopen:
            self.assertEqual(argv, ["/usr/local/bin/docker", "sandbox", "--help"])
            return FakePopen(
                argv, stdout_bytes=GENERIC_DOCKER_HELP, returncode=0, kwargs=kwargs
            )

        report = probe.run_probe(
            which_fn=fake_which,
            popen_cls=fake_popen,
            now_fn=self.fixed_now,
            base_env={"PATH": "/usr/bin"},
        )

        ds_tool = report["tools"]["docker_sandbox"]
        self.assertEqual(ds_tool["status"], "false_positive_generic_help")
        self.assertFalse(ds_tool["binary_present"])
        self.assertFalse(ds_tool["product_confirmed"])
        self.assertEqual(ds_tool["exit_code"], 0)

        ds_summary = report["docker_sandboxes"]
        self.assertFalse(ds_summary["sbx_cli_confirmed"])
        self.assertFalse(ds_summary["docker_sandbox_plugin_confirmed"])
        self.assertTrue(ds_summary["docker_generic_help_false_positive"])
        self.assertIsNone(ds_summary["preferred_cli"])
        self.assertFalse(ds_summary["docker_engine_fallback_allowed"])
        self.assertFalse(ds_summary["sandbox_runtime_verified"])

        ds_cap = report["capabilities"]["docker_sandboxes"]
        self.assertEqual(ds_cap["status"], "bloqueada")
        self.assertFalse(ds_cap["integration_verified"])
        self.assertIn("false positive", ds_cap["reason"])

    def test_confirmed_clis_stay_pending_trial_and_policy_is_honest(self) -> None:
        versions = {
            "node": b"v22.14.0\n",
            "pnpm": b"11.13.1\n",
            "cargo": b"cargo 1.85.0\n",
            "rustc": b"rustc 1.85.0\n",
            "git": b"git version 2.47.1\n",
            "gh": b"gh version 2.65.0\n",
            "claude": b"1.0.24 (Claude Code)\n",
            "codex": b"codex 0.19.0\n",
            "agy": b"1.96.2\nfabdb6a1234567890\narm64\n",
            "sbx": b"sbx version 0.3.0\n",
        }

        def fake_which(binary: str) -> str | None:
            return f"/opt/bin/{binary}"

        def fake_popen(argv: list[str], **_kwargs: object) -> FakePopen:
            binary_name = Path(argv[0]).name
            if binary_name == "docker":
                return FakePopen(
                    argv, stdout_bytes=VALID_DOCKER_SANDBOX_HELP, returncode=0
                )
            return FakePopen(argv, stdout_bytes=versions[binary_name], returncode=0)

        report = probe.run_probe(
            which_fn=fake_which,
            popen_cls=fake_popen,
            now_fn=self.fixed_now,
            base_env={"PATH": "/opt/bin"},
        )

        self.assertEqual(report["docker_sandboxes"]["preferred_cli"], "sbx")
        self.assertTrue(report["docker_sandboxes"]["sbx_cli_confirmed"])
        self.assertFalse(report["docker_sandboxes"]["sandbox_runtime_verified"])

        policy = report["probe_policy"]
        self.assertEqual(
            policy["mode"], "declared_invocation_policy_not_syscall_verified"
        )
        self.assertFalse(policy["intentional_network_queries"])
        self.assertFalse(policy["intentional_docker_daemon_queries"])
        self.assertFalse(policy["child_side_effects_observable"])
        self.assertFalse(policy["child_network_or_daemon_certified_absent"])
        self.assertNotIn("network_queried", policy)

        for cap_id, cap in report["capabilities"].items():
            self.assertFalse(cap["integration_verified"], msg=cap_id)
            self.assertIn(
                cap["status"], {"pendiente_de_prueba", "bloqueada"}, msg=cap_id
            )

    def test_non_posix_capture_declared_unavailable_without_popen_or_tempfiles(
        self,
    ) -> None:
        with (
            mock.patch.object(probe.os, "name", "nt"),
            mock.patch.object(probe.subprocess, "Popen") as popen_mock,
            mock.patch.object(tempfile, "TemporaryFile") as tmp_mock,
        ):
            exec_res = probe.execute_bounded_command(
                ["C:\\Program Files\\nodejs\\node.exe", "--version"],
                timeout_seconds=1.0,
                probe_env={"PATH": "C:\\Program Files\\nodejs"},
            )
            report = probe.run_probe(
                which_fn=lambda b: f"C:\\bin\\{b}.exe"
                if b in {"node", "docker"}
                else None,
                now_fn=self.fixed_now,
                base_env={"PATH": "C:\\bin"},
            )

        popen_mock.assert_not_called()
        tmp_mock.assert_not_called()
        self.assertTrue(exec_res["capture_unavailable"])
        self.assertIsNone(exec_res["returncode"])
        self.assertEqual(exec_res["stdout"], b"")
        self.assertEqual(exec_res["stderr"], b"")

        node_entry = report["tools"]["node"]
        self.assertTrue(node_entry["binary_present"])
        self.assertFalse(node_entry["product_confirmed"])
        self.assertEqual(node_entry["status"], "unavailable")
        self.assertEqual(node_entry["reason_code"], "non_posix_capture_unsupported")

        ds_entry = report["tools"]["docker_sandbox"]
        self.assertFalse(ds_entry["binary_present"])
        self.assertFalse(ds_entry["product_confirmed"])
        self.assertEqual(ds_entry["status"], "unavailable")
        self.assertEqual(ds_entry["reason_code"], "non_posix_capture_unsupported")

        self.assertEqual(report["capabilities"]["host_toolchain"]["status"], "bloqueada")
        self.assertEqual(report["capabilities"]["docker_sandboxes"]["status"], "bloqueada")

    @unittest.skipUnless(os.name == "posix", "POSIX non-blocking pipe test")
    def test_continuous_ready_fd_yields_bounded_slices_and_enforces_deadline(
        self,
    ) -> None:
        out_r, out_w = os.pipe()
        err_r, err_w = os.pipe()
        os.close(out_w)
        os.close(err_w)

        class ReadyPipePopen:
            def __init__(self, argv: list[str], **kwargs: object) -> None:
                self.argv = argv
                self.pid = 76543
                self.kwargs = kwargs
                self.stdout = os.fdopen(out_r, "rb", buffering=0)
                self.stderr = os.fdopen(err_r, "rb", buffering=0)
                self.killed = False

            def poll(self) -> None:
                return None

            def wait(self, timeout: float | None = None) -> int:
                if not self.killed:
                    raise subprocess.TimeoutExpired(cmd=self.argv, timeout=timeout or 0.1)
                return -9

            def kill(self) -> None:
                self.killed = True

        read_calls = 0
        clock = [100.0]

        def fake_monotonic() -> float:
            clock[0] += 0.04
            return clock[0]

        def always_ready_read(fd: int, _n: int) -> bytes:
            nonlocal read_calls
            if fd == err_r:
                return b""
            read_calls += 1
            if read_calls > 1000:
                raise AssertionError("unbounded os.read loop ignored outer deadline")
            return b"x" * 1024

        with (
            mock.patch.object(probe.os, "read", side_effect=always_ready_read),
            mock.patch.object(probe.time, "monotonic", side_effect=fake_monotonic),
            mock.patch.object(probe.os, "killpg") as killpg_mock,
            mock.patch.object(probe.os, "getpgid", return_value=1000),
        ):
            res = probe.execute_bounded_command(
                ["/opt/bin/claude", "--version"],
                timeout_seconds=0.2,
                probe_env={"PATH": "/opt/bin"},
                popen_cls=ReadyPipePopen,
                max_bytes=4096,
            )

        self.assertTrue(res["timed_out"])
        self.assertTrue(res["output_truncated"])
        self.assertEqual(len(res["stdout"]), 4096)
        self.assertGreaterEqual(read_calls, probe.MAX_DRAIN_READS_PER_SLICE)
        self.assertLessEqual(read_calls, probe.MAX_DRAIN_READS_PER_SLICE * 4)
        killpg_mock.assert_called_once_with(76543, signal.SIGKILL)


if __name__ == "__main__":
    unittest.main()
