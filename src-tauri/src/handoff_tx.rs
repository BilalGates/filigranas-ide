//! Handoff transaccional verificable con máquina de estados y techo de permisos (AU-02, MD-02).
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

/// Orden estricto de techo de permisos (0 = más restrictivo). Nunca se eleva al cambiar motor.
fn ceiling_rank(mode: &str) -> Option<u8> {
    match mode {
        "read_only" => Some(0),
        "ask" => Some(1),
        "auto" => Some(2),
        "full" => Some(3),
        _ => None,
    }
}

/// Hereda el techo más restrictivo entre hilo, tarea, PM y proyecto (MD-02).
pub fn strictest_ceiling(modes: &[&str]) -> CmdResult<&'static str> {
    let mut best_rank: Option<u8> = None;
    for m in modes {
        let r = ceiling_rank(m).ok_or_else(|| format!("modo de permiso no válido: {m}"))?;
        best_rank = Some(best_rank.map_or(r, |cur| cur.min(r)));
    }
    Ok(match best_rank.unwrap_or(0) {
        0 => "read_only",
        1 => "ask",
        2 => "auto",
        _ => "full",
    })
}

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS handoff_transactions (
           id                 INTEGER PRIMARY KEY,
           project            TEXT NOT NULL,
           logical_thread     TEXT NOT NULL,
           from_provider      TEXT NOT NULL,
           to_provider        TEXT NOT NULL,
           checkout           TEXT NOT NULL,
           permission_ceiling TEXT NOT NULL CHECK(permission_ceiling IN ('read_only','ask','auto','full')),
           checkpoint_json    TEXT,
           origin_stopped     INTEGER NOT NULL DEFAULT 0,
           state              TEXT NOT NULL DEFAULT 'requested'
                              CHECK(state IN ('requested','stopping_origin','checkpoint_ready','target_ready','transferring','resumed','aborted')),
           created_at         INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at         INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS handoff_tx_project ON handoff_transactions(project, state, updated_at DESC);",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HandoffTx {
    pub id: i64,
    pub project: String,
    pub logical_thread: String,
    pub from_provider: String,
    pub to_provider: String,
    pub checkout: String,
    pub permission_ceiling: String,
    pub checkpoint_json: Option<String>,
    pub origin_stopped: bool,
    pub state: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StartHandoffInput {
    pub project: String,
    pub logical_thread: String,
    pub from_provider: String,
    pub to_provider: String,
    pub checkout: String,
    pub ceilings: Vec<String>,
}

fn read_tx(conn: &Connection, id: i64) -> CmdResult<HandoffTx> {
    conn.query_row(
        "SELECT id, project, logical_thread, from_provider, to_provider, checkout,
                permission_ceiling, checkpoint_json, origin_stopped, state, created_at, updated_at
         FROM handoff_transactions WHERE id = ?1",
        [id],
        |r| {
            Ok(HandoffTx {
                id: r.get(0)?,
                project: r.get(1)?,
                logical_thread: r.get(2)?,
                from_provider: r.get(3)?,
                to_provider: r.get(4)?,
                checkout: r.get(5)?,
                permission_ceiling: r.get(6)?,
                checkpoint_json: r.get(7)?,
                origin_stopped: r.get::<_, i64>(8)? != 0,
                state: r.get(9)?,
                created_at: r.get(10)?,
                updated_at: r.get(11)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "transacción de handoff no encontrada".into())
}

pub fn request_handoff(conn: &Connection, resolved_project: &str, input: StartHandoffInput) -> CmdResult<HandoffTx> {
    if crate::automation::is_global_paused(conn)? {
        return Err("automation_global_paused: no se puede iniciar un relevo con el kill-switch activo".into());
    }
    let thread = input.logical_thread.trim();
    let from = input.from_provider.trim();
    let to = input.to_provider.trim();
    let checkout = input.checkout.trim();
    if thread.is_empty() || from.is_empty() || to.is_empty() || checkout.is_empty() {
        return Err("hilo, proveedores y checkout son obligatorios".into());
    }
    let active_exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM handoff_transactions WHERE project = ?1 AND logical_thread = ?2 AND state NOT IN ('resumed','aborted'))",
            params![resolved_project, thread],
            |r| r.get(0),
        )
        .map_err(err)?;
    if active_exists {
        return Err("handoff_already_active: ya existe un relevo en curso para este hilo".into());
    }
    let mut all_ceilings: Vec<String> = input.ceilings;
    // Cruzar con el modo de permisos efectivo guardado en BD si existe (evita escalada desde el cliente).
    if let Ok(Some(saved_mode)) = conn
        .query_row(
            "SELECT mode FROM permission_modes WHERE project = ?1 AND session_id IS NULL LIMIT 1",
            [resolved_project],
            |r| r.get::<_, String>(0),
        )
        .optional()
    {
        let mapped = if saved_mode == "readonly" { "read_only".to_string() } else { saved_mode };
        all_ceilings.push(mapped);
    }
    let refs: Vec<&str> = all_ceilings.iter().map(String::as_str).collect();
    let ceiling = strictest_ceiling(&refs)?;
    conn.execute(
        "INSERT INTO handoff_transactions(project, logical_thread, from_provider, to_provider, checkout, permission_ceiling, state)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, 'requested')",
        params![resolved_project, thread, from, to, checkout, ceiling],
    )
    .map_err(err)?;
    read_tx(conn, conn.last_insert_rowid())
}

/// Avanza la máquina de estados del handoff validando cada transición y la parada del origen (AU-02).
pub fn advance_handoff(
    conn: &Connection,
    id: i64,
    next_state: &str,
    origin_stopped: Option<bool>,
    checkpoint_json: Option<&str>,
) -> CmdResult<HandoffTx> {
    let cur = read_tx(conn, id)?;
    if cur.state == "resumed" || cur.state == "aborted" {
        return Err("el handoff ya está en estado terminal".into());
    }
    let allowed = matches!(
        (cur.state.as_str(), next_state),
        ("requested", "stopping_origin" | "aborted")
            | ("stopping_origin", "checkpoint_ready" | "aborted")
            | ("checkpoint_ready", "target_ready" | "aborted")
            | ("target_ready", "transferring" | "aborted")
            | ("transferring", "resumed" | "aborted")
    );
    if !allowed {
        return Err(format!("transición de handoff no permitida: {} -> {next_state}", cur.state));
    }
    if next_state != "aborted" && crate::automation::is_global_paused(conn)? {
        return Err("automation_global_paused: kill-switch activo; relevo detenido".into());
    }
    // `origin_stopped` es monótono (una vez true no puede revertirse a false) y un checkpoint
    // ya guardado nunca puede borrarse con una cadena vacía.
    let stopped = cur.origin_stopped || origin_stopped.unwrap_or(false);
    let incoming_cp = checkpoint_json.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    let checkpoint = incoming_cp.or(cur.checkpoint_json);
    if matches!(next_state, "checkpoint_ready" | "target_ready" | "transferring" | "resumed") {
        if !stopped {
            return Err("handoff_origin_not_stopped: confirma que el origen dejó de escribir antes del checkpoint".into());
        }
        if checkpoint.as_deref().map(str::trim).unwrap_or("").is_empty() {
            return Err("handoff_checkpoint_required: se requiere checkpoint durable".into());
        }
    }
    conn.execute(
        "UPDATE handoff_transactions
         SET state = ?2, origin_stopped = ?3, checkpoint_json = ?4, updated_at = unixepoch()
         WHERE id = ?1",
        params![id, next_state, i64::from(stopped), checkpoint],
    )
    .map_err(err)?;
    read_tx(conn, id)
}

#[tauri::command]
pub fn handoff_tx_request(app: AppHandle, input: StartHandoffInput) -> CmdResult<HandoffTx> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &input.project)?;
    request_handoff(&conn, &project, input)
}

#[tauri::command]
pub fn handoff_tx_advance(
    app: AppHandle,
    id: i64,
    next_state: String,
    origin_stopped: Option<bool>,
    checkpoint_json: Option<String>,
) -> CmdResult<HandoffTx> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    advance_handoff(&conn, id, &next_state, origin_stopped, checkpoint_json.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handoff_enforces_strictest_ceiling_origin_stop_and_ordered_state_machine() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let tx = request_handoff(
            &conn,
            "/repo/a",
            StartHandoffInput {
                project: "/repo/a".into(),
                logical_thread: "thread-42".into(),
                from_provider: "claude".into(),
                to_provider: "codex".into(),
                checkout: "/repo/a".into(),
                ceilings: vec!["full".into(), "ask".into(), "auto".into()],
            },
        )
        .unwrap();
        assert_eq!(tx.permission_ceiling, "ask");
        assert_eq!(tx.state, "requested");

        // No puede saltar directamente a target_ready.
        assert!(advance_handoff(&conn, tx.id, "target_ready", Some(true), None).is_err());

        let tx = advance_handoff(&conn, tx.id, "stopping_origin", None, None).unwrap();
        assert_eq!(tx.state, "stopping_origin");

        // Sin origin_stopped=true rechaza checkpoint_ready.
        let err = advance_handoff(&conn, tx.id, "checkpoint_ready", Some(false), Some(r#"{"sha":"abc"}"#)).unwrap_err();
        assert!(err.starts_with("handoff_origin_not_stopped:"), "{err}");

        let tx = advance_handoff(&conn, tx.id, "checkpoint_ready", Some(true), Some(r#"{"sha":"abc"}"#)).unwrap();
        let tx = advance_handoff(&conn, tx.id, "target_ready", None, None).unwrap();
        let tx = advance_handoff(&conn, tx.id, "transferring", None, None).unwrap();
        let tx = advance_handoff(&conn, tx.id, "resumed", None, None).unwrap();
        assert_eq!(tx.state, "resumed");
        assert!(tx.origin_stopped);
        assert!(advance_handoff(&conn, tx.id, "aborted", None, None).is_err());
    }
}
