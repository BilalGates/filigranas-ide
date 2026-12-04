//! Contrato explícito de publicación de artefactos versionados en Studio (ST-01..03).
use std::fs;
use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::{err, paths, workspace, AppState, CmdResult};

const MAX_ARTIFACT_BYTES: usize = 10 * 1024 * 1024;
const ALLOWED_MIMES: [&str; 7] = [
    "text/html",
    "image/svg+xml",
    "text/markdown",
    "application/pdf",
    "image/png",
    "image/jpeg",
    "image/webp",
];

/// Política CSP estricta para preview aislado sin puente Tauri ni red externa por defecto (ST-02).
pub const ISOLATED_PREVIEW_CSP: &str =
    "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none';";
pub const ISOLATED_IFRAME_SANDBOX: &str = "";

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS studio_artifacts (
           id          INTEGER PRIMARY KEY,
           project     TEXT NOT NULL,
           logical_key TEXT NOT NULL,
           version     INTEGER NOT NULL CHECK(version > 0),
           title       TEXT NOT NULL,
           mime        TEXT NOT NULL,
           sha256      TEXT NOT NULL,
           bytes       INTEGER NOT NULL,
           blob_path   TEXT NOT NULL,
           work_id     INTEGER REFERENCES work_sessions(id) ON DELETE SET NULL,
           session_id  INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
           run_id      INTEGER REFERENCES task_runs(id) ON DELETE SET NULL,
           created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, logical_key, version)
         );
         CREATE INDEX IF NOT EXISTS studio_artifacts_project
           ON studio_artifacts(project, logical_key, version DESC);
         CREATE TABLE IF NOT EXISTS studio_artifact_comments (
           id          INTEGER PRIMARY KEY,
           artifact_id INTEGER NOT NULL REFERENCES studio_artifacts(id) ON DELETE CASCADE,
           region_json TEXT,
           body        TEXT NOT NULL,
           created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StudioArtifact {
    pub id: i64,
    pub project: String,
    pub logical_key: String,
    pub version: i64,
    pub title: String,
    pub mime: String,
    pub sha256: String,
    pub bytes: i64,
    pub work_id: Option<i64>,
    pub session_id: Option<i64>,
    pub run_id: Option<i64>,
    pub preview_csp: &'static str,
    pub iframe_sandbox: &'static str,
    pub created_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactComment {
    pub id: i64,
    pub artifact_id: i64,
    pub region_json: Option<String>,
    pub body: String,
    pub created_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PublishArtifactInput {
    pub project: String,
    pub logical_key: String,
    pub title: String,
    pub mime: String,
    pub content_utf8: String,
    pub work_id: Option<i64>,
    pub session_id: Option<i64>,
    pub run_id: Option<i64>,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn read_artifact(conn: &Connection, id: i64) -> CmdResult<StudioArtifact> {
    conn.query_row(
        "SELECT id, project, logical_key, version, title, mime, sha256, bytes,
                work_id, session_id, run_id, created_at
         FROM studio_artifacts WHERE id = ?1",
        [id],
        |r| {
            Ok(StudioArtifact {
                id: r.get(0)?,
                project: r.get(1)?,
                logical_key: r.get(2)?,
                version: r.get(3)?,
                title: r.get(4)?,
                mime: r.get(5)?,
                sha256: r.get(6)?,
                bytes: r.get(7)?,
                work_id: r.get(8)?,
                session_id: r.get(9)?,
                run_id: r.get(10)?,
                preview_csp: ISOLATED_PREVIEW_CSP,
                iframe_sandbox: ISOLATED_IFRAME_SANDBOX,
                created_at: r.get(11)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "artefacto no encontrado".into())
}

pub fn publish(
    conn: &mut Connection,
    data_root: &Path,
    resolved_project: &str,
    input: PublishArtifactInput,
) -> CmdResult<StudioArtifact> {
    let key = input.logical_key.trim();
    let title = input.title.trim();
    let mime = input.mime.trim();
    if key.is_empty() || key.len() > 128 || key.chars().any(char::is_control) {
        return Err("clave lógica de artefacto no válida".into());
    }
    if title.is_empty() || title.len() > 240 {
        return Err("título de artefacto obligatorio (máx. 240 caracteres)".into());
    }
    if !ALLOWED_MIMES.contains(&mime) {
        return Err("tipo MIME no admitido en Studio".into());
    }
    let bytes = input.content_utf8.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_ARTIFACT_BYTES {
        return Err("el artefacto está vacío o supera los 10 MiB".into());
    }

    let hash = sha256_hex(bytes);
    let dir = data_root.join("studio-artifacts");
    fs::create_dir_all(&dir).map_err(err)?;
    let blob_path = dir.join(&hash);
    if !blob_path.exists() {
        let tmp = dir.join(format!(".{hash}.{}.tmp", uuid::Uuid::new_v4()));
        fs::write(&tmp, bytes).map_err(err)?;
        if let Err(e) = fs::rename(&tmp, &blob_path) {
            let _ = fs::remove_file(&tmp);
            if !blob_path.exists() {
                return Err(err(e));
            }
        }
    }
    let blob_str = paths::to_string(&blob_path);

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
    let next_version: i64 = tx
        .query_row(
            "SELECT coalesce(max(version), 0) + 1 FROM studio_artifacts
             WHERE project = ?1 AND logical_key = ?2",
            params![resolved_project, key],
            |r| r.get(0),
        )
        .map_err(err)?;
    tx.execute(
        "INSERT INTO studio_artifacts(project, logical_key, version, title, mime, sha256, bytes, blob_path, work_id, session_id, run_id)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            resolved_project,
            key,
            next_version,
            title,
            mime,
            hash,
            bytes.len() as i64,
            blob_str,
            input.work_id,
            input.session_id,
            input.run_id
        ],
    )
    .map_err(err)?;
    let id = tx.last_insert_rowid();
    let artifact = read_artifact(&tx, id)?;
    tx.commit().map_err(err)?;
    Ok(artifact)
}

pub fn list(conn: &Connection, project: &str, logical_key: Option<&str>) -> CmdResult<Vec<StudioArtifact>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, project, logical_key, version, title, mime, sha256, bytes,
                    work_id, session_id, run_id, created_at
             FROM studio_artifacts
             WHERE project = ?1 AND (?2 IS NULL OR logical_key = ?2)
             ORDER BY logical_key ASC, version DESC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map(params![project, logical_key], |r| {
            Ok(StudioArtifact {
                id: r.get(0)?,
                project: r.get(1)?,
                logical_key: r.get(2)?,
                version: r.get(3)?,
                title: r.get(4)?,
                mime: r.get(5)?,
                sha256: r.get(6)?,
                bytes: r.get(7)?,
                work_id: r.get(8)?,
                session_id: r.get(9)?,
                run_id: r.get(10)?,
                preview_csp: ISOLATED_PREVIEW_CSP,
                iframe_sandbox: ISOLATED_IFRAME_SANDBOX,
                created_at: r.get(11)?,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

pub fn add_comment(
    conn: &Connection,
    artifact_id: i64,
    region_json: Option<&str>,
    body: &str,
) -> CmdResult<ArtifactComment> {
    let body = body.trim();
    if body.is_empty() || body.len() > 4000 {
        return Err("el comentario es obligatorio (máx. 4000 caracteres)".into());
    }
    let _ = read_artifact(conn, artifact_id)?;
    conn.execute(
        "INSERT INTO studio_artifact_comments(artifact_id, region_json, body) VALUES(?1, ?2, ?3)",
        params![artifact_id, region_json, body],
    )
    .map_err(err)?;
    let id = conn.last_insert_rowid();
    conn.query_row(
        "SELECT id, artifact_id, region_json, body, created_at FROM studio_artifact_comments WHERE id = ?1",
        [id],
        |r| {
            Ok(ArtifactComment {
                id: r.get(0)?,
                artifact_id: r.get(1)?,
                region_json: r.get(2)?,
                body: r.get(3)?,
                created_at: r.get(4)?,
            })
        },
    )
    .map_err(err)
}

pub fn list_comments(conn: &Connection, artifact_id: i64) -> CmdResult<Vec<ArtifactComment>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, artifact_id, region_json, body, created_at
             FROM studio_artifact_comments WHERE artifact_id = ?1 ORDER BY id ASC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map([artifact_id], |r| {
            Ok(ArtifactComment {
                id: r.get(0)?,
                artifact_id: r.get(1)?,
                region_json: r.get(2)?,
                body: r.get(3)?,
                created_at: r.get(4)?,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command]
pub fn studio_artifact_publish(app: AppHandle, input: PublishArtifactInput) -> CmdResult<StudioArtifact> {
    let state = app.state::<AppState>();
    let data_root = app.path().app_data_dir().map_err(err)?;
    let mut conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &input.project)?;
    publish(&mut conn, &data_root, &project, input)
}

#[tauri::command]
pub fn studio_artifact_list(app: AppHandle, project: String, logical_key: Option<String>) -> CmdResult<Vec<StudioArtifact>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &project)?;
    list(&conn, &project, logical_key.as_deref())
}

#[tauri::command]
pub fn studio_artifact_comment_add(
    app: AppHandle,
    artifact_id: i64,
    region_json: Option<String>,
    body: String,
) -> CmdResult<ArtifactComment> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    add_comment(&conn, artifact_id, region_json.as_deref(), &body)
}

#[tauri::command]
pub fn studio_artifact_comment_list(app: AppHandle, artifact_id: i64) -> CmdResult<Vec<ArtifactComment>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    list_comments(&conn, artifact_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn publishes_versioned_artifacts_with_sha256_isolation_policy_and_review_comments() {
        let dir = std::env::temp_dir().join(format!("filigranas-studio-art-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let mut conn = crate::db::open(Path::new(":memory:")).unwrap();

        let v1 = publish(
            &mut conn,
            &dir,
            "/repo/a",
            PublishArtifactInput {
                project: "/repo/a".into(),
                logical_key: "landing-mockup".into(),
                title: "Landing v1".into(),
                mime: "text/html".into(),
                content_utf8: "<h1>Hola v1</h1>".into(),
                work_id: None,
                session_id: None,
                run_id: None,
            },
        )
        .unwrap();
        assert_eq!(v1.version, 1);
        assert_eq!(v1.sha256.len(), 64);
        assert!(v1.preview_csp.contains("default-src 'none'"));
        assert_eq!(v1.iframe_sandbox, "");

        let v2 = publish(
            &mut conn,
            &dir,
            "/repo/a",
            PublishArtifactInput {
                project: "/repo/a".into(),
                logical_key: "landing-mockup".into(),
                title: "Landing v2".into(),
                mime: "text/html".into(),
                content_utf8: "<h1>Hola v2</h1>".into(),
                work_id: None,
                session_id: None,
                run_id: None,
            },
        )
        .unwrap();
        assert_eq!(v2.version, 2);
        assert_ne!(v1.sha256, v2.sha256);

        let versions = list(&conn, "/repo/a", Some("landing-mockup")).unwrap();
        assert_eq!(versions.iter().map(|a| a.version).collect::<Vec<_>>(), vec![2, 1]);

        let c = add_comment(&conn, v2.id, Some(r#"{"x":10,"y":20}"#), "Ajusta contraste del titular").unwrap();
        assert_eq!(c.artifact_id, v2.id);
        assert_eq!(list_comments(&conn, v2.id).unwrap().len(), 1);

        // Rechaza MIME no permitido.
        assert!(publish(
            &mut conn,
            &dir,
            "/repo/a",
            PublishArtifactInput {
                project: "/repo/a".into(),
                logical_key: "bad".into(),
                title: "Script".into(),
                mime: "application/javascript".into(),
                content_utf8: "alert(1)".into(),
                work_id: None,
                session_id: None,
                run_id: None,
            },
        )
        .is_err());

        drop(conn);
        let _ = fs::remove_dir_all(&dir);
    }
}
