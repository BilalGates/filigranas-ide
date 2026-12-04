# Revisión independiente S4 (Antigravity Carbon Low)

**Veredicto**: Sin hallazgos bloqueantes en los fragmentos auditados, con 1 observación menor (P3) y 1 hueco de contexto en el snapshot para certificar el cableado de `scope` al arrancar el proceso ACP.

## Hallazgos sustentados

### [P3] Desborde improbable del presupuesto del ring limpia eventos sin marcar `gap` ni `exhausted`
- **Ubicación**: `src-tauri/src/acp_projection.rs:269-273`
- **Análisis**: Si un delta serializado superase `MAX_RING_BYTES` (64 KiB) tras la degradación a `gap` (hoy inalcanzable con `MAX_IDENTITY_BYTES = 4096` y campos acotados, ~4.2 KiB máx.), la rama defensiva incrementa `state.sequence` (l. 262), ejecuta `state.ring.clear()` y `state.bytes = 0`, y retorna sin activar `state.gap = true` ni `state.exhausted = true`.
- **Caso reproducible**: Hipotético aumento futuro de `MAX_IDENTITY_BYTES` > 64 KiB + evento `turn_end` -> `sequence` avanza a `k` con `ring` vacío; una lectura posterior con `after = k` recibe `Deltas` vacíos y una lectura sin cursor (`after = None`) recibe `Partial { gap: false, ... }` pese a haberse purgado el historial del ring.
- **Impacto actual**: No explotable bajo las constantes vigentes (`Scope::bounded` limita `Cursor` muy por debajo de 64 KiB).

## Verificación por ejes (A, B, C)

### A) Aislamiento, autorización host-proyecto-sesión y lectura no creadora
- **Autorización backend**: `session_acp_partial_projection` (`src-tauri/src/acp.rs:181-189`) está protegida por `main_webview_only` (`src-tauri/src/lib.rs:109-116, 375`), carga la sesión desde SQLite (`db::session`), valida pertenencia exacta a `expected_project` sin resolver rutas del renderer, verifica ruta canónica autorizada con `workspace::project_path`, exige sesión ACP directa (sin padre, delegación ni rol PM) y comprueba UUIDv4 canónico contra `runtime.host-id` y `expected_host` (`acp.rs:154-176`).
- **Lectura no creadora**: `Acp::read_projection` (`acp.rs:192-204`) hace únicamente `procs.lock()?.get(&id).cloned()` y `slot.try_lock()`, devolviendo `no_retained_process_projection` o `process_slot_busy` sin invocar `ensure`, crear entradas en `procs`, ni arrancar CLI. Además coteja `p.scope != *scope` (`acp_projection.rs:289-291`).
- **Hueco del snapshot (para coordinador)**: En `S4_FUENTES.md`, `acp.rs` salta de la línea 216 a la 320 y de la 448 a la 542. Se ve `self.projection_budget.handle(scope)` en `acp.rs:325`, pero no la construcción de ese `scope` (presumiblemente `projection_scope(conn, session).ok()`) ni dónde se almacena o reemplaza `Proc` en `procs` cuando el arranque falla o termina. Si desea cierre formal de ese tramo, basta revisar `src-tauri/src/acp.rs:285-326` y `449-510`.

### B) Locks, vida de callbacks/leases y límites efectivos
- **Jerarquía de cerrojos sin deadlock nuevo**: `Projection::state` es un `Mutex<State>` hoja (`acp_projection.rs:110`). `publish_observed` (`acp.rs:149-152`) libera el mutex de `Projection` antes de ejecutar `sink` (`handle.emit`). En `read_projection` (`acp.rs:193-204`), `db`, `procs` y `slot` (`try_lock`) se sueltan antes de llamar a `projection.read(...)`.
- **Vida de `Lease` y retención**: `Lease(Arc<Budget>)` vive dentro de `Arc<Projection>`. El hilo lector RPC (`on_emit` en `acp.rs:330-405`), el hilo de turno (`acp.rs:553-617`) y `Proc.projection` comparten ese `Arc`. Mientras un proceso retenido o su hilo lector siga vivo, ocupa 1 de los `MAX_HANDLES = 16` slots; al caer la última referencia (`Proc` reemplazado/eliminado + cierre de `Rpc` e hilo de prompt), `Drop` decrementa `active` (`acp_projection.rs:95-97`). Si se agotan los 16 handles o `u64` generaciones, `Budget::handle` devuelve `Handle::Unavailable`, desactivando solo la observación sin afectar al worker ACP.
- **Cotas por handle**: Máx. 128 eventos, 64 KiB de bytes JSON serializados en `ring` y 64 KiB en `text` (`with_capacity(MAX_TEXT_BYTES)`). Chunks > 8 KiB se descartan antes de copiar el texto (`acp_projection.rs:216-225`), acotando memoria retenida por handle activo (no mide heap/allocator exacto, conforme al contrato).

### C) Cursores, gaps, resets y cierre con honestidad del snapshot
- **Cursores y resync**: `read` valida igualdad de `scope`, `epoch`, `generation` y formato canónico decimal de `sequence` (`n.to_string() == after.sequence` y `n <= state.sequence`). Si eventos posteriores a `n` ya fueron desalojados del ring (`n < front_seq - 1`), devuelve `ResyncRequired` sin omitir deltas silenciosamente (`acp_projection.rs:300-319`).
- **Gaps y truncado**: Tanto un chunk > 8 KiB (`acp_projection.rs:216-238`) como el desborde acumulado > 64 KiB (`acp_projection.rs:247-258`) anulan `state.text = None`, fijan `state.gap = true` y emiten un delta explícito `kind: "gap", text: None`, evitando falsos sufijos.
- **Resets por turno y `basis`**: `projection_prompt_started` limpia `text`, restablece `gap = false` y marca `prompted = true` (`acp_projection.rs:239-246`), cambiando `basis` de `"unreconciled_provider_load_observations"` a `"observed_since_prompt_request"` (`acp_projection.rs:337-342`). Nota de límite contractual: `projection_prompt_started` se emite antes de `rpc.request("session/prompt", ...)` (`acp.rs:555-557`), por lo que en una sesión cargada con `session/load` cualquier notificación rezagada inmediatamente posterior al inicio del hilo quedaría bajo ese reset.
- **Cierre monótono**: `Incoming::Closed` emite `exit` -> `closed_observed`, fija `state.closed = true` (`acp_projection.rs:209-211, 259-261`) e impide que la finalización tardía del hilo de `session/prompt` (`acp.rs:616`) reabra o añada eventos a esa generación.

## Límites deliberados verificados (no defectos)
- Solo observa texto directo `agent_message_chunk` y marcas de ciclo (`prompt_started`, `turn_end_observed`, `error_observed`, `closed_observed`); ignora permisos, herramientas, sesiones delegadas/PM y no expone autoridad de ejecución ni historial confirmado.


## Reconciliación del coordinador

La observación P3 se descarta: una rama anterior `oversized || bytes > MAX_RING_BYTES` ya fija gap=true antes de la rama defensiva; además desalojo del ring y completitud del texto son propiedades diferentes. No hay un caso vigente que sostenga el defecto. El coordinador revisó también las líneas de scope/almacenado de Proc omitidas del paquete: ámbito se resuelve desde DB antes del slot y cada Proc conserva su handle; no se crean recursos al consultar. Dictamen limitado a S4 parcial, no gate ni integración WebView/proveedor.
