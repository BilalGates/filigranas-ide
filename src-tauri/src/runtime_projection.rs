//! Test-only text projection experiment. No IPC, AppState or live ACP worker uses it.
//! The snapshot describes text observed here, never provider history, permissions,
//! execution state or a durable/complete conversation. No external lock or I/O is
//! taken while `resources` is held. Publication would happen after append returns.
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Cursor {
    resource: String,
    epoch: String,
    generation: String,
    sequence: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct Delta {
    cursor: Cursor,
    text: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Snapshot {
    through: Cursor,
    /// None means text exceeded its own budget; it must not be shown as complete.
    text: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
enum Replay {
    Deltas(Vec<Delta>),
    ResyncRequired,
}

struct Resource {
    generation: u64,
    sequence: u64,
    text: Option<String>,
    ring: VecDeque<(Delta, usize)>,
    bytes: usize,
}

impl Default for Resource {
    fn default() -> Self {
        Self {
            generation: 1,
            sequence: 0,
            text: Some(String::new()),
            ring: VecDeque::new(),
            bytes: 0,
        }
    }
}

struct Projection {
    epoch: String,
    max_events: usize,
    max_bytes: usize,
    max_text_bytes: usize,
    resources: Mutex<HashMap<String, Resource>>,
}

impl Projection {
    fn new(max_events: usize, max_bytes: usize, max_text_bytes: usize) -> Self {
        Self {
            epoch: uuid::Uuid::new_v4().to_string(),
            max_events,
            max_bytes,
            max_text_bytes,
            resources: Mutex::new(HashMap::new()),
        }
    }

    fn cursor(&self, resource: &str, state: &Resource) -> Cursor {
        Cursor {
            resource: resource.into(),
            epoch: self.epoch.clone(),
            generation: state.generation.to_string(),
            sequence: state.sequence.to_string(),
        }
    }

    /// A fixture boundary for the existing ACP shape, not an integration with ACP.
    fn append_acp(&self, resource: &str, update: &serde_json::Value) -> Result<Delta, String> {
        if update["sessionUpdate"] != "agent_message_chunk" || update["content"]["type"] != "text" {
            return Err("only ACP text chunks belong to this experiment".into());
        }
        let text = update["content"]["text"].as_str().ok_or("missing text")?;
        let mut resources = self
            .resources
            .lock()
            .map_err(|_| "projection lock poisoned")?;
        let state = resources.entry(resource.into()).or_default();
        let sequence = state.sequence.checked_add(1).ok_or("sequence exhausted")?;
        let delta = Delta {
            cursor: Cursor {
                sequence: sequence.to_string(),
                ..self.cursor(resource, state)
            },
            text: text.into(),
        };
        // Account the full UTF-8 serialized envelope, including escaping/identity.
        let bytes = serde_json::to_vec(&delta).map_err(|e| e.to_string())?.len();
        state.sequence = sequence;
        if let Some(current) = &mut state.text {
            if text.len() <= self.max_text_bytes.saturating_sub(current.len()) {
                current.push_str(text);
            } else {
                state.text = None;
            }
        }
        if self.max_events == 0 || bytes > self.max_bytes {
            // An oversized event creates a retention gap; do not retain its suffix.
            state.ring.clear();
            state.bytes = 0;
        } else {
            while state.ring.len() >= self.max_events || state.bytes > self.max_bytes - bytes {
                let (_, removed) = state
                    .ring
                    .pop_front()
                    .expect("budget implies a retained event");
                state.bytes -= removed;
            }
            state.bytes += bytes;
            state.ring.push_back((delta.clone(), bytes));
        }
        Ok(delta)
    }

    fn snapshot(&self, resource: &str) -> Result<Snapshot, String> {
        let mut resources = self
            .resources
            .lock()
            .map_err(|_| "projection lock poisoned")?;
        let state = resources.entry(resource.into()).or_default();
        Ok(Snapshot {
            through: self.cursor(resource, state),
            text: state.text.clone(),
        })
    }

    fn replay(&self, resource: &str, after: &Cursor) -> Result<Replay, String> {
        let resources = self
            .resources
            .lock()
            .map_err(|_| "projection lock poisoned")?;
        let Some(state) = resources.get(resource) else {
            return Ok(Replay::ResyncRequired);
        };
        let current = self.cursor(resource, state);
        let sequence = after.sequence.parse::<u64>().ok();
        if after.resource != resource
            || after.epoch != current.epoch
            || after.generation != current.generation
            || sequence.is_none_or(|n| n.to_string() != after.sequence || n > state.sequence)
        {
            return Ok(Replay::ResyncRequired);
        }
        let sequence = sequence.expect("validated above");
        if sequence == state.sequence {
            return Ok(Replay::Deltas(vec![]));
        }
        let Some((oldest, _)) = state.ring.front() else {
            return Ok(Replay::ResyncRequired);
        };
        let first = oldest
            .cursor
            .sequence
            .parse::<u64>()
            .expect("internally generated sequence");
        if sequence < first - 1 {
            return Ok(Replay::ResyncRequired);
        }
        // Internal append is serialized and retention only removes a prefix.
        Ok(Replay::Deltas(
            state
                .ring
                .iter()
                .filter(|(d, _)| {
                    d.cursor.sequence.parse::<u64>().expect("internal sequence") > sequence
                })
                .map(|(d, _)| d.clone())
                .collect(),
        ))
    }

    fn reset_generation(&self, resource: &str) -> Result<Snapshot, String> {
        let mut resources = self
            .resources
            .lock()
            .map_err(|_| "projection lock poisoned")?;
        let state = resources.entry(resource.into()).or_default();
        let generation = state
            .generation
            .checked_add(1)
            .ok_or("generation exhausted")?;
        *state = Resource {
            generation,
            ..Resource::default()
        };
        Ok(Snapshot {
            through: self.cursor(resource, state),
            text: state.text.clone(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::{Arc, Barrier};

    fn append(p: &Projection, resource: &str, text: &str) -> Delta {
        p.append_acp(
            resource,
            &json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":text}}),
        )
        .unwrap()
    }

    fn deltas(p: &Projection, resource: &str, cursor: &Cursor) -> Vec<Delta> {
        match p.replay(resource, cursor).unwrap() {
            Replay::Deltas(events) => events,
            Replay::ResyncRequired => panic!("expected contiguous replay"),
        }
    }

    // Fixture consumer: stale duplicates are ignored; a gap demands replay before
    // displaying the received suffix. It never guesses completeness from text.
    fn consume(snapshot: &mut Snapshot, event: &Delta) -> bool {
        let current = &snapshot.through;
        if current.resource != event.cursor.resource
            || current.epoch != event.cursor.epoch
            || current.generation != event.cursor.generation
        {
            return false;
        }
        let sequence: u64 = event.cursor.sequence.parse().unwrap();
        let through: u64 = current.sequence.parse().unwrap();
        if sequence <= through {
            return true;
        }
        if sequence != through + 1 {
            return false;
        }
        // A truncated snapshot is never a valid base for a complete projection.
        let Some(text) = snapshot.text.as_mut() else {
            return false;
        };
        text.push_str(&event.text);
        snapshot.through = event.cursor.clone();
        true
    }

    #[test]
    fn snapshot_between_appends_and_delayed_publication_reconstructs_once() {
        let p = Arc::new(Projection::new(8, 8192, 8192));
        let before = p.snapshot("A").unwrap();
        let appended = Arc::new(Barrier::new(2));
        let publish = Arc::new(Barrier::new(2));
        let worker = {
            let (p, appended, publish) = (p.clone(), appended.clone(), publish.clone());
            std::thread::spawn(move || {
                let first = append(&p, "A", "prefijo ");
                appended.wait();
                publish.wait();
                first
            })
        };
        appended.wait(); // The first append committed, but delivery is still blocked.
        let mut between = p.snapshot("A").unwrap();
        assert_eq!(between.text.as_deref(), Some("prefijo "));
        let second = append(&p, "A", "sufijo");
        assert!(consume(&mut between, &second));
        publish.wait();
        let first = worker.join().unwrap();
        assert!(consume(&mut between, &first));
        assert_eq!(between.text.as_deref(), Some("prefijo sufijo"));
        assert_eq!(between, p.snapshot("A").unwrap());
        let mut early = before.clone();
        assert!(
            !consume(&mut early, &second),
            "out-of-order suffix requires replay"
        );
        assert_eq!(early, before);
        for event in deltas(&p, "A", &early.through) {
            assert!(consume(&mut early, &event));
        }
        assert!(consume(&mut early, &second));
        assert_eq!(early, between);
    }

    #[test]
    fn repeated_cursors_are_idempotent_and_future_or_invalid_cursors_resync() {
        let p = Projection::new(8, 8192, 8192);
        let start = p.snapshot("A").unwrap();
        append(&p, "A", "a");
        append(&p, "A", "b");
        let events = deltas(&p, "A", &start.through);
        assert_eq!(events, deltas(&p, "A", &start.through));
        assert_eq!(
            events
                .iter()
                .map(|d| d.cursor.sequence.as_str())
                .collect::<Vec<_>>(),
            ["1", "2"]
        );
        assert!(deltas(&p, "A", &events[1].cursor).is_empty());
        for sequence in ["3", "-1", "01", "18446744073709551616"] {
            let cursor = Cursor {
                sequence: sequence.into(),
                ..start.through.clone()
            };
            assert_eq!(p.replay("A", &cursor).unwrap(), Replay::ResyncRequired);
        }
    }

    #[test]
    fn event_retention_requires_resync_only_before_oldest_contiguous_cursor() {
        let p = Projection::new(2, 8192, 8192);
        let start = p.snapshot("A").unwrap();
        let first = append(&p, "A", "1");
        append(&p, "A", "2");
        append(&p, "A", "3");
        assert_eq!(
            p.replay("A", &start.through).unwrap(),
            Replay::ResyncRequired
        );
        assert_eq!(deltas(&p, "A", &first.cursor).len(), 2);
        assert_eq!(p.snapshot("A").unwrap().text.as_deref(), Some("123"));
    }

    #[test]
    fn bytes_count_full_encoded_envelope_and_oversized_event_leaves_no_false_suffix() {
        let p = Projection::new(8, 8192, 8192);
        let start = p.snapshot("á").unwrap();
        let first = append(&p, "á", "\"é\n");
        let bytes = serde_json::to_vec(&first).unwrap().len();
        // Adjust capacity to exactly one encoded event (same-length counters).
        let mut p = p;
        p.max_bytes = bytes;
        let second = append(&p, "á", "\"é\n");
        assert_eq!(
            deltas(&p, "á", &first.cursor),
            std::slice::from_ref(&second)
        );
        assert_eq!(
            p.replay("á", &start.through).unwrap(),
            Replay::ResyncRequired
        );
        let big = append(&p, "á", &"x".repeat(bytes + 1));
        assert_eq!(
            p.replay("á", &second.cursor).unwrap(),
            Replay::ResyncRequired
        );
        assert!(deltas(&p, "á", &big.cursor).is_empty());
        let later = append(&p, "á", "x");
        assert_eq!(deltas(&p, "á", &big.cursor), [later]);
        assert_eq!(
            p.replay("á", &second.cursor).unwrap(),
            Replay::ResyncRequired
        );
        let resources = p.resources.lock().unwrap();
        let state = &resources["á"];
        assert!(state.bytes <= bytes);
        assert_eq!(
            state.bytes,
            state.ring.iter().map(|(_, n)| n).sum::<usize>()
        );
    }

    #[test]
    fn zero_budgets_and_projection_overflow_are_explicit() {
        let p = Projection::new(0, 0, 3);
        let start = p.snapshot("A").unwrap();
        let first = append(&p, "A", "abc");
        assert_eq!(p.snapshot("A").unwrap().text.as_deref(), Some("abc"));
        append(&p, "A", "d");
        assert_eq!(p.snapshot("A").unwrap().text, None);
        assert_eq!(
            p.replay("A", &start.through).unwrap(),
            Replay::ResyncRequired
        );
        assert_eq!(
            p.replay("A", &first.cursor).unwrap(),
            Replay::ResyncRequired
        );
        assert!(p.resources.lock().unwrap()["A"].ring.is_empty());
    }

    #[test]
    fn generation_epoch_and_resources_never_mix_and_old_generation_is_cleared() {
        let p = Projection::new(8, 8192, 8192);
        let a = append(&p, "host/session-A", "A");
        let b = append(&p, "host/session-B", "B");
        assert_eq!(
            a.cursor.sequence, b.cursor.sequence,
            "sequence is per resource"
        );
        assert_eq!(
            p.replay("host/session-B", &a.cursor).unwrap(),
            Replay::ResyncRequired
        );
        let reset = p.reset_generation("host/session-A").unwrap();
        assert_eq!(reset.through.generation, "2");
        assert_eq!(reset.through.sequence, "0");
        assert_eq!(reset.text.as_deref(), Some(""));
        assert_eq!(
            p.replay("host/session-A", &a.cursor).unwrap(),
            Replay::ResyncRequired
        );
        assert_eq!(
            p.snapshot("host/session-B").unwrap().text.as_deref(),
            Some("B")
        );
        let fresh = append(&p, "host/session-A", "nuevo");
        assert_eq!(deltas(&p, "host/session-A", &reset.through), [fresh]);
        let restarted = Projection::new(8, 8192, 8192);
        restarted.snapshot("host/session-A").unwrap();
        assert_eq!(
            restarted.replay("host/session-A", &reset.through).unwrap(),
            Replay::ResyncRequired
        );
    }

    #[test]
    fn resource_retention_and_reset_do_not_depend_on_listeners_or_other_resources() {
        let p = Projection::new(2, 8192, 8192);
        let a = p.snapshot("A").unwrap();
        let b = p.snapshot("B").unwrap();
        let a1 = append(&p, "A", "a");
        for _ in 0..5 {
            append(&p, "B", "b");
        }
        assert_eq!(deltas(&p, "A", &a.through), [a1]);
        assert_eq!(p.replay("B", &b.through).unwrap(), Replay::ResyncRequired);
        p.reset_generation("B").unwrap();
        let a2 = append(&p, "A", "2");
        assert_eq!(a2.cursor.sequence, "2");
        assert_eq!(a2.cursor.generation, "1");
        assert_eq!(p.snapshot("A").unwrap().text.as_deref(), Some("a2"));
        assert_eq!(deltas(&p, "A", &a.through).len(), 2);
    }

    #[test]
    fn incomplete_snapshot_cannot_be_extended_as_complete_and_reset_recovers() {
        let p = Projection::new(8, 8192, 2);
        append(&p, "A", "é"); // UTF-8 bytes, not character count.
        assert_eq!(p.snapshot("A").unwrap().text.as_deref(), Some("é"));
        append(&p, "A", "x");
        let mut incomplete = p.snapshot("A").unwrap();
        let later = append(&p, "A", "y");
        let before = incomplete.clone();
        assert!(!consume(&mut incomplete, &later));
        assert_eq!(incomplete, before);
        let mut fresh = p.reset_generation("A").unwrap();
        assert!(consume(&mut fresh, &append(&p, "A", "ok")));
        assert_eq!(fresh.text.as_deref(), Some("ok"));
    }

    #[test]
    fn producer_keeps_text_without_any_listener_and_serialization_preserves_large_counters() {
        let p = Projection::new(8, 8192, 8192);
        p.snapshot("A").unwrap();
        {
            let mut resources = p.resources.lock().unwrap();
            let state = resources.get_mut("A").unwrap();
            state.sequence = 9_007_199_254_740_992;
            state.generation = u64::MAX;
        }
        let event = append(&p, "A", "sin oyentes");
        let value = serde_json::to_value(&event).unwrap();
        assert_eq!(value["cursor"]["sequence"], "9007199254740993");
        assert_eq!(value["cursor"]["generation"], u64::MAX.to_string());
        let encoded = serde_json::to_string(&event.cursor).unwrap();
        assert_eq!(
            serde_json::from_str::<Cursor>(&encoded).unwrap(),
            event.cursor
        );
        assert_eq!(
            p.snapshot("A").unwrap().text.as_deref(),
            Some("sin oyentes")
        );
        assert!(
            p.reset_generation("A").is_err(),
            "generation must never wrap"
        );
        assert_eq!(p.snapshot("A").unwrap().through, event.cursor);
        p.resources.lock().unwrap().get_mut("A").unwrap().sequence = u64::MAX;
        let before = p.snapshot("A").unwrap();
        assert!(p
            .append_acp(
                "A",
                &json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"x"}})
            )
            .is_err());
        assert_eq!(
            p.snapshot("A").unwrap(),
            before,
            "overflow cannot mutate text"
        );
    }

    #[test]
    fn permissions_and_non_text_acp_updates_are_rejected_without_state_mutation() {
        let p = Projection::new(8, 8192, 8192);
        let before = p.snapshot("A").unwrap();
        for update in [
            json!({"type":"permission","requestId":"x"}),
            json!({"sessionUpdate":"tool_call"}),
            json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text"}}),
        ] {
            assert!(p.append_acp("A", &update).is_err());
            assert_eq!(p.snapshot("A").unwrap(), before);
        }
    }
}
