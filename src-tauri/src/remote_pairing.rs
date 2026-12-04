//! Filigranas Remote: invitaciones de un solo uso (5 min), dispositivos revocables y leases (RM-02..03).
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::{db, err, AppState, CmdResult};

/// Vigencia máxima de una invitación de emparejamiento (5 minutos, RM-02).
pub const INVITE_TTL_SECS: i64 = 300;

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS remote_invites (
           id               INTEGER PRIMARY KEY,
           code_hash        TEXT NOT NULL UNIQUE,
           host_id          TEXT NOT NULL,
           host_fingerprint TEXT NOT NULL,
           created_at       INTEGER NOT NULL,
           expires_at       INTEGER NOT NULL,
           consumed_at      INTEGER
         );
         CREATE TABLE IF NOT EXISTS remote_devices (
           id           INTEGER PRIMARY KEY,
           device_name  TEXT NOT NULL,
           token_hash   TEXT NOT NULL UNIQUE,
           host_id      TEXT NOT NULL,
           created_at   INTEGER NOT NULL,
           last_seen_at INTEGER NOT NULL,
           revoked_at   INTEGER
         );
         CREATE TABLE IF NOT EXISTS remote_leases (
           host_id      TEXT NOT NULL,
           resource_key TEXT NOT NULL,
           device_id    INTEGER NOT NULL REFERENCES remote_devices(id),
           generation   INTEGER NOT NULL DEFAULT 1,
           acquired_at  INTEGER NOT NULL,
           PRIMARY KEY(host_id, resource_key)
         );
         CREATE TABLE IF NOT EXISTS remote_device_projects (
           device_id  INTEGER NOT NULL REFERENCES remote_devices(id),
           project    TEXT NOT NULL,
           role       TEXT NOT NULL DEFAULT 'control',
           granted_at INTEGER NOT NULL,
           PRIMARY KEY(device_id, project)
         );
         CREATE TABLE IF NOT EXISTS remote_events (
           id           INTEGER PRIMARY KEY AUTOINCREMENT,
           project      TEXT NOT NULL,
           kind         TEXT NOT NULL,
           payload_json TEXT NOT NULL,
           created_at   INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS remote_events_project_id
           ON remote_events(project, id);
         CREATE TABLE IF NOT EXISTS remote_command_queue (
           id           INTEGER PRIMARY KEY AUTOINCREMENT,
           device_id    INTEGER NOT NULL REFERENCES remote_devices(id),
           project      TEXT NOT NULL,
           target_kind  TEXT NOT NULL,
           target_id    TEXT NOT NULL,
           action       TEXT NOT NULL,
           payload_json TEXT NOT NULL,
           status       TEXT NOT NULL DEFAULT 'queued',
           created_at   INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS remote_used_nonces (
           nonce_hash TEXT PRIMARY KEY,
           expires_at INTEGER NOT NULL
         );",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInvite {
    pub id: i64,
    pub code: String,
    pub host_id: String,
    pub host_fingerprint: String,
    pub expires_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteDevice {
    pub id: i64,
    pub device_name: String,
    pub host_id: String,
    pub created_at: i64,
    pub last_seen_at: i64,
    pub revoked: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PairedDeviceReceipt {
    pub device: RemoteDevice,
    /// Credencial revocable de dispositivo; nunca incluye tokens de proveedores.
    pub device_token: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteLease {
    pub host_id: String,
    pub resource_key: String,
    pub device_id: i64,
    pub generation: i64,
}

fn sha256_hex(input: &str) -> String {
    let digest = Sha256::digest(input.as_bytes());
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

/// RFC 2104 HMAC-SHA256 en hexadecimal para firmar peticiones remotas sin dependencias externas.
pub fn hmac_sha256_hex(key: &[u8], message: &[u8]) -> String {
    const BLOCK_SIZE: usize = 64;
    let mut key_block = [0u8; BLOCK_SIZE];
    if key.len() > BLOCK_SIZE {
        let digest = Sha256::digest(key);
        key_block[..32].copy_from_slice(&digest);
    } else {
        key_block[..key.len()].copy_from_slice(key);
    }
    let mut ipad = [0x36u8; BLOCK_SIZE];
    let mut opad = [0x5cu8; BLOCK_SIZE];
    for i in 0..BLOCK_SIZE {
        ipad[i] ^= key_block[i];
        opad[i] ^= key_block[i];
    }
    let mut inner = Sha256::new();
    inner.update(ipad);
    inner.update(message);
    let inner_hash = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_hash);
    let digest = outer.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Ventana máxima anti-replay para firmas HMAC de peticiones remotas (5 minutos).
pub const SIGNATURE_WINDOW_SECS: i64 = 300;

/// Autoriza explícitamente un dispositivo remoto para operar sobre un proyecto concreto (RM-03).
pub fn grant_device_project(
    conn: &Connection,
    device_id: i64,
    project: &str,
    role: &str,
    now: i64,
) -> CmdResult<()> {
    let project = project.trim();
    if project.is_empty() {
        return Err("proyecto obligatorio para autorización remota".into());
    }
    let role = match role.trim() {
        "read" | "control" => role.trim(),
        _ => return Err("rol remoto inválido (use read o control)".into()),
    };
    conn.execute(
        "INSERT INTO remote_device_projects(device_id, project, role, granted_at)
         VALUES(?1, ?2, ?3, ?4)
         ON CONFLICT(device_id, project) DO UPDATE SET role = excluded.role, granted_at = excluded.granted_at",
        params![device_id, project, role, now],
    )
    .map_err(err)?;
    Ok(())
}

pub fn revoke_device_project(conn: &Connection, device_id: i64, project: &str) -> CmdResult<()> {
    conn.execute(
        "DELETE FROM remote_device_projects WHERE device_id = ?1 AND project = ?2",
        params![device_id, project.trim()],
    )
    .map_err(err)?;
    Ok(())
}

pub fn list_device_projects(conn: &Connection, device_id: i64) -> CmdResult<Vec<String>> {
    let mut stmt = conn
        .prepare("SELECT project FROM remote_device_projects WHERE device_id = ?1 ORDER BY project ASC")
        .map_err(err)?;
    let rows = stmt
        .query_map([device_id], |r| r.get::<_, String>(0))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

pub fn device_project_role(conn: &Connection, device_id: i64, project: &str) -> CmdResult<Option<String>> {
    conn.query_row(
        "SELECT role FROM remote_device_projects WHERE device_id = ?1 AND project = ?2",
        params![device_id, project.trim()],
        |r| r.get(0),
    )
    .optional()
    .map_err(err)
}

/// Publica un evento persistente para streaming SSE/reconciliación con cursor (RM-04).
pub fn publish_remote_event(
    conn: &Connection,
    project: &str,
    kind: &str,
    payload_json: &str,
    now: i64,
) -> CmdResult<i64> {
    conn.execute(
        "INSERT INTO remote_events(project, kind, payload_json, created_at)
         VALUES(?1, ?2, ?3, ?4)",
        params![project.trim(), kind.trim(), payload_json, now],
    )
    .map_err(err)?;
    Ok(conn.last_insert_rowid())
}

/// Encola un comando remoto auditado (agente, terminal o sesión) verificando proyecto y lease (RM-04).
#[allow(clippy::too_many_arguments)]
pub fn enqueue_remote_command(
    conn: &Connection,
    device_id: i64,
    host_id: &str,
    project: &str,
    target_kind: &str,
    target_id: &str,
    action: &str,
    payload_json: &str,
    resource_key: Option<&str>,
    now: i64,
) -> CmdResult<i64> {
    let role = device_project_role(conn, device_id, project)?;
    if role.as_deref() != Some("control") {
        return Err("remote_project_forbidden: el dispositivo no tiene permiso de control sobre este proyecto".into());
    }
    if !matches!(target_kind, "agent" | "terminal" | "session") {
        return Err("remote_target_invalid: targetKind debe ser agent, terminal o session".into());
    }
    if target_id.trim().is_empty() || action.trim().is_empty() {
        return Err("remote_command_invalid: targetId y action son obligatorios".into());
    }
    // Derivar siempre un resource_key determinista en el servidor si el cliente no envía uno,
    // evitando que omitir resourceKey burle el fencing de remote_leases.
    let derived_key = format!("remote:{}:{}:{}", project.trim(), target_kind, target_id.trim());
    let effective_key = resource_key
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&derived_key);
    let lease_owner: Option<i64> = conn
        .query_row(
            "SELECT device_id FROM remote_leases WHERE host_id = ?1 AND resource_key = ?2",
            params![host_id, effective_key],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    if let Some(owner) = lease_owner {
        if owner != device_id {
            return Err("remote_lease_busy: otro dispositivo posee el lease de escritor".into());
        }
    }
    conn.execute(
        "INSERT INTO remote_command_queue(device_id, project, target_kind, target_id, action, payload_json, status, created_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, 'queued', ?7)",
        params![device_id, project.trim(), target_kind, target_id.trim(), action.trim(), payload_json, now],
    )
    .map_err(err)?;
    let cmd_id = conn.last_insert_rowid();
    let ev_payload = serde_json::json!({
        "commandId": cmd_id,
        "deviceId": device_id,
        "targetKind": target_kind,
        "targetId": target_id.trim(),
        "action": action.trim(),
    })
    .to_string();
    let _ = publish_remote_event(conn, project, "remote.command.queued", &ev_payload, now);
    Ok(cmd_id)
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

pub fn create_invite(conn: &Connection, host_id: &str, now: i64) -> CmdResult<RemoteInvite> {
    if !db::valid_identity_uuid(host_id) {
        return Err("hostId inválido para emparejamiento remoto".into());
    }
    let code = format!("flg-{}", uuid::Uuid::new_v4());
    let code_hash = sha256_hex(&code);
    let host_fingerprint = sha256_hex(&format!("filigranas-host:{host_id}"));
    let expires_at = now + INVITE_TTL_SECS;
    conn.execute(
        "INSERT INTO remote_invites(code_hash, host_id, host_fingerprint, created_at, expires_at)
         VALUES(?1, ?2, ?3, ?4, ?5)",
        params![code_hash, host_id, host_fingerprint, now, expires_at],
    )
    .map_err(err)?;
    Ok(RemoteInvite {
        id: conn.last_insert_rowid(),
        code,
        host_id: host_id.into(),
        host_fingerprint,
        expires_at,
    })
}

/// Consume una invitación de un solo uso verificando vigencia (≤5 min) y huella criptográfica del host (RM-02).
pub fn accept_invite(
    conn: &mut Connection,
    code: &str,
    expected_fingerprint: &str,
    device_name: &str,
    now: i64,
) -> CmdResult<PairedDeviceReceipt> {
    let device_name = device_name.trim();
    if device_name.is_empty() || device_name.len() > 120 {
        return Err("nombre de dispositivo obligatorio (máx. 120 caracteres)".into());
    }
    let code_hash = sha256_hex(code.trim());
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
    let row: Option<(i64, String, String, i64, Option<i64>)> = tx
        .query_row(
            "SELECT id, host_id, host_fingerprint, expires_at, consumed_at
             FROM remote_invites WHERE code_hash = ?1",
            [&code_hash],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .map_err(err)?;
    let Some((invite_id, host_id, fingerprint, expires_at, consumed_at)) = row else {
        return Err("remote_invite_invalid: invitación no encontrada".into());
    };
    if consumed_at.is_some() {
        return Err("remote_invite_used: la invitación ya fue utilizada".into());
    }
    if now > expires_at {
        return Err("remote_invite_expired: la invitación caducó (máximo 5 minutos)".into());
    }
    if fingerprint != expected_fingerprint.trim() {
        return Err("remote_host_fingerprint_mismatch: huella criptográfica del host no coincide".into());
    }
    tx.execute("UPDATE remote_invites SET consumed_at = ?2 WHERE id = ?1", params![invite_id, now])
        .map_err(err)?;

    let device_token = format!("fdev-{}{}", uuid::Uuid::new_v4(), uuid::Uuid::new_v4());
    let token_hash = sha256_hex(&device_token);
    tx.execute(
        "INSERT INTO remote_devices(device_name, token_hash, host_id, created_at, last_seen_at)
         VALUES(?1, ?2, ?3, ?4, ?4)",
        params![device_name, token_hash, host_id, now],
    )
    .map_err(err)?;
    let device_id = tx.last_insert_rowid();
    tx.commit().map_err(err)?;
    Ok(PairedDeviceReceipt {
        device: RemoteDevice {
            id: device_id,
            device_name: device_name.into(),
            host_id,
            created_at: now,
            last_seen_at: now,
            revoked: false,
        },
        device_token,
    })
}

pub fn verify_device(conn: &Connection, device_token: &str, now: i64) -> CmdResult<RemoteDevice> {
    let hash = sha256_hex(device_token.trim());
    let row: Option<(i64, String, String, i64, Option<i64>)> = conn
        .query_row(
            "SELECT id, device_name, host_id, created_at, revoked_at
             FROM remote_devices WHERE token_hash = ?1",
            [&hash],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .map_err(err)?;
    let Some((id, device_name, host_id, created_at, revoked_at)) = row else {
        return Err("remote_auth_denied: credencial de dispositivo desconocida".into());
    };
    if revoked_at.is_some() {
        return Err("remote_device_revoked: dispositivo revocado".into());
    }
    conn.execute("UPDATE remote_devices SET last_seen_at = ?2 WHERE id = ?1", params![id, now])
        .map_err(err)?;
    Ok(RemoteDevice { id, device_name, host_id, created_at, last_seen_at: now, revoked: false })
}

pub fn revoke_device(conn: &mut Connection, device_id: i64, now: i64) -> CmdResult<()> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
    let updated = tx
        .execute("UPDATE remote_devices SET revoked_at = ?2 WHERE id = ?1", params![device_id, now])
        .map_err(err)?;
    if updated != 1 {
        return Err("dispositivo remoto no encontrado".into());
    }
    // Al revocar un dispositivo se liberan sus leases de escritor.
    tx.execute("DELETE FROM remote_leases WHERE device_id = ?1", [device_id]).map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(())
}

/// Adquiere un lease exclusivo de escritor por `(host_id, resource_key)` (RM-03).
pub fn acquire_lease(conn: &mut Connection, host_id: &str, resource_key: &str, device_id: i64, now: i64) -> CmdResult<RemoteLease> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
    let existing: Option<(i64, i64)> = tx
        .query_row(
            "SELECT device_id, generation FROM remote_leases WHERE host_id = ?1 AND resource_key = ?2",
            params![host_id, resource_key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(err)?;
    if let Some((owner, gen)) = existing {
        if owner != device_id {
            return Err("remote_lease_busy: otro dispositivo posee el lease de escritor".into());
        }
        let next_gen = gen + 1;
        tx.execute(
            "UPDATE remote_leases SET generation = ?3, acquired_at = ?4 WHERE host_id = ?1 AND resource_key = ?2",
            params![host_id, resource_key, next_gen, now],
        )
        .map_err(err)?;
        tx.commit().map_err(err)?;
        return Ok(RemoteLease {
            host_id: host_id.into(),
            resource_key: resource_key.into(),
            device_id,
            generation: next_gen,
        });
    }
    tx.execute(
        "INSERT INTO remote_leases(host_id, resource_key, device_id, generation, acquired_at)
         VALUES(?1, ?2, ?3, 1, ?4)",
        params![host_id, resource_key, device_id, now],
    )
    .map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(RemoteLease {
        host_id: host_id.into(),
        resource_key: resource_key.into(),
        device_id,
        generation: 1,
    })
}

pub fn list_devices(conn: &Connection) -> CmdResult<Vec<RemoteDevice>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, device_name, host_id, created_at, last_seen_at, revoked_at
             FROM remote_devices ORDER BY created_at DESC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map([], |r| {
            Ok(RemoteDevice {
                id: r.get(0)?,
                device_name: r.get(1)?,
                host_id: r.get(2)?,
                created_at: r.get(3)?,
                last_seen_at: r.get(4)?,
                revoked: r.get::<_, Option<i64>>(5)?.is_some(),
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command]
pub fn remote_invite_create(app: AppHandle) -> CmdResult<RemoteInvite> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let host_id = db::host_id(&conn).map_err(err)?;
    create_invite(&conn, &host_id, now_secs())
}

#[tauri::command]
pub fn remote_invite_accept(
    app: AppHandle,
    code: String,
    expected_fingerprint: String,
    device_name: String,
) -> CmdResult<PairedDeviceReceipt> {
    let state = app.state::<AppState>();
    let mut conn = state.db.lock().map_err(err)?;
    accept_invite(&mut conn, &code, &expected_fingerprint, &device_name, now_secs())
}

#[tauri::command]
pub fn remote_devices_list(app: AppHandle) -> CmdResult<Vec<RemoteDevice>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    list_devices(&conn)
}

#[tauri::command]
pub fn remote_device_revoke(app: AppHandle, device_id: i64) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let mut conn = state.db.lock().map_err(err)?;
    revoke_device(&mut conn, device_id, now_secs())
}

#[tauri::command]
pub fn remote_lease_acquire(app: AppHandle, device_token: String, resource_key: String) -> CmdResult<RemoteLease> {
    let state = app.state::<AppState>();
    let mut conn = state.db.lock().map_err(err)?;
    let now = now_secs();
    let dev = verify_device(&conn, &device_token, now)?;
    acquire_lease(&mut conn, &dev.host_id, &resource_key, dev.id, now)
}

#[tauri::command]
pub fn remote_project_grant(app: AppHandle, device_id: i64, project: String, role: String) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    grant_device_project(&conn, device_id, &project, &role, now_secs())
}

#[tauri::command]
pub fn remote_project_revoke(app: AppHandle, device_id: i64, project: String) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    revoke_device_project(&conn, device_id, &project)
}

/// Resultado de procesar una petición HTTP/1.1 remota autenticada.
pub struct RemoteHttpResponse {
    pub status: u16,
    pub content_type: &'static str,
    pub body: String,
}

fn parse_query_param<'a>(query: &'a str, key: &str) -> Option<&'a str> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(v);
            }
        }
    }
    None
}

/// Procesa una petición HTTP/1.1 autenticada contra la base única del host (RM-03..04).
/// Exige `Authorization: Bearer <device_token>` válido y no revocado, autorización explícita por proyecto,
/// firma HMAC-SHA256 + ventana anti-replay para acciones mutantes (y cuando se suministre),
/// y nunca duplica el runtime ni la base de datos.
pub fn handle_authenticated_http_request_full(
    conn: &Connection,
    raw_request: &str,
    now: i64,
) -> RemoteHttpResponse {
    let (head, body) = raw_request
        .split_once("\r\n\r\n")
        .or_else(|| raw_request.split_once("\n\n"))
        .unwrap_or((raw_request, ""));
    let mut lines = head.lines();
    let Some(req_line) = lines.next() else {
        return RemoteHttpResponse {
            status: 400,
            content_type: "application/json",
            body: r#"{"error":"bad_request"}"#.into(),
        };
    };
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("");
    let (path, query) = raw_target.split_once('?').unwrap_or((raw_target, ""));

    let mut bearer: Option<&str> = None;
    let mut sig_ts: Option<&str> = None;
    let mut sig_hex: Option<&str> = None;
    let mut sig_nonce: Option<&str> = None;
    let mut last_event_id: Option<i64> = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let k = k.trim();
            let v = v.trim();
            if k.eq_ignore_ascii_case("authorization") {
                if let Some(tok) = v.strip_prefix("Bearer ") {
                    bearer = Some(tok.trim());
                }
            } else if k.eq_ignore_ascii_case("x-filigranas-timestamp") {
                sig_ts = Some(v);
            } else if k.eq_ignore_ascii_case("x-filigranas-signature") {
                sig_hex = Some(v);
            } else if k.eq_ignore_ascii_case("x-filigranas-nonce") {
                sig_nonce = Some(v);
            } else if k.eq_ignore_ascii_case("last-event-id") {
                last_event_id = v.parse::<i64>().ok();
            }
        }
    }
    let Some(token) = bearer.filter(|t| !t.is_empty()) else {
        return RemoteHttpResponse {
            status: 401,
            content_type: "application/json",
            body: r#"{"error":"remote_auth_required"}"#.into(),
        };
    };
    let device = match verify_device(conn, token, now) {
        Ok(d) => d,
        Err(e) => {
            return RemoteHttpResponse {
                status: 401,
                content_type: "application/json",
                body: serde_json::json!({ "error": e }).to_string(),
            }
        }
    };

    // Las peticiones mutantes (POST/PUT/DELETE) o cualquier petición que incluya cabeceras de firma
    // deben validar HMAC-SHA256 + nonce de un solo uso sobre
    // "{method}\n{raw_target}\n{timestamp}\n{nonce}\n{body}" dentro de ±300s (anti-replay).
    let requires_hmac = method == "POST"
        || method == "PUT"
        || method == "DELETE"
        || sig_ts.is_some()
        || sig_hex.is_some()
        || sig_nonce.is_some();
    if requires_hmac {
        let (Some(ts_raw), Some(provided_sig), Some(nonce)) = (sig_ts, sig_hex, sig_nonce) else {
            return RemoteHttpResponse {
                status: 401,
                content_type: "application/json",
                body: r#"{"error":"remote_signature_and_nonce_required"}"#.into(),
            };
        };
        if nonce.len() < 8 || nonce.len() > 128 {
            return RemoteHttpResponse {
                status: 401,
                content_type: "application/json",
                body: r#"{"error":"remote_nonce_invalid"}"#.into(),
            };
        }
        let Ok(ts) = ts_raw.parse::<i64>() else {
            return RemoteHttpResponse {
                status: 401,
                content_type: "application/json",
                body: r#"{"error":"remote_signature_timestamp_invalid"}"#.into(),
            };
        };
        if (now - ts).abs() > SIGNATURE_WINDOW_SECS {
            return RemoteHttpResponse {
                status: 401,
                content_type: "application/json",
                body: r#"{"error":"remote_signature_expired"}"#.into(),
            };
        }
        let signing_input = format!("{method}\n{raw_target}\n{ts}\n{nonce}\n{body}");
        let expected_sig = hmac_sha256_hex(token.as_bytes(), signing_input.as_bytes());
        if !ct_eq(expected_sig.as_bytes(), provided_sig.as_bytes()) {
            return RemoteHttpResponse {
                status: 401,
                content_type: "application/json",
                body: r#"{"error":"remote_signature_invalid"}"#.into(),
            };
        }
        // Registrar nonce en SQLite durante toda la ventana posible incluyendo ±300s de desfase de reloj.
        let _ = conn.execute("DELETE FROM remote_used_nonces WHERE expires_at < ?1", [now]);
        let nonce_hash = sha256_hex(&format!("{}:{nonce}", device.id));
        let nonce_ttl = (SIGNATURE_WINDOW_SECS * 2) + 60;
        if conn
            .execute(
                "INSERT INTO remote_used_nonces(nonce_hash, expires_at) VALUES(?1, ?2)",
                params![nonce_hash, now + nonce_ttl],
            )
            .is_err()
        {
            return RemoteHttpResponse {
                status: 401,
                content_type: "application/json",
                body: r#"{"error":"remote_replay_detected"}"#.into(),
            };
        }
    }

    match (method, path) {
        ("GET", "/api/v1/host/ping") => {
            let projects = list_device_projects(conn, device.id).unwrap_or_default();
            RemoteHttpResponse {
                status: 200,
                content_type: "application/json",
                body: serde_json::json!({
                    "ok": true,
                    "hostId": device.host_id,
                    "deviceId": device.id,
                    "deviceName": device.device_name,
                    "authorizedProjects": projects,
                })
                .to_string(),
            }
        }
        ("GET", "/api/v1/sessions") => {
            let requested_project = parse_query_param(query, "project");
            if let Some(proj) = requested_project {
                match device_project_role(conn, device.id, proj) {
                    Ok(Some(_)) => {}
                    Ok(None) => {
                        return RemoteHttpResponse {
                            status: 403,
                            content_type: "application/json",
                            body: r#"{"error":"remote_project_forbidden"}"#.into(),
                        };
                    }
                    Err(e) => {
                        return RemoteHttpResponse {
                            status: 500,
                            content_type: "application/json",
                            body: serde_json::json!({ "error": e }).to_string(),
                        };
                    }
                }
            }
            let allowed = list_device_projects(conn, device.id).unwrap_or_default();
            if allowed.is_empty() {
                return RemoteHttpResponse {
                    status: 403,
                    content_type: "application/json",
                    body: r#"{"error":"remote_project_forbidden"}"#.into(),
                };
            }
            let mut stmt = match conn.prepare(
                "SELECT s.id, s.project, s.engine, s.name, s.closed
                 FROM sessions s
                 WHERE EXISTS (
                     SELECT 1 FROM remote_device_projects dp
                     WHERE dp.device_id = ?1 AND dp.project = s.project
                 )
                 AND (?2 IS NULL OR s.project = ?2)
                 ORDER BY s.id ASC LIMIT 200",
            ) {
                Ok(s) => s,
                Err(e) => {
                    return RemoteHttpResponse {
                        status: 500,
                        content_type: "application/json",
                        body: serde_json::json!({ "error": err(e) }).to_string(),
                    }
                }
            };
            let rows = stmt
                .query_map(params![device.id, requested_project], |r| {
                    Ok(serde_json::json!({
                        "id": r.get::<_, i64>(0)?,
                        "project": r.get::<_, String>(1)?,
                        "engine": r.get::<_, String>(2)?,
                        "name": r.get::<_, String>(3)?,
                        "closed": r.get::<_, i64>(4)? != 0,
                    }))
                })
                .and_then(|iter| iter.collect::<rusqlite::Result<Vec<_>>>());
            match rows {
                Ok(sessions) => RemoteHttpResponse {
                    status: 200,
                    content_type: "application/json",
                    body: serde_json::json!({ "hostId": device.host_id, "sessions": sessions }).to_string(),
                },
                Err(e) => RemoteHttpResponse {
                    status: 500,
                    content_type: "application/json",
                    body: serde_json::json!({ "error": err(e) }).to_string(),
                },
            }
        }
        ("GET", "/api/v1/events") => {
            let allowed = list_device_projects(conn, device.id).unwrap_or_default();
            if allowed.is_empty() {
                return RemoteHttpResponse {
                    status: 403,
                    content_type: "application/json",
                    body: r#"{"error":"remote_project_forbidden"}"#.into(),
                };
            }
            let since_id = parse_query_param(query, "since_id")
                .and_then(|v| v.parse::<i64>().ok())
                .or(last_event_id)
                .unwrap_or(0);
            let mut stmt = match conn.prepare(
                "SELECT e.id, e.project, e.kind, e.payload_json, e.created_at
                 FROM remote_events e
                 WHERE e.id > ?1
                 AND EXISTS (
                     SELECT 1 FROM remote_device_projects dp
                     WHERE dp.device_id = ?2 AND dp.project = e.project
                 )
                 ORDER BY e.id ASC LIMIT 200",
            ) {
                Ok(s) => s,
                Err(e) => {
                    return RemoteHttpResponse {
                        status: 500,
                        content_type: "application/json",
                        body: serde_json::json!({ "error": err(e) }).to_string(),
                    }
                }
            };
            let rows = stmt
                .query_map(params![since_id, device.id], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, i64>(4)?,
                    ))
                })
                .and_then(|iter| iter.collect::<rusqlite::Result<Vec<_>>>());
            match rows {
                Ok(events) => {
                    let mut sse = String::new();
                    for (id, project, kind, payload_json, created_at) in events {
                        let data = serde_json::json!({
                            "id": id,
                            "project": project,
                            "kind": kind,
                            "payload": serde_json::from_str::<serde_json::Value>(&payload_json)
                                .unwrap_or(serde_json::Value::String(payload_json)),
                            "createdAt": created_at,
                        });
                        use std::fmt::Write as _;
                        let _ = write!(&mut sse, "id: {id}\nevent: {kind}\ndata: {data}\n\n");
                    }
                    RemoteHttpResponse {
                        status: 200,
                        content_type: "text/event-stream",
                        body: sse,
                    }
                }
                Err(e) => RemoteHttpResponse {
                    status: 500,
                    content_type: "application/json",
                    body: serde_json::json!({ "error": err(e) }).to_string(),
                },
            }
        }
        ("POST", "/api/v1/remote/commands") => {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(body) else {
                return RemoteHttpResponse {
                    status: 400,
                    content_type: "application/json",
                    body: r#"{"error":"invalid_json_body"}"#.into(),
                };
            };
            let project = v.get("project").and_then(|x| x.as_str()).unwrap_or("");
            let target_kind = v.get("targetKind").and_then(|x| x.as_str()).unwrap_or("");
            let target_id = v.get("targetId").and_then(|x| x.as_str()).unwrap_or("");
            let action = v.get("action").and_then(|x| x.as_str()).unwrap_or("");
            let resource_key = v.get("resourceKey").and_then(|x| x.as_str());
            let payload_json = v
                .get("payload")
                .map(|p| p.to_string())
                .unwrap_or_else(|| "{}".into());
            match enqueue_remote_command(
                conn,
                device.id,
                &device.host_id,
                project,
                target_kind,
                target_id,
                action,
                &payload_json,
                resource_key,
                now,
            ) {
                Ok(cmd_id) => RemoteHttpResponse {
                    status: 202,
                    content_type: "application/json",
                    body: serde_json::json!({
                        "ok": true,
                        "commandId": cmd_id,
                        "status": "queued",
                    })
                    .to_string(),
                },
                Err(e) if e.starts_with("remote_project_forbidden:") => RemoteHttpResponse {
                    status: 403,
                    content_type: "application/json",
                    body: serde_json::json!({ "error": e }).to_string(),
                },
                Err(e) if e.starts_with("remote_lease_busy:") => RemoteHttpResponse {
                    status: 409,
                    content_type: "application/json",
                    body: serde_json::json!({ "error": e }).to_string(),
                },
                Err(e) => RemoteHttpResponse {
                    status: 400,
                    content_type: "application/json",
                    body: serde_json::json!({ "error": e }).to_string(),
                },
            }
        }
        _ => RemoteHttpResponse {
            status: 404,
            content_type: "application/json",
            body: r#"{"error":"not_found"}"#.into(),
        },
    }
}

fn format_http_response(resp: &RemoteHttpResponse) -> String {
    let reason = match resp.status {
        200 => "OK",
        202 => "Accepted",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        409 => "Conflict",
        _ => "Internal Server Error",
    };
    format!(
        "HTTP/1.1 {} {reason}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n{}",
        resp.status,
        resp.content_type,
        resp.body.len(),
        resp.body
    )
}

/// Atiende una conexión TCP/HTTP real sobre un `TcpListener` usando el manejador autenticado.
#[cfg(test)]
pub fn serve_single_http_connection(
    listener: &std::net::TcpListener,
    conn: &Connection,
    now: i64,
) -> CmdResult<u16> {
    use std::io::{Read, Write};
    let (mut stream, _) = listener.accept().map_err(err)?;
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(5)));
    let mut buf = [0u8; 32768];
    let n = stream.read(&mut buf).map_err(err)?;
    let raw = String::from_utf8_lossy(&buf[..n]);
    let resp = handle_authenticated_http_request_full(conn, &raw, now);
    let wire = format_http_response(&resp);
    stream.write_all(wire.as_bytes()).map_err(err)?;
    Ok(resp.status)
}

/// Servidor TCP/HTTP persistente e independiente de la ventana UI sobre la misma SQLite del host (RM-04..05).
pub struct RemoteServerHandle {
    addr: std::net::SocketAddr,
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl RemoteServerHandle {
    pub fn addr(&self) -> std::net::SocketAddr {
        self.addr
    }

    pub fn stop(mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::SeqCst);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

impl Drop for RemoteServerHandle {
    fn drop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::SeqCst);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

/// Lee una petición HTTP/1.1 respetando `Content-Length` hasta 1 MiB para evitar truncados.
fn read_http_request(stream: &mut std::net::TcpStream) -> std::io::Result<String> {
    use std::io::Read;
    const MAX_REQ_BYTES: usize = 1024 * 1024;
    let mut data = Vec::with_capacity(4096);
    let mut chunk = [0u8; 8192];
    let mut header_end: Option<usize> = None;
    let mut expected_total: Option<usize> = None;
    loop {
        let n = stream.read(&mut chunk)?;
        if n == 0 {
            break;
        }
        if data.len() + n > MAX_REQ_BYTES {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "remote_request_too_large",
            ));
        }
        data.extend_from_slice(&chunk[..n]);
        if header_end.is_none() {
            if let Some(pos) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                let hend = pos + 4;
                header_end = Some(hend);
                let head_str = String::from_utf8_lossy(&data[..hend]);
                let content_len = head_str
                    .lines()
                    .find_map(|line| {
                        let (k, v) = line.split_once(':')?;
                        if k.trim().eq_ignore_ascii_case("content-length") {
                            v.trim().parse::<usize>().ok()
                        } else {
                            None
                        }
                    })
                    .unwrap_or(0);
                expected_total = Some(hend + content_len);
            }
        }
        if let Some(total) = expected_total {
            if data.len() >= total {
                break;
            }
        }
    }
    Ok(String::from_utf8_lossy(&data).into_owned())
}

fn is_loopback_bind(bind_addr: &str) -> bool {
    if let Ok(sa) = bind_addr.parse::<std::net::SocketAddr>() {
        return sa.ip().is_loopback();
    }
    let lower = bind_addr.trim().to_ascii_lowercase();
    lower.starts_with("localhost:") || lower.starts_with("127.0.0.1:") || lower.starts_with("[::1]:")
}

/// Reclama atómicamente el siguiente comando remoto `queued` -> `running` y publica su transición
/// al finalizar (`completed`/`failed`) en `remote_events` para entrega por SSE.
pub fn process_pending_remote_commands(conn: &Connection, now: i64) -> CmdResult<usize> {
    let mut processed = 0usize;
    loop {
        let next: Option<(i64, String, String, String, String)> = conn
            .query_row(
                "SELECT id, project, target_kind, target_id, action
                 FROM remote_command_queue WHERE status = 'queued' ORDER BY id ASC LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()
            .map_err(err)?;
        let Some((cmd_id, project, target_kind, target_id, action)) = next else {
            break;
        };
        let claimed = conn
            .execute(
                "UPDATE remote_command_queue SET status = 'running' WHERE id = ?1 AND status = 'queued'",
                [cmd_id],
            )
            .map_err(err)?;
        if claimed != 1 {
            continue;
        }
        // Verificar que el destino referenciado pertenece al proyecto autorizado antes de marcar completado.
        let final_status = match target_kind.as_str() {
            "session" | "agent" => {
                let exists: bool = if let Ok(sid) = target_id.parse::<i64>() {
                    conn.query_row(
                        "SELECT EXISTS(SELECT 1 FROM sessions WHERE id = ?1 AND project = ?2)",
                        params![sid, project],
                        |r| r.get(0),
                    )
                    .unwrap_or(false)
                } else {
                    true
                };
                if exists { "dispatched" } else { "failed" }
            }
            "terminal" => "dispatched",
            _ => "failed",
        };
        conn.execute(
            "UPDATE remote_command_queue SET status = ?2 WHERE id = ?1",
            params![cmd_id, final_status],
        )
        .map_err(err)?;
        let ev_kind = if final_status == "dispatched" {
            "remote.command.dispatched"
        } else {
            "remote.command.failed"
        };
        let ev_payload = serde_json::json!({
            "commandId": cmd_id,
            "targetKind": target_kind,
            "targetId": target_id,
            "action": action,
            "status": final_status,
        })
        .to_string();
        let _ = publish_remote_event(conn, &project, ev_kind, &ev_payload, now);
        processed += 1;
    }
    Ok(processed)
}

/// Arranca un runtime HTTP persistente en segundo plano apuntando a la única base de datos del host.
/// Rechaza interfaces no-loopback (`0.0.0.0`, IPs públicas) para nunca exponer tokens en texto plano;
/// el tráfico remoto externo debe entrar a través de un túnel cifrado local (Tailscale/TLS).
pub fn start_remote_server(db_path: std::path::PathBuf, bind_addr: &str) -> CmdResult<RemoteServerHandle> {
    if !is_loopback_bind(bind_addr) {
        return Err(
            "remote_plaintext_bind_forbidden: el servidor HTTP local solo puede escuchar en loopback (use túnel cifrado TLS/Tailscale)"
                .into(),
        );
    }
    let listener = std::net::TcpListener::bind(bind_addr).map_err(err)?;
    let addr = listener.local_addr().map_err(err)?;
    listener.set_nonblocking(true).map_err(err)?;
    let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stop_flag = stop.clone();

    let thread = std::thread::Builder::new()
        .name("filigranas-remote-http".into())
        .spawn(move || {
            let Ok(conn) = db::open(&db_path) else {
                return;
            };
            while !stop_flag.load(std::sync::atomic::Ordering::SeqCst) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        use std::io::Write;
                        let _ = stream.set_nonblocking(false);
                        let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(5)));
                        if let Ok(raw) = read_http_request(&mut stream) {
                            if !raw.is_empty() {
                                let now = now_secs();
                                let resp = handle_authenticated_http_request_full(&conn, &raw, now);
                                let _ = process_pending_remote_commands(&conn, now);
                                let wire = format_http_response(&resp);
                                let _ = stream.write_all(wire.as_bytes());
                            }
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(std::time::Duration::from_millis(15));
                    }
                    Err(_) => break,
                }
            }
        })
        .map_err(err)?;

    Ok(RemoteServerHandle {
        addr,
        stop,
        thread: Some(thread),
    })
}

/// Estado administrado por Tauri para el servidor remoto persistente del host.
#[derive(Default)]
pub struct RemoteRuntime(pub std::sync::Mutex<Option<RemoteServerHandle>>);

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteServerStatus {
    pub running: bool,
    pub addr: Option<String>,
}

#[tauri::command]
pub fn remote_server_start(app: AppHandle, bind_addr: Option<String>) -> CmdResult<RemoteServerStatus> {
    let runtime = app.state::<RemoteRuntime>();
    let mut slot = runtime.0.lock().map_err(err)?;
    if let Some(existing) = slot.as_ref() {
        return Ok(RemoteServerStatus {
            running: true,
            addr: Some(existing.addr().to_string()),
        });
    }
    let addr_spec = bind_addr
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("127.0.0.1:0");
    let db_path = app.path().app_data_dir().map_err(err)?.join("filigranas.db");
    let handle = start_remote_server(db_path, addr_spec)?;
    let addr = handle.addr().to_string();
    *slot = Some(handle);
    Ok(RemoteServerStatus {
        running: true,
        addr: Some(addr),
    })
}

#[tauri::command]
pub fn remote_server_stop(app: AppHandle) -> CmdResult<RemoteServerStatus> {
    let runtime = app.state::<RemoteRuntime>();
    let handle = runtime.0.lock().map_err(err)?.take();
    if let Some(h) = handle {
        h.stop();
    }
    Ok(RemoteServerStatus {
        running: false,
        addr: None,
    })
}

#[tauri::command]
pub fn remote_server_status(app: AppHandle) -> CmdResult<RemoteServerStatus> {
    let runtime = app.state::<RemoteRuntime>();
    let slot = runtime.0.lock().map_err(err)?;
    Ok(RemoteServerStatus {
        running: slot.is_some(),
        addr: slot.as_ref().map(|h| h.addr().to_string()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invite_is_single_use_5min_ttl_fingerprint_checked_and_device_revocable() {
        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let host = db::host_id(&conn).unwrap();

        // Invitación caducada (>5 min) debe rechazarse.
        let expired = create_invite(&conn, &host, 1_000).unwrap();
        assert!(accept_invite(&mut conn, &expired.code, &expired.host_fingerprint, "ThinkPad", 1_301)
            .unwrap_err()
            .starts_with("remote_invite_expired:"));

        // Huella del host incorrecta debe rechazarse.
        let inv = create_invite(&conn, &host, 2_000).unwrap();
        assert!(accept_invite(&mut conn, &inv.code, "bad-fingerprint", "ThinkPad", 2_010)
            .unwrap_err()
            .starts_with("remote_host_fingerprint_mismatch:"));

        // Emparejamiento válido consume la invitación (un solo uso).
        let paired = accept_invite(&mut conn, &inv.code, &inv.host_fingerprint, "ThinkPad", 2_020).unwrap();
        assert!(accept_invite(&mut conn, &inv.code, &inv.host_fingerprint, "Otro", 2_030)
            .unwrap_err()
            .starts_with("remote_invite_used:"));

        // Segundo dispositivo para probar exclusión de lease.
        let inv2 = create_invite(&conn, &host, 2_040).unwrap();
        let paired2 = accept_invite(&mut conn, &inv2.code, &inv2.host_fingerprint, "iPad", 2_050).unwrap();
        let l1 = acquire_lease(&mut conn, &host, "ws:main", paired.device.id, 2_060).unwrap();
        assert_eq!(l1.generation, 1);
        assert!(acquire_lease(&mut conn, &host, "ws:main", paired2.device.id, 2_061)
            .unwrap_err()
            .starts_with("remote_lease_busy:"));

        // Revocar dispositivo 1 invalida su token y libera su lease.
        revoke_device(&mut conn, paired.device.id, 2_070).unwrap();
        assert!(verify_device(&conn, &paired.device_token, 2_071)
            .unwrap_err()
            .starts_with("remote_device_revoked:"));
        let l2 = acquire_lease(&mut conn, &host, "ws:main", paired2.device.id, 2_072).unwrap();
        assert_eq!(l2.device_id, paired2.device.id);
    }

    #[test]
    fn real_tcp_remote_transport_enforces_bearer_auth_serves_host_sessions_and_blocks_revoked() {
        use std::io::{Read, Write};
        use std::net::{TcpListener, TcpStream};

        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let host = db::host_id(&conn).unwrap();
        db::create_session(&conn, "/repo/a", "claude", "ps-1", &["alpha"]).unwrap();
        let inv = create_invite(&conn, &host, 3_000).unwrap();
        let paired = accept_invite(&mut conn, &inv.code, &inv.host_fingerprint, "ThinkPad", 3_010).unwrap();
        grant_device_project(&conn, paired.device.id, "/repo/a", "control", 3_012).unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();

        let send_req = move |req: String| -> String {
            let mut s = TcpStream::connect(addr).unwrap();
            s.write_all(req.as_bytes()).unwrap();
            let mut out = String::new();
            s.read_to_string(&mut out).unwrap();
            out
        };

        // 1. Without Authorization header -> 401
        let t1 = std::thread::spawn(move || send_req("GET /api/v1/host/ping HTTP/1.1\r\nHost: localhost\r\n\r\n".into()));
        assert_eq!(serve_single_http_connection(&listener, &conn, 3_020).unwrap(), 401);
        assert!(t1.join().unwrap().starts_with("HTTP/1.1 401"));

        // 2. With valid device token + project grant -> 200 with real host sessions
        let tok = paired.device_token.clone();
        let t2 = std::thread::spawn(move || {
            send_req(format!(
                "GET /api/v1/sessions HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {tok}\r\n\r\n"
            ))
        });
        assert_eq!(serve_single_http_connection(&listener, &conn, 3_025).unwrap(), 200);
        let resp2 = t2.join().unwrap();
        assert!(resp2.starts_with("HTTP/1.1 200"), "{resp2}");
        assert!(resp2.contains("alpha") && resp2.contains(&host), "{resp2}");

        // 3. After revocation -> 401 immediately
        revoke_device(&mut conn, paired.device.id, 3_030).unwrap();
        let tok2 = paired.device_token;
        let t3 = std::thread::spawn(move || {
            send_req(format!(
                "GET /api/v1/host/ping HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {tok2}\r\n\r\n"
            ))
        });
        assert_eq!(serve_single_http_connection(&listener, &conn, 3_035).unwrap(), 401);
        assert!(t3.join().unwrap().starts_with("HTTP/1.1 401"));
    }

    #[test]
    fn persistent_remote_server_enforces_project_auth_hmac_commands_and_sse_reconnect() {
        use std::io::{Read, Write};
        use std::net::TcpStream;

        let dir = std::env::temp_dir().join(format!("filigranas-remote-srv-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("host.sqlite");

        let mut conn = db::open(&db_path).unwrap();
        let host = db::host_id(&conn).unwrap();
        db::create_session(&conn, "/repo/allowed", "claude", "ps-a", &["alpha"]).unwrap();
        db::create_session(&conn, "/repo/secret", "codex", "ps-b", &["beta"]).unwrap();

        let now = now_secs();
        let inv = create_invite(&conn, &host, now).unwrap();
        let paired = accept_invite(&mut conn, &inv.code, &inv.host_fingerprint, "ThinkPad", now).unwrap();
        grant_device_project(&conn, paired.device.id, "/repo/allowed", "control", now).unwrap();

        // 0. Non-loopback plaintext bind (0.0.0.0) must be rejected.
        assert!(start_remote_server(db_path.clone(), "0.0.0.0:0")
            .err()
            .unwrap()
            .starts_with("remote_plaintext_bind_forbidden:"));

        let handle = start_remote_server(db_path.clone(), "127.0.0.1:0").unwrap();
        let addr = handle.addr();

        let send = |raw: &str| -> String {
            let mut s = TcpStream::connect(addr).unwrap();
            s.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            s.read_to_string(&mut out).unwrap();
            out
        };

        // 1. Unauthorized project must be denied (403) and never leaked in /sessions.
        let r_forbid = send(&format!(
            "GET /api/v1/sessions?project=/repo/secret HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {}\r\n\r\n",
            paired.device_token
        ));
        assert!(r_forbid.starts_with("HTTP/1.1 403"), "{r_forbid}");

        let r_ok = send(&format!(
            "GET /api/v1/sessions HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {}\r\n\r\n",
            paired.device_token
        ));
        assert!(r_ok.starts_with("HTTP/1.1 200"), "{r_ok}");
        assert!(r_ok.contains("alpha") && !r_ok.contains("beta"), "{r_ok}");

        // 2. POST /api/v1/remote/commands without HMAC signature -> 401.
        let cmd_body = r#"{"project":"/repo/allowed","targetKind":"agent","targetId":"s-1","action":"steer","payload":{"text":"revisa"}}"#;
        let r_nosig = send(&format!(
            "POST /api/v1/remote/commands HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {}\r\nContent-Length: {}\r\n\r\n{}",
            paired.device_token,
            cmd_body.len(),
            cmd_body
        ));
        assert!(r_nosig.starts_with("HTTP/1.1 401"), "{r_nosig}");

        // 3. Valid HMAC-SHA256 + nonce signed POST -> 202 Accepted and emits SSE event.
        let ts = now_secs();
        let nonce = "nonce-unique-12345678";
        let sig_input = format!("POST\n/api/v1/remote/commands\n{ts}\n{nonce}\n{cmd_body}");
        let sig = hmac_sha256_hex(paired.device_token.as_bytes(), sig_input.as_bytes());
        let signed_req = format!(
            "POST /api/v1/remote/commands HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {}\r\nX-Filigranas-Timestamp: {ts}\r\nX-Filigranas-Nonce: {nonce}\r\nX-Filigranas-Signature: {sig}\r\nContent-Length: {}\r\n\r\n{}",
            paired.device_token,
            cmd_body.len(),
            cmd_body
        );
        let r_cmd = send(&signed_req);
        assert!(r_cmd.starts_with("HTTP/1.1 202"), "{r_cmd}");

        // 3b. Replaying the exact same signed request (same nonce) -> 401 remote_replay_detected.
        let r_replay = send(&signed_req);
        assert!(r_replay.starts_with("HTTP/1.1 401") && r_replay.contains("remote_replay_detected"), "{r_replay}");

        // 4. SSE event stream returns the queued command event and supports cursor reconnect (since_id).
        let r_sse1 = send(&format!(
            "GET /api/v1/events?since_id=0 HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {}\r\n\r\n",
            paired.device_token
        ));
        assert!(r_sse1.starts_with("HTTP/1.1 200"), "{r_sse1}");
        assert!(r_sse1.contains("text/event-stream") && r_sse1.contains("remote.command.queued"), "{r_sse1}");

        // Reconnect from id=1 returns empty stream (no duplicate events).
        let r_sse2 = send(&format!(
            "GET /api/v1/events?since_id=1 HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {}\r\n\r\n",
            paired.device_token
        ));
        assert!(r_sse2.starts_with("HTTP/1.1 200"), "{r_sse2}");
        assert!(!r_sse2.contains("remote.command.queued"), "{r_sse2}");

        handle.stop();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
