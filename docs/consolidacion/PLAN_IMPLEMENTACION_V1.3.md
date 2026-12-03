# Plan de Implementación — Filigranas IDE v1.3

**Fecha:** 3 de diciembre de 2026  
**Rama de trabajo:** `sesion/consolidacion-v13` (worktree aislado sobre `main` en `e369a3e`)  
**Especificación de referencia:** [FILIGRANAS_ESPECIFICACION_MAESTRA_WORKSPACE_V1.3.md](FILIGRANAS_ESPECIFICACION_MAESTRA_WORKSPACE_V1.3.md)  
**Registro maestro de evidencias:** [IMPLEMENTACION_Y_EVIDENCIAS.md](IMPLEMENTACION_Y_EVIDENCIAS.md)

---

## 1. Diagnóstico del HEAD (`e369a3e`) y hallazgos de Fase 0 (G0/GF)

### 1.1 Arquitectura real en HEAD
- **Frontend:** TypeScript estricto + DOM imperativo sobre Vite (`public/contraluz/especimen.js`, `src/contraluz/`, `src/nucleo/`, `src/puente/`, sin React ni `src/trama/`). La única interfaz activa es **Contraluz IV.2 — Resonancia**. `src/puente/ciclo.ts` intercepta `window.render()` y `src/puente/*` conecta el núcleo vía `src/ipc.ts` (994 líneas). Ya existen chats divididos (`src/chatPanels.ts`), diarios fuera de vista (`src/permissionJournal.ts`, `src/streamJournal.ts`), PTY con `@xterm/xterm` (`src/puente/terminales.ts`) y Studio (`src/puente/studio.ts`).
- **Hallazgos clave del frontend para retomar en E1/E2:**
  - `src/main.ts:66-69` reinicia `S.project = PROJECTS[0]` y `S.lastSession = {}` en cada arranque; los borradores del compositor (`S.drafts`) viven solo en memoria.
  - El editor actual en `src/puente/herramientas.ts` usa `contenteditable="plaintext-only"` (`src/monaco*.ts` están sin conectar).
  - Existen numerosos contratos IPC ya implementados en Rust y `src/ipc.ts` que aún no están expuestos en `src/puente/`: `larry.*`, `deliveryAuto.*`, `workSessions.*`, `composer.*`, `design.review/send/generate/preview/components`, `githubPr.comment/replyThread/rerunChecks/checkLog`, `browser.history/bookmarks`.
  - `src/chatAttachments.ts` ya incluye `takeBatch`/`Queued<A>` para colas, pero no está conectado a `src/puente/workbench.ts`.
- **Backend Rust (`src-tauri/src`):** Núcleo Tauri monolítico con ~185 comandos IPC bajo guardia `main_webview_only`, `AppState` propietario de `db: Mutex<Connection>` (SQLite WAL + `foreign_keys=ON` + `secure_delete=ON`), `filigranas.lock` por perfil, `codex`, `claude`, `acp`, `runs`, `tasks`, `work`, `isolate`, `handoff`, `routing`, `jev`, `design`, `larry`, `github_pr`, `delivery_auto`, `approval`, `autoapprove`, `containers`, `services`, `pty`, `browser`.
- **Migraciones actuales:** Introspección de columnas (`pragma_table_info`) distribuida en 17 módulos, sin `PRAGMA user_version`.

### 1.2 Línea base medida en Windows (entorno inicial)
- `tsc --noEmit`: **0 errores**.
- `node --experimental-strip-types --test tests/*.test.ts`: **58/60 correctas** (2 fallos en `tests/release.test.ts` exclusivamente por `ssh-keygen` dentro del sandbox msys2 al firmar commits de fixture).
- `cargo test --locked --offline`: **bloqueado en este entorno Windows** por `os error 5 (Acceso denegado)` al ejecutar `build_script_build` de dependencias (`erased-serde`, `quote`, `serde_core`) por política de ejecución local; pendiente de ejecutar en el equipo destino (Mac o Windows sin bloqueo de AV/AppControl).
- **Herramientas VT-01 detectadas en este equipo:** `node v24.19.0`, `pnpm 11.13.1`, `cargo 1.100.0`, `rustc 1.100.0`, `git`, `claude`, `codex`, `docker 29.9.3` (sin subcomando `sandbox`). Ausentes: `sbx`, `gh`, `opencode`, `playwright`.

### 1.3 Brechas principales frente a v1.3
| Categoría | Ya existente en HEAD (`e369a3e`) | Parcial / Requiere evolución | Ausente (implementar desde cero) |
|---|---|---|---|
| **Núcleo y Workspace** | SQLite WAL, `filigranas.lock`, `work_sessions`, `isolate` worktrees, `paths::inside`, `files.rs` atómico | `work_sessions` limitado a 1 activo por proyecto (`UNIQUE INDEX work_project_active`); sin `PRAGMA user_version` ni backup/restore transaccional | Multi-workspace por proyecto, `hostId` persistente, tabla `hosts`, snapshots/cursores de eventos unificados |
| **Compositor y Cola** | `attachments.rs` (8 adjuntos, validación MIME/tamaño), `runs.rs` cola durable, `codex_pin_model`, `chat_switch` | `Message { text, images }` (imágenes separadas al final); `enqueue_session` rechaza PM; sin edición/reordenación UI de cola | Bloques multimodales ordenados de extremo a extremo (CH-01..03), `steer` seguro (Q-01), edición/reordenación de cola |
| **Trabajo organizado** | `tasks.rs` DAG + dependencias, `design.rs` Studio, `github_pr.rs`, `browser.rs`, `delegate.rs` | Studio sin contrato genérico de publicación de artefactos HTML/SVG/MD aislados desde agente; revisión cruzada manual | Bandeja rápida de ideas/pendientes (`IN-01..02`), tarjeta de artefacto en chat + ciclo de revisión en Studio |
| **Economía y Continuidad** | `runs::Usage`, `jev/`, `routing.rs`, `handoff.rs` (pausa/resume/handoff manual), `quota_reason` | Detección de cuota por heurísticas; sin auto-resume durable | `automationRootId`, presupuesto global y kill-switch transversal (`AU-04..05`), auto-resume con backoff (`AU-03`), compactación versionada (`TK-01`) |
| **Sandboxes, Remote y QA** | `containers.rs` (Docker CLI legacy), `services.rs`, `pty.rs`, `browser.rs` (webview manual) | `design_components.rs` captura Chrome solo Unix | Adaptador `DockerSandboxes` (`sbx`, `SB-01..06`), servidor/transporte Remote autenticado (`RM-01..06`), Browser QA con Playwright/CDP aislado y cursor guante (`QA-01..06`) |
| **Entrega externa** | `delivery_auto.rs` (política CI + dedupe + PM), `approval.rs` (SHA review), `larry.rs` | Auto-fix ligado a `head_sha` sin contador global de incidente entre QA/CI/deploy | Integración Dokploy (`DP-01..05`), integración Cloudflare DNS/TLS con escritor único (`CF-01..04`) |

---

## 2. Plan de ejecución ordenado por fases, prioridades y dependencias

### Fase 0 · Cierre de diagnóstico, ADR y presupuestos (`G0 + GF`)
- **Objetivo:** Congelar baseline en el equipo destino (incluida suite Rust y Clippy con `-D warnings`), cerrar ADR-001 (propiedad única del runtime), fijar `docs/consolidacion/PRESUPUESTOS.md` (NF-01) y ejecutar ensayos VT-01 en el host real (Claude/Codex, `sbx`, Browser QA, Remote).
- **Requisitos:** `VT-01`, `AR-04`, `NF-01`, `AR-03`, `SEC-01`.
- **Gates:** `G0` (`T00–T02`), `GF núcleo` (`T103–T104`).

### Fase E1.1 · Núcleo de Workspace, Host y Runtime (`G1`)
- **Prioridad:** P0 fundacional.
- **Dependencias:** `G0 + GF núcleo`.
- **Alcance vertical:**
  1. Migración aditiva versionada (`PRAGMA user_version` + backup coherente + verificación `integrity_check`/`foreign_key_check`) para introducir `hosts` (`hostId` local estable), `workspaces` (múltiples objetivos por proyecto, sustituyendo la restricción `work_project_active` por reserva de escritor por checkout), y `layout_state` por workspace.
  2. Servicio de dominio común en Rust (`src-tauri/src/runtime/`) con snapshot + deltas por cursor monótono para desacoplar completamente la ejecución de la vista.
  3. Protección de ámbito en `files.rs`, `pty.rs` y `work.rs`: toda operación resuelve `hostId + workspaceId` en backend; bloqueo estricto de symlinks/junctions y conflictos de guardado.
  4. Adaptación frontend (`src/puente/proyectos.ts`, `workbench.ts`, `paneles.ts`) para selección única de proyecto/objetivo y restauración exacta de layout, borradores y terminales.
- **Requisitos:** `WS-01..04`, `ED-01`, `AR-01..05`, `RM-01`, `SEC-01`, `NF-01`.
- **Gates:** `G1` (`T03–T11`, `T55`, `T109–T110`).

### Fase E1.2 · Compositor multimodal ordenado, Cola, Steer y Modelos (`G2 + GE1`)
- **Prioridad:** P0 experiencia diaria.
- **Dependencias:** `E1.1`.
- **Alcance vertical:**
  1. Contrato de mensaje de bloques ordenados (`blocks: MessageBlock[]`: `text`, `image`, `file`, `ref`) en SQLite, IPC, `attachments.rs` y compositor frontend (`src/puente/adjuntos.ts`, `src/chatAttachments.ts`).
  2. Serialización sin pérdida en `claude.rs` (bloques intercalados nativos), `codex.rs` (bloques intercalados o mapeo determinista verificado `Imagen A/B`) y `acp.rs` (bloqueo explícito si no admite visión).
  3. Blobs durables y privados con staging atómico, hash SHA-256, validación MIME por contenido y recolección de huérfanos.
  4. Cola persistente editable/reordenable en UI y backend (`runs.rs`) unificada para agentes directos y PM, más `steer` explícito solo cuando el adaptador lo soporte.
  5. Cambio de modelo/esfuerzo en el mismo hilo lógico (`MD-01`), historial agrupado con tarjetas plegables y scroll inteligente (`UI-01`, `UI-03`), y persistencia en reinicio (`WS-05` local).
- **Requisitos:** `CH-01..03`, `Q-01..02`, `MD-01`, `UI-01`, `UI-03`, `WS-05 (local)`.
- **Gates:** `G2` (`T12–T21`), `T41`, `GE1` (`T118–T122`).

### Fase E2.1 · Trabajo organizado: Bandeja, Studio, GitHub/Browser y Revisión (`G3`)
- **Prioridad:** P1.
- **Dependencias:** `E1.2 (GE1)`.
- **Alcance vertical:**
  1. Bandeja rápida de ideas/pendientes (`inbox_items` en SQLite + captura desde Inicio, paleta y Workbench) con promoción transaccional e idempotente a tarea/workspace (`IN-01..02`).
  2. Contrato explícito de publicación de artefactos en Studio (`artifacts` + versiones + hash) con preview HTML/SVG aislado sin puente Tauri ni red por defecto, tarjeta en chat y ciclo de captura inline hacia el compositor (`ST-01..03`).
  3. GitHub contextual por `remote + PR + headSha` (`GH-01`), Browser contextual por workspace (`BR-01`), agentes visibles de primer nivel con contrato de delegación y revisión cruzada en lectura sobre SHA fijo (`OR-01..02`), y regla de concisión por defecto (`UI-02..03`).
- **Requisitos:** `IN-01..02`, `ST-01..03`, `GH-01`, `BR-01`, `OR-01..02`, `UI-02..03`.
- **Gates:** `G3` (`T22–T31`, `T111–T112`).

### Fase E2.2 · Economía, Cuotas, Handoff y Control Global de Automatización (`G4 + GA núcleo + GE2`)
- **Prioridad:** P0 en `AU-04..05`, P1 en `TK/MD-02/AU-01..03`.
- **Dependencias:** `E2.1`.
- **Alcance vertical:**
  1. Ledger causal y control global (`automation_roots`, presupuestos atómicos, límites globales/proyecto/incidente y kill-switch persistente en Ajustes y Atención) (`AU-04..05`).
  2. Compactación versionada del historial conservando original y criterios, desduplicación de llamadas y telemetría real distinguiendo `0` de `desconocido` y contexto de consumo (`TK-01..02`).
  3. Clasificación estructurada de cuotas/429, políticas por proyecto/hilo (`manual | wait_resume | auto_handoff | handoff_or_wait`), handoff transaccional con checkpoint durable y parada verificada del origen, y scheduler de reanudación con backoff (`MD-02`, `AU-01..03`).
- **Requisitos:** `TK-01..02`, `MD-02`, `AU-01..05`, `WS-05`.
- **Gates:** `G4` (`T32–T41`), `GA núcleo` (`T113–T117`), `GE2`.

### Fase E3.1 · Docker Sandboxes (`GF Sandboxes + G9`)
- **Prioridad:** P0 frontera de aislamiento.
- **Dependencias:** `GF Sandboxes (T105)` en host compatible (Mac Apple Silicon macOS 14+ o Windows 11 con Hypervisor Platform y `sbx`).
- **Alcance vertical:** Adaptador `DockerSandboxes` (`sbx`), diagnóstico en Ajustes → Entornos, bloqueo explícito de creación de contenedores nuevos sin sandbox real (sin fallback a Docker Engine ordinario), checkout saneado sin secretos, PTY/servicios/preview loopback dentro de microVM y auditoría de frontera.
- **Requisitos:** `SB-01..06`.
- **Gates:** `GF Sandboxes (T105)`, `G9` (`T75–T83`).

### Fase E3.2 · Filigranas Remote (`GF Remote + G6`)
- **Prioridad:** P0 en `RM-01..02`, P1 en `RM-03..06`.
- **Dependencias:** `E1.1 (RM-01)`, `GF Remote (T107)`.
- **Alcance vertical:** Runtime de host desacoplado/supervisado (`RM-04`), emparejamiento por invitación de 5 min con verificación criptográfica del host y credenciales revocables por dispositivo sobre red privada cifrada (`RM-02`), protocolo versionado snapshot+deltas con lease de escritor (`RM-03`), herramientas remotas completas y forwarding loopback autenticado (`RM-05..06`).
- **Requisitos:** `RM-01..06`, `WS-05`.
- **Gates:** `GF Remote (T107)`, `G6` (`T56–T66`).

### Fase E3.3 · Browser QA con Cursor Animado (`GF QA + G10 + GA QA + GE3`)
- **Prioridad:** P0 en `QA-02/06`, P1 en `QA-01/03..05`.
- **Dependencias:** `G9`, `GF QA (T106)`.
- **Alcance vertical:** Runtime de navegador aislado (Playwright/Chromium con CDP privado autenticado) proyectado en el Browser interno, contrato de acciones con lease y cesión de control al usuario, cursor vectorial propio de guante animado (overlay no intrusivo), planes deterministas + exploración acotada con trazas/capturas reales y política de seguridad/allowlist.
- **Requisitos:** `QA-01..06`, `UI-03`.
- **Gates:** `GF QA (T106)`, `G10` (`T84–T92`), `GA QA`, `GE3`.

### Fase E4.1 · GitHub y Reparación Automática de CI (`G5 + GA CI`)
- **Prioridad:** P1.
- **Dependencias:** `G9`, `G10`, `GA núcleo`.
- **Alcance vertical:** Integración de `delivery_auto.rs` con `automationRootId`, deduplicación por incidente (máx. 3 reparaciones totales sin rearmar por SHA), ejecución de reparación dentro de sandbox, validación de `headSha`, publicación autorizada vía Larry y escalado de fallos de seguridad/infraestructura.
- **Requisitos:** `CI-01..03`, `GH-01`, `QA-05`, `AU-04..05`.
- **Gates:** `G5` (`T42–T47`), `GA CI`.

### Fase E4.2 · Dokploy y Cloudflare (`GF APIs + G7 + G11 + GA cadena + GE4`)
- **Prioridad:** P0 en `CF-02`, P1 en `DP-01..05` y `CF-01/03..04`.
- **Dependencias:** `GF APIs (T108)`, `G5`, `G10`.
- **Alcance vertical:** Proveedor Dokploy en Ajustes → Integraciones y Entrega (vinculación por IDs, despliegue verificado por revisión/digest, logs sanitizados, rollback real y reparación acotada máx. 2 deploys en staging), proveedor Cloudflare con tokens de mínimo privilegio por zona, detección de escritor único DNS, plan revisado con reconciliación y orquestación Dokploy ↔ DNS ↔ TLS ↔ smoke QA.
- **Requisitos:** `DP-01..05`, `CF-01..04`, `QA-05`, `AU-04..05`.
- **Gates:** `GF APIs (T108)`, `G7` (`T67–T74`), `G11` (`T93–T100`), `GA cadena`, `GE4`.

### Fase E5 · Consolidación Final, Soak y Candidata (`G8 + GE5`)
- **Prioridad:** Cierre de producto.
- **Dependencias:** `GE1–GE4`.
- **Alcance:** Pruebas de estrés y soak (1 h / 8 h), recorridos nativos Mac ↔ ThinkPad (`T101`) y cadena completa en entorno de ensayo (`T102`), comparación honesta con Orca/VS Code (`T53`), auditoría independiente y preparación de candidata instalable (sin publicar release ni hacer merge sin autorización expresa).
- **Gates:** `G8` (`T48–T54`, `T101–T102`), `GE5` (`T123`).

---

## 3. Cómo retomar en el otro ordenador

1. Asegurarse de tener la rama `sesion/consolidacion-v13` disponible (o hacer `git push -u origin sesion/consolidacion-v13` desde este equipo cuando se autorice).
2. En el otro ordenador, crear/abrir worktree en `sesion/consolidacion-v13` y ejecutar:
   - `pnpm install --frozen-lockfile`
   - `pnpm typecheck` y `pnpm test`
   - `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml`
   - `cargo clippy --locked --offline --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
3. Completar la verificación de línea base Rust (`T01`) y `VT-01` en el host destino, actualizar `docs/consolidacion/IMPLEMENTACION_Y_EVIDENCIAS.md` y comenzar directamente con **Fase E1.1 (Núcleo de Workspace y Runtime)**.
