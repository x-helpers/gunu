//! Linux: scripts of add-ons in a world of their own, and the proxy of the engine.

use std::cell::RefCell;
use std::collections::HashMap;

use webkit2gtk::{
    NetworkProxyMode, NetworkProxySettings, UserContentInjectedFrames, UserScript, UserScriptInjectionTime, WebContextExt, WebViewExt,
    WebsiteDataManagerExt,
};
use wry::{WebView, WebViewExtUnix};

use super::PageText;
use crate::proxy::{ForEngine, Server};

/// The engine only reads the proxy when it starts.
pub const PROXY_AT_START: bool = false;

thread_local! {
    /// The engine forgets a world when nothing of ours names it any more: the next call with the same name
    /// would get a new, empty one. An empty script that is never used keeps it.
    static WORLDS: RefCell<HashMap<String, UserScript>> = RefCell::default();
}

/// Runs the body of an async function in the page, in the world with this name. `done` gets the text that
/// it returned, once it did; nothing when the page went away meanwhile.
pub fn call_in_world(view: &WebView, world: &str, body: &str, done: PageText) {
    use javascriptcore::ValueExt;
    WORLDS.with_borrow_mut(|worlds| {
        if !worlds.contains_key(world) {
            let (frames, time) = (UserContentInjectedFrames::TopFrame, UserScriptInjectionTime::End);
            worlds.insert(world.to_string(), UserScript::for_world("", frames, time, world, &[], &[]));
        }
    });
    view.webview().call_async_javascript_function(body, None, Some(world), None, gtk::gio::Cancellable::NONE, move |answer| {
        let answer = answer.map_err(|e| tracing::debug!("script of an add-on: {e}")).ok();
        done(answer.filter(|value| value.is_string()).map(|value| ValueExt::to_str(&value).to_string()));
    });
}

/// For all pages of the profile of this view, from the next connection on.
pub fn set_proxy(view: &WebView, proxy: &ForEngine) {
    let Some(data) = view.webview().context().and_then(|c| c.website_data_manager()) else { return };
    match proxy {
        ForEngine::System => data.set_network_proxy_settings(NetworkProxyMode::Default, None),
        ForEngine::Direct => data.set_network_proxy_settings(NetworkProxyMode::NoProxy, None),
        ForEngine::Relay(address) => {
            let mut settings = NetworkProxySettings::new(Some(address), &["localhost", "127.0.0.0/8", "::1"]);
            data.set_network_proxy_settings(NetworkProxyMode::Custom, Some(&mut settings));
        }
    }
}

/// The engine asks the system itself.
pub fn system_proxy(_host: &str, _secure: bool) -> Option<Server> {
    None
}
