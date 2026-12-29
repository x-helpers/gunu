//! Windows: scripts of add-ons in a world of their own, and the proxy of the system.

use serde_json::json;
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2;
use windows::Win32::Foundation::{GlobalFree, HGLOBAL};
use windows::Win32::Networking::WinHttp::{WINHTTP_CURRENT_USER_IE_PROXY_CONFIG, WinHttpGetIEProxyConfigForCurrentUser};
use windows::core::PWSTR;
use wry::{WebView, WebViewExtWindows};

use super::PageText;
use super::windows::{devtools, json_of, main_frame, value_in};
use crate::proxy::{ForEngine, Server, server_of_system};

/// The engine only reads the proxy when it starts. So it always gets the relay then, once an add-on may
/// change it, and the relay follows every choice.
pub const PROXY_AT_START: bool = true;

/// Runs the body of an async function in the page, in the world with this name. `done` gets the text that
/// it returned, once it did; nothing when the page went away meanwhile.
///
/// The engine gives the same world for the same name, as long as the page is there.
pub fn call_in_world(view: &WebView, world: &str, body: &str, done: PageText) {
    let engine: ICoreWebView2 = view.webview();
    let asked = engine.clone();
    let world = world.to_string();
    let script = format!("(async()=>{{{body}\n}})()");
    main_frame(&engine, move |frame| {
        let Some(frame) = frame else { return done(None) };
        let run = asked.clone();
        devtools(&asked, "Page.createIsolatedWorld", &json!({ "frameId": frame, "worldName": world }), move |answer| {
            let answer = json_of(answer);
            let Some(context) = value_in(&answer, "/executionContextId").as_i64() else { return done(None) };
            let ask = json!({ "expression": script, "contextId": context, "returnByValue": true, "awaitPromise": true });
            devtools(&run, "Runtime.evaluate", &ask, move |answer| {
                let answer = json_of(answer);
                if let Some(error) = answer.pointer("/exceptionDetails/exception/description").and_then(|d| d.as_str()) {
                    tracing::debug!("script of an add-on: {error}");
                }
                done(value_in(&answer, "/result/value").as_str().map(str::to_string));
            });
        });
    });
}

pub fn set_proxy(_view: &WebView, _proxy: &ForEngine) {}

/// What the settings of Windows say now. A script that decides (PAC) is not asked.
pub fn system_proxy(host: &str, secure: bool) -> Option<Server> {
    fn take(text: PWSTR) -> String {
        if text.is_null() {
            return String::new();
        }
        // SAFETY: a text of the system that ends with 0, and that is ours to free.
        unsafe {
            let copy = text.to_string().unwrap_or_default();
            let _ = GlobalFree(Some(HGLOBAL(text.0.cast())));
            copy
        }
    }
    let mut found = WINHTTP_CURRENT_USER_IE_PROXY_CONFIG::default();
    // SAFETY: the structure is ours.
    unsafe { WinHttpGetIEProxyConfigForCurrentUser(&mut found) }.ok()?;
    take(found.lpszAutoConfigUrl);
    let (servers, around) = (take(found.lpszProxy), take(found.lpszProxyBypass));
    server_of_system(&servers, &around, host, secure)
}
