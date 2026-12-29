//! Add-ons: small programs in JavaScript or TypeScript that somebody else wrote and the person installed.
//!
//! What keeps them from slowing the browser down:
//! * without one there is no file, no memory and no work;
//! * an add-on names its sites, and its code goes only into those pages, after they have loaded;
//! * nothing of it runs in the background. Its page in the toolbar exists while it is open;
//! * TypeScript becomes JavaScript once, when it is installed ([`script`]).
//!
//! What keeps them from doing more than the person agreed to:
//! * the scripts run in a world of their own ([`runtime`]): the website can't see or change them;
//! * everything beyond the page is asked from Rust, which compares it with the manifest ([`Manifest`]).
//!
//! `docs/addons.md` is the guide for people who write them.

use std::collections::BTreeMap;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, PoisonError, RwLock};

use serde::{Deserialize, Serialize};
use url::Url;

use crate::config::{each_known, known, load_json_or_default, save_json};
use crate::owner_only;
use crate::userscripts::pattern_matches;

pub mod ask;
pub mod package;
pub mod runtime;
pub mod script;
mod session;
pub mod store;

pub use session::LIMIT as SESSION_LIMIT;

use package::{Files, Problem, is_safe_name};

/// More installed ones than this are a mistake.
pub const LIMIT: usize = 100;
/// What an add-on may keep on the disk, all its values together.
pub const STORAGE_LIMIT: usize = 1024 * 1024;
const PATTERNS: usize = 100;

/// What an add-on may ask of the browser, besides being in the pages that it names.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Permission {
    /// Keep values of its own.
    Storage,
    /// The address and title of the page in front, and opening pages.
    Tabs,
    /// Through which servers everything goes.
    Proxy,
    /// Keep secrets in memory ([`session`]) and copy them. Its scripts in websites then reach nothing that it keeps.
    Session,
}

/// Scripts and styles for some sites.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct Content {
    /// As in the scripts of the person: `*`, `*.example.com`, `example.com/path/*`.
    pub matches: Vec<String>,
    pub exclude: Vec<String>,
    pub js: Vec<String>,
    pub css: Vec<String>,
}

/// The page that opens under the button.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Popup {
    pub page: String,
    #[serde(default = "Popup::usual_width")]
    pub width: u32,
}

impl Popup {
    fn usual_width() -> u32 {
        340
    }
}

/// `manifest.json` of a package.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Manifest {
    /// Of this format. Only 1 exists.
    pub xgn: u32,
    /// Its name for the browser: two packages with the same one are versions of one add-on.
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    pub homepage: String,
    /// A PNG file.
    pub icon: String,
    pub permissions: Vec<Permission>,
    /// The servers that it may ask itself.
    pub hosts: Vec<String>,
    pub content: Vec<Content>,
    pub popup: Option<Popup>,
    /// A page that opens in a tab.
    pub options: String,
}

pub fn is_id(id: &str) -> bool {
    (3..=48).contains(&id.len())
        && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !id.starts_with('-')
        && !id.ends_with('-')
}

/// The numbers of a version, to compare two of them. `None`: it is not one.
pub fn version_numbers(version: &str) -> Option<Vec<u32>> {
    let parts: Option<Vec<u32>> = version.split('.').map(|part| part.parse().ok().filter(|_| !part.starts_with('+'))).collect();
    parts.filter(|parts| parts.len() <= 4).map(|mut parts| {
        parts.resize(4, 0);
        parts
    })
}

pub fn is_newer(version: &str, than: &str) -> bool {
    version_numbers(version).zip(version_numbers(than)).is_some_and(|(a, b)| a > b)
}

/// One line of text, without what could turn or hide it.
fn line(text: &str, most: usize) -> String {
    let text: String = text.chars().map(|c| if c.is_whitespace() { ' ' } else { c }).filter(|c| !is_hidden(*c)).take(most).collect();
    text.trim().to_string()
}

fn is_hidden(c: char) -> bool {
    c.is_control() || matches!(c, '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
}

/// `*.example.com`, `example.com` or `*`: a server that an add-on may ask.
fn is_host_pattern(pattern: &str) -> bool {
    let name = pattern.strip_prefix("*.").unwrap_or(pattern);
    pattern == "*" || (!name.is_empty() && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-'))
}

impl Manifest {
    pub fn read(text: &[u8]) -> Result<Self, Problem> {
        let text = text.strip_prefix(b"\xef\xbb\xbf").unwrap_or(text);
        let mut m: Self = serde_json::from_slice(text).map_err(|e| Problem::Manifest(line(&e.to_string(), 200)))?;
        let wrong = |what: &str| Err(Problem::Manifest(what.to_string()));
        m.name = line(&m.name, 60);
        m.description = line(&m.description, 300);
        m.author = line(&m.author, 80);
        if m.xgn != 1 {
            return wrong("xgn");
        }
        if !is_id(&m.id) {
            return wrong("id");
        }
        if m.name.is_empty() {
            return wrong("name");
        }
        if version_numbers(&m.version).is_none() {
            return wrong("version");
        }
        if !m.homepage.is_empty() && !Url::parse(&m.homepage).is_ok_and(|u| u.scheme() == "https") {
            return wrong("homepage");
        }
        if m.hosts.len() > PATTERNS || !m.hosts.iter().all(|h| is_host_pattern(h)) {
            return wrong("hosts");
        }
        let patterns = || m.content.iter().flat_map(|c| c.matches.iter().chain(&c.exclude));
        let is_pattern = |p: &String| !p.trim().is_empty() && p.len() <= 512 && !p.contains(',');
        if patterns().count() > PATTERNS || !patterns().all(is_pattern) || m.content.iter().any(|c| c.matches.is_empty()) {
            return wrong("content.matches");
        }
        if let Some(popup) = &mut m.popup {
            popup.width = popup.width.clamp(200, 780);
        }
        m.permissions.sort_unstable();
        m.permissions.dedup();
        Ok(m)
    }

    /// The files that it names have to be there, and of the right kind.
    fn check_files(&self, files: &Files) -> Result<(), Problem> {
        let popup = self.popup.as_ref().map(|p| p.page.as_str());
        let pages = popup.into_iter().chain(Some(self.options.as_str()).filter(|o| !o.is_empty()));
        let named = pages.map(|page| (page, "html"));
        let named = named.chain(Some((self.icon.as_str(), "png")).filter(|(icon, _)| !icon.is_empty()));
        let styles = self.content.iter().flat_map(|c| &c.css).map(|css| (css.as_str(), "css"));
        for (name, ending) in named.chain(styles) {
            if !name.ends_with(&format!(".{ending}")) {
                return Err(Problem::Manifest(line(name, 80)));
            }
            if !files.contains_key(name) {
                return Err(Problem::Missing(line(name, 80)));
            }
        }
        for name in self.content.iter().flat_map(|c| &c.js) {
            if !script::is_script(name) {
                return Err(Problem::Manifest(line(name, 80)));
            }
            if !files.contains_key(name) {
                return Err(Problem::Missing(line(name, 80)));
            }
        }
        Ok(())
    }

    pub fn may(&self, permission: Permission) -> bool {
        self.permissions.contains(&permission)
    }

    /// Whether it may ask this address itself. Always over a secure connection, and never something in
    /// the network of the person.
    pub fn may_ask(&self, url: &Url) -> bool {
        let Some(host) = url.host_str().filter(|_| url.scheme() == "https") else { return false };
        !crate::navigation::is_local_host(host) && self.hosts.iter().any(|pattern| host_matches(pattern, host))
    }

    /// The scripts and styles for the page at `url`.
    pub fn content_for<'a>(&'a self, url: &'a str) -> impl Iterator<Item = &'a Content> {
        let on = |list: &'a [String]| list.iter().any(|pattern| pattern_matches(pattern, url));
        self.content.iter().filter(move |c| on(&c.matches) && !on(&c.exclude))
    }

    /// What the person agrees to, as text keys with what goes into them.
    pub fn warnings(&self) -> Vec<(&'static str, String)> {
        let mut found = Vec::new();
        let sites: Vec<&str> = self.content.iter().flat_map(|c| &c.matches).map(|m| site_of(m)).collect();
        if sites.contains(&"*") {
            found.push(("addons.may.allSites", String::new()));
        } else if !sites.is_empty() {
            found.push(("addons.may.sites", names(&sites)));
        }
        if self.may(Permission::Proxy) {
            found.push(("addons.may.proxy", String::new()));
        }
        if self.may(Permission::Tabs) {
            found.push(("addons.may.tabs", String::new()));
        }
        let hosts: Vec<&str> = self.hosts.iter().map(|h| site_of(h)).collect();
        if hosts.contains(&"*") {
            found.push(("addons.may.askAll", String::new()));
        } else if !hosts.is_empty() {
            found.push(("addons.may.ask", names(&hosts)));
        }
        found
    }
}

/// The site of a pattern, for a person: `*://*.example.com/a/*` is `example.com`.
fn site_of(pattern: &str) -> &str {
    let rest = pattern.split_once("://").map_or(pattern, |(_, rest)| rest);
    let host = rest.split('/').next().unwrap_or(rest);
    host.strip_prefix("*.").unwrap_or(host)
}

fn names(all: &[&str]) -> String {
    let mut seen: Vec<&str> = Vec::new();
    all.iter().for_each(|name| {
        if !seen.contains(name) {
            seen.push(name);
        }
    });
    seen.join(", ")
}

/// `*.example.com` also stands for `example.com`, as everywhere in the browser.
pub fn host_matches(pattern: &str, host: &str) -> bool {
    let host = host.trim_end_matches('.');
    match pattern.strip_prefix("*.") {
        Some(base) => {
            let start = host.len().checked_sub(base.len());
            start.is_some_and(|at| {
                host.get(at..).is_some_and(|end| end.eq_ignore_ascii_case(base)) && (at == 0 || host.as_bytes()[at - 1] == b'.')
            })
        }
        None => pattern == "*" || pattern.eq_ignore_ascii_case(host),
    }
}

/// An add-on that was read and checked, and is not installed yet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Checked {
    pub manifest: Manifest,
    files: Files,
}

impl Checked {
    /// Reads what the person chose: a package, or a single script that says in comments what it is.
    pub fn read(name: &str, bytes: &[u8]) -> Result<Self, Problem> {
        let mut files = if script::is_script(&name.to_ascii_lowercase()) { single(name, bytes)? } else { package::read(bytes)? };
        let manifest = Manifest::read(files.get("manifest.json").ok_or(Problem::NoManifest)?)?;
        manifest.check_files(&files)?;
        let in_pages: Vec<&String> = manifest.content.iter().flat_map(|c| &c.js).collect();
        for (name, bytes) in files.iter_mut().filter(|(name, _)| script::is_script(name)) {
            let source = std::str::from_utf8(bytes).map_err(|_| Problem::Script(name.clone()))?;
            *bytes = script::compile(name, source, in_pages.contains(&name))?.into_bytes();
        }
        Ok(Self { manifest, files })
    }

    pub fn icon(&self) -> Option<&[u8]> {
        self.files.get(&self.manifest.icon).map(Vec::as_slice)
    }
}

/// A `.ts` or `.js` file as a package. Its first comment is the one of a user script:
///
/// ```text
/// // ==Addon==
/// // @name     Bigger text
/// // @match    *.example.com
/// // ==/Addon==
/// ```
fn single(name: &str, bytes: &[u8]) -> Result<Files, Problem> {
    let source = std::str::from_utf8(bytes).map_err(|_| Problem::Script(line(name, 80)))?;
    let mut m = Manifest { xgn: 1, version: "1.0".into(), ..Default::default() };
    let mut content = Content::default();
    let mut inside = false;
    for text in source.lines().map(str::trim) {
        let Some(text) = text.strip_prefix("//").map(str::trim) else { continue };
        match text {
            "==Addon==" | "==UserScript==" => inside = true,
            "==/Addon==" | "==/UserScript==" => break,
            _ if !inside => {}
            _ => {
                let (key, value) = text.split_once(char::is_whitespace).unwrap_or((text, ""));
                let value = value.trim().to_string();
                match key {
                    "@id" => m.id = value,
                    "@name" => m.name = value,
                    "@version" => m.version = value,
                    "@description" => m.description = value,
                    "@author" => m.author = value,
                    "@match" | "@include" => content.matches.push(value),
                    "@exclude" => content.exclude.push(value),
                    "@connect" => m.hosts.push(value),
                    "@permission" => {
                        let known = serde_json::from_value(value.clone().into());
                        m.permissions.push(known.map_err(|_| Problem::Manifest(format!("@permission {}", line(&value, 40))))?);
                    }
                    _ => {}
                }
            }
        }
    }
    if !inside {
        return Err(Problem::NoManifest);
    }
    if m.id.is_empty() {
        m.id = id_from(&m.name);
    }
    let file = if script::is_typescript(&name.to_ascii_lowercase()) { "script.ts" } else { "script.js" };
    content.js.push(file.into());
    m.content.push(content);
    let manifest = serde_json::to_vec(&m).map_err(|e| Problem::Manifest(e.to_string()))?;
    Ok(Files::from([("manifest.json".into(), manifest), (file.into(), bytes.to_vec())]))
}

/// `Bigger text!` is `bigger-text`. A name without Latin letters gets a number made from it.
fn id_from(name: &str) -> String {
    let words: Vec<String> = name
        .to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_string)
        .collect();
    let id: String = words.join("-").chars().take(40).collect();
    let id = id.trim_end_matches('-').to_string();
    if is_id(&id) { id } else { format!("script-{:08x}", name.bytes().fold(0x811c_9dc5u32, |h, b| (h ^ u32::from(b)).wrapping_mul(0x0100_0193))) }
}

/// An add-on of this profile.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Installed {
    pub manifest: Manifest,
    #[serde(deserialize_with = "known")]
    pub enabled: bool,
    /// Its button is in the toolbar.
    #[serde(deserialize_with = "known")]
    pub pinned: bool,
    /// It came from the store, which has its new versions.
    #[serde(deserialize_with = "known")]
    pub from_store: bool,
    /// The folder with its files, in the folder of the add-on. Each version gets another one.
    #[serde(deserialize_with = "known")]
    pub folder: String,
    #[serde(deserialize_with = "known")]
    pub size: u64,
    /// A few letters on its button.
    #[serde(deserialize_with = "known")]
    pub badge: String,
    #[serde(deserialize_with = "known")]
    pub badge_color: String,
}

/// `addons.json`, and the folders next to it.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Registry {
    #[serde(deserialize_with = "each_known")]
    list: Vec<Arc<Installed>>,
    #[serde(skip)]
    dir: PathBuf,
    /// Code that a page has asked for since the start.
    #[serde(skip)]
    code: BTreeMap<(String, String), Arc<str>>,
    #[serde(skip)]
    pub sessions: session::Sessions,
}

impl Registry {
    /// Reads nothing but `addons.json`, and not even that when there is none.
    pub fn load(dir: &Path) -> Self {
        let file = dir.join("addons.json");
        let mut all = if file.exists() { load_json_or_default(&file) } else { Self::default() };
        // The file can have been changed by hand.
        all.list.retain(|a| {
            is_id(&a.manifest.id) && is_safe_name(&a.folder) && !a.folder.contains('/') && Manifest::read(&serde_json::to_vec(&a.manifest).unwrap_or_default()).is_ok()
        });
        all.dir = dir.to_path_buf();
        all
    }

    pub fn all(&self) -> &[Arc<Installed>] {
        &self.list
    }

    pub fn find(&self, id: &str) -> Option<&Arc<Installed>> {
        self.list.iter().find(|a| a.manifest.id == id)
    }

    /// One that is turned on.
    pub fn active(&self, id: &str) -> Option<&Arc<Installed>> {
        self.find(id).filter(|a| a.enabled)
    }

    /// Whether one of them may change the proxy at any time.
    pub fn uses_proxy(&self) -> bool {
        self.list.iter().any(|a| a.enabled && a.manifest.may(Permission::Proxy))
    }

    fn save(&self) -> io::Result<()> {
        save_json(&self.dir.join("addons.json"), self)
    }

    /// Writes the files first and the list last: whatever stops it, the version from before stays.
    pub fn install(&mut self, new: Checked, from_store: bool, seed: u64) -> Result<Arc<Installed>, Problem> {
        let id = new.manifest.id.clone();
        let old = self.find(&id).cloned();
        if old.is_none() && self.list.len() >= LIMIT {
            return Err(Problem::NotSaved);
        }
        let folder = format!("v{seed:016x}");
        let home = self.dir.join(&id);
        let written = (|| {
            for (name, bytes) in &new.files {
                let file = home.join(&folder).join(name);
                owner_only::create_dir(file.parent().unwrap_or(&home))?;
                owner_only::create_new_file(&file)?.write_all(bytes)?;
            }
            Ok::<_, io::Error>(())
        })();
        // The new version can be from somebody else.
        self.sessions.clear(&id);
        let entry = Arc::new(Installed {
            enabled: old.as_ref().is_none_or(|o| o.enabled),
            pinned: old.as_ref().map_or(new.manifest.popup.is_some(), |o| o.pinned),
            from_store,
            size: new.files.values().map(|f| f.len() as u64).sum(),
            folder,
            badge: old.as_ref().map(|o| o.badge.clone()).unwrap_or_default(),
            badge_color: old.as_ref().map(|o| o.badge_color.clone()).unwrap_or_default(),
            manifest: new.manifest,
        });
        let before = self.list.clone();
        match self.list.iter_mut().find(|a| a.manifest.id == id) {
            Some(place) => *place = Arc::clone(&entry),
            None => self.list.push(Arc::clone(&entry)),
        }
        if let Err(e) = written.and_then(|()| self.save()) {
            tracing::error!("the add-on {id} was not saved: {e}");
            self.list = before;
            let _ = std::fs::remove_dir_all(home.join(&entry.folder));
            return Err(Problem::NotSaved);
        }
        self.forget_code(&id);
        if let Some(old) = old {
            let _ = std::fs::remove_dir_all(home.join(&old.folder));
        }
        Ok(entry)
    }

    fn change(&mut self, id: &str, change: impl FnOnce(&mut Installed)) -> bool {
        let Some(at) = self.list.iter().position(|a| a.manifest.id == id) else { return false };
        change(Arc::make_mut(&mut self.list[at]));
        self.forget_code(id);
        self.save().inspect_err(|e| tracing::error!("the list of add-ons was not written: {e}")).is_ok()
    }

    pub fn set_enabled(&mut self, id: &str, on: bool) -> bool {
        self.sessions.clear(id);
        self.change(id, |a| a.enabled = on)
    }

    pub fn set_pinned(&mut self, id: &str, on: bool) -> bool {
        self.change(id, |a| a.pinned = on)
    }

    /// `color`: `#rrggbb`, or nothing for the usual one.
    pub fn set_badge(&mut self, id: &str, text: &str, color: &str) -> bool {
        let is_color = color.len() == 7 && color.starts_with('#') && color.bytes().skip(1).all(|b| b.is_ascii_hexdigit());
        let (text, color) = (line(text, 4), if is_color { color } else { "" });
        if self.find(id).is_none_or(|a| a.badge == text && a.badge_color == color) {
            return false;
        }
        self.change(id, |a| (a.badge, a.badge_color) = (text, color.to_string()))
    }

    /// With all that it kept.
    pub fn remove(&mut self, id: &str) -> bool {
        let Some(at) = self.list.iter().position(|a| a.manifest.id == id) else { return false };
        self.list.remove(at);
        self.sessions.clear(id);
        self.forget_code(id);
        let saved = self.save().inspect_err(|e| tracing::error!("the list of add-ons was not written: {e}")).is_ok();
        let _ = std::fs::remove_dir_all(self.dir.join(id));
        saved
    }

    pub fn remove_all(&mut self) {
        self.list.clear();
        self.code.clear();
        self.sessions = Default::default();
        let _ = std::fs::remove_dir_all(&self.dir);
    }

    fn forget_code(&mut self, id: &str) {
        self.code.retain(|(owner, _), _| owner != id);
    }

    /// Where a file of an add-on is. Only of one that is turned on, and no name leads out of its folder.
    pub fn file(&self, id: &str, name: &str) -> Option<PathBuf> {
        let found = self.find(id).filter(|a| is_safe_name(name) && (a.enabled || a.manifest.icon == name))?;
        Some(self.dir.join(id).join(&found.folder).join(name))
    }

    /// The text of a script or a style. It is read once, by the first page that needs it.
    pub fn code(&mut self, id: &str, name: &str) -> Option<Arc<str>> {
        let key = (id.to_string(), name.to_string());
        if let Some(code) = self.code.get(&key) {
            return Some(Arc::clone(code));
        }
        let file = self.file(id, name)?;
        let code: Arc<str> = std::fs::read_to_string(&file)
            .inspect_err(|e| tracing::warn!("{} of the add-on {id} can't be read: {e}", file.display()))
            .ok()?
            .into();
        self.code.insert(key, Arc::clone(&code));
        Some(code)
    }

    fn storage_file(&self, id: &str) -> PathBuf {
        self.dir.join(id).join("storage.json")
    }

    /// What it kept.
    pub fn stored(&self, id: &str) -> serde_json::Map<String, serde_json::Value> {
        self.find(id).map(|_| load_json_or_default(&self.storage_file(id))).unwrap_or_default()
    }

    /// `value`: `None` removes it.
    pub fn store(&self, id: &str, key: &str, value: Option<serde_json::Value>) -> Result<(), &'static str> {
        let mut all = self.stored(id);
        match value {
            Some(value) => all.insert(key.to_string(), value),
            None => all.remove(key),
        };
        let size = serde_json::to_vec(&all).map_or(usize::MAX, |text| text.len());
        if key.len() > 200 || size > STORAGE_LIMIT {
            return Err("the storage is full");
        }
        save_json(&self.storage_file(id), &all).map_err(|e| {
            tracing::error!("the storage of the add-on {id} was not written: {e}");
            "not saved"
        })
    }
}

/// The add-ons of the profile. One process has one profile, and its windows and the threads that serve
/// files all need them. A private window never looks here.
static REGISTRY: RwLock<Option<Registry>> = RwLock::new(None);

/// Reads the list, once for each start.
pub fn open(dir: &Path) {
    let mut all = REGISTRY.write().unwrap_or_else(PoisonError::into_inner);
    if all.as_ref().is_none_or(|known| known.dir != dir) {
        *all = Some(Registry::load(dir));
    }
}

/// Looks at the add-ons.
pub fn with<T: Default>(look: impl FnOnce(&Registry) -> T) -> T {
    REGISTRY.read().unwrap_or_else(PoisonError::into_inner).as_ref().map(look).unwrap_or_default()
}

/// Changes them.
pub fn change<T: Default>(change: impl FnOnce(&mut Registry) -> T) -> T {
    REGISTRY.write().unwrap_or_else(PoisonError::into_inner).as_mut().map(change).unwrap_or_default()
}

/// Forgets the secrets that nobody used for long. When to look again.
pub fn end_sessions(now: std::time::Instant) -> Option<std::time::Instant> {
    let next = with(|all| all.sessions.next_end());
    if next.is_none_or(|next| now < next) {
        return next;
    }
    change(|all| {
        all.sessions.end(now);
        all.sessions.next_end()
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn manifest(change: impl FnOnce(&mut serde_json::Value)) -> Result<Manifest, Problem> {
        let mut m = json!({ "xgn": 1, "id": "my-addon", "name": "Mine", "version": "1.2" });
        change(&mut m);
        Manifest::read(m.to_string().as_bytes())
    }

    fn pack(manifest: serde_json::Value, files: &[(&str, &[u8])]) -> Vec<u8> {
        let text = manifest.to_string();
        let mut all: Vec<(&str, &[u8])> = vec![("manifest.json", text.as_bytes())];
        all.extend(files);
        package::pack(&all)
    }

    fn version(version: &str) -> Checked {
        let m = json!({ "xgn": 1, "id": "my-addon", "name": "Mine", "version": version,
            "content": [{ "matches": ["example.com"], "js": ["a.ts"] }] });
        Checked::read("a.xgn", &pack(m, &[("a.ts", format!("let v: string = '{version}'").as_bytes())])).unwrap()
    }

    #[test]
    fn a_manifest_is_checked_field_by_field() {
        assert!(manifest(|_| ()).is_ok());
        for (field, value) in [
            ("xgn", json!(2)),
            ("id", json!("../x")),
            ("id", json!("Big")),
            ("name", json!(" \u{202e} ")),
            ("version", json!("1.0-beta")),
            ("version", json!("1.2.3.4.5")),
            ("homepage", json!("javascript:alert(1)")),
            ("hosts", json!(["https://a.example/"])),
        ] {
            assert_eq!(manifest(|m| m[field] = value.clone()), Err(Problem::Manifest(field.into())), "{field}: {value}");
        }
        assert!(manifest(|m| m["permissions"] = json!(["everything"])).is_err());
        assert!(manifest(|m| m["content"] = json!([{ "js": ["a.js"] }])).is_err(), "no sites");
        assert!(manifest(|m| m["somethingNew"] = json!(1)).is_ok(), "a newer field is no reason to refuse it");
    }

    #[test]
    fn versions_are_numbers() {
        assert!(is_newer("1.10", "1.9") && is_newer("2", "1.9.9") && !is_newer("1.0", "1") && !is_newer("x", "1"));
    }

    #[test]
    fn it_asks_only_the_servers_it_named() {
        let m = manifest(|m| m["hosts"] = json!(["*.googleapis.com", "192.168.1.1"])).unwrap();
        let may = |url: &str| m.may_ask(&Url::parse(url).unwrap());
        assert!(may("https://translate.googleapis.com/x") && may("https://googleapis.com/"));
        for url in ["http://translate.googleapis.com/", "https://evilgoogleapis.com/", "https://googleapis.com.evil.test/", "https://192.168.1.1/", "file:///etc/passwd"] {
            assert!(!may(url), "{url}");
        }
        let all = manifest(|m| m["hosts"] = json!(["*"])).unwrap();
        assert!(!all.may_ask(&Url::parse("https://localhost/").unwrap()));
    }

    #[test]
    fn its_scripts_go_only_to_its_sites() {
        let m = manifest(|m| m["content"] = json!([{ "matches": ["*.example.com"], "exclude": ["example.com/private/*"], "js": ["a.js"] }])).unwrap();
        let on = |url: &str| m.content_for(url).count();
        assert_eq!(on("https://www.example.com/a"), 1);
        assert_eq!(on("https://example.com/private/a"), 0);
        assert_eq!(on("https://other.test/"), 0);
        assert_eq!(on(&crate::branding::internal_url("passwords")), 0);
    }

    #[test]
    fn the_person_is_told_what_it_can_do() {
        let m = manifest(|m| {
            m["content"] = json!([{ "matches": ["*.a.test", "https://a.test/x/*", "b.test"], "js": ["a.js"] }]);
            m["permissions"] = json!(["proxy", "storage"]);
        });
        let told = m.unwrap().warnings();
        assert_eq!(told, [("addons.may.sites", "a.test, b.test".to_string()), ("addons.may.proxy", String::new())]);
        let all = manifest(|m| m["content"] = json!([{ "matches": ["*://*/*"], "js": ["a.js"] }])).unwrap();
        assert_eq!(all.warnings()[0].0, "addons.may.allSites");
        for (key, _) in all.warnings() {
            assert_ne!(crate::i18n::t("en", key), key);
        }
    }

    #[test]
    fn files_that_the_manifest_names_have_to_be_there() {
        let m = json!({ "xgn": 1, "id": "my-addon", "name": "Mine", "version": "1", "popup": { "page": "popup.html" } });
        assert_eq!(Checked::read("a.xgn", &pack(m.clone(), &[])).err(), Some(Problem::Missing("popup.html".into())));
        assert!(Checked::read("a.xgn", &pack(m, &[("popup.html", b"x")])).is_ok());
        assert_eq!(Checked::read("a.xgn", &package::pack(&[("a.js", b"1")])).err(), Some(Problem::NoManifest));
    }

    #[test]
    fn one_typescript_file_is_an_addon() {
        let source = "// ==UserScript==\n// @name  Größer!\n// @match *.example.com\n// @connect api.example.com\n// ==/UserScript==\nconst a: number = 1;";
        let read = Checked::read("Big.TS", source.as_bytes()).unwrap();
        assert_eq!(read.manifest.name, "Größer!");
        assert!(is_id(&read.manifest.id), "{}", read.manifest.id);
        assert!(!String::from_utf8_lossy(&read.files["script.ts"]).contains("number"));
        assert_eq!(Checked::read("a.js", b"alert(1)").err(), Some(Problem::NoManifest));
        assert!(is_id(&id_from("ترجمه")) && id_from("ترجمه") != id_from("پروکسی"));
    }

    /// Those in `Addon/` are whole, and every script in them can be read.
    #[test]
    fn the_addons_of_the_repository_install() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("Addon");
        let folders = std::fs::read_dir(&root).unwrap().map(|entry| entry.unwrap()).filter(|entry| entry.path().is_dir());
        let names: Vec<String> = folders.map(|entry| entry.file_name().into_string().unwrap()).collect();
        assert!(names.len() >= 23, "{names:?}");
        for name in names {
            let files: Vec<(String, Vec<u8>)> = std::fs::read_dir(root.join(&name))
                .unwrap()
                .map(|file| file.unwrap().path())
                .map(|path| (path.file_name().unwrap().to_str().unwrap().to_string(), std::fs::read(&path).unwrap()))
                .collect();
            let files: Vec<(&str, &[u8])> = files.iter().map(|(name, bytes)| (name.as_str(), bytes.as_slice())).collect();
            let read = Checked::read("a.xgn", &package::pack(&files)).unwrap_or_else(|e| panic!("{name}: {e:?}"));
            assert_eq!(read.manifest.id, name);
            assert!(read.icon().is_some());
        }
    }

    #[test]
    fn a_new_version_takes_the_place_and_keeps_what_was_stored() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path().join("addons");
        let mut all = Registry::load(&dir);
        assert!(!dir.exists(), "nothing is made before the first one");
        all.install(version("1.0"), false, 1).unwrap();
        all.store("my-addon", "lang", Some(json!("fa"))).unwrap();
        assert!(all.code("my-addon", "a.ts").unwrap().contains("1.0"));
        all.set_pinned("my-addon", true);
        all.install(version("1.1"), false, 2).unwrap();
        assert!(all.code("my-addon", "a.ts").unwrap().contains("1.1"));

        let mut again = Registry::load(&dir);
        assert_eq!(again.all().len(), 1);
        assert!(again.all()[0].pinned && again.stored("my-addon")["lang"] == "fa");
        assert_eq!(std::fs::read_dir(dir.join("my-addon")).unwrap().count(), 2, "the old files are gone");

        again.set_enabled("my-addon", false);
        assert!(again.file("my-addon", "a.ts").is_none() && again.active("my-addon").is_none());
        assert!(again.file("my-addon", "../../addons.json").is_none());
        assert!(again.store("my-addon", "x", Some("y".repeat(STORAGE_LIMIT).into())).is_err());
        assert!(again.remove("my-addon") && !dir.join("my-addon").exists());
    }

    #[test]
    fn a_list_changed_by_hand_names_no_other_folder() {
        let dir = tempfile::tempdir().unwrap();
        let entry = |id: &str, folder: &str| json!({ "enabled": true, "folder": folder, "manifest": { "xgn": 1, "id": id, "name": "x", "version": "1" } });
        let list = json!({ "list": [entry("good-one", "v1"), entry("../bad", "v1"), entry("bad-two", ".."), entry("bad-three", "a/b"), 7] });
        std::fs::write(dir.path().join("addons.json"), list.to_string()).unwrap();
        let all = Registry::load(dir.path());
        assert_eq!(all.all().iter().map(|a| a.manifest.id.as_str()).collect::<Vec<_>>(), ["good-one"]);
    }
}
