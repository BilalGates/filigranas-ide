//! Test-only hypothesis. No production reservation, provider proof or schema migration.
//! SQLite probe_* tables exist only in disposable fixtures created below.
use crate::{autoapprove, db, project_identity, runs, work};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Barrier},
    thread,
    time::Duration,
};

#[derive(Clone, Debug)]
struct Token {
    host: String,
    checkout: String,
    run: i64,
    generation: i64,
}
#[derive(Clone, Copy)]
enum Access {
    Writer,
    ReadOnlyClaim,
    ReadOnlyFixtureGate,
}
#[derive(Debug)]
struct Admission {
    run: i64,
    token: Option<Token>,
}
#[derive(Debug)]
struct FixtureExit {
    run: i64,
    generation: i64,
}

struct Fixture {
    root: PathBuf,
    project: String,
    host: String,
    a: i64,
    b: i64,
    parent: i64,
}
impl Fixture {
    fn new() -> Self {
        let root =
            std::env::temp_dir().join(format!("filigranas-writer-probe-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("project/.git")).unwrap();
        std::fs::create_dir_all(root.join("project/area-a")).unwrap();
        std::fs::create_dir_all(root.join("project/area-b")).unwrap();
        let root = crate::paths::canonical(&root).unwrap();
        let project = crate::paths::to_string(&root.join("project"));
        let conn = db::open(&root.join("probe.db")).unwrap();
        db::set_setting(&conn, "root", &crate::paths::to_string(&root)).unwrap();
        let host = db::host_id(&conn).unwrap();
        let project_id = project_identity::register(&conn, &project).unwrap();
        let parent = db::create_session(&conn, &project, "claude", "fixture-parent", &["PM"])
            .unwrap()
            .id;
        let a = db::create_session(&conn, &project, "claude", "fixture-a", &["A"])
            .unwrap()
            .id;
        let b = db::create_session(&conn, &project, "claude", "fixture-b", &["B"])
            .unwrap()
            .id;
        for id in [a, b] {
            db::set_session_delegated_by_pm(&conn, id, Some(parent), Some("fixture child"))
                .unwrap();
        }
        // Metadata fixture only: no Git or native providers are launched. The delegated
        // before_turn path is the existing production path and does not run Git here.
        conn.execute("INSERT INTO work_sessions(id,project,project_id,objective,branch,state) VALUES(1,?1,?2,'probe','fixture','active')",params![project,project_id]).unwrap();
        work::assign(&conn, &project, a, vec!["area-a".into()]).unwrap();
        work::assign(&conn, &project, b, vec!["area-b".into()]).unwrap();
        // Parent also uses the production delegated path so this fixture can exercise
        // admission/waiting without creating a real PM process or invoking Git.
        db::set_session_delegated_by_pm(&conn, parent, None, Some("fixture coordinator")).unwrap();
        conn.execute_batch("CREATE TABLE probe_checkout_claims (
            host TEXT NOT NULL,checkout TEXT NOT NULL,run INTEGER NOT NULL UNIQUE REFERENCES task_runs(id),
            generation INTEGER NOT NULL,uncertain INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(host,checkout))").unwrap();
        Self {
            root,
            project,
            host,
            a,
            b,
            parent,
        }
    }
    fn conn(&self) -> Connection {
        let conn = Connection::open(self.root.join("probe.db")).unwrap();
        conn.busy_timeout(Duration::from_secs(1)).unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        conn
    }
    fn distinct_checkout(&self) {
        let path = self.root.join("other-checkout");
        std::fs::create_dir_all(&path).unwrap();
        db::set_session_worktree(
            &self.conn(),
            self.b,
            &crate::paths::to_string(&path),
            "fixture",
            "main",
            "fixture-base",
        )
        .unwrap();
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

fn begin_current(conn: &mut Connection, project: &str, session: i64) -> Result<i64, String> {
    let tx = conn.transaction().map_err(crate::err)?;
    let run = runs::begin(
        &tx,
        project,
        &runs::session_scope(session),
        "claude",
        Some(session),
        None,
    )?;
    tx.commit().map_err(crate::err)?;
    Ok(run)
}

/// Hypothetical admission integrated with the existing run transaction. No provider
/// starts in this module. ReadOnlyClaim grants no exception; the one reader exception
/// is exclusively the instrumented fixture gate, never a native capability assertion.
fn admit(
    conn: &mut Connection,
    session: i64,
    access: Access,
    prepared: Option<i64>,
) -> Result<Admission, String> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(crate::err)?;
    let s = db::session(&tx, session)
        .map_err(crate::err)?
        .ok_or("missing session")?;
    project_identity::authorized_id_for_path(&tx, &s.project)?;
    let host = db::get_setting(&tx, "runtime.host-id")
        .map_err(crate::err)?
        .ok_or("missing host")?;
    if !db::valid_identity_uuid(&host) {
        return Err("invalid host".into());
    }
    if !Path::new(s.cwd()).is_dir() {
        return Err("checkout directory unavailable".into());
    }
    let checkout =
        crate::paths::to_string(&crate::paths::canonical(Path::new(s.cwd())).map_err(crate::err)?);
    let run = runs::begin_prepared(
        &tx,
        &s.project,
        &runs::session_scope(session),
        &s.engine,
        Some(session),
        None,
        prepared,
    )?;
    let token = if matches!(access, Access::ReadOnlyFixtureGate) {
        None
    } else {
        // Checking/inserting separately outside this transaction would not be atomic.
        let inserted = tx.execute(
            "INSERT INTO probe_checkout_claims(host,checkout,run,generation) VALUES(?1,?2,?3,1)",
            params![host, checkout, run],
        );
        match inserted {
            Ok(1) => Some(Token {
                host,
                checkout,
                run,
                generation: 1,
            }),
            Err(rusqlite::Error::SqliteFailure(code, _))
                if code.code == rusqlite::ErrorCode::ConstraintViolation =>
            {
                return Err("checkout_writer_busy".into())
            }
            Err(error) => return Err(crate::err(error)),
            other => return Err(format!("unexpected insertion: {other:?}")),
        }
    };
    tx.commit().map_err(crate::err)?;
    Ok(Admission { run, token })
}
fn uncertain(conn: &Connection, token: &Token, reattach: bool) -> Token {
    let generation = token.generation + i64::from(reattach);
    assert_eq!(
        conn.execute(
            "UPDATE probe_checkout_claims SET uncertain=1,generation=?5
        WHERE host=?1 AND checkout=?2 AND run=?3 AND generation=?4",
            params![
                token.host,
                token.checkout,
                token.run,
                token.generation,
                generation
            ]
        )
        .unwrap(),
        1
    );
    Token {
        generation,
        ..token.clone()
    }
}
fn joined_fixture(token: &Token, worker: thread::JoinHandle<()>) -> FixtureExit {
    worker.join().unwrap();
    FixtureExit {
        run: token.run,
        generation: token.generation,
    }
}
/// A stopped/paused row, timeout, UI detach or elapsed clock is deliberately not
/// an argument. Only the matching test worker's joined exit can authorize release.
fn finish_fixture(conn: &Connection, token: &Token, proof: FixtureExit) -> bool {
    if proof.run != token.run || proof.generation != token.generation {
        return false;
    }
    let held=conn.query_row("SELECT run FROM probe_checkout_claims WHERE host=?1 AND checkout=?2 AND run=?3 AND generation=?4",params![token.host,token.checkout,token.run,token.generation],|r|r.get::<_,i64>(0)).optional().unwrap().is_some();
    if !held {
        return false;
    }
    runs::finish(conn, token.run, "completed").unwrap();
    // Crash between finish and delete retains a conservative reservation, not a
    // false vacancy. Reconciliation remains future production work.
    conn.execute("DELETE FROM probe_checkout_claims WHERE host=?1 AND checkout=?2 AND run=?3 AND generation=?4
        AND EXISTS(SELECT 1 FROM task_runs WHERE id=?3 AND ended_ms IS NOT NULL)",params![token.host,token.checkout,token.run,token.generation]).unwrap()==1
}
fn fixture_edit(cwd: &Path, path: &Path, mode: autoapprove::Mode, value: &str) -> bool {
    let decision = autoapprove::evaluate(
        mode,
        cwd,
        autoapprove::Kind::Edit,
        &[crate::paths::to_string(path)],
        None,
    );
    if decision != autoapprove::PolicyDecision::Allow {
        return false;
    }
    std::fs::write(path, value).unwrap();
    true
}

#[test]
fn baseline_current_runs_admit_two_writers_and_assignments_are_not_a_write_barrier() {
    let f = Fixture::new();
    let mut conn = f.conn();
    let a = begin_current(&mut conn, &f.project, f.a).unwrap();
    let b = begin_current(&mut conn, &f.project, f.b).unwrap();
    assert_ne!(a, b);
    assert_eq!(runs::technical_active(&conn, &f.project).unwrap(), 2);
    let sa = db::session(&conn, f.a).unwrap().unwrap();
    let sb = db::session(&conn, f.b).unwrap().unwrap();
    assert_eq!(sa.cwd(), sb.cwd());
    let work = work::current(&conn, &f.project).unwrap().unwrap();
    assert_eq!(
        work.agents
            .iter()
            .find(|x| x.session_id == f.a)
            .unwrap()
            .paths,
        vec!["area-a"]
    );
    assert_eq!(
        work.agents
            .iter()
            .find(|x| x.session_id == f.b)
            .unwrap()
            .paths,
        vec!["area-b"]
    );
    let shared = Path::new(&f.project).join("outside-assigned-areas.txt");
    assert!(fixture_edit(
        Path::new(sa.cwd()),
        &shared,
        autoapprove::Mode::Full,
        "writer-a"
    ));
    assert!(fixture_edit(
        Path::new(sb.cwd()),
        &shared,
        autoapprove::Mode::Full,
        "writer-b"
    ));
    assert_eq!(std::fs::read_to_string(shared).unwrap(), "writer-b");
    // This is a passing reproduction of the current admission/policy gap, not
    // evidence of two real providers or a red test left in the ordinary suite.
}
#[test]
fn candidate_busy_checkout_rolls_back_run_but_preserves_prepared_intention() {
    let f = Fixture::new();
    let mut conn = f.conn();
    let first = admit(&mut conn, f.a, Access::Writer, None).unwrap();
    assert!(admit(&mut conn, f.b, Access::Writer, None)
        .unwrap_err()
        .contains("checkout_writer_busy"));
    assert!(!runs::session_active(&conn, f.b).unwrap());
    assert_eq!(
        conn.query_row("SELECT COUNT(*) FROM task_runs", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
    let prepared = runs::prepare(
        &conn,
        &f.project,
        &runs::session_scope(f.b),
        "claude",
        Some(f.b),
        None,
        "literal intention",
        false,
    )
    .unwrap();
    assert!(admit(&mut conn, f.b, Access::Writer, Some(prepared)).is_err());
    assert_eq!(
        conn.query_row(
            "SELECT outcome||'|'||prompt FROM task_runs WHERE id=?1",
            [prepared],
            |r| r.get::<_, String>(0)
        )
        .unwrap(),
        "preparing|literal intention"
    );
    assert_eq!(
        conn.query_row("SELECT run FROM probe_checkout_claims", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        first.run
    );
}
#[test]
fn candidate_race_uses_two_connections_and_one_writer_wins() {
    let f = Fixture::new();
    let mut ca = f.conn();
    let mut cb = f.conn();
    let barrier = Arc::new(Barrier::new(3));
    let ba = barrier.clone();
    let a = f.a;
    let ta = thread::spawn(move || {
        ba.wait();
        admit(&mut ca, a, Access::Writer, None)
    });
    let bb = barrier.clone();
    let b = f.b;
    let tb = thread::spawn(move || {
        bb.wait();
        admit(&mut cb, b, Access::Writer, None)
    });
    barrier.wait();
    let results = [ta.join().unwrap(), tb.join().unwrap()];
    assert_eq!(results.iter().filter(|x| x.is_ok()).count(), 1);
    assert_eq!(
        results
            .iter()
            .filter(|x| matches!(x,Err(e) if e=="checkout_writer_busy"))
            .count(),
        1
    );
    let conn = f.conn();
    assert_eq!(
        conn.query_row(
            "SELECT COUNT(*) FROM task_runs WHERE ended_ms IS NULL",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        1
    );
    assert_eq!(
        conn.query_row("SELECT COUNT(*) FROM probe_checkout_claims", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        1
    );
}
#[cfg(unix)]
#[test]
fn candidate_canonical_aliases_share_the_same_checkout_reservation() {
    let f = Fixture::new();
    let alias = f.root.join("checkout-alias");
    std::os::unix::fs::symlink(&f.project, &alias).unwrap();
    db::set_session_worktree(
        &f.conn(),
        f.b,
        &crate::paths::to_string(&alias),
        "fixture",
        "main",
        "fixture-base",
    )
    .unwrap();
    let mut conn = f.conn();
    admit(&mut conn, f.a, Access::Writer, None).unwrap();
    assert!(admit(&mut conn, f.b, Access::Writer, None)
        .unwrap_err()
        .contains("checkout_writer_busy"));
    assert!(!runs::session_active(&conn, f.b).unwrap());
}
#[test]
fn candidate_two_checkouts_can_be_admitted_in_parallel() {
    let f = Fixture::new();
    f.distinct_checkout();
    let mut ca = f.conn();
    let mut cb = f.conn();
    let barrier = Arc::new(Barrier::new(3));
    let ba = barrier.clone();
    let a = f.a;
    let ta = thread::spawn(move || {
        ba.wait();
        admit(&mut ca, a, Access::Writer, None)
    });
    let bb = barrier.clone();
    let b = f.b;
    let tb = thread::spawn(move || {
        bb.wait();
        admit(&mut cb, b, Access::Writer, None)
    });
    barrier.wait();
    let a = ta.join().unwrap().unwrap().token.unwrap();
    let b = tb.join().unwrap().unwrap().token.unwrap();
    assert_eq!(a.host, b.host);
    assert_ne!(a.checkout, b.checkout);
    assert_eq!(
        f.conn()
            .query_row("SELECT COUNT(*) FROM probe_checkout_claims", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        2
    );
}
#[test]
fn candidate_pause_recovery_and_reattach_do_not_prove_exit() {
    let f = Fixture::new();
    let mut conn = f.conn();
    let admitted = admit(&mut conn, f.a, Access::Writer, None).unwrap();
    let token = admitted.token.unwrap();
    let (release, wait) = std::sync::mpsc::channel();
    let worker = thread::spawn(move || {
        wait.recv_timeout(Duration::from_secs(2)).unwrap();
    });
    db::set_session_paused(&conn, f.a, Some("fixture pause requested")).unwrap();
    runs::phase(&conn, admitted.run, "waiting_approval").unwrap();
    let token = uncertain(&conn, &token, true);
    runs::recovery(&conn).unwrap(); // ended_ms is not liveness/exit proof.
    drop(conn);
    let mut conn = f.conn(); // A new connection still observes the conservative claim.
    assert!(admit(&mut conn, f.b, Access::Writer, None).is_err());
    assert!(!worker.is_finished());
    release.send(()).unwrap();
    let proof = joined_fixture(&token, worker);
    assert!(finish_fixture(&conn, &token, proof));
    assert!(admit(&mut conn, f.b, Access::Writer, None).is_ok());
}
#[test]
fn candidate_stale_generation_and_old_owner_cannot_release_current_owner() {
    let f = Fixture::new();
    let mut conn = f.conn();
    let old = admit(&mut conn, f.a, Access::Writer, None)
        .unwrap()
        .token
        .unwrap();
    let current = uncertain(&conn, &old, true);
    let stale = joined_fixture(&old, thread::spawn(|| {}));
    assert!(!finish_fixture(&conn, &old, stale));
    assert!(runs::session_active(&conn, f.a).unwrap());
    let proof = joined_fixture(&current, thread::spawn(|| {}));
    assert!(finish_fixture(&conn, &current, proof));
    let next = admit(&mut conn, f.b, Access::Writer, None)
        .unwrap()
        .token
        .unwrap();
    let late = joined_fixture(&old, thread::spawn(|| {}));
    assert!(!finish_fixture(&conn, &old, late));
    assert_eq!(
        conn.query_row("SELECT run FROM probe_checkout_claims", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        next.run
    );
}
#[test]
fn candidate_pm_without_effective_readonly_blocks_child_while_waiting() {
    let f = Fixture::new();
    let mut conn = f.conn();
    admit(&mut conn, f.parent, Access::ReadOnlyClaim, None).unwrap();
    assert!(admit(&mut conn, f.a, Access::Writer, None).is_err());
    // Waiting for the blocked child cannot complete the parent. The candidate
    // exposes this deadlock; it does not solve it by dropping the parent's claim.
    assert!(runs::session_active(&conn, f.parent).unwrap());
    assert_eq!(
        conn.query_row("SELECT COUNT(*) FROM probe_checkout_claims", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        1
    );
}
#[test]
fn candidate_only_fixture_effective_readonly_gate_allows_reader_with_writer() {
    let f = Fixture::new();
    let mut conn = f.conn();
    let reader = admit(&mut conn, f.parent, Access::ReadOnlyFixtureGate, None).unwrap();
    assert!(reader.token.is_none());
    assert!(admit(&mut conn, f.a, Access::Writer, None).is_ok());
    let target = Path::new(&f.project).join("readonly-probe.txt");
    assert!(!fixture_edit(
        Path::new(&f.project),
        &target,
        autoapprove::Mode::ReadOnly,
        "must not write"
    ));
    assert!(!target.exists());
    assert!(fixture_edit(
        Path::new(&f.project),
        &target,
        autoapprove::Mode::Full,
        "writer"
    ));
    assert!(!fixture_edit(
        Path::new(&f.project),
        &target,
        autoapprove::Mode::ReadOnly,
        "must not overwrite"
    ));
    assert_eq!(std::fs::read_to_string(target).unwrap(), "writer");
    assert_eq!(
        f.host,
        db::get_setting(&conn, "runtime.host-id").unwrap().unwrap()
    );
    // This proves the controlled fixture gate only, not a provider honoring its
    // settings, personal plugins, permissions, sandbox, resume or tool protocol.
}
