# Revisión Independiente S6 (Carbon)

- **Snapshot auditado**: `docs/consolidacion/sesiones/revision-s6/S6_FUENTES.md` (Patch SHA256 `00fd89352c61d4d89ac1c6a663b1a6662be6ce5434c6241062c3d7da72798b66`).
- **Alcance y limitaciones**: Auditoría estrictamente en lectura (1/2 lecturas usadas, sin ejecución de tests ni terminal). Varios archivos no aparecen en el snapshot (`lib.rs`, `src/` TS, otros writers de `projects` y definiciones de `SCHEMA_VERSION`/`schema_step`/`add_columns` en `db.rs` o `walk` completo en `workspace.rs`).

## A) Migración `0/1 → 2`, integridad y backfill
- **Transacción, backup y dispatch**: En `db.rs:51-68`, `open` valida `0..=SCHEMA_VERSION`, ejecuta `check_integrity` y `backup_before_migration` antes de mutar bases no vacías en disco, activa `WAL`, `foreign_keys=ON` y `secure_delete=ON`, y abre `unchecked_transaction()`. Despacha `version == 0` → `migrate_schema` y `version < 2` → `project_identity::migrate`, cierra con `check_integrity` + `user_version` y `commit()`.
- **Índice UNIQUE, FK y no rotación**: `project_identity.rs:15-26` añade `projects.project_id`, `UNIQUE INDEX projects_identity ON projects(project_id)`, `work_sessions.project_id REFERENCES projects(project_id)` y verifica su presencia real en `pragma_foreign_key_list('work_sessions')`.
- **Backfill e invariantes de corrupción**: `project_identity.rs:29-68` inserta rutas históricas de `work_sessions` ausentes en `projects` (sin afirmar existencia física), valida `db::valid_identity_uuid` (UUIDv4 RFC4122 canónico en `db.rs:206-209`) rechazando IDs dañados sin rotarlos (`40-42`, `83-87`), rechaza discordancias previas `w.project_id != p.project_id` (`50-57`), rellena `NULL` y verifica coherencia final (`61-68`).
- **Hueco de visibilidad**: No figuran en el snapshot `SCHEMA_VERSION`, `schema_step` ni `add_columns` en `db.rs` (`1-40`, `72-200`).

## B) Identidad, alcance backend y lectura pura (`resolve`)
- **Sin escrituras ni path de cliente**: `workspace_context_identity` (`project_identity.rs:227-242`) delega en `background_read` y `resolve` (`165-224`), que recibe solo `(expected_host_id, project_id, context)`. No acepta rutas del cliente, no ejecuta `INSERT`/`UPDATE` (lee `runtime.host-id` con `get_setting` sin invocar `db::host_id`, `175-177`) ni lanza procesos/Git CLI.
- **Rechazos deterministas (`unavailable`)**: Valida formato UUIDv4 canónico (`171`), concordancia de host (`178-183`), existencia y no archivado en `projects` (`185-197`), `work_id` entero positivo canónico `i64` (`158-163`, `199-201`), correspondencia exacta `(legacy == path && identity == project_id)` en `work_sessions` (`203-213`) y autorización de ruta actual (`215-217`) sin reasociar ni reparar.

## C) Escritores legacy, descubrimiento y predicado sin full-scan
- **Escritores visibles**: `workspace::load` (`workspace.rs:192-196`) registra `project_id` para repos descubiertos mediante `register`, que conserva UUIDs válidos existentes y rechaza inválidos sin silenciarlos (`project_identity.rs:82-92`). `work::start` (`work.rs:126, 147-149`) exige `authorized_id_for_path` antes de tocar Git o abrir transacción e inserta `project_id` junto a `project` sin alterar roles, ramas ni `work_project_active`.
- **Predicado de autorización O(MAX_DEPTH)**: `is_discovered_project` (`workspace.rs:62-76`) evalúa `strip_prefix(root)`, `1..=MAX_DEPTH` componentes `Normal`, `skipped`, `is_main_repo` final y ausencia de repo/worktree intermedio sobre ancestros directos sin escanear hermanos.

## Hallazgos vigentes sustentados en el snapshot
1. **Divergencia de enlaces simbólicos entre `scan`/`project_path` e `is_discovered_project` (B/C — Severidad baja/borde)**:
   - **Rutas/líneas**: `workspace.rs:71` vs `workspace.rs:100` y `workspace.rs:228-231` (llamado desde `project_identity.rs:117-124`).
   - **Caso**: En `walk` (`workspace.rs:100`), `DirEntry::file_type()` no sigue symlinks (rechaza directorios enlazados), igual que `symlink_metadata` en `is_discovered_project` (`workspace.rs:71`). Sin embargo, si `root` mismo contiene un symlink en su ruta configurada en `settings("root")` (p. ej. `/var/folders/...` → `/private/var/folders/...` en macOS o symlink de carpeta raíz), `scan(Path::new(root))` usa `root` sin canonicalizar para construir `Found` (`workspace.rs:184, 194`), mientras `project_path` (`workspace.rs:228-230`) compara contra `paths::canonical(&root)`. Además, si `paths::inside` resuelve symlinks y devuelve una ruta canonicalizada `p`, `project_identity.rs:118` (`if backend != path`) depende de qué devuelva exactamente `project_path` tras ` workspace.rs:242` (truncado en el snapshot).
   - **Requerimiento de contexto exacto si se quiere cerrar al 100%**: `src-tauri/src/workspace.rs:105-172` y `240-270` (final de `walk`, writers de `projects` como `set_group`/`set_archived` y retorno de `project_path`), `src-tauri/src/db.rs:1-45` y `72-204`, y `src-tauri/src/lib.rs` (registro de comando e init de `host_id`).

## Veredicto sobre el corte visible
En todo el código incluido en `S6_FUENTES.md`, **no se observan violaciones confirmadas del contrato S6** en A (migración/integridad/no-rotación), B (`resolve` readonly y scope backend) ni C (`work::start`, `workspace::load` e `is_discovered_project` acotado).


## Reconciliación del coordinador

Revisado el contexto omitido de db/lib/workspace en las fuentes completas: versión2 y rollback/backup heredados C0, comando bajo main_webview_only y host validado al iniciar. El caso de alias descrito no es una violación confirmada del contrato: path discordante/canonical alias no se reasocia automáticamente y devuelve unavailable; no se afirma identidad física de Git ni traslado de historia. set_root canonicaliza en el flujo normal. Se conserva como límite de relocate/aliases, no defecto que habilite reparación silenciosa. Registro metadata y asociación work mantienen identidad existente; no se habilita multi-escritor ni nuevos worktrees.
