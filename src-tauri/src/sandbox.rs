//! Adaptador Docker Sandboxes (`sbx`, SB-01..03): detección real, aislamiento y bloqueo sin fallback.
use std::path::Path;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

/// Patrones prohibidos en la exportación/montaje al sandbox (SB-02..03).
const FORBIDDEN_MOUNT_SUBSTRINGS: [&str; 6] = [
    "docker.sock",
    "docker_engine",
    "ssh_auth_sock",
    ".ssh",
    "id_rsa",
    "id_ed25519",
];

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS sandbox_environments (
           runtime_id   TEXT PRIMARY KEY,
           host_id      TEXT NOT NULL,
           project      TEXT NOT NULL,
           workspace_id TEXT NOT NULL,
           backend      TEXT NOT NULL CHECK(backend IN ('sbx')),
           status       TEXT NOT NULL DEFAULT 'created'
                        CHECK(status IN ('created','running','stopped','removed','failed')),
           created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS sandbox_env_project ON sandbox_environments(project, status);",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SandboxDiagnostics {
    pub available: bool,
    pub backend: Option<&'static str>,
    pub version: Option<String>,
    pub docker_engine_detected: bool,
    /// Prohibición explícita de v1.3: Docker Engine ordinario nunca sustituye a `sbx`.
    pub fallback_forbidden: bool,
    pub reason: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SandboxEnvironment {
    pub runtime_id: String,
    pub host_id: String,
    pub project: String,
    pub workspace_id: String,
    pub backend: String,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CreateSandboxInput {
    pub project: String,
    pub workspace_id: String,
    pub mounts: Option<Vec<String>>,
}

/// Evalúa la disponibilidad de `sbx` a partir de las salidas observadas (sin fallback a Docker Engine).
pub fn evaluate_diagnostics(sbx_version: Option<String>, docker_present: bool) -> SandboxDiagnostics {
    match sbx_version.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
        Some(version) => SandboxDiagnostics {
            available: true,
            backend: Some("sbx"),
            version: Some(version),
            docker_engine_detected: docker_present,
            fallback_forbidden: true,
            reason: "sbx_detected".into(),
        },
        None => SandboxDiagnostics {
            available: false,
            backend: None,
            version: None,
            docker_engine_detected: docker_present,
            fallback_forbidden: true,
            reason: if docker_present {
                "sbx_missing_docker_engine_fallback_forbidden".into()
            } else {
                "sbx_missing".into()
            },
        },
    }
}

fn probe_command_version(program: &str) -> Option<String> {
    let out = crate::cli::command(program).arg("--version").output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() {
        let err_text = String::from_utf8_lossy(&out.stderr).trim().to_string();
        (!err_text.is_empty()).then_some(err_text)
    } else {
        Some(text)
    }
}

pub fn detect_host_sandbox() -> SandboxDiagnostics {
    let sbx = probe_command_version("sbx");
    let docker = probe_command_version("docker").is_some();
    evaluate_diagnostics(sbx, docker)
}

/// Valida que una ruta/montaje no filtre secretos, claves SSH ni el socket Docker del host (SB-02..03).
pub fn validate_sandbox_mount(raw_path: &str) -> CmdResult<()> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err("ruta de montaje vacía".into());
    }
    let lower = trimmed.to_ascii_lowercase();
    for forbidden in FORBIDDEN_MOUNT_SUBSTRINGS {
        if lower.contains(forbidden) {
            return Err(format!("sandbox_mount_forbidden: ruta prohibida ({forbidden})"));
        }
    }
    if let Some(name) = Path::new(trimmed).file_name().and_then(|n| n.to_str()) {
        let lname = name.to_ascii_lowercase();
        if lname == ".env" || lname.starts_with(".env.") || lname.ends_with(".pem") || lname.ends_with(".key") {
            return Err(format!("sandbox_secret_forbidden: archivo sensible bloqueado ({name})"));
        }
    }
    Ok(())
}

/// Registra un entorno de sandbox únicamente si el backend `sbx` está disponible y verificado (SB-01).
pub fn register_sandbox(
    conn: &Connection,
    diag: &SandboxDiagnostics,
    host_id: &str,
    project: &str,
    workspace_id: &str,
    mounts: &[String],
) -> CmdResult<SandboxEnvironment> {
    if !diag.available || diag.backend != Some("sbx") {
        return Err(format!(
            "sandbox_backend_unavailable: {} (prohibido fallback a Docker Engine ordinario)",
            diag.reason
        ));
    }
    let ws = workspace_id.trim();
    if ws.is_empty() || host_id.trim().is_empty() {
        return Err("hostId y workspaceId son obligatorios para registrar un sandbox".into());
    }
    for m in mounts {
        validate_sandbox_mount(m)?;
    }
    let runtime_id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO sandbox_environments(runtime_id, host_id, project, workspace_id, backend, status)
         VALUES(?1, ?2, ?3, ?4, 'sbx', 'created')",
        params![runtime_id, host_id, project, ws],
    )
    .map_err(err)?;
    conn.query_row(
        "SELECT runtime_id, host_id, project, workspace_id, backend, status, created_at, updated_at
         FROM sandbox_environments WHERE runtime_id = ?1",
        [&runtime_id],
        |r| {
            Ok(SandboxEnvironment {
                runtime_id: r.get(0)?,
                host_id: r.get(1)?,
                project: r.get(2)?,
                workspace_id: r.get(3)?,
                backend: r.get(4)?,
                status: r.get(5)?,
                created_at: r.get(6)?,
                updated_at: r.get(7)?,
            })
        },
    )
    .map_err(err)
}

pub fn list_sandboxes(conn: &Connection, project: Option<&str>) -> CmdResult<Vec<SandboxEnvironment>> {
    let mut stmt = conn
        .prepare(
            "SELECT runtime_id, host_id, project, workspace_id, backend, status, created_at, updated_at
             FROM sandbox_environments
             WHERE (?1 IS NULL OR project = ?1)
             ORDER BY updated_at DESC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map([project], |r| {
            Ok(SandboxEnvironment {
                runtime_id: r.get(0)?,
                host_id: r.get(1)?,
                project: r.get(2)?,
                workspace_id: r.get(3)?,
                backend: r.get(4)?,
                status: r.get(5)?,
                created_at: r.get(6)?,
                updated_at: r.get(7)?,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command]
pub async fn sandbox_diagnostics() -> CmdResult<SandboxDiagnostics> {
    tauri::async_runtime::spawn_blocking(detect_host_sandbox)
        .await
        .map_err(err)
}

#[tauri::command]
pub async fn sandbox_create(app: AppHandle, input: CreateSandboxInput) -> CmdResult<SandboxEnvironment> {
    tauri::async_runtime::spawn_blocking(move || {
        let diag = detect_host_sandbox();
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        let project = workspace::project_path(&conn, &input.project)?;
        let host_id = crate::db::get_setting(&conn, "runtime.host-id")
            .map_err(err)?
            .unwrap_or_else(|| "local-uninitialized".into());
        let mounts = input.mounts.unwrap_or_default();
        register_sandbox(&conn, &diag, &host_id, &project, &input.workspace_id, &mounts)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub fn sandbox_list(app: AppHandle, project: Option<String>) -> CmdResult<Vec<SandboxEnvironment>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = match project.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(p) => Some(workspace::project_path(&conn, p)?),
        None => None,
    };
    list_sandboxes(&conn, project.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_sbx_blocks_creation_even_when_ordinary_docker_engine_is_present() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let diag = evaluate_diagnostics(None, true);
        assert!(!diag.available);
        assert!(diag.docker_engine_detected);
        assert!(diag.fallback_forbidden);
        assert_eq!(diag.reason, "sbx_missing_docker_engine_fallback_forbidden");

        let err = register_sandbox(&conn, &diag, "host-1", "/repo/a", "ws-1", &[]).unwrap_err();
        assert!(err.starts_with("sandbox_backend_unavailable:"), "{err}");
        assert!(list_sandboxes(&conn, Some("/repo/a")).unwrap().is_empty());
    }

    #[test]
    fn valid_sbx_registers_environment_and_rejects_docker_socket_ssh_and_env_secrets() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let diag = evaluate_diagnostics(Some("sbx 0.9.1".into()), true);
        assert!(diag.available);
        assert_eq!(diag.backend, Some("sbx"));

        for bad in [
            "/var/run/docker.sock",
            "//./pipe/docker_engine",
            "/Users/me/.ssh/id_ed25519",
            "/repo/a/.env",
            "/repo/a/.env.local",
            "/repo/a/certs/prod.pem",
            "/repo/a/private.key",
        ] {
            assert!(
                register_sandbox(&conn, &diag, "host-1", "/repo/a", "ws-1", &[bad.into()]).is_err(),
                "debió rechazar {bad}"
            );
        }

        let env = register_sandbox(
            &conn,
            &diag,
            "host-1",
            "/repo/a",
            "ws-1",
            &["/repo/a/src".into()],
        )
        .unwrap();
        assert_eq!(env.backend, "sbx");
        assert_eq!(env.status, "created");
        assert_eq!(list_sandboxes(&conn, Some("/repo/a")).unwrap().len(), 1);
    }
}
