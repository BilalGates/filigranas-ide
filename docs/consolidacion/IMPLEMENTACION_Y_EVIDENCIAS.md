# Registro Maestro de Implementación y Evidencias — Filigranas IDE v1.3

**Última actualización:** 2026-12-03  
**SHA base (HEAD):** `e369a3e` (`main`)  
**Rama de trabajo:** `sesion/consolidacion-v13`  
**Worktree:** `C:\repositorios\filigranas-ide-worktrees\consolidacion-v13`  
**Entorno inicial de diagnóstico:** Windows (Node v24.19.0, pnpm 11.13.1, Rust/Cargo 1.100.0)

---

## 1. Decisiones de arquitectura y línea base (Fase 0 · G0/GF)

### 1.1 Línea base verificada en `e369a3e`
| Comprobación | Comando | Resultado | Notas |
|---|---|---|---|
| Typecheck TS | `.\node_modules\.bin\tsc.cmd --noEmit` | **OK** (`exit 0`) | Sin errores de tipos |
| Tests TS | `node --experimental-strip-types --test tests\*.test.ts` | **58/60 OK** (2 fallos de entorno) | Fallan 2 tests de `tests/release.test.ts` por `ssh-keygen` en sandbox msys2 al firmar commits de fixture |
| Tests Rust | `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml` | **Bloqueado en este equipo** | `os error 5 (Acceso denegado)` al ejecutar `build_script_build` (`erased-serde`, `quote`, `serde_core`). Re-ejecutar en el ordenador destino |
| Clippy Rust | `cargo clippy --locked --offline ... -- -D warnings` | **Pendiente** | Bloqueado por el mismo error de `build_script_build` |
| Dependencias worktree | `pnpm install --frozen-lockfile` | **OK** (14.8s) | 90 entradas verificadas contra lockfile |

### 1.2 Matriz de capacidades VT-01 detectadas en este equipo Windows
| Capacidad | Estado en host inicial | Evidencia |
|---|---|---|
| Núcleo local (Node/pnpm/TS/Vite) | **Verificada** | `node v24.19.0`, `pnpm 11.13.1`, `tsc` y 58/60 tests TS verdes |
| Toolchain Rust local | **Bloqueada (entorno)** | `cargo 1.100.0` instalado, pero `build_script_build` recibe `os error 5` |
| Proveedores CLI (`claude`, `codex`) | **Pendiente de prueba** | Binarios presentes (`claude.exe`, `codex.ps1`); sin prueba de turno en G0 |
| Proveedor `opencode` / `gh` CLI | **No disponible en host** | No encontrados en `PATH` |
| Docker Sandboxes (`sbx`) | **Bloqueada** | `sbx` ausente; `docker 29.9.3` presente sin subcomando `sandbox`. Prohibido fallback a Docker Engine ordinario |
| Browser QA (`playwright`) | **Bloqueada** | `playwright` ausente en `PATH`; pendiente evaluar en equipo destino |
| Remote / Dokploy / Cloudflare | **Pendiente de prueba** | Sin servidor/instancia/zona de ensayo conectada en Fase 0 |

---

## 2. Inventario de los 71 requisitos frente a HEAD (`e369a3e`)

Leyenda: `existente y verificada` | `existente parcial` | `ausente` | `bloqueada` | `no aplicable justificado`

| Área | IDs | Estado en `e369a3e` | Puntos de anclaje en HEAD | Pendiente principal |
|---|---|---|---|---|
| Viabilidad | `VT-01` | `existente parcial` | Este registro | Completar ensayos en equipo destino (Rust, Claude/Codex, `sbx`, QA, Remote, APIs) |
| Workspace | `WS-01..05` | `existente parcial` | `work.rs`, `workspace.rs`, `isolate.rs`, `src/chatPanels.ts`, `src/streamJournal.ts` | Multi-workspace por proyecto, quitar límite 1 `work_session` activa, `hostId`, snapshot+deltas |
| Ideas/Inbox | `IN-01..02` | `ausente` | `tasks.rs` (reutilizar destino) | Tabla `inbox_items`, captura rápida y promoción transaccional |
| Compositor | `CH-01..03` | `existente parcial` | `attachments.rs`, `claude.rs`, `codex.rs`, `acp.rs`, `src/chatAttachments.ts` | Migrar de `text + images[]` a bloques ordenados de extremo a extremo y blobs durables |
| Cola y Steer | `Q-01..02` | `existente parcial` | `runs.rs`, `src/nucleo/conversacion.ts` | Añadir `steer` explícito, unificar cola PM/directo y edición/reordenación en UI |
| Modelos | `MD-01..02` | `existente parcial` | `codex.rs`, `claude.rs`, `acp.rs`, `chat.rs` (`chat_switch`) | Cambio pendiente durante turno, catálogo de capacidades real y transferencia verificable |
| Economía | `TK-01..02` | `existente parcial` | `runs.rs` (`Usage`), `routing.rs`, `jev/` | Compactación versionada, desduplicación, distinguir 0 vs desconocido, fixture A/B |
| Cuotas y Auto | `AU-01..03` | `existente parcial` | `handoff.rs`, `runs.rs` (`Quota`) | Clasificación estructurada 429/cuota, políticas configurables, auto-resume durable |
| Control Global | `AU-04..05` | `ausente` | `runs.rs`, `delivery_auto.rs` | `automationRootId`, presupuestos atómicos, kill-switch global y reconciliación |
| Studio | `ST-01..03` | `existente parcial` | `design.rs`, `design_components.rs`, `src/puente/studio.ts` | Contrato de publicación de artefactos, preview aislado HTML/SVG, captura inline |
| GitHub / Browser / Editor | `GH-01`, `BR-01`, `ED-01` | `existente parcial` | `github_pr.rs`, `pr.rs`, `browser.rs`, `files.rs`, `pty.rs`, `paths.rs` | Identidad `host+workspace+remote+PR+SHA`, Browser por workspace, PTY con ámbito |
| Orquestación | `OR-01..02` | `existente parcial` | `delegate.rs`, `tasks.rs`, `work.rs` | Agentes como hilos de primer nivel, revisión cruzada en lectura sobre SHA fijo |
| CI Auto-fix | `CI-01..03` | `existente parcial` | `delivery_auto.rs`, `github_pr.rs`, `larry.rs`, `approval.rs` | Integrar con `automationRootId`, límite global 3 intentos, ejecución en sandbox |
| Chat y UX | `UI-01..03` | `existente parcial` | `src/contraluz/`, `src/nucleo/conversacion.ts`, `src/puente/` | Tarjetas plegables, regla de concisión por defecto, matriz responsive y escalas |
| Remote | `RM-01..06` | `ausente` | `lib.rs`, `db.rs` | `hostId`, runtime supervisado, emparejamiento cifrado, protocolo snapshot+deltas |
| Dokploy | `DP-01..05` | `ausente` | `delivery_auto.rs`, `approval.rs` | Adaptador Dokploy, vinculación por IDs, deploy verificado, logs, rollback |
| Sandboxes | `SB-01..06` | `ausente` | `containers.rs` (Docker CLI legacy), `services.rs`, `pty.rs` | Adaptador `DockerSandboxes` (`sbx`), bloqueo sin backend válido, aislamiento microVM |
| Browser QA | `QA-01..06` | `ausente` | `browser.rs`, `design_components.rs` | Runtime navegador aislado, lease/cesión, cursor guante SVG, planes y trazas |
| Cloudflare | `CF-01..05` | `ausente` | `delivery_auto.rs` | Conexión tokens mínimos, escritor único DNS, plan revisado, orquestación TLS |
| Arquitectura y Calidad | `AR-01..05`, `SEC-01`, `NF-01` | `existente parcial` | `db.rs`, `lib.rs`, `paths.rs`, `docs/auditoria-integral.md` | `PRAGMA user_version`, backup/restore, ADR-001, presupuestos congelados |

---

## 3. Estado de puertas de aceptación (T00–T123)

| Gate | Casos | Estado actual | Resumen |
|---|---|---|---|
| `G0` | `T00–T02` | `parcial` | `T00` completado (`e369a3e`); `T01` TS OK (58/60), Rust bloqueado por `os error 5` en Windows local; `T02` auditoría previa revisada |
| `GF` | `T103–T108` | `pendiente` | `T105` (`sbx`) bloqueado en host actual; resto pendiente en equipo destino |
| `G1` | `T03–T11`, `T55`, `T109–T110` | `pendiente` | Siguiente fase (E1.1) |
| `G2` | `T12–T21` | `pendiente` | Fase E1.2 |
| `G3` | `T22–T31`, `T111–T112` | `pendiente` | Fase E2.1 |
| `G4` | `T32–T41` | `pendiente` | Fase E2.2 (`T41` local en E1.2) |
| `GA` | `T113–T117` | `pendiente` | Activación progresiva E2–E4 |
| `G5` | `T42–T47` | `pendiente` | Fase E4.1 |
| `G6` | `T56–T66` | `pendiente` | Fase E3.2 |
| `G7` | `T67–T74` | `pendiente` | Fase E4.2 |
| `G9` | `T75–T83` | `pendiente` | Fase E3.1 |
| `G10` | `T84–T92` | `pendiente` | Fase E3.3 |
| `G11` | `T93–T100` | `pendiente` | Fase E4.2 |
| `G8` | `T48–T54`, `T101–T102` | `pendiente` | Fase E5 |
| `GE1–GE5` | `T118–T123` | `pendiente` | Al cierre de cada entrega |
