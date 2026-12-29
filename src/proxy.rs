//! Through which servers everything goes. An add-on with the right to it chooses; without one, the
//! engine does what the system says and nothing of this runs.
//!
//! With rules of its own ([`Rules`]) the engine sends everything to a small relay on this computer
//! ([`crate::proxy_relay`]), which asks [`route`] for each connection. So a change counts at once, on every system, for
//! private windows too, and each site can have its own server.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, PoisonError, RwLock};

use serde::{Deserialize, Serialize};

use crate::addons::host_matches;
use crate::config::{load_json_or_default, save_json};
use crate::proxy_relay as relay;

const RULES: usize = 2000;
const HOSTS: usize = 20_000;
const SERVERS: usize = 100;
/// The name that a rule uses for "no server".
const DIRECT: &str = "direct";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Http,
    Socks5,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Server {
    #[serde(rename = "type")]
    pub kind: Kind,
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub user: String,
    #[serde(default)]
    pub password: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Rule {
    /// `*.example.com`, `example.com` or `*`.
    pub hosts: Vec<String>,
    /// The name of a server, or `direct`.
    pub server: String,
}

/// The first rule that knows a host decides, and `otherwise` when none does.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Rules {
    servers: BTreeMap<String, Arc<Server>>,
    #[serde(default)]
    rules: Vec<Rule>,
    otherwise: String,
}

/// What an add-on chose.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(tag = "mode", rename_all = "camelCase")]
pub enum Choice {
    #[default]
    System,
    Direct,
    Custom(Rules),
}

/// Where one connection goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Route {
    Direct,
    Through(Arc<Server>),
}

impl Choice {
    /// What is wrong with it, for the person who wrote the add-on.
    pub fn check(&self) -> Result<(), String> {
        let Self::Custom(all) = self else { return Ok(()) };
        if all.servers.len() > SERVERS || all.rules.len() > RULES || all.rules.iter().map(|r| r.hosts.len()).sum::<usize>() > HOSTS {
            return Err("too many servers or rules".into());
        }
        for (name, server) in &all.servers {
            let is_name = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':');
            if name == DIRECT || server.host.is_empty() || server.host.len() > 253 || !server.host.chars().all(is_name) || server.port == 0 {
                return Err(format!("the server \"{name}\" has no valid host and port"));
            }
            // SOCKS has one byte for each length.
            if server.user.len() > 255 || server.password.len() > 255 || server.user.contains(':') {
                return Err(format!("the server \"{name}\" has no valid user name and password"));
            }
        }
        let known = |name: &String| name == DIRECT || all.servers.contains_key(name);
        match all.rules.iter().map(|r| &r.server).chain([&all.otherwise]).find(|name| !known(name)) {
            Some(name) => Err(format!("there is no server \"{name}\"")),
            None => Ok(()),
        }
    }
}

impl Rules {
    fn route(&self, host: &str) -> Route {
        let rule = self.rules.iter().find(|rule| rule.hosts.iter().any(|pattern| host_matches(pattern, host)));
        let name = rule.map_or(&self.otherwise, |rule| &rule.server);
        self.servers.get(name).map_or(Route::Direct, |server| Route::Through(Arc::clone(server)))
    }
}

/// `localhost` and its addresses: never through a server, which would look on its own computer.
fn is_this_computer(host: &str) -> bool {
    let host = host.trim_matches(['[', ']']).trim_end_matches('.');
    host.eq_ignore_ascii_case("localhost")
        || host.len() > 10 && host.get(host.len() - 10..).is_some_and(|end| end.eq_ignore_ascii_case(".localhost"))
        || host.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

/// What is written in the profile: who chose, and what.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Saved {
    owner: String,
    choice: Choice,
}

static CHOICE: RwLock<Option<Arc<Saved>>> = RwLock::new(None);
static CHANGES: AtomicU64 = AtomicU64::new(0);

fn saved() -> Option<Arc<Saved>> {
    CHOICE.read().unwrap_or_else(PoisonError::into_inner).clone()
}

pub fn current() -> Choice {
    saved().map(|s| s.choice.clone()).unwrap_or_default()
}

/// The add-on that chose, when there is one.
pub fn owner() -> Option<String> {
    saved().map(|s| s.owner.clone())
}

/// Grows with each change: whoever keeps connections open looks at it.
pub fn changes() -> u64 {
    CHANGES.load(Ordering::Relaxed)
}

fn put(new: Option<Saved>) {
    *CHOICE.write().unwrap_or_else(PoisonError::into_inner) = new.map(Arc::new);
    CHANGES.fetch_add(1, Ordering::Relaxed);
    relay::routes_changed();
}

fn file(addons: &Path) -> std::path::PathBuf {
    addons.join("proxy.json")
}

/// Reads the choice of the last time. It counts only while `may` says that its add-on is there, is turned
/// on and has the right to it.
pub fn open(addons: &Path, may: impl FnOnce(&str) -> bool) {
    let file = file(addons);
    if saved().is_some() || !file.exists() {
        return;
    }
    let last: Saved = load_json_or_default(&file);
    if may(&last.owner) && last.choice.check().is_ok() {
        put(Some(last));
    }
}

/// A new choice of an add-on.
pub fn choose(addons: &Path, owner: &str, choice: Choice) -> Result<(), String> {
    choice.check()?;
    let new = Saved { owner: owner.into(), choice };
    save_json(&file(addons), &new).map_err(|e| {
        tracing::error!("the choice of the proxy was not written: {e}");
        "not saved".to_string()
    })?;
    put(Some(new));
    Ok(())
}

/// The add-on was turned off or removed: the system decides again. `true`: it had chosen.
pub fn forget(addons: &Path, owner_gone: &str) -> bool {
    if owner().as_deref() != Some(owner_gone) {
        return false;
    }
    let _ = std::fs::remove_file(file(addons));
    put(None);
    true
}

/// Where a connection to `host` goes now.
pub fn route(host: &str, secure: bool) -> Route {
    if is_this_computer(host) {
        return Route::Direct;
    }
    match saved().as_deref().map(|s| &s.choice) {
        Some(Choice::Custom(rules)) => rules.route(host),
        Some(Choice::Direct) => Route::Direct,
        // Only Windows asks the relay for this: its engine can't change its mind while it runs.
        _ => crate::platform::system_proxy(host, secure).map_or(Route::Direct, |server| Route::Through(Arc::new(server))),
    }
}

/// What the engine is told.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ForEngine {
    System,
    Direct,
    /// The address of the relay: `http://127.0.0.1:1234`.
    Relay(String),
}

pub fn for_engine() -> ForEngine {
    match saved().as_deref().map(|s| &s.choice) {
        None | Some(Choice::System) => ForEngine::System,
        Some(Choice::Direct) => ForEngine::Direct,
        Some(Choice::Custom(_)) => ForEngine::Relay(relay::address()),
    }
}

// The choice is one for the whole process, and all tests share theirs: only the thread that tries a
// choice sends its requests that way.
#[cfg(test)]
thread_local!(pub static TRIES_A_CHOICE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) });

/// For the requests that the browser makes itself.
pub fn for_own_requests() -> Option<ureq::Proxy> {
    #[cfg(test)]
    if !TRIES_A_CHOICE.get() {
        return ureq::Proxy::try_from_env();
    }
    match for_engine() {
        ForEngine::System => ureq::Proxy::try_from_env(),
        ForEngine::Direct => None,
        // Without a relay nothing answers at that address, and the request fails: never around the proxy.
        ForEngine::Relay(_) => ureq::Proxy::new(&relay::address_for_us()).ok(),
    }
}

/// The server that the settings of Windows name for `host`: `proxy:80`, or `http=a:80;https=b:81;socks=c:1080`.
/// `around` has the hosts that go straight: `*.local;192.168.*;<local>`.
pub fn server_of_system(servers: &str, around: &str, host: &str, secure: bool) -> Option<Server> {
    let parts = |list: &'static str, text: &str| -> Vec<String> {
        text.split(|c: char| list.contains(c) || c.is_whitespace()).filter(|p| !p.is_empty()).map(str::to_ascii_lowercase).collect()
    };
    let host = host.to_ascii_lowercase();
    let goes_around = |pattern: &String| match pattern.as_str() {
        "<local>" => !host.contains('.'),
        pattern => fits(pattern, &host),
    };
    if parts(";,", around).iter().any(goes_around) {
        return None;
    }
    let all = parts(";", servers);
    let named = |name: &str| all.iter().find_map(|part| part.strip_prefix(name)?.strip_prefix('='));
    let (place, kind) = match named(if secure { "https" } else { "http" }) {
        Some(place) => (place, Kind::Http),
        None => match named("socks") {
            Some(place) => (place, Kind::Socks5),
            None => (all.iter().find(|part| !part.contains('='))?.as_str(), Kind::Http),
        },
    };
    let (place, kind) = match place.split_once("://") {
        Some((scheme, rest)) => (rest, if scheme.starts_with("socks") { Kind::Socks5 } else { Kind::Http }),
        None => (place, kind),
    };
    let place = place.trim_end_matches('/');
    let (host, port) = match place.rsplit_once(':') {
        Some((host, port)) => (host, port.parse().ok()?),
        None => (place, if kind == Kind::Http { 80 } else { 1080 }),
    };
    (!host.is_empty()).then(|| Server { kind, host: host.into(), port, user: String::new(), password: String::new() })
}

/// `*` stands for anything.
fn fits(pattern: &str, text: &str) -> bool {
    let mut parts = pattern.split('*');
    let Some(mut rest) = parts.next().and_then(|start| text.strip_prefix(start)) else { return false };
    let mut parts = parts.peekable();
    if parts.peek().is_none() {
        return rest.is_empty();
    }
    while let Some(part) = parts.next() {
        if parts.peek().is_none() {
            return rest.ends_with(part);
        }
        let Some(at) = rest.find(part) else { return false };
        rest = rest.get(at + part.len()..).unwrap_or_default();
    }
    true
}

/// Gives a choice for a test that needs one. Tests of one program share it.
#[cfg(test)]
pub(crate) fn choose_for_test(choice: Choice) {
    put(Some(Saved { owner: "test".into(), choice }));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn choice(json: serde_json::Value) -> Result<Choice, String> {
        let choice: Choice = serde_json::from_value(json).map_err(|e| e.to_string())?;
        choice.check().map(|()| choice)
    }

    #[test]
    fn the_first_rule_that_knows_the_host_decides() {
        let c = choice(serde_json::json!({
            "mode": "custom",
            "servers": { "work": { "type": "http", "host": "10.0.0.1", "port": 8080 }, "far": { "type": "socks5", "host": "far.test", "port": 1080 } },
            "rules": [{ "hosts": ["in.example.com"], "server": "direct" }, { "hosts": ["*.example.com"], "server": "work" }],
            "otherwise": "far"
        }));
        let Ok(Choice::Custom(rules)) = c else { panic!("{c:?}") };
        let to = |host: &str| match rules.route(host) {
            Route::Direct => "direct".to_string(),
            Route::Through(s) => s.host.clone(),
        };
        assert_eq!(to("in.example.com"), "direct");
        assert_eq!(to("EXAMPLE.com"), "10.0.0.1");
        assert_eq!(to("notexample.com"), "far.test");
    }

    #[test]
    fn a_choice_with_a_mistake_is_refused() {
        let server = |host: &str, port: u32| serde_json::json!({ "mode": "custom", "servers": { "a": { "type": "http", "host": host, "port": port } }, "otherwise": "a" });
        assert!(choice(server("proxy.test", 80)).is_ok());
        for (host, port) in [("", 80), ("a b", 80), ("a\r\nX: y", 80), ("a/b", 80), ("a.test", 0), ("a.test", 70_000)] {
            assert!(choice(server(host, port)).is_err(), "{host:?} {port}");
        }
        assert!(choice(serde_json::json!({ "mode": "custom", "servers": {}, "otherwise": "b" })).is_err());
        assert!(choice(serde_json::json!({ "mode": "something" })).is_err());
        assert_eq!(choice(serde_json::json!({ "mode": "direct" })), Ok(Choice::Direct));
    }

    #[test]
    fn the_proxy_of_windows_is_read_as_windows_does() {
        let to = |servers: &str, around: &str, host: &str, secure: bool| {
            server_of_system(servers, around, host, secure).map(|s| format!("{:?} {}:{}", s.kind, s.host, s.port))
        };
        let http = |text: &str| Some(format!("Http {text}"));
        assert_eq!(to("proxy.test:8080", "", "a.test", true), http("proxy.test:8080"));
        assert_eq!(to("http=a:80;https=b:81", "", "a.test", true), http("b:81"));
        assert_eq!(to("http=http://a:80/", "", "a.test", false), http("a:80"));
        assert_eq!(to("http=a:80", "", "a.test", true), None);
        assert_eq!(to("socks=c:1080", "", "a.test", true).as_deref(), Some("Socks5 c:1080"));
        assert_eq!(to("", "", "a.test", true), None);
        for (around, host) in [("<local>", "printer"), ("x;*.In.test", "a.in.test"), ("192.168.*", "192.168.1.1"), ("a*c*e", "abcde")] {
            assert_eq!(to("p:1", around, host, true), None, "{around}");
        }
        for (around, host) in [("<local>", "a.test"), ("*.in.test", "in.tests"), ("192.168.*", "192.16.1.1"), ("a*c", "abcd")] {
            assert!(to("p:1", around, host, true).is_some(), "{around}");
        }
    }

    #[test]
    fn this_computer_is_never_asked_elsewhere() {
        for host in ["localhost", "LOCALHOST.", "app.localhost", "127.0.0.1", "127.9.9.9", "[::1]"] {
            assert!(is_this_computer(host), "{host}");
        }
        for host in ["localhost.example.com", "10.0.0.1", "notlocalhost", "é.localhosts"] {
            assert!(!is_this_computer(host), "{host}");
        }
    }
}
