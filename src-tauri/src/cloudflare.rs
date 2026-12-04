//! Integración Cloudflare: escritor único DNS, plan revisado A/AAAA/CNAME y reconciliación (CF-01..04).
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

const ALLOWED_DNS_TYPES: [&str; 3] = ["A", "AAAA", "CNAME"];

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS cloudflare_zones (
           zone_id     TEXT PRIMARY KEY,
           project     TEXT NOT NULL,
           zone_name   TEXT NOT NULL,
           dns_writer  TEXT NOT NULL CHECK(dns_writer IN ('cloudflare_direct','dokploy_delegated')),
           tls_mode    TEXT NOT NULL DEFAULT 'full_strict' CHECK(tls_mode IN ('full_strict','full')),
           created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE TABLE IF NOT EXISTS cloudflare_dns_plans (
           id           INTEGER PRIMARY KEY,
           zone_id      TEXT NOT NULL REFERENCES cloudflare_zones(zone_id) ON DELETE CASCADE,
           record_type  TEXT NOT NULL CHECK(record_type IN ('A','AAAA','CNAME')),
           record_name  TEXT NOT NULL,
           before_value TEXT,
           after_value  TEXT NOT NULL,
           status       TEXT NOT NULL DEFAULT 'planned'
                        CHECK(status IN ('planned','approved','applied','uncertain','reconciled','cancelled')),
           created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
         );",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudflareZone {
    pub zone_id: String,
    pub project: String,
    pub zone_name: String,
    pub dns_writer: String,
    pub tls_mode: String,
    pub created_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DnsPlan {
    pub id: i64,
    pub zone_id: String,
    pub record_type: String,
    pub record_name: String,
    pub before_value: Option<String>,
    pub after_value: String,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LinkZoneInput {
    pub zone_id: String,
    pub project: String,
    pub zone_name: String,
    pub dns_writer: String,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CreateDnsPlanInput {
    pub zone_id: String,
    pub record_type: String,
    pub record_name: String,
    pub before_value: Option<String>,
    pub after_value: String,
}

fn read_zone(conn: &Connection, zone_id: &str) -> CmdResult<CloudflareZone> {
    conn.query_row(
        "SELECT zone_id, project, zone_name, dns_writer, tls_mode, created_at
         FROM cloudflare_zones WHERE zone_id = ?1",
        [zone_id],
        |r| {
            Ok(CloudflareZone {
                zone_id: r.get(0)?,
                project: r.get(1)?,
                zone_name: r.get(2)?,
                dns_writer: r.get(3)?,
                tls_mode: r.get(4)?,
                created_at: r.get(5)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "zona Cloudflare no encontrada".into())
}

fn read_plan(conn: &Connection, id: i64) -> CmdResult<DnsPlan> {
    conn.query_row(
        "SELECT id, zone_id, record_type, record_name, before_value, after_value, status, created_at, updated_at
         FROM cloudflare_dns_plans WHERE id = ?1",
        [id],
        |r| {
            Ok(DnsPlan {
                id: r.get(0)?,
                zone_id: r.get(1)?,
                record_type: r.get(2)?,
                record_name: r.get(3)?,
                before_value: r.get(4)?,
                after_value: r.get(5)?,
                status: r.get(6)?,
                created_at: r.get(7)?,
                updated_at: r.get(8)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "plan DNS no encontrado".into())
}

pub fn save_zone(conn: &Connection, resolved_project: &str, input: LinkZoneInput) -> CmdResult<CloudflareZone> {
    let zid = input.zone_id.trim();
    let zname = input.zone_name.trim();
    if zid.is_empty() || zname.is_empty() {
        return Err("zoneId y zoneName son obligatorios".into());
    }
    if !matches!(input.dns_writer.as_str(), "cloudflare_direct" | "dokploy_delegated") {
        return Err("dnsWriter no válido (usa cloudflare_direct o dokploy_delegated)".into());
    }
    conn.execute(
        "INSERT INTO cloudflare_zones(zone_id, project, zone_name, dns_writer, tls_mode)
         VALUES(?1, ?2, ?3, ?4, 'full_strict')
         ON CONFLICT(zone_id) DO UPDATE
           SET project = excluded.project, zone_name = excluded.zone_name, dns_writer = excluded.dns_writer",
        params![zid, resolved_project, zname, input.dns_writer],
    )
    .map_err(err)?;
    read_zone(conn, zid)
}

/// Crea un plan DNS legible antes/después solo para A/AAAA/CNAME, excluyendo wildcards y registros críticos (CF-02).
pub fn create_dns_plan(conn: &Connection, input: CreateDnsPlanInput) -> CmdResult<DnsPlan> {
    let zone = read_zone(conn, input.zone_id.trim())?;
    if zone.dns_writer != "cloudflare_direct" {
        return Err("cloudflare_writer_delegated: el escritor DNS único de esta zona es Dokploy; no escribir directamente".into());
    }
    let rtype = input.record_type.trim().to_ascii_uppercase();
    if !ALLOWED_DNS_TYPES.contains(&rtype.as_str()) {
        return Err(format!("cloudflare_record_forbidden: tipo {rtype} excluido de automatización (solo A/AAAA/CNAME)"));
    }
    let rname = input.record_name.trim();
    if rname.is_empty() || rname.contains('*') || rname.starts_with("_dmarc") || rname.contains("_domainkey") {
        return Err("cloudflare_wildcard_or_protected_name_forbidden: nombres wildcard o de correo/DKIM/DMARC bloqueados".into());
    }
    let after = input.after_value.trim();
    if after.is_empty() {
        return Err("afterValue obligatorio en plan DNS".into());
    }
    conn.execute(
        "INSERT INTO cloudflare_dns_plans(zone_id, record_type, record_name, before_value, after_value, status)
         VALUES(?1, ?2, ?3, ?4, ?5, 'planned')",
        params![zone.zone_id, rtype, rname, input.before_value, after],
    )
    .map_err(err)?;
    read_plan(conn, conn.last_insert_rowid())
}

/// Transiciona el plan DNS exigiendo aprobación separada antes de aplicar y soportando reconciliación (CF-02).
pub fn transition_dns_plan(conn: &Connection, plan_id: i64, next_status: &str) -> CmdResult<DnsPlan> {
    let cur = read_plan(conn, plan_id)?;
    let allowed = matches!(
        (cur.status.as_str(), next_status),
        ("planned", "approved" | "cancelled")
            | ("approved", "applied" | "uncertain" | "cancelled")
            | ("uncertain", "reconciled" | "applied")
    );
    if !allowed {
        return Err(format!("cloudflare_plan_transition_denied: {} -> {next_status}", cur.status));
    }
    conn.execute(
        "UPDATE cloudflare_dns_plans SET status = ?2, updated_at = unixepoch() WHERE id = ?1",
        params![plan_id, next_status],
    )
    .map_err(err)?;
    read_plan(conn, plan_id)
}

#[tauri::command]
pub fn cloudflare_zone_save(app: AppHandle, input: LinkZoneInput) -> CmdResult<CloudflareZone> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &input.project)?;
    save_zone(&conn, &project, input)
}

#[tauri::command]
pub fn cloudflare_dns_plan_create(app: AppHandle, input: CreateDnsPlanInput) -> CmdResult<DnsPlan> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    create_dns_plan(&conn, input)
}

#[tauri::command]
pub fn cloudflare_dns_plan_transition(app: AppHandle, plan_id: i64, next_status: String) -> CmdResult<DnsPlan> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    transition_dns_plan(&conn, plan_id, &next_status)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_single_dns_writer_blocks_mx_txt_wildcards_and_requires_approval_before_apply() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let delegated = save_zone(
            &conn,
            "/repo/a",
            LinkZoneInput {
                zone_id: "z-delegated".into(),
                project: "/repo/a".into(),
                zone_name: "app.example.com".into(),
                dns_writer: "dokploy_delegated".into(),
            },
        )
        .unwrap();
        assert_eq!(delegated.tls_mode, "full_strict");
        assert!(create_dns_plan(
            &conn,
            CreateDnsPlanInput {
                zone_id: "z-delegated".into(),
                record_type: "A".into(),
                record_name: "staging.example.com".into(),
                before_value: None,
                after_value: "203.0.113.10".into(),
            },
        )
        .unwrap_err()
        .starts_with("cloudflare_writer_delegated:"));

        save_zone(
            &conn,
            "/repo/a",
            LinkZoneInput {
                zone_id: "z-direct".into(),
                project: "/repo/a".into(),
                zone_name: "example.com".into(),
                dns_writer: "cloudflare_direct".into(),
            },
        )
        .unwrap();

        // Excluir MX/TXT/NS y wildcards.
        for bad_type in ["MX", "TXT", "NS", "SPF"] {
            assert!(create_dns_plan(
                &conn,
                CreateDnsPlanInput {
                    zone_id: "z-direct".into(),
                    record_type: bad_type.into(),
                    record_name: "mail.example.com".into(),
                    before_value: None,
                    after_value: "10 mx.example.com".into(),
                },
            )
            .unwrap_err()
            .starts_with("cloudflare_record_forbidden:"));
        }
        assert!(create_dns_plan(
            &conn,
            CreateDnsPlanInput {
                zone_id: "z-direct".into(),
                record_type: "CNAME".into(),
                record_name: "*.example.com".into(),
                before_value: None,
                after_value: "target.example.com".into(),
            },
        )
        .unwrap_err()
        .starts_with("cloudflare_wildcard_or_protected_name_forbidden:"));

        // Plan válido: no puede aplicarse sin aprobación previa; soporta uncertain -> reconciled.
        let plan = create_dns_plan(
            &conn,
            CreateDnsPlanInput {
                zone_id: "z-direct".into(),
                record_type: "CNAME".into(),
                record_name: "staging.example.com".into(),
                before_value: Some("old.example.com".into()),
                after_value: "new.example.com".into(),
            },
        )
        .unwrap();
        assert!(transition_dns_plan(&conn, plan.id, "applied").is_err());
        let approved = transition_dns_plan(&conn, plan.id, "approved").unwrap();
        assert_eq!(approved.status, "approved");
        let uncertain = transition_dns_plan(&conn, plan.id, "uncertain").unwrap();
        assert_eq!(uncertain.status, "uncertain");
        let reconciled = transition_dns_plan(&conn, plan.id, "reconciled").unwrap();
        assert_eq!(reconciled.status, "reconciled");
    }
}
