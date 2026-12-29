//! What an add-on keeps in memory only: the key of an open password vault, for example. The panel of an
//! add-on has a process that ends with it, so without this the person would write the password each time.
//!
//! It is never written to the disk and never reaches a script in a website (`Call::check`). It is gone after
//! a while without use, when the browser closes, and when the add-on changes or is turned off.

use std::collections::BTreeMap;
use std::fmt;
use std::time::{Duration, Instant, SystemTime};

use serde_json::{Map, Value};

/// For all values of an add-on together, as JSON.
pub const LIMIT: usize = 4 * 1024 * 1024;
const USUAL_REST: Duration = Duration::from_secs(15 * 60);
const LONGEST_REST: u32 = 24 * 60;

struct Session {
    values: BTreeMap<String, String>,
    /// `None`: only when the browser closes.
    rest: Option<Duration>,
    used: Instant,
    /// The other clock stands still on some systems while the computer sleeps.
    used_at: SystemTime,
}

impl Default for Session {
    fn default() -> Self {
        Self { values: BTreeMap::new(), rest: Some(USUAL_REST), used: Instant::now(), used_at: SystemTime::now() }
    }
}

impl Session {
    fn is_over(&self, now: Instant) -> bool {
        self.rest.is_some_and(|rest| {
            now.saturating_duration_since(self.used) >= rest || self.used_at.elapsed().is_ok_and(|past| past >= rest)
        })
    }

    fn touch(&mut self, now: Instant) {
        self.used = now;
        self.used_at = SystemTime::now();
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        std::mem::take(&mut self.values).into_values().for_each(wipe);
    }
}

/// Best effort: the messages that brought it here have left copies.
fn wipe(text: String) {
    let mut bytes = text.into_bytes();
    bytes.fill(0);
    std::hint::black_box(&bytes);
}

#[derive(Default)]
pub struct Sessions(BTreeMap<String, Session>);

/// Never the values: this ends in logs.
impl fmt::Debug for Sessions {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Sessions({})", self.0.len())
    }
}

/// Clones of the list are for going back after a failure. They have no secrets.
impl Clone for Sessions {
    fn clone(&self) -> Self {
        Self::default()
    }
}

impl Sessions {
    pub fn get(&mut self, id: &str, now: Instant) -> Map<String, Value> {
        self.end(now);
        let Some(session) = self.0.get_mut(id) else { return Map::new() };
        session.touch(now);
        session.values.iter().filter_map(|(key, value)| Some((key.clone(), serde_json::from_str(value).ok()?))).collect()
    }

    pub fn set(&mut self, id: &str, key: &str, value: &Value, now: Instant) -> Result<(), &'static str> {
        self.end(now);
        let session = self.0.entry(id.to_string()).or_default();
        session.touch(now);
        let text = value.to_string();
        let others: usize = session.values.iter().filter(|(k, _)| *k != key).map(|(k, v)| k.len() + v.len()).sum();
        if key.len() > 200 || others + key.len() + text.len() > LIMIT {
            return Err("the memory for this is full");
        }
        if let Some(old) = session.values.insert(key.to_string(), text) {
            wipe(old);
        }
        Ok(())
    }

    pub fn rest_after(&mut self, id: &str, minutes: u32, now: Instant) {
        self.end(now);
        let session = self.0.entry(id.to_string()).or_default();
        session.touch(now);
        session.rest = (minutes > 0).then(|| Duration::from_secs(u64::from(minutes.min(LONGEST_REST)) * 60));
    }

    pub fn clear(&mut self, id: &str) {
        self.0.remove(id);
    }

    pub fn end(&mut self, now: Instant) {
        self.0.retain(|_, session| !session.is_over(now));
    }

    pub fn next_end(&self) -> Option<Instant> {
        self.0.values().filter_map(|session| Some(session.used + session.rest?)).min()
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn it_ends_after_a_while_without_use() {
        let (mut all, start) = (Sessions::default(), Instant::now());
        let after = |minutes: u64| start + Duration::from_secs(minutes * 60);
        all.set("vault", "key", &json!("secret"), start).unwrap();
        all.rest_after("vault", 5, start);
        assert_eq!(all.get("vault", after(4))["key"], json!("secret"));
        assert_eq!(all.next_end(), Some(after(9)), "from the last use");
        assert!(all.get("other", after(4)).is_empty());
        assert!(all.get("vault", after(9)).is_empty());
        assert_eq!(all.next_end(), None);

        all.rest_after("vault", 0, start);
        all.set("vault", "key", &json!(1), start).unwrap();
        assert_eq!(all.next_end(), None);
        assert_eq!(all.get("vault", after(6000)).len(), 1);
        all.clear("vault");
        assert!(all.get("vault", start).is_empty());
    }

    #[test]
    fn it_has_a_limit_and_says_nothing_in_logs() {
        let (mut all, now) = (Sessions::default(), Instant::now());
        assert!(all.set("vault", "key", &json!("x".repeat(LIMIT)), now).is_err());
        all.set("vault", "key", &json!("secret"), now).unwrap();
        assert!(!format!("{all:?}").contains("secret") && all.clone().get("vault", now).is_empty());
    }
}
