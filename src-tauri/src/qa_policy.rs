//! Contrato de sesiones Browser QA, lease/cesión al usuario y política anti-SSRF (QA-02, QA-06).
use std::net::IpAddr;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Url};

use crate::{err, workspace, AppState, CmdResult};

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS qa_sessions (
           id            INTEGER PRIMARY KEY,
           project       TEXT NOT NULL,
           workspace_id  TEXT NOT NULL,
           page_key      TEXT NOT NULL,
           lease_holder  TEXT NOT NULL DEFAULT 'none' CHECK(lease_holder IN ('none','agent','user')),
           status        TEXT NOT NULL DEFAULT 'idle'
                         CHECK(status IN ('idle','running','paused','user_control','stopped')),
           allowlist     TEXT NOT NULL DEFAULT '[]',
           updated_at    INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, workspace_id, page_key)
         );",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QaSession {
    pub id: i64,
    pub project: String,
    pub workspace_id: String,
    pub page_key: String,
    pub lease_holder: String,
    pub status: String,
    pub allowlist: Vec<String>,
    pub updated_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct QaActionCheck {
    pub session_id: i64,
    pub url: String,
    pub mutating: bool,
    pub mutating_authorized: bool,
    pub touches_auth_or_captcha: bool,
}

fn normalize_origin(raw: &str) -> CmdResult<String> {
    let url = Url::parse(raw.trim()).map_err(|_| "URL de origen no válida")?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("solo se permiten orígenes http o https".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("no se permiten credenciales embebidas en la URL".into());
    }
    let host = url.host_str().ok_or("URL sin host")?;
    check_host_not_metadata_or_ssrf(host)?;
    Ok(url.origin().ascii_serialization())
}

fn check_host_not_metadata_or_ssrf(host: &str) -> CmdResult<()> {
    let lower = host.trim_matches(['[', ']']).to_ascii_lowercase();
    if lower == "metadata.google.internal" || lower == "metadata.goog" || lower == "instance-data" {
        return Err("qa_ssrf_blocked: destino de metadatos cloud bloqueado".into());
    }
    if let Ok(ip) = lower.parse::<IpAddr>() {
        match ip {
            IpAddr::V4(v4) => {
                let oct = v4.octets();
                // 169.254.0.0/16 (link-local / cloud metadata) y 0.0.0.0/8.
                if (oct[0] == 169 && oct[1] == 254) || oct[0] == 0 {
                    return Err("qa_ssrf_blocked: dirección IP link-local o reservada bloqueada".into());
                }
            }
            IpAddr::V6(v6) => {
                let seg = v6.segments();
                // fe80::/10 (link-local), fc00::/7 (ULA), :: (unspecified).
                if (seg[0] & 0xffc0) == 0xfe80 || (seg[0] & 0xfe00) == 0xfc00 || v6.is_unspecified() {
                    return Err("qa_ssrf_blocked: dirección IPv6 link-local o reservada bloqueada".into());
                }
            }
        }
    }
    Ok(())
}

/// Valida que una URL cumpla allowlist explícita, esquema seguro y protección anti-SSRF (QA-06).
pub fn validate_target_url(raw_url: &str, allowlist: &[String]) -> CmdResult<String> {
    let origin = normalize_origin(raw_url)?;
    if allowlist.is_empty() {
        return Err("qa_allowlist_empty: define al menos un origen permitido antes de navegar".into());
    }
    if !allowlist.iter().any(|allowed| allowed == &origin) {
        return Err(format!("qa_origin_denied: origen fuera de allowlist ({origin})"));
    }
    Ok(origin)
}

fn read_session(conn: &Connection, id: i64) -> CmdResult<QaSession> {
    conn.query_row(
        "SELECT id, project, workspace_id, page_key, lease_holder, status, allowlist, updated_at
         FROM qa_sessions WHERE id = ?1",
        [id],
        |r| {
            let raw_allow: String = r.get(6)?;
            let allowlist = serde_json::from_str(&raw_allow).unwrap_or_default();
            Ok(QaSession {
                id: r.get(0)?,
                project: r.get(1)?,
                workspace_id: r.get(2)?,
                page_key: r.get(3)?,
                lease_holder: r.get(4)?,
                status: r.get(5)?,
                allowlist,
                updated_at: r.get(7)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "sesión QA no encontrada".into())
}

pub fn open_session(
    conn: &Connection,
    project: &str,
    workspace_id: &str,
    page_key: &str,
    origins: &[String],
) -> CmdResult<QaSession> {
    let ws = workspace_id.trim();
    let page = page_key.trim();
    if ws.is_empty() || page.is_empty() {
        return Err("workspaceId y pageKey son obligatorios".into());
    }
    let mut normalized = Vec::with_capacity(origins.len());
    for o in origins {
        let norm = normalize_origin(o)?;
        if !normalized.contains(&norm) {
            normalized.push(norm);
        }
    }
    let json_allow = serde_json::to_string(&normalized).map_err(err)?;
    conn.execute(
        "INSERT INTO qa_sessions(project, workspace_id, page_key, lease_holder, status, allowlist)
         VALUES(?1, ?2, ?3, 'agent', 'running', ?4)
         ON CONFLICT(project, workspace_id, page_key) DO UPDATE
           SET allowlist = excluded.allowlist, updated_at = unixepoch()",
        params![project, ws, page, json_allow],
    )
    .map_err(err)?;
    let id: i64 = conn
        .query_row(
            "SELECT id FROM qa_sessions WHERE project = ?1 AND workspace_id = ?2 AND page_key = ?3",
            params![project, ws, page],
            |r| r.get(0),
        )
        .map_err(err)?;
    read_session(conn, id)
}

/// Cambia el control/estado del lease de página (`take_control` | `pause` | `resume` | `stop`).
pub fn control_session(conn: &Connection, id: i64, action: &str) -> CmdResult<QaSession> {
    let (holder, status) = match action {
        "take_control" => ("user", "user_control"),
        "pause" => ("agent", "paused"),
        "resume" => ("agent", "running"),
        "stop" => ("none", "stopped"),
        _ => return Err("acción de control QA no válida".into()),
    };
    let updated = conn
        .execute(
            "UPDATE qa_sessions SET lease_holder = ?2, status = ?3, updated_at = unixepoch() WHERE id = ?1",
            params![id, holder, status],
        )
        .map_err(err)?;
    if updated != 1 {
        return Err("sesión QA no encontrada".into());
    }
    read_session(conn, id)
}

/// Comprueba si el agente tiene permiso real para ejecutar una acción en la página (QA-02, QA-06).
pub fn authorize_agent_action(conn: &Connection, check: &QaActionCheck) -> CmdResult<String> {
    let session = read_session(conn, check.session_id)?;
    if session.lease_holder != "agent" || session.status != "running" {
        return Err(format!(
            "qa_lease_denied: el agente no tiene control activo (holder={}, status={})",
            session.lease_holder, session.status
        ));
    }
    if check.touches_auth_or_captcha {
        return Err("qa_auth_gate_blocked: prohibido evadir login, MFA o CAPTCHA; cede control al usuario".into());
    }
    if check.mutating && !check.mutating_authorized {
        return Err("qa_mutation_denied: acción mutante no autorizada".into());
    }
    validate_target_url(&check.url, &session.allowlist)
}

#[tauri::command]
pub fn qa_session_open(
    app: AppHandle,
    project: String,
    workspace_id: String,
    page_key: String,
    allowlist: Vec<String>,
) -> CmdResult<QaSession> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &project)?;
    open_session(&conn, &project, &workspace_id, &page_key, &allowlist)
}

#[tauri::command]
pub fn qa_session_control(app: AppHandle, id: i64, action: String) -> CmdResult<QaSession> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    control_session(&conn, id, &action)
}

#[tauri::command]
pub fn qa_authorize_action(app: AppHandle, check: QaActionCheck) -> CmdResult<String> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    authorize_agent_action(&conn, &check)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_take_control_immediately_blocks_agent_actions_until_resumed() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let s = open_session(
            &conn,
            "/repo/a",
            "ws-1",
            "preview-main",
            &["http://127.0.0.1:1473".into()],
        )
        .unwrap();
        assert_eq!(s.lease_holder, "agent");
        assert_eq!(s.status, "running");

        let ok = authorize_agent_action(
            &conn,
            &QaActionCheck {
                session_id: s.id,
                url: "http://127.0.0.1:1473/dashboard".into(),
                mutating: false,
                mutating_authorized: false,
                touches_auth_or_captcha: false,
            },
        )
        .unwrap();
        assert_eq!(ok, "http://127.0.0.1:1473");

        // El usuario toma el control: el agente queda bloqueado al instante.
        let taken = control_session(&conn, s.id, "take_control").unwrap();
        assert_eq!(taken.lease_holder, "user");
        assert_eq!(taken.status, "user_control");
        let denied = authorize_agent_action(
            &conn,
            &QaActionCheck {
                session_id: s.id,
                url: "http://127.0.0.1:1473/dashboard".into(),
                mutating: false,
                mutating_authorized: false,
                touches_auth_or_captcha: false,
            },
        )
        .unwrap_err();
        assert!(denied.starts_with("qa_lease_denied:"), "{denied}");
    }

    #[test]
    fn blocks_ssrf_metadata_foreign_origins_unapproved_mutations_and_captcha_bypass() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        assert!(open_session(
            &conn,
            "/repo/a",
            "ws-1",
            "bad-meta",
            &["http://169.254.169.254/latest/meta-data".into()],
        )
        .is_err());

        let s = open_session(
            &conn,
            "/repo/a",
            "ws-1",
            "preview-sec",
            &["http://127.0.0.1:3000".into()],
        )
        .unwrap();

        for bad_url in [
            "http://169.254.169.254/latest",
            "http://metadata.google.internal/",
            "file:///etc/passwd",
            "https://evil.example.com/",
        ] {
            assert!(authorize_agent_action(
                &conn,
                &QaActionCheck {
                    session_id: s.id,
                    url: bad_url.into(),
                    mutating: false,
                    mutating_authorized: false,
                    touches_auth_or_captcha: false,
                },
            )
            .is_err());
        }

        let mut_err = authorize_agent_action(
            &conn,
            &QaActionCheck {
                session_id: s.id,
                url: "http://127.0.0.1:3000/delete".into(),
                mutating: true,
                mutating_authorized: false,
                touches_auth_or_captcha: false,
            },
        )
        .unwrap_err();
        assert!(mut_err.starts_with("qa_mutation_denied:"), "{mut_err}");

        let captcha_err = authorize_agent_action(
            &conn,
            &QaActionCheck {
                session_id: s.id,
                url: "http://127.0.0.1:3000/login".into(),
                mutating: false,
                mutating_authorized: false,
                touches_auth_or_captcha: true,
            },
        )
        .unwrap_err();
        assert!(captcha_err.starts_with("qa_auth_gate_blocked:"), "{captcha_err}");
    }
}
