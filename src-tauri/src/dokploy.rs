//! Integración Dokploy: vinculación por IDs estables, gate de producción y rollback seguro (DP-01..04).
use std::io::Write;
use std::process::Stdio;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS dokploy_links (
           id                   INTEGER PRIMARY KEY,
           project              TEXT NOT NULL,
           environment          TEXT NOT NULL CHECK(environment IN ('staging','production')),
           app_id               TEXT NOT NULL,
           endpoint_url         TEXT NOT NULL,
           auto_deploy_detected INTEGER NOT NULL DEFAULT 0,
           created_at           INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, environment)
         );
         CREATE TABLE IF NOT EXISTS dokploy_deployments (
           id                       INTEGER PRIMARY KEY,
           link_id                  INTEGER NOT NULL REFERENCES dokploy_links(id) ON DELETE CASCADE,
           revision_sha             TEXT NOT NULL,
           image_digest             TEXT,
           action                   TEXT NOT NULL CHECK(action IN ('deploy','rollback')),
           status                   TEXT NOT NULL DEFAULT 'planned'
                                    CHECK(status IN ('planned','running','verified','failed','uncertain')),
           production_gate_approved INTEGER NOT NULL DEFAULT 0,
           created_at               INTEGER NOT NULL DEFAULT (unixepoch())
         );",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DokployLink {
    pub id: i64,
    pub project: String,
    pub environment: String,
    pub app_id: String,
    pub endpoint_url: String,
    pub auto_deploy_detected: bool,
    pub created_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DokployDeployment {
    pub id: i64,
    pub link_id: i64,
    pub revision_sha: String,
    pub image_digest: Option<String>,
    pub action: String,
    pub status: String,
    pub production_gate_approved: bool,
    pub created_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LinkDokployInput {
    pub project: String,
    pub environment: String,
    pub app_id: String,
    pub endpoint_url: String,
    pub auto_deploy_detected: Option<bool>,
}

fn read_link(conn: &Connection, id: i64) -> CmdResult<DokployLink> {
    conn.query_row(
        "SELECT id, project, environment, app_id, endpoint_url, auto_deploy_detected, created_at
         FROM dokploy_links WHERE id = ?1",
        [id],
        |r| {
            Ok(DokployLink {
                id: r.get(0)?,
                project: r.get(1)?,
                environment: r.get(2)?,
                app_id: r.get(3)?,
                endpoint_url: r.get(4)?,
                auto_deploy_detected: r.get::<_, i64>(5)? != 0,
                created_at: r.get(6)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "vínculo Dokploy no encontrado".into())
}

pub fn save_link(conn: &Connection, resolved_project: &str, input: LinkDokployInput) -> CmdResult<DokployLink> {
    if !matches!(input.environment.as_str(), "staging" | "production") {
        return Err("entorno Dokploy no válido (usa staging o production)".into());
    }
    let app_id = input.app_id.trim();
    let url = input.endpoint_url.trim();
    if app_id.is_empty() || (!url.starts_with("https://") && !url.starts_with("http://")) {
        return Err("appId y endpointUrl http/https son obligatorios".into());
    }
    let auto_dep = i64::from(input.auto_deploy_detected.unwrap_or(false));
    conn.execute(
        "INSERT INTO dokploy_links(project, environment, app_id, endpoint_url, auto_deploy_detected)
         VALUES(?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(project, environment) DO UPDATE
           SET app_id = excluded.app_id, endpoint_url = excluded.endpoint_url, auto_deploy_detected = excluded.auto_deploy_detected",
        params![resolved_project, input.environment, app_id, url, auto_dep],
    )
    .map_err(err)?;
    let id: i64 = conn
        .query_row(
            "SELECT id FROM dokploy_links WHERE project = ?1 AND environment = ?2",
            params![resolved_project, input.environment],
            |r| r.get(0),
        )
        .map_err(err)?;
    read_link(conn, id)
}

/// Planifica un despliegue verificable exigiendo gate explícito para producción (DP-02).
pub fn plan_deploy(
    conn: &Connection,
    link_id: i64,
    revision_sha: &str,
    image_digest: Option<&str>,
    production_gate_approved: bool,
) -> CmdResult<DokployDeployment> {
    let link = read_link(conn, link_id)?;
    let sha = revision_sha.trim();
    if sha.len() < 7 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("revisionSha inválida para despliegue".into());
    }
    if link.environment == "production" && !production_gate_approved {
        return Err("dokploy_production_gate_required: producción exige aprobación explícita separada".into());
    }
    conn.execute(
        "INSERT INTO dokploy_deployments(link_id, revision_sha, image_digest, action, status, production_gate_approved)
         VALUES(?1, ?2, ?3, 'deploy', 'planned', ?4)",
        params![link_id, sha, image_digest, i64::from(production_gate_approved)],
    )
    .map_err(err)?;
    read_deployment(conn, conn.last_insert_rowid())
}

/// Planifica un rollback con autorización separada; nunca permite restaurar DB/volúmenes automáticamente (DP-04).
pub fn plan_rollback(
    conn: &Connection,
    link_id: i64,
    target_revision_sha: &str,
    rollback_authorized: bool,
    restore_db_or_volumes: bool,
) -> CmdResult<DokployDeployment> {
    let _ = read_link(conn, link_id)?;
    if restore_db_or_volumes {
        return Err("dokploy_db_restore_forbidden: nunca se restauran bases de datos o volúmenes automáticamente".into());
    }
    if !rollback_authorized {
        return Err("dokploy_rollback_auth_required: el rollback requiere autorización explícita separada".into());
    }
    let sha = target_revision_sha.trim();
    if sha.len() < 7 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("targetRevisionSha inválida para rollback".into());
    }
    conn.execute(
        "INSERT INTO dokploy_deployments(link_id, revision_sha, action, status, production_gate_approved)
         VALUES(?1, ?2, 'rollback', 'planned', 1)",
        params![link_id, sha],
    )
    .map_err(err)?;
    read_deployment(conn, conn.last_insert_rowid())
}

fn curl_escape(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"")
}

fn curl_post_json(url: &str, api_key: &str, body_json: &str) -> Result<(u16, String), String> {
    let mut child = crate::system_curl::command()
        .args(["-sS", "--max-time", "20", "-X", "POST", "-K", "-", "-w", "\n%{http_code}", url])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("dokploy_transport_error: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let cfg = format!(
            "header = \"x-api-key: {}\"\nheader = \"Content-Type: application/json\"\ndata-raw = \"{}\"\n",
            curl_escape(api_key),
            curl_escape(body_json)
        );
        stdin
            .write_all(cfg.as_bytes())
            .map_err(|e| format!("dokploy_transport_error: {e}"))?;
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("dokploy_transport_error: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("dokploy_transport_error: {stderr}"));
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let (body, code_str) = raw
        .rsplit_once('\n')
        .ok_or_else(|| "dokploy_transport_error: respuesta HTTP incompleta".to_string())?;
    let code: u16 = code_str
        .trim()
        .parse()
        .map_err(|_| "dokploy_transport_error: código HTTP inválido".to_string())?;
    Ok((code, body.to_string()))
}

fn curl_get_health(url: &str) -> Result<u16, String> {
    let out = crate::system_curl::command()
        .args(["-sS", "--max-time", "15", "-w", "\n%{http_code}", url])
        .output()
        .map_err(|e| format!("dokploy_health_transport_error: {e}"))?;
    if !out.status.success() {
        return Err("dokploy_health_transport_error".into());
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let (_, code_str) = raw
        .rsplit_once('\n')
        .ok_or_else(|| "dokploy_health_invalid_status".to_string())?;
    code_str
        .trim()
        .parse::<u16>()
        .map_err(|_| "dokploy_health_invalid_status".into())
}

fn curl_get_json_authed(url: &str, api_key: &str) -> Result<(u16, String), String> {
    let mut child = crate::system_curl::command()
        .args(["-sS", "--max-time", "20", "-X", "GET", "-K", "-", "-w", "\n%{http_code}", url])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("dokploy_transport_error: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let cfg = format!("header = \"x-api-key: {}\"\n", curl_escape(api_key));
        stdin
            .write_all(cfg.as_bytes())
            .map_err(|e| format!("dokploy_transport_error: {e}"))?;
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("dokploy_transport_error: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("dokploy_transport_error: {stderr}"));
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let (body, code_str) = raw
        .rsplit_once('\n')
        .ok_or_else(|| "dokploy_transport_error: respuesta HTTP incompleta".to_string())?;
    let code: u16 = code_str
        .trim()
        .parse()
        .map_err(|_| "dokploy_transport_error: código HTTP inválido".to_string())?;
    Ok((code, body.to_string()))
}

/// Dispara un despliegue o rollback planificado contra la API real de Dokploy (DP-02..04).
/// Una respuesta HTTP 2xx solo confirma aceptación (`running`); NUNCA marca `verified`
/// hasta comprobar la finalización efectiva, el estado del servicio y la correspondencia
/// exacta con el SHA/digest autorizado vía `verify_deployment_via_api`.
#[allow(dead_code)]
pub fn execute_deployment_via_api(
    conn: &Connection,
    deployment_id: i64,
    api_token: &str,
) -> CmdResult<DokployDeployment> {
    let token = api_token.trim();
    if token.is_empty() {
        return Err("dokploy_api_token_required".into());
    }
    let dep = read_deployment(conn, deployment_id)?;
    if dep.status != "planned" {
        return Err(format!("dokploy_invalid_state: esperado planned, actual {}", dep.status));
    }
    let link = read_link(conn, dep.link_id)?;
    if link.environment == "production" && !dep.production_gate_approved {
        return Err("dokploy_production_gate_required: producción exige aprobación explícita separada".into());
    }
    conn.execute(
        "UPDATE dokploy_deployments SET status = 'running' WHERE id = ?1",
        [deployment_id],
    )
    .map_err(err)?;

    let endpoint = format!(
        "{}/api/{}",
        link.endpoint_url.trim_end_matches('/'),
        if dep.action == "rollback" {
            "application.rollback"
        } else {
            "application.deploy"
        }
    );
    let payload = serde_json::json!({
        "applicationId": link.app_id,
        "revisionSha": dep.revision_sha,
        "imageDigest": dep.image_digest,
    })
    .to_string();

    match curl_post_json(&endpoint, token, &payload) {
        Ok((code, _body)) if (200..300).contains(&code) => {
            // Aceptado por Dokploy: permanece en `running` hasta verificación real de estado + SHA/digest.
            read_deployment(conn, deployment_id)
        }
        Ok((code, body)) => {
            let _ = conn.execute(
                "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1",
                [deployment_id],
            );
            Err(format!("dokploy_api_error (HTTP {code}): {}", body.trim()))
        }
        Err(e) => {
            let _ = conn.execute(
                "UPDATE dokploy_deployments SET status = 'uncertain' WHERE id = ?1",
                [deployment_id],
            );
            Err(e)
        }
    }
}

/// Verifica de forma efectiva un despliegue en curso (`running` o `uncertain`):
/// comprueba finalización del despliegue, estado sano del servicio, correspondencia
/// exacta con `revision_sha` (y `image_digest` si fue autorizado) y health check HTTP opcional.
#[allow(dead_code)]
pub fn verify_deployment_via_api(
    conn: &Connection,
    deployment_id: i64,
    api_token: &str,
    health_url: Option<&str>,
) -> CmdResult<DokployDeployment> {
    let token = api_token.trim();
    if token.is_empty() {
        return Err("dokploy_api_token_required".into());
    }
    let dep = read_deployment(conn, deployment_id)?;
    if !matches!(dep.status.as_str(), "running" | "uncertain") {
        return Err(format!(
            "dokploy_verify_invalid_state: esperado running/uncertain, actual {}",
            dep.status
        ));
    }
    let link = read_link(conn, dep.link_id)?;
    let status_url = format!(
        "{}/api/application.one?applicationId={}",
        link.endpoint_url.trim_end_matches('/'),
        link.app_id
    );
    let (code, body) = match curl_get_json_authed(&status_url, token) {
        Ok(res) => res,
        Err(e) => {
            let _ = conn.execute(
                "UPDATE dokploy_deployments SET status = 'uncertain' WHERE id = ?1",
                [deployment_id],
            );
            return Err(e);
        }
    };
    if !(200..300).contains(&code) {
        let _ = conn.execute(
            "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1",
            [deployment_id],
        );
        return Err(format!("dokploy_verify_http_error (HTTP {code}): {}", body.trim()));
    }
    let parsed: serde_json::Value = serde_json::from_str(&body)
        .map_err(|_| "dokploy_verify_invalid_json".to_string())?;
    let app_status = parsed
        .get("applicationStatus")
        .or_else(|| parsed.get("status"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(app_status.as_str(), "done" | "running" | "healthy") {
        return Err(format!("dokploy_verify_not_ready: estado actual '{app_status}'"));
    }
    let observed_sha = parsed
        .get("revisionSha")
        .or_else(|| parsed.get("commitSha"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if observed_sha != dep.revision_sha {
        let _ = conn.execute(
            "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1",
            [deployment_id],
        );
        return Err(format!(
            "dokploy_revision_mismatch: esperado {}, observado '{}'",
            dep.revision_sha, observed_sha
        ));
    }
    if let Some(expected_digest) = dep.image_digest.as_deref() {
        let observed_digest = parsed
            .get("imageDigest")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if observed_digest != expected_digest {
            let _ = conn.execute(
                "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1",
                [deployment_id],
            );
            return Err(format!(
                "dokploy_digest_mismatch: esperado {expected_digest}, observado '{observed_digest}'"
            ));
        }
    }
    if let Some(hurl) = health_url {
        match curl_get_health(hurl) {
            Ok(hcode) if (200..300).contains(&hcode) => {}
            Ok(hcode) => {
                let _ = conn.execute(
                    "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1",
                    [deployment_id],
                );
                return Err(format!("dokploy_health_failed: HTTP {hcode}"));
            }
            Err(e) => {
                let _ = conn.execute(
                    "UPDATE dokploy_deployments SET status = 'uncertain' WHERE id = ?1",
                    [deployment_id],
                );
                return Err(e);
            }
        }
    }
    conn.execute(
        "UPDATE dokploy_deployments SET status = 'verified' WHERE id = ?1",
        [deployment_id],
    )
    .map_err(err)?;
    read_deployment(conn, deployment_id)
}

fn read_deployment(conn: &Connection, id: i64) -> CmdResult<DokployDeployment> {
    conn.query_row(
        "SELECT id, link_id, revision_sha, image_digest, action, status, production_gate_approved, created_at
         FROM dokploy_deployments WHERE id = ?1",
        [id],
        |r| {
            Ok(DokployDeployment {
                id: r.get(0)?,
                link_id: r.get(1)?,
                revision_sha: r.get(2)?,
                image_digest: r.get(3)?,
                action: r.get(4)?,
                status: r.get(5)?,
                production_gate_approved: r.get::<_, i64>(6)? != 0,
                created_at: r.get(7)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "despliegue Dokploy no encontrado".into())
}

#[tauri::command]
pub fn dokploy_link_save(app: AppHandle, input: LinkDokployInput) -> CmdResult<DokployLink> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &input.project)?;
    save_link(&conn, &project, input)
}

#[tauri::command]
pub fn dokploy_deploy_plan(
    app: AppHandle,
    link_id: i64,
    revision_sha: String,
    image_digest: Option<String>,
    production_gate_approved: bool,
) -> CmdResult<DokployDeployment> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    plan_deploy(&conn, link_id, &revision_sha, image_digest.as_deref(), production_gate_approved)
}

#[tauri::command]
pub fn dokploy_rollback_plan(
    app: AppHandle,
    link_id: i64,
    target_revision_sha: String,
    rollback_authorized: bool,
    restore_db_or_volumes: bool,
) -> CmdResult<DokployDeployment> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    plan_rollback(&conn, link_id, &target_revision_sha, rollback_authorized, restore_db_or_volumes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_production_gate_and_forbids_automatic_db_restore_on_rollback() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let prod = save_link(
            &conn,
            "/repo/a",
            LinkDokployInput {
                project: "/repo/a".into(),
                environment: "production".into(),
                app_id: "app-prod-1".into(),
                endpoint_url: "https://panel.example.com".into(),
                auto_deploy_detected: Some(true),
            },
        )
        .unwrap();
        assert!(prod.auto_deploy_detected);

        // Producción sin gate aprobado debe rechazarse.
        assert!(plan_deploy(&conn, prod.id, "abcdef1", None, false)
            .unwrap_err()
            .starts_with("dokploy_production_gate_required:"));

        let dep = plan_deploy(&conn, prod.id, "abcdef1", Some("sha256:1234"), true).unwrap();
        assert_eq!(dep.action, "deploy");
        assert!(dep.production_gate_approved);

        // Rollback sin autorización o con restauración de DB debe rechazarse.
        assert!(plan_rollback(&conn, prod.id, "1234567", false, false)
            .unwrap_err()
            .starts_with("dokploy_rollback_auth_required:"));
        assert!(plan_rollback(&conn, prod.id, "1234567", true, true)
            .unwrap_err()
            .starts_with("dokploy_db_restore_forbidden:"));

        let rb = plan_rollback(&conn, prod.id, "1234567", true, false).unwrap();
        assert_eq!(rb.action, "rollback");
    }

    #[test]
    fn real_http_deploy_stays_running_until_status_and_sha_verified() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let responses = [
                // 0: POST deploy accepted -> must stay `running`, NOT `verified`
                ("HTTP/1.1 200 OK", r#"{"ok":true}"#),
                // 1: GET verify with wrong SHA -> must fail (`dokploy_revision_mismatch`)
                ("HTTP/1.1 200 OK", r#"{"applicationStatus":"done","revisionSha":"0000000"}"#),
                // 2: POST deploy #2 accepted
                ("HTTP/1.1 200 OK", r#"{"ok":true}"#),
                // 3: GET verify with matching SHA + digest + done -> `verified`
                ("HTTP/1.1 200 OK", r#"{"applicationStatus":"done","revisionSha":"abcdef2","imageDigest":"sha256:aaa"}"#),
                // 4: POST deploy #3 -> 500 -> `failed`
                ("HTTP/1.1 500 Internal Server Error", r#"{"error":"boom"}"#),
                // 5: POST deploy #4 -> DROP -> `uncertain`
                ("DROP", ""),
            ];
            for (idx, (status_line, body)) in responses.into_iter().enumerate() {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                if idx == 0 {
                    assert!(req.contains("x-api-key: dk-secret-1"), "{req}");
                    assert!(req.contains("app-stg-1"), "{req}");
                }
                if status_line == "DROP" {
                    drop(stream);
                    continue;
                }
                let resp = format!(
                    "{status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });

        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let stg = save_link(
            &conn,
            "/repo/a",
            LinkDokployInput {
                project: "/repo/a".into(),
                environment: "staging".into(),
                app_id: "app-stg-1".into(),
                endpoint_url: format!("http://{addr}"),
                auto_deploy_detected: Some(false),
            },
        )
        .unwrap();

        // 200 OK on deploy only moves to `running` (never `verified`).
        let d1 = plan_deploy(&conn, stg.id, "abcdef1", None, false).unwrap();
        let accepted = execute_deployment_via_api(&conn, d1.id, "dk-secret-1").unwrap();
        assert_eq!(accepted.status, "running");
        // Mismatched SHA on verify fails.
        assert!(verify_deployment_via_api(&conn, d1.id, "dk-secret-1", None)
            .unwrap_err()
            .starts_with("dokploy_revision_mismatch:"));
        assert_eq!(read_deployment(&conn, d1.id).unwrap().status, "failed");

        // Matching SHA + digest + done transitions to `verified`.
        let d2 = plan_deploy(&conn, stg.id, "abcdef2", Some("sha256:aaa"), false).unwrap();
        assert_eq!(execute_deployment_via_api(&conn, d2.id, "dk-secret-1").unwrap().status, "running");
        let verified = verify_deployment_via_api(&conn, d2.id, "dk-secret-1", None).unwrap();
        assert_eq!(verified.status, "verified");

        let d3 = plan_deploy(&conn, stg.id, "abcdef3", None, false).unwrap();
        assert!(execute_deployment_via_api(&conn, d3.id, "dk-secret-1").is_err());
        assert_eq!(read_deployment(&conn, d3.id).unwrap().status, "failed");

        let d4 = plan_deploy(&conn, stg.id, "abcdef4", None, false).unwrap();
        assert!(execute_deployment_via_api(&conn, d4.id, "dk-secret-1").is_err());
        assert_eq!(read_deployment(&conn, d4.id).unwrap().status, "uncertain");

        server.join().unwrap();
    }
}
