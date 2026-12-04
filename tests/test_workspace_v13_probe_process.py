"""Real POSIX subprocess contract tests for scripts/workspace_v13_probe.py (N2).

Covers the two kernel/pipe behaviors that in-memory FakePopen mocks cannot prove:
1. Continuous non-blocking stdout producer bounded by cap_bytes and timeout.
2. Grandchild inheriting stdout after parent exit -> incomplete_read + group cleanup,
   without announcing confirmed product success or spawning reader threads.
"""

from __future__ import annotations

import os
from pathlib import Path
import selectors
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts import workspace_v13_probe as probe  # noqa: E402


CONTINUOUS_PRODUCER_CODE = (
    "import os\n"
    "chunk = b'x' * 4096\n"
    "while True:\n"
    "    os.write(1, chunk)\n"
)

INHERITED_STDOUT_CODE = (
    "import os, subprocess, sys\n"
    "sync_fd = int(sys.argv[1])\n"
    "ready_r, ready_w = os.pipe()\n"
    "child = subprocess.Popen(\n"
    "    [sys.executable, '-I', '-c', 'import os, sys, time; os.write(int(sys.argv[1]), b\"R\"); os.write(int(sys.argv[2]), b\"K\"); os.close(int(sys.argv[2])); time.sleep(2.5)', str(sync_fd), str(ready_w)],\n"
    "    stdin=subprocess.DEVNULL,\n"
    "    stdout=None,\n"
    "    stderr=None,\n"
    "    pass_fds=(sync_fd, ready_w),\n"
    ")\n"
    "os.close(ready_w)\n"
    "ack = os.read(ready_r, 1)\n"
    "os.close(ready_r)\n"
    "if ack != b'K':\n"
    "    sys.exit(2)\n"
    "os.write(1, f'Codex CLI v0.114.0 pid={child.pid}\\n'.encode('ascii'))\n"
    "sys.exit(0)\n"
)


def _kill_verified_group(pgid: int | None, own_pgid: int) -> None:
    if pgid is not None and pgid > 1 and pgid != own_pgid and hasattr(os, "killpg"):
        try:
            os.killpg(pgid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError, OSError):
            pass


@unittest.skipUnless(os.name == "posix", "POSIX real-pipe and process-group semantics required")
class RealProcessBoundedProbeTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="v13-probe-n2-")
        self.addCleanup(self._tmp.cleanup)
        self.own_pgid = os.getpgid(0)
        self.probe_env = probe.build_probe_env({"PATH": os.environ.get("PATH", "")})

    def _tracking_popen_factory(
        self, spawned_procs: list[subprocess.Popen[bytes]], extra_kwargs: dict[str, object] | None = None
    ):
        cwd = self._tmp.name
        merged_extra = dict(extra_kwargs or {})

        def _factory(argv: list[str], **kwargs: object) -> subprocess.Popen[bytes]:
            self.assertIs(
                kwargs.get("start_new_session"),
                True,
                "execute_bounded_command must enforce start_new_session=True before group cleanup",
            )
            call_kwargs = dict(kwargs)
            call_kwargs["cwd"] = cwd
            call_kwargs.update(merged_extra)
            proc = subprocess.Popen(argv, **call_kwargs)
            spawned_procs.append(proc)
            return proc

        return _factory

    def _cleanup_spawned(self, spawned_procs: list[subprocess.Popen[bytes]]) -> None:
        for proc in spawned_procs:
            _kill_verified_group(proc.pid, self.own_pgid)
            try:
                proc.kill()
            except (ProcessLookupError, OSError):
                pass
            try:
                proc.wait(timeout=0.5)
            except Exception:
                pass

    def test_continuous_stdout_producer_times_out_and_caps_bytes(self) -> None:
        spawned: list[subprocess.Popen[bytes]] = []
        cap = 16384
        factory = self._tracking_popen_factory(spawned)
        started = time.monotonic()
        try:
            res = probe.execute_bounded_command(
                [sys.executable, "-I", "-c", CONTINUOUS_PRODUCER_CODE],
                timeout_seconds=0.18,
                probe_env=self.probe_env,
                popen_cls=factory,
                max_bytes=cap,
            )
            elapsed = time.monotonic() - started

            self.assertEqual(len(spawned), 1)
            self.assertTrue(res["timed_out"])
            self.assertTrue(res["output_truncated"])
            self.assertFalse(res["capture_unavailable"])
            self.assertIsNone(res["returncode"])
            self.assertLessEqual(len(res["stdout"]), cap)
            self.assertEqual(len(res["stdout"]), cap)
            self.assertLessEqual(elapsed, 3.0)
            self.assertIsNotNone(spawned[0].poll())
        finally:
            self._cleanup_spawned(spawned)

    def test_grandchild_inheriting_stdout_marks_incomplete_and_cleans_group(self) -> None:
        spawned: list[subprocess.Popen[bytes]] = []
        r_fd, w_fd = os.pipe()
        os.set_blocking(r_fd, False)
        threads_before = {t.ident for t in threading.enumerate()}
        factory = self._tracking_popen_factory(spawned, extra_kwargs={"pass_fds": (w_fd,)})
        started = time.monotonic()
        try:
            record, generic_fp = probe._probe_tool(
                "codex",
                "codex",
                ("-I", "-c", INHERITED_STDOUT_CODE, str(w_fd)),
                is_docker_sandbox=False,
                timeout_seconds=1.5,
                which_fn=lambda _b: sys.executable,
                popen_cls=factory,
                probe_env=self.probe_env,
            )
            os.close(w_fd)
            w_fd = -1
            elapsed = time.monotonic() - started

            # Handshake + EOF proof on dedicated pipe held open only by grandchild:
            # readable 'R' proves grandchild started; subsequent b'' EOF proves it died
            # when execute_bounded_command killed the probe's process group.
            sel = selectors.DefaultSelector()
            sel.register(r_fd, selectors.EVENT_READ)
            observed = bytearray()
            eof_observed = False
            wait_deadline = time.monotonic() + 1.0
            try:
                while time.monotonic() < wait_deadline and not eof_observed:
                    if sel.select(timeout=0.05):
                        chunk = os.read(r_fd, 64)
                        if not chunk:
                            eof_observed = True
                        else:
                            observed.extend(chunk)
            finally:
                sel.close()

            threads_after = {t.ident for t in threading.enumerate()}
            self.assertEqual(threads_after - threads_before, set())
            self.assertFalse(generic_fp)
            self.assertEqual(record["status"], "incomplete_read")
            self.assertEqual(record["reason_code"], "incomplete_stream_after_exit")
            self.assertTrue(record["incomplete_read"])
            self.assertFalse(record["product_confirmed"])
            self.assertIsNone(record["version"])
            self.assertEqual(record["exit_code"], 0)
            self.assertLessEqual(elapsed, 3.0)
            self.assertEqual(bytes(observed), b"R")
            self.assertTrue(eof_observed, "Expected EOF on grandchild descriptor after group SIGKILL")
        finally:
            if w_fd >= 0:
                os.close(w_fd)
            os.close(r_fd)
            self._cleanup_spawned(spawned)


if __name__ == "__main__":
    unittest.main()
