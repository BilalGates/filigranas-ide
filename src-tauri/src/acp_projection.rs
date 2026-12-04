//! Bounded, partial observations of one ACP process. Never conversation history,
//! permissions or execution authority. No I/O, callbacks or external locks here.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

const MAX_HANDLES: usize = 16;
const MAX_EVENTS: usize = 128;
const MAX_RING_BYTES: usize = 64 * 1024;
const MAX_TEXT_BYTES: usize = 64 * 1024;
const MAX_CHUNK_BYTES: usize = 8 * 1024;
const MAX_IDENTITY_BYTES: usize = 4096;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Scope {
    pub host_id: String,
    pub project: String,
    pub session_id: String,
}

impl Scope {
    pub fn bounded(&self) -> bool {
        self.host_id.len() <= 64
            && self.project.len() <= MAX_IDENTITY_BYTES
            && self.session_id.len() <= 20
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Cursor {
    pub scope: Scope,
    pub epoch: String,
    pub generation: String,
    pub sequence: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Delta {
    pub cursor: Cursor,
    pub kind: String,
    pub text: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "status"
)]
pub(crate) enum Read {
    Unavailable {
        scope: Scope,
        reason: String,
    },
    Partial {
        through: Cursor,
        text: Option<String>,
        gap: bool,
        source_closed_observed: bool,
        basis: String,
        oversized_chunks: String,
    },
    Deltas {
        through: Cursor,
        deltas: Vec<Delta>,
    },
    ResyncRequired {
        scope: Scope,
    },
}

pub(crate) struct Budget {
    epoch: String,
    next_generation: AtomicU64,
    active: AtomicUsize,
}

impl Default for Budget {
    fn default() -> Self {
        Self {
            epoch: uuid::Uuid::new_v4().to_string(),
            next_generation: AtomicU64::new(0),
            active: AtomicUsize::new(0),
        }
    }
}

struct Lease(Arc<Budget>);
impl Drop for Lease {
    fn drop(&mut self) {
        self.0.active.fetch_sub(1, Ordering::SeqCst);
    }
}

#[derive(Clone)]
pub(crate) enum Handle {
    Active(Arc<Projection>),
    Unavailable(&'static str),
}

pub(crate) struct Projection {
    scope: Scope,
    epoch: String,
    generation: u64,
    state: Mutex<State>,
    _lease: Lease,
}

struct State {
    sequence: u64,
    text: Option<String>,
    gap: bool,
    closed: bool,
    prompted: bool,
    oversized: u64,
    exhausted: bool,
    ring: VecDeque<(Delta, usize)>,
    bytes: usize,
}

impl Budget {
    // Admission failure only disables projection, never the existing ACP worker.
    pub fn handle(self: &Arc<Self>, scope: Option<Scope>) -> Handle {
        let Some(scope) = scope.filter(Scope::bounded) else {
            return Handle::Unavailable("scope_unavailable");
        };
        let Ok(previous) =
            self.next_generation
                .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_add(1))
        else {
            return Handle::Unavailable("generation_exhausted");
        };
        if self
            .active
            .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| {
                if n < MAX_HANDLES {
                    Some(n + 1)
                } else {
                    None
                }
            })
            .is_err()
        {
            return Handle::Unavailable("projection_budget_exhausted");
        }
        Handle::Active(Arc::new(Projection {
            scope,
            epoch: self.epoch.clone(),
            generation: previous + 1,
            state: Mutex::new(State {
                sequence: 0,
                text: Some(String::with_capacity(MAX_TEXT_BYTES)),
                gap: false,
                closed: false,
                prompted: false,
                oversized: 0,
                exhausted: false,
                ring: VecDeque::new(),
                bytes: 0,
            }),
            _lease: Lease(self.clone()),
        }))
    }
}

impl Projection {
    fn cursor(&self, sequence: u64) -> Cursor {
        Cursor {
            scope: self.scope.clone(),
            epoch: self.epoch.clone(),
            generation: self.generation.to_string(),
            sequence: sequence.to_string(),
        }
    }
}

impl Handle {
    /// The actual ACP emission boundary calls this before publishing. Only
    /// references are inspected until a bounded text chunk has been admitted.
    pub fn observe(&self, msg: &Value) {
        let (kind, text) = match msg["type"].as_str() {
            Some("update")
                if msg.pointer("/update/sessionUpdate").and_then(Value::as_str)
                    == Some("agent_message_chunk")
                    && msg.pointer("/update/content/type").and_then(Value::as_str)
                        == Some("text") =>
            {
                let Some(text) = msg.pointer("/update/content/text").and_then(Value::as_str) else {
                    return;
                };
                ("text", Some(text))
            }
            Some("projection_prompt_started") => ("prompt_started", None),
            Some("turn_end") => ("turn_end_observed", None),
            Some("error") => ("error_observed", None),
            Some("exit") => ("closed_observed", None),
            _ => return,
        };
        let Self::Active(p) = self else { return };
        let Ok(mut state) = p.state.lock() else {
            return;
        };
        // A late worker completion cannot reopen a closed process generation.
        if state.closed {
            return;
        }
        let Some(sequence) = state.sequence.checked_add(1) else {
            state.exhausted = true;
            return;
        };
        let oversized = text.is_some_and(|t| t.len() > MAX_CHUNK_BYTES);
        let mut delta = Delta {
            cursor: p.cursor(sequence),
            kind: if oversized { "gap" } else { kind }.into(),
            text: if oversized {
                None
            } else {
                text.map(str::to_owned)
            },
        };
        let Ok(mut bytes) = serde_json::to_vec(&delta).map(|v| v.len()) else {
            return;
        };
        if oversized || bytes > MAX_RING_BYTES {
            state.oversized = state.oversized.saturating_add(1);
            state.gap = true;
            state.text = None;
            delta.kind = "gap".into();
            delta.text = None;
            bytes = serde_json::to_vec(&delta)
                .map(|v| v.len())
                .unwrap_or(MAX_RING_BYTES + 1);
        } else if kind == "prompt_started" {
            if let Some(text) = &mut state.text {
                text.clear();
            } else {
                state.text = Some(String::with_capacity(MAX_TEXT_BYTES));
            }
            state.gap = false;
            state.prompted = true;
        } else if let (Some(current), Some(text)) = (&mut state.text, text) {
            if text.len() <= MAX_TEXT_BYTES.saturating_sub(current.len()) {
                current.push_str(text);
            } else {
                state.text = None;
                state.gap = true;
                delta.kind = "gap".into();
                delta.text = None;
                bytes = serde_json::to_vec(&delta)
                    .map(|v| v.len())
                    .unwrap_or(MAX_RING_BYTES + 1);
            }
        }
        if kind == "closed_observed" {
            state.closed = true;
        }
        state.sequence = sequence;
        if bytes > MAX_RING_BYTES {
            state.ring.clear();
            state.bytes = 0;
            return;
        }
        while state.ring.len() >= MAX_EVENTS || state.bytes > MAX_RING_BYTES - bytes {
            let Some((_, removed)) = state.ring.pop_front() else {
                break;
            };
            state.bytes -= removed;
        }
        state.bytes += bytes;
        state.ring.push_back((delta, bytes));
    }

    pub fn read(&self, scope: &Scope, after: Option<&Cursor>) -> Read {
        let unavailable = |reason: &str| Read::Unavailable {
            scope: scope.clone(),
            reason: reason.into(),
        };
        let Self::Active(p) = self else {
            let Self::Unavailable(reason) = self else {
                unreachable!()
            };
            return unavailable(reason);
        };
        if p.scope != *scope {
            return unavailable("process_scope_changed");
        }
        let Ok(state) = p.state.lock() else {
            return unavailable("projection_lock_poisoned");
        };
        if state.exhausted {
            return unavailable("sequence_exhausted");
        }
        let through = p.cursor(state.sequence);
        if let Some(after) = after {
            let parsed = after.sequence.parse::<u64>().ok();
            if after.scope != *scope
                || after.epoch != through.epoch
                || after.generation != through.generation
                || parsed.is_none_or(|n| n.to_string() != after.sequence || n > state.sequence)
            {
                return Read::ResyncRequired {
                    scope: scope.clone(),
                };
            }
            let n = parsed.expect("validated cursor");
            if n < state.sequence
                && state.ring.front().is_none_or(|(d, _)| {
                    n < d.cursor.sequence.parse::<u64>().expect("internal sequence") - 1
                })
            {
                return Read::ResyncRequired {
                    scope: scope.clone(),
                };
            }
            return Read::Deltas {
                through,
                deltas: state
                    .ring
                    .iter()
                    .filter(|(d, _)| {
                        d.cursor.sequence.parse::<u64>().expect("internal sequence") > n
                    })
                    .map(|(d, _)| d.clone())
                    .collect(),
            };
        }
        Read::Partial {
            through,
            text: state.text.clone(),
            gap: state.gap,
            source_closed_observed: state.closed,
            basis: if state.prompted {
                "observed_since_prompt_request"
            } else {
                "unreconciled_provider_load_observations"
            }
            .into(),
            oversized_chunks: state.oversized.to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn scope(id: &str) -> Scope {
        Scope {
            host_id: "host".into(),
            project: "/synthetic".into(),
            session_id: id.into(),
        }
    }
    fn text(h: &Handle, s: &str) {
        h.observe(&json!({"type":"update","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":s}}}));
    }
    fn cursor(h: &Handle, s: &Scope) -> Cursor {
        match h.read(s, None) {
            Read::Partial { through, .. } => through,
            _ => panic!("expected partial"),
        }
    }
    fn value(h: &Handle, s: &Scope) -> Value {
        serde_json::to_value(h.read(s, None)).unwrap()
    }

    #[test]
    fn load_is_unreconciled_and_prompt_boundary_clears_only_observed_text() {
        let b = Arc::new(Budget::default());
        let s = scope("1");
        let h = b.handle(Some(s.clone()));
        text(&h, "historical replay");
        assert_eq!(
            value(&h, &s)["basis"],
            "unreconciled_provider_load_observations"
        );
        h.observe(&json!({"type":"projection_prompt_started"}));
        text(&h, "live");
        let snapshot = value(&h, &s);
        assert_eq!(snapshot["basis"], "observed_since_prompt_request");
        assert_eq!(snapshot["text"], "live");
        assert_eq!(snapshot["status"], "partial");
        h.observe(&json!({"type":"turn_end"}));
        assert_eq!(value(&h, &s)["text"], "live");
        let before = cursor(&h, &s);
        h.observe(&json!({"type":"permission","requestId":"reused"}));
        assert_eq!(cursor(&h, &s), before);
        assert!(!snapshot.as_object().unwrap().contains_key("permissions"));
        h.observe(&json!({"type":"projection_prompt_started"}));
        assert_eq!(value(&h, &s)["text"], "");
    }

    #[test]
    fn replay_is_contiguous_repeatable_and_scope_epoch_generation_future_require_resync() {
        let b = Arc::new(Budget::default());
        let s = scope("1");
        let h = b.handle(Some(s.clone()));
        let start = cursor(&h, &s);
        text(&h, "a");
        text(&h, "b");
        let first = serde_json::to_value(h.read(&s, Some(&start))).unwrap();
        assert_eq!(
            first,
            serde_json::to_value(h.read(&s, Some(&start))).unwrap()
        );
        assert_eq!(first["deltas"][0]["cursor"]["sequence"], "1");
        assert_eq!(first["deltas"][1]["cursor"]["sequence"], "2");
        for field in ["scope", "epoch", "generation", "sequence"] {
            let mut bad = start.clone();
            match field {
                "scope" => bad.scope = scope("2"),
                "epoch" => bad.epoch = "old".into(),
                "generation" => bad.generation = "old".into(),
                _ => bad.sequence = "3".into(),
            }
            assert!(matches!(
                h.read(&s, Some(&bad)),
                Read::ResyncRequired { .. }
            ));
        }
        for sequence in ["01", "-1", "18446744073709551616"] {
            let bad = Cursor {
                sequence: sequence.into(),
                ..start.clone()
            };
            assert!(matches!(
                h.read(&s, Some(&bad)),
                Read::ResyncRequired { .. }
            ));
        }
    }

    #[test]
    fn oversize_has_explicit_gap_and_bounded_ring_without_retaining_huge_text() {
        let b = Arc::new(Budget::default());
        let s = scope("1");
        let h = b.handle(Some(s.clone()));
        let before = cursor(&h, &s);
        text(&h, &"x".repeat(MAX_CHUNK_BYTES + 1));
        text(&h, "suffix");
        let snapshot = value(&h, &s);
        assert_eq!(snapshot["gap"], true);
        assert!(snapshot["text"].is_null());
        assert_eq!(snapshot["oversizedChunks"], "1");
        let Read::Deltas { deltas, .. } = h.read(&s, Some(&before)) else {
            panic!("expected gap delta")
        };
        assert_eq!(deltas[0].kind, "gap");
        assert_eq!(deltas[0].text, None);
        let Handle::Active(p) = &h else {
            unreachable!()
        };
        let state = p.state.lock().unwrap();
        assert!(state.bytes <= MAX_RING_BYTES);
        assert_eq!(
            state.bytes,
            state.ring.iter().map(|(_, n)| n).sum::<usize>()
        );
        drop(state);
        h.observe(&json!({"type":"projection_prompt_started"}));
        text(&h, "fresh");
        assert_eq!(value(&h, &s)["gap"], false);
        assert_eq!(value(&h, &s)["text"], "fresh");
    }

    #[test]
    fn event_and_byte_retention_never_returns_a_suffix_as_complete_replay() {
        let b = Arc::new(Budget::default());
        let s = scope("1");
        let h = b.handle(Some(s.clone()));
        let start = cursor(&h, &s);
        for _ in 0..MAX_EVENTS + 1 {
            text(&h, "a");
        }
        assert!(matches!(
            h.read(&s, Some(&start)),
            Read::ResyncRequired { .. }
        ));
        let Handle::Active(p) = &h else {
            unreachable!()
        };
        assert_eq!(p.state.lock().unwrap().ring.len(), MAX_EVENTS);
        let start = cursor(&h, &s);
        for _ in 0..16 {
            text(&h, &"\\\n".repeat(MAX_CHUNK_BYTES / 2));
        }
        assert!(matches!(
            h.read(&s, Some(&start)),
            Read::ResyncRequired { .. }
        ));
        let state = p.state.lock().unwrap();
        assert!(state.ring.len() <= MAX_EVENTS);
        assert!(state.bytes <= MAX_RING_BYTES);
        assert!(state.gap);
        assert_eq!(state.text, None);
    }

    #[test]
    fn global_admission_is_bounded_and_releases_only_after_last_owner_without_blocking_emit() {
        let b = Arc::new(Budget::default());
        let mut handles: Vec<_> = (0..MAX_HANDLES)
            .map(|id| b.handle(Some(scope(&id.to_string()))))
            .collect();
        assert_eq!(b.active.load(Ordering::SeqCst), MAX_HANDLES);
        let denied = b.handle(Some(scope("overflow")));
        assert!(matches!(
            denied,
            Handle::Unavailable("projection_budget_exhausted")
        ));
        let retained = handles.pop().unwrap();
        let callback = retained.clone();
        drop(retained);
        assert_eq!(b.active.load(Ordering::SeqCst), MAX_HANDLES);
        denied.observe(&json!({"type":"projection_prompt_started"}));
        assert!(matches!(
            denied.read(&scope("overflow"), None),
            Read::Unavailable { .. }
        ));
        drop(callback);
        assert_eq!(b.active.load(Ordering::SeqCst), MAX_HANDLES - 1);
        assert!(matches!(b.handle(Some(scope("new"))), Handle::Active(_)));
        drop(handles);
        assert_eq!(b.active.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn process_replacement_and_resource_isolation_cannot_inherit_old_text_or_permission() {
        let b = Arc::new(Budget::default());
        let a = scope("1");
        let other = scope("2");
        let old = b.handle(Some(a.clone()));
        let peer = b.handle(Some(other.clone()));
        text(&old, "old");
        text(&peer, "peer");
        let prior = cursor(&old, &a);
        let replacement = b.handle(Some(a.clone()));
        assert!(matches!(
            replacement.read(&a, Some(&prior)),
            Read::ResyncRequired { .. }
        ));
        text(&old, "late old producer");
        assert_eq!(value(&replacement, &a)["text"], "");
        assert_eq!(value(&peer, &other)["text"], "peer");
        assert!(matches!(old.read(&other, None), Read::Unavailable { .. }));
        old.observe(&json!({"type":"exit"}));
        let closed = cursor(&old, &a);
        text(&old, "late");
        old.observe(&json!({"type":"turn_end"}));
        assert_eq!(cursor(&old, &a), closed);
        assert_eq!(value(&old, &a)["sourceClosedObserved"], true);
    }

    #[test]
    fn counters_are_decimal_strings_and_never_wrap_or_mutate_text_on_overflow() {
        let b = Arc::new(Budget::default());
        let s = scope("1");
        let h = b.handle(Some(s.clone()));
        let Handle::Active(p) = &h else {
            unreachable!()
        };
        p.state.lock().unwrap().sequence = 9_007_199_254_740_992;
        text(&h, "safe");
        assert_eq!(value(&h, &s)["through"]["sequence"], "9007199254740993");
        p.state.lock().unwrap().sequence = u64::MAX;
        text(&h, "discarded");
        let snapshot = value(&h, &s);
        assert_eq!(snapshot["status"], "unavailable");
        assert_eq!(snapshot["reason"], "sequence_exhausted");
        assert_eq!(p.state.lock().unwrap().text.as_deref(), Some("safe"));
        b.next_generation.store(u64::MAX, Ordering::SeqCst);
        assert!(matches!(
            b.handle(Some(s)),
            Handle::Unavailable("generation_exhausted")
        ));
    }
}
