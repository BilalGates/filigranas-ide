# S7 — Revisión e integración del ensayo de admisión de escritores (sesión 2026-12-04)

**Fecha:** 2026-12-04  
**Procedencia:** archivos temporales `/tmp/filigranas-v13-evidence/sol-s7.patch` y logs asociados ya no existían al iniciar esta sesión. El módulo `src-tauri/src/writer_admission_probe.rs` (SHA256 `b2d1047f04ddf934154d4a0cd15db5b699081a2f11b73b3e5af1338801561406`) y las 2 líneas `#[cfg(test)] mod writer_admission_probe;` en `src-tauri/src/lib.rs` se recuperaron del worktree histórico `v13-sol-runtime` (`sesion/v13-sol-runtime`), no del parche temporal original.

## Revisión realizada en esta sesión (misma sesión, sin independencia externa)

1. **Alcance estrictamente `#[cfg(test)]`:** cero cambios de esquema productivo, cero leases productivos, `work_project_active` intacto, tabla `probe_checkout_claims` creada solo en una base temporal desechable con limpieza en `Drop`.
2. **Supuestos y cobertura revisados:**
   - Reproducción baseline: confirma que `runs::begin` actual admite dos subsesiones simultáneas en el mismo `cwd` aunque tengan rutas asignadas disjuntas, y `autoapprove::Mode::Full` permite sobrescribir el mismo archivo.
   - Admisión atómica (`TransactionBehavior::Immediate` + `PRIMARY KEY(host, checkout)`): el conflicto revierte el `run` dentro de la transacción y conserva intacta una intención `preparing` previa.
   - Carrera real con dos conexiones SQLite + `Barrier(3)` + `busy_timeout(1s)`: exactamente un ganador y un `checkout_writer_busy`.
   - Alias symlink canonicalizado colisiona; checkouts distintos corren en paralelo.
   - Pausa, `waiting_approval`, `uncertain` + incremento de generación y `runs::recovery()` no liberan la reserva hasta el `join` del worker con `(run, generation)` coincidentes; tokens obsoletos no liberan al propietario vigente ni al siguiente.
   - `ReadOnlyClaim` sigue contando como escritor (expone el bloqueo PM→hijo si el PM no tiene solo-lectura efectiva); únicamente `ReadOnlyFixtureGate` permite coexistencia en el doble.
3. **Observación para futura implementación productiva (no bloqueante para este ensayo):**
   - En `admit`, cualquier `ErrorCode::ConstraintViolation` del `INSERT INTO probe_checkout_claims` se traduce a `checkout_writer_busy`. En el fixture es seguro porque `run` acaba de crearse, pero en producción deberá distinguirse conflicto de PK `(host, checkout)` frente a otras violaciones de restricción.
   - En `finish_fixture`, `runs::finish` y `DELETE FROM probe_checkout_claims` están separados a propósito (fallo intermedio retiene reserva conservadora). En producción requerirá reconciliación explícita.

## Verificación ejecutada en esta sesión en `workspace-v13`

- `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml writer_admission_probe:: -- --nocapture` → **9 passed; 0 failed** (`0.27s`).
- `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml --quiet` → **336 passed; 0 failed; 20 ignored** (`5.92s`).
- `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml antigravity::tests::macos_policy_is_effective_for_native_operations_and_descendants -- --ignored --exact --nocapture` → **1 passed; 0 failed** (`0.04s`, prueba local del kernel Seatbelt sin modelo ni cuenta).
- `cargo clippy --locked --offline --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` → **0 warnings**.
