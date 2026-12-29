//! macOS: scripts of add-ons in a world of their own, and the proxy of the engine (macOS 14 and later).

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::{CStr, CString, c_char, c_void};

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, NSObject};
use objc2::{MainThreadMarker, msg_send, sel};
use objc2_foundation::{NSArray, NSError, NSString};
use objc2_web_kit::WKContentWorld;
use wry::{WebView, WebViewExtMacOS};

use super::PageText;
use crate::proxy::{ForEngine, Server};
use crate::proxy_relay;

/// The engine only reads the proxy when it starts.
pub const PROXY_AT_START: bool = false;

thread_local! {
    /// The engine forgets a world when nothing of ours names it any more: the next call with the same name
    /// would get a new, empty one.
    static WORLDS: RefCell<HashMap<String, Retained<WKContentWorld>>> = RefCell::default();
}

/// Runs the body of an async function in the page, in the world with this name. `done` gets the text that
/// it returned, once it did; nothing when the page went away meanwhile.
pub fn call_in_world(view: &WebView, world: &str, body: &str, done: PageText) {
    let done = Cell::new(Some(done));
    let block = RcBlock::new(move |answer: *mut AnyObject, _error: *mut NSError| {
        let Some(done) = done.take() else { return };
        // SAFETY: the engine passes a live object, or null and an error.
        let answer = unsafe { answer.as_ref() }.and_then(|a| a.downcast_ref::<NSString>());
        done(answer.map(NSString::to_string));
    });
    // SAFETY: a live view, on the main thread; the engine copies the block.
    unsafe {
        let name = NSString::from_str(world);
        let world = WORLDS.with_borrow_mut(|worlds| {
            let new = || WKContentWorld::worldWithName(&name, MainThreadMarker::new_unchecked());
            worlds.entry(world.to_string()).or_insert_with(new).clone()
        });
        view.webview().callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
            &NSString::from_str(body),
            None,
            None,
            &world,
            Some(&block),
        );
    }
}

/// A function of `Network.framework`. Older systems don't have it, so the program can't ask for it when
/// it is loaded: it would not start there.
fn network(name: &CStr) -> Option<*mut c_void> {
    let path = c"/System/Library/Frameworks/Network.framework/Network";
    // SAFETY: two texts that end with 0. The library stays loaded.
    let found = unsafe {
        let library = libc::dlopen(path.as_ptr(), libc::RTLD_LAZY);
        if library.is_null() { library } else { libc::dlsym(library, name.as_ptr()) }
    };
    (!found.is_null()).then_some(found)
}

fn relay_config() -> Option<Retained<NSObject>> {
    type Endpoint = unsafe extern "C" fn(*const c_char, *const c_char) -> *mut NSObject;
    type Connect = unsafe extern "C" fn(*mut NSObject, *mut NSObject) -> *mut NSObject;
    let (endpoint, connect) = (network(c"nw_endpoint_create_host")?, network(c"nw_proxy_config_create_http_connect")?);
    let port = CString::new(proxy_relay::port().to_string()).ok()?;
    // SAFETY: the types are the ones of the headers. Both give an object that is ours; none is null-checked
    // by the second, so we do it.
    unsafe {
        let endpoint: Endpoint = std::mem::transmute(endpoint);
        let connect: Connect = std::mem::transmute(connect);
        let to = Retained::from_raw(endpoint(c"127.0.0.1".as_ptr(), port.as_ptr()))?;
        Retained::from_raw(connect(Retained::as_ptr(&to).cast_mut(), std::ptr::null_mut()))
    }
}

/// For all pages of the profile of this view. An empty list means the proxy of the system, so "no proxy"
/// goes through the relay as well.
pub fn set_proxy(view: &WebView, proxy: &ForEngine) {
    // SAFETY: live objects of the view on the main thread. The property is asked for before it is set.
    unsafe {
        let store = view.webview().configuration().websiteDataStore();
        let has: bool = msg_send![&*store, respondsToSelector: sel!(setProxyConfigurations:)];
        let config = if *proxy == ForEngine::System { None } else { relay_config() };
        if !has || (config.is_none() && *proxy != ForEngine::System) {
            tracing::warn!("this version of macOS has no proxy for one program");
            return;
        }
        let list = NSArray::from_retained_slice(config.as_slice());
        let _: () = msg_send![&*store, setProxyConfigurations: &*list];
    }
}

/// The engine asks the system itself.
pub fn system_proxy(_host: &str, _secure: bool) -> Option<Server> {
    None
}
