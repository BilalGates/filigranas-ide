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

/// Procesa una petición HTTP/1.1 autenticada contra la base única del host (RM-03..04).
/// Exige `Authorization: Bearer <device_token>` válido y no revocado; nunca duplica
/// el runtime ni la base de datos.
#[allow(dead_code)]
pub fn handle_authenticated_http_request(conn: &Connection, raw_request: &str, now: i64) -> (u16, String) {
    let mut lines = raw_request.lines();
    let Some(req_line) = lines.next() else {
        return (400, r#"{"error":"bad_request"}"#.into());
    };
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("");
    let mut bearer: Option<&str> = None;
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("authorization") {
                if let Some(tok) = v.trim().strip_prefix("Bearer ") {
                    bearer = Some(tok.trim());
                }
            }
        }
    }
    let Some(token) = bearer.filter(|t| !t.is_empty()) else {
        return (401, r#"{"error":"remote_auth_required"}"#.into());
    };
    let device = match verify_device(conn, token, now) {
        Ok(d) => d,
        Err(e) => return (401, serde_json::json!({ "error": e }).to_string()),
    };
    match (method, path) {
        ("GET", "/api/v1/host/ping") => (
            200,
            serde_json::json!({
                "ok": true,
                "hostId": device.host_id,
                "deviceId": device.id,
                "deviceName": device.device_name,
            })
            .to_string(),
        ),
        ("GET", "/api/v1/sessions") => {
            let mut stmt = match conn.prepare(
                "SELECT id, project, engine, name, closed FROM sessions ORDER BY id ASC LIMIT 200",
            ) {
                Ok(s) => s,
                Err(e) => return (500, serde_json::json!({ "error": err(e) }).to_string()),
            };
            let rows = stmt
                .query_map([], |r| {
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
                Ok(sessions) => (
                    200,
                    serde_json::json!({ "hostId": device.host_id, "sessions": sessions }).to_string(),
                ),
                Err(e) => (500, serde_json::json!({ "error": err(e) }).to_string()),
            }
        }
        _ => (404, r#"{"error":"not_found"}"#.into()),
    }
}

/// Atiende una conexión TCP/HTTP real sobre un `TcpListener` usando el manejador autenticado.
#[allow(dead_code)]
pub fn serve_single_http_connection(
    listener: &std::net::TcpListener,
    conn: &Connection,
    now: i64,
) -> CmdResult<u16> {
    use std::io::{Read, Write};
    let (mut stream, _) = listener.accept().map_err(err)?;
    let mut buf = [0u8; 8192];
    let n = stream.read(&mut buf).map_err(err)?;
    let raw = String::from_utf8_lossy(&buf[..n]);
    let (code, body) = handle_authenticated_http_request(conn, &raw, now);
    let reason = match code {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        _ => "Internal Server Error",
    };
    let resp = format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(resp.as_bytes()).map_err(err)?;
    Ok(code)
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

        // 2. With valid device token -> 200 with real host sessions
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
}
