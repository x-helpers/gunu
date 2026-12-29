//! The add-ons in the windows: their scripts in pages, the panel under a button, what they ask, and the
//! page that installs them. What an add-on is and may do is in [`crate::addons`].
//!
//! Nothing here runs without an add-on for the page that loads, and there is no timer. An add-on's script
//! waits in the page (`runtime::next`) until it has something to ask.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde_json::{Value, json};
use url::Url;

use super::overlay::PanelKind;
use super::windows::News;
use super::{Browser, Placement, UserEvent, is_web, random_seed};
use crate::addons::ask::{Ask, Call, Message};
use crate::addons::package::{EXTENSION, MOST_PACKED, Problem};
use crate::addons::runtime::{self, About};
use crate::addons::{self, Checked, Installed, Permission, store};
use crate::ipc::{Capability, Source};
use crate::protocol::{self, InternalPage};
use crate::tabs::TabId;
use crate::webview::{LogicalRect, ViewKind};
use crate::{i18n, outside, platform, proxy};

/// Largest answer that an add-on gets from a server.
const ANSWER_LIMIT: u64 = 16 * 1024 * 1024;
/// Requests of all add-ons at the same time.
const MOST_REQUESTS: usize = 24;
const MARGIN: f64 = 8.0;

/// Who asked, and gets the answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Asker {
    /// The panel with this number.
    Popup(u64),
    /// A page of the add-on in a tab.
    Page(TabId),
    /// Its script in a website: the tab, and the number of the page there.
    Script(TabId, u64),
}

/// What comes back from the other threads and from the engine.
#[derive(Debug, Clone)]
pub enum AddonEvent {
    /// A script in a website asks, or its page is gone.
    Script { tab: TabId, id: String, key: u64, messages: Option<String> },
    Answer { to: Asker, id: String, n: u64, result: Result<Value, String> },
    /// A package was read, for the page of the add-ons.
    Read { result: Result<Box<Checked>, Problem>, from_store: bool },
    /// The person said yes, and it was written.
    Installed(Result<String, Problem>),
    Store { page: TabId, n: u32, items: Result<Vec<store::Item>, Problem> },
}

/// A package that waits for the person's answer.
struct Question {
    number: u64,
    package: Box<Checked>,
    from_store: bool,
}

#[derive(Default)]
pub(super) struct AddonState {
    /// The open panel: its add-on and its number.
    popup: Option<(String, u64)>,
    /// The add-ons in the pages that are open now, with the number of the page.
    running: HashMap<(TabId, String), u64>,
    /// Messages to scripts that were not answered yet: who asked, and as which of its questions.
    waiting: HashMap<u64, (Asker, u64, (TabId, u64))>,
    question: Option<Question>,
    /// What went wrong with the last package: a text key and its detail.
    problem: Option<(&'static str, String)>,
    /// Installed just now, for the page to say so.
    done: Option<String>,
    reading: bool,
    last: u64,
}

impl AddonState {
    fn next(&mut self) -> u64 {
        self.last += 1;
        self.last
    }
}

fn error_text(error: &ureq::Error) -> String {
    match error {
        ureq::Error::StatusCode(code) => format!("the server said {code}"),
        ureq::Error::Timeout(_) => "the server took too long".into(),
        ureq::Error::BodyExceedsLimit(_) => "the answer is too large".into(),
        other => format!("no connection: {other}"),
    }
}

/// A request of an add-on, on a thread of its own. Each redirect has to lead to a server that it named.
fn fetch(manifest: &addons::Manifest, method: &str, url: &str, headers: &[(String, String)], body: Option<&str>) -> Result<Value, String> {
    let config = ureq::Agent::config_builder()
        .tls_config(
            ureq::tls::TlsConfig::builder()
                .provider(ureq::tls::TlsProvider::NativeTls)
                .root_certs(ureq::tls::RootCerts::PlatformVerifier)
                .build(),
        )
        .https_only(true)
        .timeout_global(Some(Duration::from_secs(30)))
        .timeout_connect(Some(Duration::from_secs(10)))
        .max_redirects(0)
        .http_status_as_error(false)
        .proxy(proxy::for_own_requests())
        .user_agent("Mozilla/5.0")
        .build();
    let mut url = Url::parse(url).map_err(|_| "the address is not valid")?;
    let agent = outside::Guard::new(url.as_str()).agent(config);
    let mut method = ureq::http::Method::from_bytes(method.to_ascii_uppercase().as_bytes()).map_err(|_| "the method is not valid")?;
    let mut body = body;
    for _ in 0..=5 {
        let mut request = ureq::http::Request::builder().method(method.clone()).uri(url.as_str());
        for (name, value) in headers {
            request = request.header(name, value);
        }
        let request = request.body(body.unwrap_or_default().to_string()).map_err(|_| "a header is not valid")?;
        let mut answer = agent.run(request).map_err(|e| error_text(&e))?;
        let status = answer.status().as_u16();
        let header = |name: &str| answer.headers().get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
        if let (301 | 302 | 303 | 307 | 308, Some(location)) = (status, header("location")) {
            url = outside::redirect(&url, &location).filter(|to| manifest.may_ask(to)).ok_or("the server leads to another one")?;
            if matches!(status, 301..=303) {
                method = ureq::http::Method::GET;
                body = None;
            }
            continue;
        }
        let kept: serde_json::Map<String, Value> = answer
            .headers()
            .iter()
            .filter(|(name, _)| *name != "set-cookie")
            .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.into())))
            .collect();
        let bytes = answer.body_mut().with_config().limit(ANSWER_LIMIT).read_to_vec().map_err(|e| error_text(&e))?;
        return Ok(json!({ "status": status, "headers": kept, "body": String::from_utf8_lossy(&bytes) }));
    }
    Err("too many redirects".into())
}

/// Headers that say who asks, or where a request ends.
fn may_set(header: &str) -> bool {
    let header = header.to_ascii_lowercase();
    let ours = ["host", "content-length", "transfer-encoding", "connection", "cookie", "origin", "referer", "te", "upgrade", "expect"];
    !ours.contains(&header.as_str()) && !header.starts_with("proxy-") && !header.starts_with("sec-")
}

impl Browser {
    fn addon_sender(&self) -> impl Fn(AddonEvent) + Send + 'static {
        let (events, window) = (self.proxy.clone(), self.window_id());
        move |event| {
            let _ = events.send_event(UserEvent::Addon { window, event });
        }
    }

    fn about(&self) -> About<'_> {
        About { locale: &self.config.language, dark: self.resolved_theme().is_dark_with_custom(&self.config.appearance.custom_theme) }
    }

    // ------------------------------------------------------------------
    // Their scripts in websites
    // ------------------------------------------------------------------

    /// The page of a tab has loaded: the add-ons for it start. `only`: this one, which was just turned on.
    pub(super) fn run_addons(&mut self, tab: TabId, only: Option<&str>) {
        if self.is_private() || self.views.kind(tab) != Some(ViewKind::Web) {
            return;
        }
        let some = addons::with(|all| all.all().iter().any(|a| a.enabled && !a.manifest.content.is_empty()));
        if !some {
            return;
        }
        // The page that is there now: a site can have sent the person on by itself.
        let there = self.views.view(tab).and_then(|v| v.url().ok()).filter(|url| is_web(url)).unwrap_or_default();
        let ids: Vec<String> = addons::with(|all| {
            let mine = |a: &&std::sync::Arc<Installed>| a.enabled && only.is_none_or(|id| a.manifest.id == id);
            let for_page = |a: &&std::sync::Arc<Installed>| a.manifest.content_for(&there).next().is_some();
            all.all().iter().filter(mine).filter(for_page).map(|a| a.manifest.id.clone()).collect()
        });
        for id in ids {
            let key = self.addons.next();
            let Some(script) = addons::change(|all| runtime::start(all, &id, &there, key, &self.about())) else { continue };
            self.addons.running.insert((tab, id.clone()), key);
            self.views.call_in_world(tab, &runtime::world(&id), &script, Box::new(|_| {}));
            self.wait_for_script(tab, id, key);
        }
    }

    fn wait_for_script(&self, tab: TabId, id: String, key: u64) {
        let send = self.addon_sender();
        let world = runtime::world(&id);
        let done = move |messages: Option<String>| send(AddonEvent::Script { tab, id, key, messages });
        self.views.call_in_world(tab, &world, &runtime::next(key), Box::new(done));
    }

    fn is_running(&self, tab: TabId, id: &str, key: u64) -> bool {
        self.addons.running.get(&(tab, id.to_string())) == Some(&key)
    }

    fn on_addon_script(&mut self, tab: TabId, id: String, key: u64, messages: Option<String>) {
        if !self.is_running(tab, &id, key) {
            return self.end_of_script(tab, key);
        }
        // Another page is there, or the tab sleeps. An add-on that was turned off is not heard any more.
        let addon = addons::with(|all| all.active(&id).cloned());
        let (Some(messages), Some(addon)) = (messages.filter(|m| !m.is_empty()), addon) else {
            self.addons.running.remove(&(tab, id));
            return self.end_of_script(tab, key);
        };
        for message in serde_json::from_str::<Vec<Value>>(&messages).unwrap_or_default() {
            match serde_json::from_value::<Message>(message) {
                Ok(message) => self.answer_addon(Asker::Script(tab, key), &addon, message),
                Err(e) => tracing::warn!("the add-on {id} asked for something unknown: {e}"),
            }
        }
        self.wait_for_script(tab, id, key);
    }

    /// Nobody there answers any more.
    fn end_of_script(&mut self, tab: TabId, key: u64) {
        let (gone, left) = std::mem::take(&mut self.addons.waiting).into_iter().partition(|(_, (.., script))| *script == (tab, key));
        self.addons.waiting = left;
        for (asker, n, _) in HashMap::into_values(gone) {
            self.tell_addon(&asker, "", n, Err("the page is gone".into()));
        }
    }

    /// The tab closed, sleeps or shows another page.
    pub(super) fn addons_left(&mut self, tab: TabId) {
        if self.addons.running.is_empty() {
            return;
        }
        let gone: Vec<_> = self.addons.running.extract_if(|(at, _), _| *at == tab).map(|(_, key)| key).collect();
        for key in gone {
            self.end_of_script(tab, key);
        }
    }

    // ------------------------------------------------------------------
    // What an add-on asks
    // ------------------------------------------------------------------

    /// From one of its own pages. The address says which add-on it is, and the engine tells the address.
    pub(super) fn on_addon_page(&mut self, source: Source, url: &str, message: Message) {
        let Some((id, _)) = protocol::addon_file_of(url) else { return };
        let Some(addon) = addons::with(|all| all.active(&id).cloned()) else { return };
        let asker = match source {
            Source::Tab(tab) => Asker::Page(tab),
            Source::AddonPopup => match &self.addons.popup {
                Some((open, number)) if *open == id => Asker::Popup(*number),
                _ => return,
            },
            Source::Chrome | Source::Overlay => return,
        };
        self.answer_addon(asker, &addon, message);
    }

    fn answer_addon(&mut self, asker: Asker, addon: &Installed, message: Message) {
        let id = addon.manifest.id.clone();
        let Message { n, ask } = message;
        let result = match ask.check(&addon.manifest, matches!(asker, Asker::Script(..))) {
            Ok(()) => self.do_for_addon(&asker, addon, n, ask),
            Err(why) => Some(Err(why)),
        };
        if let Some(result) = result {
            self.tell_addon(&asker, &id, n, result);
        }
    }

    /// `None`: the answer comes later, or there is none.
    fn do_for_addon(&mut self, asker: &Asker, addon: &Installed, n: u64, ask: Call) -> Option<Result<Value, String>> {
        let id = addon.manifest.id.as_str();
        let done = Ok(Value::Null);
        Some(match ask {
            Call::StorageGet => Ok(addons::with(|all| all.stored(id)).into()),
            Call::StorageSet { key, value } => {
                addons::with(|all| Some(all.store(id, &key, Some(value)))).unwrap_or(Ok(())).map(|()| Value::Null).map_err(str::to_string)
            }
            Call::StorageRemove { key } => {
                addons::with(|all| Some(all.store(id, &key, None))).unwrap_or(Ok(())).map(|()| Value::Null).map_err(str::to_string)
            }
            Call::SessionGet => Ok(addons::change(|all| all.sessions.get(id, Instant::now())).into()),
            Call::SessionSet { key, value } => {
                let kept = addons::change(|all| Some(all.sessions.set(id, &key, &value, Instant::now())));
                kept.unwrap_or(Ok(())).map(|()| Value::Null).map_err(str::to_string)
            }
            Call::SessionClear => {
                addons::change(|all| all.sessions.clear(id));
                done
            }
            Call::SessionRest { minutes } => {
                addons::change(|all| all.sessions.rest_after(id, minutes, Instant::now()));
                done
            }
            Call::CopySecret { text } => match self.write_secret(text) {
                Some(seconds) => Ok(seconds.into()),
                None => Err("the clipboard is not free".into()),
            },
            Call::Fetch { url, method, headers, body } => {
                static RUNNING: AtomicUsize = AtomicUsize::new(0);
                if RUNNING.fetch_add(1, Ordering::Relaxed) >= MOST_REQUESTS {
                    RUNNING.fetch_sub(1, Ordering::Relaxed);
                    return Some(Err("too many requests at the same time".into()));
                }
                let (send, manifest) = (self.addon_sender(), addon.manifest.clone());
                let (to, id) = (asker.clone(), id.to_string());
                let started = std::thread::Builder::new().name("addon-request".into()).spawn(move || {
                    let headers: Vec<_> = headers.into_iter().filter(|(name, _)| may_set(name)).collect();
                    let result = fetch(&manifest, &method, &url, &headers, body.as_deref());
                    RUNNING.fetch_sub(1, Ordering::Relaxed);
                    send(AddonEvent::Answer { to, id, n, result });
                });
                if let Err(e) = started {
                    RUNNING.fetch_sub(1, Ordering::Relaxed);
                    return Some(Err(e.to_string()));
                }
                return None;
            }
            Call::TabCurrent => Ok(self.tabs.active().filter(|t| is_web(&t.url)).map_or(Value::Null, |t| {
                let host = Url::parse(&t.url).ok().and_then(|url| url.host_str().map(str::to_string)).unwrap_or_default();
                json!({ "url": t.url, "title": t.title, "site": crate::public_suffix::site_of(&host) })
            })),
            Call::TabOpen { url } => match Url::parse(&url) {
                Ok(url) if matches!(url.scheme(), "http" | "https") => {
                    self.hide_overlay();
                    self.open_tab(url.as_str(), Placement::AfterActive);
                    done
                }
                _ => Err("only addresses with http and https open".into()),
            },
            Call::TabReload => {
                self.reload();
                done
            }
            Call::TabSend { message, origin } => {
                let tab = self.tabs.active_id()?;
                // The page can have gone on to another site since the add-on looked.
                let there = || self.views.view(tab).and_then(|v| v.url().ok()).and_then(|url| Url::parse(&url).ok());
                if origin.is_some_and(|origin| there().is_none_or(|url| url.origin().ascii_serialization() != origin)) {
                    return Some(Err("another page is in front now".into()));
                }
                let Some(&key) = self.addons.running.get(&(tab, id.to_string())) else {
                    return Some(Err("no script of the add-on runs in this page".into()));
                };
                let number = self.addons.next();
                self.addons.waiting.insert(number, (asker.clone(), n, (tab, key)));
                self.give_script(tab, id, key, &json!({ "n": number, "message": message }));
                return None;
            }
            Call::Answer { to, value, error } => {
                let Asker::Script(tab, key) = *asker else { return None };
                if self.addons.waiting.get(&to).is_some_and(|(.., script)| *script == (tab, key))
                    && let Some((asker, n, _)) = self.addons.waiting.remove(&to)
                {
                    self.tell_addon(&asker, id, n, error.map_or(Ok(value), Err));
                }
                return None;
            }
            Call::ProxyGet => {
                let mine = proxy::owner().as_deref() == Some(id);
                Ok(if mine { serde_json::to_value(proxy::current()).unwrap_or_default() } else { json!({ "mode": "system" }) })
            }
            Call::ProxySet { choice } => match serde_json::from_value(choice) {
                Ok(choice) => proxy::choose(&self.paths.addons_dir(), id, choice).map(|()| {
                    let _ = self.proxy.send_event(UserEvent::ProxyChanged);
                    json!({ "restart": self.proxy_waits() })
                }),
                Err(e) => Err(format!("the choice is not valid: {e}")),
            },
            Call::Badge { text, color } => {
                addons::change(|all| all.set_badge(id, &text, &color));
                self.addons_changed();
                done
            }
            Call::OpenOptions => {
                self.open_addon_options(id);
                done
            }
            Call::Close => {
                match asker {
                    Asker::Popup(_) => {
                        self.hide_overlay();
                        self.focus_active();
                    }
                    Asker::Page(tab) => self.close_tab(*tab),
                    Asker::Script(..) => {}
                }
                return None;
            }
            Call::Size { height } => {
                if matches!(asker, Asker::Popup(_)) && height.is_finite() {
                    self.place_popup(height);
                }
                return None;
            }
        })
    }

    fn give_script(&self, tab: TabId, id: &str, key: u64, message: &Value) {
        self.views.call_in_world(tab, &runtime::world(id), &runtime::give(key, message), Box::new(|_| {}));
    }

    fn tell_addon(&self, asker: &Asker, id: &str, n: u64, result: Result<Value, String>) {
        let message = match result {
            Ok(value) => json!({ "n": n, "value": value }),
            Err(error) => json!({ "n": n, "error": error }),
        };
        match asker {
            Asker::Popup(number) if self.addons.popup.as_ref().is_some_and(|(_, open)| open == number) => {
                self.views.eval_addon_popup(&runtime::give_page(&message));
            }
            Asker::Popup(_) => {}
            Asker::Page(tab) => {
                // The page can be another one by now.
                let there = self.views.view(*tab).and_then(|v| v.url().ok()).and_then(|url| protocol::addon_file_of(&url));
                if there.is_some_and(|(there, _)| there == id || id.is_empty()) {
                    self.views.eval_tab(*tab, &runtime::give_page(&message));
                }
            }
            Asker::Script(tab, key) => self.give_script(*tab, id, *key, &message),
        }
    }

    // ------------------------------------------------------------------
    // The proxy
    // ------------------------------------------------------------------

    /// The engine learns the choice. For every window, the private ones too: nobody expects those to go
    /// around it.
    pub fn follow_proxy(&self) {
        platform::set_proxy(self.views.chrome(), &proxy::for_engine());
    }

    /// Whether the choice only counts after a restart (Windows, the first time).
    fn proxy_waits(&self) -> bool {
        platform::PROXY_AT_START && !self.engine_switches.proxy_relay
    }

    // ------------------------------------------------------------------
    // The button and its panel
    // ------------------------------------------------------------------

    pub(super) fn click_addon(&mut self, id: &str, x: f64, y: f64) {
        if !(self.is_normal() && x.is_finite() && y.is_finite()) {
            return;
        }
        let Some(addon) = addons::with(|all| all.active(id).cloned()) else { return };
        let was_open = self.addons.popup.as_ref().is_some_and(|(open, _)| open == id);
        // A second click on the button closes it. The panel can have closed already, with the first part of the click.
        let just_closed = self.overlay.just_closed(PanelKind::Addon) && self.addons.popup.as_ref().is_none_or(|(open, _)| open == id);
        self.hide_overlay();
        if was_open || just_closed {
            return;
        }
        let Some(popup) = &addon.manifest.popup else {
            if !addon.manifest.options.is_empty() {
                self.open_addon_options(id);
            }
            return;
        };
        let (w, _) = self.views.window_size();
        let width = f64::from(popup.width).min(w - 2.0 * MARGIN).max(100.0);
        let anchor = LogicalRect { x: (x - width).clamp(MARGIN, (w - width - MARGIN).max(MARGIN)), y: y + 6.0, width, height: 1.0 };
        if let Err(e) = self.views.open_addon_popup(&protocol::addon_url(id, &popup.page), anchor) {
            tracing::error!("the panel of the add-on {id} did not open: {e}");
            return;
        }
        let number = self.addons.next();
        self.addons.popup = Some((id.to_string(), number));
        self.show_own_view(PanelKind::Addon, anchor);
    }

    fn place_popup(&mut self, height: f64) {
        let Some(anchor) = self.overlay.anchor_of(PanelKind::Addon) else { return };
        let room = self.views.window_size().1 - anchor.y - MARGIN;
        let rect = LogicalRect { height: height.min(room).clamp(20.0, 600.0), ..anchor };
        self.views.show_addon_popup(rect);
    }

    pub(super) fn popup_closed(&mut self) {
        self.views.close_addon_popup();
        self.addons.popup = None;
    }

    pub(super) fn open_popup_id(&self) -> Option<&str> {
        self.addons.popup.as_ref().map(|(id, _)| id.as_str())
    }

    fn open_addon_options(&mut self, id: &str) {
        let page = addons::with(|all| all.active(id).map(|a| a.manifest.options.clone())).filter(|page| !page.is_empty());
        let Some(page) = page else { return };
        self.hide_overlay();
        let url = protocol::addon_url(id, &page);
        let open = self.tabs.tabs().iter().find(|t| t.url == url).map(|t| t.id);
        match open {
            Some(tab) => self.activate_tab(tab),
            None => {
                self.open_tab(&url, Placement::AfterActive);
            }
        }
    }

    /// What the panel behind the puzzle button shows.
    pub(super) fn addons_panel(&self) -> Value {
        let items: Vec<Value> = addons::with(|all| all.all().iter().filter(|a| a.enabled).map(|a| self.button_of(a)).collect());
        json!({ "panel": "addons", "appearance": self.appearance_payload(), "items": items })
    }

    fn button_of(&self, a: &Installed) -> Value {
        let m = &a.manifest;
        json!({
            "id": m.id,
            "name": m.name,
            "icon": icon_of(m),
            "pinned": a.pinned,
            "badge": a.badge,
            "badgeColor": a.badge_color,
            "opens": m.popup.is_some() || !m.options.is_empty(),
        })
    }

    /// The buttons in the toolbar.
    pub(super) fn addon_buttons(&self) -> Vec<Value> {
        if !self.is_normal() {
            return Vec::new();
        }
        addons::with(|all| all.all().iter().filter(|a| a.enabled && a.pinned).map(|a| self.button_of(a)).collect())
    }

    // ------------------------------------------------------------------
    // The page that installs them
    // ------------------------------------------------------------------

    pub(super) fn addons_state(&self) -> Value {
        let lang = self.config.language.as_str();
        let waits = self.proxy_waits() && addons::with(|all| all.uses_proxy());
        let list: Vec<Value> = addons::with(|all| {
            all.all()
                .iter()
                .map(|a| {
                    let m = &a.manifest;
                    json!({
                        "id": m.id,
                        "name": m.name,
                        "version": m.version,
                        "description": m.description,
                        "author": m.author,
                        "homepage": m.homepage,
                        "icon": icon_of(m),
                        "enabled": a.enabled,
                        "pinned": a.pinned,
                        "options": !m.options.is_empty(),
                        "size": a.size,
                        "fromStore": a.from_store,
                        "may": warnings(m, lang),
                        "waits": waits && m.may(Permission::Proxy),
                    })
                })
                .collect()
        });
        let question = self.addons.question.as_ref().map(|q| {
            let m = &q.package.manifest;
            let old = addons::with(|all| all.find(&m.id).cloned());
            // What it could do already is not news.
            let known = old.as_ref().map(|o| warnings(&o.manifest, lang)).unwrap_or_default();
            let icon = q.package.icon().map(|png| format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)));
            json!({
                "number": q.number,
                "name": m.name,
                "version": m.version,
                "author": m.author,
                "icon": icon,
                "may": warnings(m, lang),
                "new": warnings(m, lang).iter().filter(|w| old.is_some() && !known.contains(w)).collect::<Vec<_>>(),
                "old": old.as_ref().map(|o| &o.manifest.version),
                "older": old.as_ref().is_some_and(|o| addons::is_newer(&o.manifest.version, &m.version)),
            })
        });
        json!({
            "type": "state",
            "appearance": self.appearance_payload(),
            "isPrivate": self.is_private(),
            "addons": if self.is_private() { Vec::new() } else { list },
            "question": question,
            "problem": self.addons.problem.as_ref().map(|(key, detail)| json!({ "text": i18n::t(lang, key), "detail": detail })),
            "done": self.addons.done,
            "reading": self.addons.reading,
            "store": store::address().is_some(),
            "restart": waits,
        })
    }

    fn show_addons_state(&self) {
        for tab in self.tabs_showing(InternalPage::Addons) {
            self.send_page_state(tab, Capability::Addons);
        }
    }

    /// Something about the add-ons is different: this window and the others show it.
    fn addons_changed(&mut self) {
        self.take_addons();
        self.tell_windows(News::Addons);
    }

    pub(super) fn take_addons(&mut self) {
        self.chrome_dirty = true;
        self.overlay.data_changed(PanelKind::Addons);
        self.show_addons_state();
    }

    /// The person chose a file, or opened one from the downloads.
    pub(super) fn open_addon_file(&mut self, path: PathBuf) {
        self.open_internal(InternalPage::Addons);
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        self.read_addon(false, move || {
            let size = std::fs::metadata(&path).map(|m| m.len()).map_err(|_| Problem::NotAPackage)?;
            if size > MOST_PACKED as u64 {
                return Err(Problem::TooLarge);
            }
            Checked::read(&name, &std::fs::read(&path).map_err(|_| Problem::NotAPackage)?)
        });
    }

    /// Reads a package on another thread: unpacking and TypeScript take their time.
    fn read_addon(&mut self, from_store: bool, read: impl FnOnce() -> Result<Checked, Problem> + Send + 'static) {
        if std::mem::replace(&mut self.addons.reading, true) {
            return;
        }
        (self.addons.question, self.addons.problem, self.addons.done) = (None, None, None);
        let send = self.addon_sender();
        let started = std::thread::Builder::new().name("addon-read".into()).stack_size(8 * 1024 * 1024).spawn(move || {
            send(AddonEvent::Read { result: read().map(Box::new), from_store });
        });
        if let Err(e) = started {
            tracing::error!("the add-on was not read: {e}");
            self.addons.reading = false;
        }
        self.show_addons_state();
    }

    pub(super) fn on_addons_ask(&mut self, source: Source, n: u32, ask: Ask) {
        if self.app.is_some() {
            return;
        }
        match ask {
            Ask::List => self.show_addons_state(),
            Ask::Read { name, data } => {
                self.read_addon(false, move || {
                    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| Problem::NotAPackage)?;
                    Checked::read(&name, &bytes)
                });
            }
            Ask::Answer { number, yes } => {
                let Some(question) = self.addons.question.take_if(|q| q.number == number) else { return };
                self.addons.problem = None;
                if yes {
                    self.addons.reading = true;
                    let send = self.addon_sender();
                    let started = std::thread::Builder::new().name("addon-write".into()).spawn(move || {
                        let id = question.package.manifest.id.clone();
                        let done = addons::change(|all| Some(all.install(*question.package, question.from_store, random_seed())));
                        send(AddonEvent::Installed(done.unwrap_or(Err(Problem::NotSaved)).map(|_| id)));
                    });
                    self.addons.reading = started.is_ok();
                }
                self.show_addons_state();
            }
            Ask::SetEnabled { id, on } => {
                addons::change(|all| all.set_enabled(&id, on));
                self.after_change_of(&id);
                if on {
                    self.start_in_open_pages(&id);
                }
            }
            Ask::SetPinned { id, on } => {
                addons::change(|all| all.set_pinned(&id, on));
                self.addons_changed();
            }
            Ask::Remove { id } => {
                addons::change(|all| all.remove(&id));
                self.addons.done = None;
                self.after_change_of(&id);
            }
            Ask::Options { id } => self.open_addon_options(&id),
            Ask::Homepage { id } => {
                let page = addons::with(|all| all.find(&id).map(|a| a.manifest.homepage.clone())).filter(|page| !page.is_empty());
                if let Some(page) = page {
                    self.open_tab(&page, Placement::AfterActive);
                }
            }
            Ask::Popup { id, x, y } => {
                // From the list behind the puzzle button: the panel takes its place.
                let list = self.overlay.anchor_of(PanelKind::Addons).filter(|_| source == Source::Overlay);
                let (x, y) = list.map_or((x, y), |at| (at.x + at.width, at.y - 6.0));
                self.click_addon(&id, x, y);
            }
            Ask::Store => {
                let Source::Tab(page) = source else { return };
                let send = self.addon_sender();
                let _ = std::thread::Builder::new()
                    .name("addon-store".into())
                    .spawn(move || send(AddonEvent::Store { page, n, items: store::list() }));
            }
            Ask::StoreInstall { id } => self.read_addon(true, move || store::fetch(&id)),
        }
    }

    /// It was turned on or off, or it is gone.
    fn after_change_of(&mut self, id: &str) {
        if self.open_popup_id() == Some(id) {
            self.hide_overlay();
        }
        let gone = addons::with(|all| all.active(id).is_none_or(|a| !a.manifest.may(Permission::Proxy)).then_some(())).is_some();
        if gone && proxy::forget(&self.paths.addons_dir(), id) {
            let _ = self.proxy.send_event(UserEvent::ProxyChanged);
        }
        self.addons_changed();
    }

    /// For the pages that are open already: nobody has to load them again.
    fn start_in_open_pages(&mut self, id: &str) {
        let open: Vec<TabId> = self.tabs.tabs().iter().filter(|t| !t.loading && self.views.has_view(t.id)).map(|t| t.id).collect();
        for tab in open {
            self.run_addons(tab, Some(id));
        }
    }

    pub(super) fn remove_all_addons(&mut self) {
        let ids: Vec<String> = addons::with(|all| all.all().iter().map(|a| a.manifest.id.clone()).collect());
        addons::change(|all| all.remove_all());
        for id in ids {
            self.after_change_of(&id);
        }
    }

    pub(super) fn on_addon_event(&mut self, event: AddonEvent) {
        match event {
            AddonEvent::Script { tab, id, key, messages } => self.on_addon_script(tab, id, key, messages),
            AddonEvent::Answer { to, id, n, result } => self.tell_addon(&to, &id, n, result),
            AddonEvent::Read { result, from_store } => {
                self.addons.reading = false;
                match result {
                    Ok(package) => {
                        let number = self.addons.next();
                        self.addons.question = Some(Question { number, package, from_store });
                    }
                    Err(problem) => self.note_problem(&problem),
                }
                self.show_addons_state();
            }
            AddonEvent::Installed(result) => {
                self.addons.reading = false;
                match result {
                    Ok(id) => {
                        self.addons.done = Some(id.clone());
                        self.after_change_of(&id);
                        self.start_in_open_pages(&id);
                    }
                    Err(problem) => {
                        self.note_problem(&problem);
                        self.show_addons_state();
                    }
                }
            }
            AddonEvent::Store { page, n, items } => {
                let answer = json!({ "type": "store", "n": n, "ok": items.is_ok(), "items": items.unwrap_or_default() });
                self.send_to_page(page, Capability::Addons, &answer);
            }
        }
    }

    fn note_problem(&mut self, problem: &Problem) {
        let (key, detail) = problem.text();
        self.addons.problem = Some((key, detail.to_string()));
    }
}

/// Whether a file is a package of an add-on, by its name.
pub(super) fn is_package(path: &std::path::Path) -> bool {
    path.extension().is_some_and(|ending| ending.eq_ignore_ascii_case(EXTENSION))
}

fn icon_of(m: &addons::Manifest) -> Option<String> {
    (!m.icon.is_empty()).then(|| protocol::addon_icon_url(&m.id, &m.version))
}

fn warnings(m: &addons::Manifest, lang: &str) -> Vec<String> {
    m.warnings().into_iter().map(|(key, what)| i18n::t(lang, key).replace("{what}", &what)).collect()
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_addon_does_not_say_who_it_is() {
        for header in ["Host", "cookie", "Proxy-Authorization", "Sec-Fetch-Site", "Origin", "Content-Length"] {
            assert!(!may_set(header), "{header}");
        }
        assert!(may_set("Accept") && may_set("Content-Type") && may_set("Authorization"));
    }

    #[test]
    fn a_package_is_known_by_its_name() {
        assert!(is_package("/a/b.xgn".as_ref()) && is_package("B.XGN".as_ref()));
        assert!(!is_package("b.zip".as_ref()) && !is_package("xgn".as_ref()));
    }
}
