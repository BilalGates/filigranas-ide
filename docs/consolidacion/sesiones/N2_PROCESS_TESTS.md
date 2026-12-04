# N2 — Tests de subprocesos reales POSIX (`workspace_v13_probe.py`)

## Alcance y corrección causal (`N2_HANDSHAKE.json`)
Cobertura de integración real en `tests/test_workspace_v13_probe_process.py` (`unittest` stdlib, `@unittest.skipUnless(os.name == "posix", ...)`, `python -I` aislado de `user-site`) para los dos contratos de kernel/pipes que `FakePopen` no garantiza:

1. **Productor continuo no bloqueante**: `os.write(1, b"x" * 4096)` contra `execute_bounded_command` real (`timeout_seconds=0.18`, `max_bytes=16384`, sin parches de `os.read`/reloj), comprobando `timed_out=True`, `output_truncated=True`, `len(stdout) == 16384 <= cap`, `returncode is None` y duración `<= 3.0s`.
2. **Nieto heredando `stdout` con doble pipe causal padre↔nieto**:
   - **Pipe 1 (coordinador↔nieto, `sync_fd`)**: el nieto escribe `b"R"` al iniciar y retiene el descriptor abierto; al recibir `SIGKILL` el grupo de procesos tras el drenaje de 50 ms, el kernel cierra sus fds y el test observa `EOF` (`b""`), sin depender de `os.kill(pid, 0)` sobre zombies ni sleeps de causalidad.
   - **Pipe 2 (exclusivo padre↔nieto, `ready_r`/`ready_w`)**: el nieto escribe `b"K"` *después* de escribir `b"R"` en `sync_fd`; el padre bloquea en `os.read(ready_r, 1)` (acotado por el `timeout_seconds` del executor si el nieto fallara) antes de imprimir `Codex CLI v0.114.0` y salir con `0`. Así la ventana post-exit de 50 ms jamás comienza antes de que el nieto esté vivo y haya emitido `b"R"` bajo carga.
   - Verifica en `_probe_tool`: `status="incomplete_read"`, `incomplete_read=True`, `product_confirmed=False`, `version=None` y cero hilos lectores nuevos.

## Seguridad de aislamiento y cleanup
- La factoría `_tracking_popen_factory` exige `kwargs.get("start_new_session") is True` *antes* de invocar `subprocess.Popen`, abortando si una regresión omitiera el grupo propio y evitando que `_cleanup_spawned` opere sobre un `pgid` no creado.
- `cwd` temporal propio, `build_probe_env` saneado y `finally` con cierre de fds y `SIGKILL` solo sobre `pgid == proc.pid` verificado (`> 1` y `!= os.getpgid(0)`).

## Resultados de validación
- **Coordinador (antes del parche `N2_HANDSHAKE.json`)**: `2/2` tests reales en verde (`0.26s`).
- **Este agente (Carbon Low)**: ejecución local pendiente por ausencia de terminal en este sandbox; entrega `docs/consolidacion/sesiones/N2_HANDSHAKE.json` para aplicación (`count == 1`) y re-ejecución por el coordinador:
```bash
python3 -m unittest -v tests/test_workspace_v13_probe_process.py
python3 -m unittest -v tests/test_workspace_v13_probe.py tests/test_workspace_v13_probe_process.py
```

## Límites conocidos
- Se omite en `os.name != "posix"` (`capture_unavailable=True` cubierto en `tests/test_workspace_v13_probe.py`).


## Verificación independiente final

El coordinador aplicó los reemplazos JSON exactos del autor (cada texto previo coincidía una sola vez), incluido handshake padre↔nieto antes de que termine el padre y comprobación de start_new_session antes de lanzar. `python3 -B -m unittest discover -s tests -p 'test_workspace_v13_probe*.py' -v`: **14/14 correctas** (12 deterministas y2 de procesos reales) en0,3s aproximados. No binarios de proveedores/red/daemon. Después se integraron solo test e informe al candidato; el JSON intermedio no es funcionalidad del producto.
