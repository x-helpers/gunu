//! The two messages of the add-ons: what our pages ask about them ([`Ask`], in `IpcMessage::Addons`), and
//! what an add-on asks for itself ([`Call`], in `IpcMessage::Addon` or from its scripts in a website).

use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::Value;

use super::{Manifest, Permission};
use crate::ipc::Capability;

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "what", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum Ask {
    List,
    /// A file that the person chose, as Base64. The answer says what it would do.
    Read { name: String, data: String },
    /// Whether to install what was shown. The number is of that question: an older one installs nothing.
    Answer { number: u64, yes: bool },
    SetEnabled { id: String, on: bool },
    SetPinned { id: String, on: bool },
    Remove { id: String },
    Options { id: String },
    Homepage { id: String },
    /// A click on its button, whose right end is at `x` and bottom at `y`.
    Popup { id: String, x: f64, y: f64 },
    /// What the store has.
    Store,
    StoreInstall { id: String },
}

impl Ask {
    pub fn is_allowed(&self, cap: Capability) -> bool {
        match cap {
            Capability::Addons => !matches!(self, Self::Popup { .. }),
            Capability::Overlay => matches!(self, Self::Popup { .. } | Self::SetPinned { .. } | Self::Options { .. }),
            Capability::Chrome => matches!(self, Self::Popup { .. }),
            _ => false,
        }
    }

    /// The page asks for the list by itself when it opens.
    pub fn is_action(&self) -> bool {
        !matches!(self, Self::List | Self::Store)
    }
}

/// `docs/xgn.d.ts` says what each one does.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "call", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum Call {
    StorageGet,
    StorageSet { key: String, value: Value },
    StorageRemove { key: String },
    SessionGet,
    SessionSet { key: String, value: Value },
    SessionClear,
    /// After how many minutes without use it is forgotten. 0: when the browser closes.
    SessionRest { minutes: u32 },
    CopySecret { text: String },
    Fetch {
        url: String,
        method: String,
        #[serde(default)]
        headers: BTreeMap<String, String>,
        #[serde(default)]
        body: Option<String>,
    },
    TabCurrent,
    TabOpen { url: String },
    TabReload,
    TabSend {
        message: Value,
        /// Only when the page in front is of this origin.
        #[serde(default)]
        origin: Option<String>,
    },
    ProxyGet,
    ProxySet { choice: Value },
    Badge { text: String, color: String },
    OpenOptions,
    Close,
    /// How high the panel wants to be.
    Size { height: f64 },
    /// What a script answered to message `to`.
    Answer {
        to: u64,
        #[serde(default)]
        value: Value,
        #[serde(default)]
        error: Option<String>,
    },
}

/// One message of an add-on. `n` comes back with the answer.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Message {
    #[serde(default)]
    pub n: u64,
    pub ask: Call,
}

impl Call {
    /// `in_website`: from a script in a website. Only the add-on's own pages reach the tabs and the proxy,
    /// so a mistake in a script that a website could use doesn't lead there.
    pub fn check(&self, manifest: &Manifest, in_website: bool) -> Result<(), String> {
        let needs = match self {
            Self::StorageGet | Self::StorageSet { .. } | Self::StorageRemove { .. } => Some((Permission::Storage, "storage")),
            Self::SessionGet | Self::SessionSet { .. } | Self::SessionClear | Self::SessionRest { .. } | Self::CopySecret { .. } => {
                Some((Permission::Session, "session"))
            }
            Self::TabCurrent | Self::TabReload => Some((Permission::Tabs, "tabs")),
            Self::ProxyGet | Self::ProxySet { .. } => Some((Permission::Proxy, "proxy")),
            Self::Fetch { url, .. } => {
                let url = url::Url::parse(url).map_err(|_| "the address is not valid".to_string())?;
                if !manifest.may_ask(&url) {
                    return Err(format!("\"hosts\" in the manifest doesn't have {}, or it is not over https", url.host_str().unwrap_or_default()));
                }
                None
            }
            // Opening a page and talking with its own scripts tell nothing about the tabs.
            Self::TabOpen { .. } | Self::TabSend { .. } | Self::Badge { .. } | Self::OpenOptions => None,
            Self::Close | Self::Size { .. } | Self::Answer { .. } => None,
        };
        if let Some((permission, name)) = needs.filter(|(permission, _)| !manifest.may(*permission)) {
            tracing::debug!("{} may not use {permission:?}", manifest.id);
            return Err(format!("\"permissions\" in the manifest doesn't have \"{name}\""));
        }
        let only_own = matches!(
            self,
            Self::TabCurrent | Self::TabReload | Self::TabSend { .. } | Self::TabOpen { .. } | Self::ProxyGet | Self::ProxySet { .. } | Self::Close | Self::Size { .. } | Self::Badge { .. }
        );
        // One that keeps secrets keeps all of it from the websites: the process of a page could be taken over.
        let secret = matches!(
            self,
            Self::SessionGet | Self::SessionSet { .. } | Self::SessionClear | Self::SessionRest { .. } | Self::CopySecret { .. }
        ) || (manifest.may(Permission::Session) && matches!(self, Self::StorageGet | Self::StorageSet { .. } | Self::StorageRemove { .. } | Self::Fetch { .. }));
        if in_website && (only_own || secret) {
            return Err("only the pages of the add-on can do this".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn only_the_page_of_the_addons_installs() {
        let install = Ask::Answer { number: 1, yes: true };
        for cap in [Capability::Web, Capability::Addon, Capability::Chrome, Capability::Overlay, Capability::Settings] {
            assert!(!install.is_allowed(cap), "{cap:?}");
        }
        assert!(install.is_allowed(Capability::Addons));
        assert!(Ask::Popup { id: "a".into(), x: 0.0, y: 0.0 }.is_allowed(Capability::Chrome));
    }

    #[test]
    fn a_call_needs_its_permission() {
        let call = |json: serde_json::Value| serde_json::from_value::<Call>(json).unwrap();
        let mut manifest = Manifest { hosts: vec!["api.test".into()], ..Default::default() };
        let set = call(json!({ "call": "proxySet", "choice": { "mode": "direct" } }));
        assert!(set.check(&manifest, false).is_err());
        manifest.permissions = vec![Permission::Proxy, Permission::Tabs];
        assert!(set.check(&manifest, false).is_ok());
        assert!(set.check(&manifest, true).is_err(), "from a website");
        assert!(call(json!({ "call": "tabCurrent" })).check(&manifest, true).is_err());
        assert!(call(json!({ "call": "storageGet" })).check(&manifest, false).is_err());
        let fetch = |url: &str| call(json!({ "call": "fetch", "url": url, "method": "GET" })).check(&manifest, true).is_ok();
        assert!(fetch("https://api.test/x") && !fetch("http://api.test/x") && !fetch("https://other.test/") && !fetch("/x"));
    }

    #[test]
    fn a_website_never_reaches_the_secrets() {
        let call = |json: serde_json::Value| serde_json::from_value::<Call>(json).unwrap();
        let mut manifest = Manifest { permissions: vec![Permission::Storage], hosts: vec!["api.test".into()], ..Default::default() };
        let storage = call(json!({ "call": "storageGet" }));
        assert!(storage.check(&manifest, true).is_ok());
        assert!(call(json!({ "call": "sessionGet" })).check(&manifest, false).is_err(), "without the permission");
        manifest.permissions.push(Permission::Session);
        for json in [
            json!({ "call": "sessionGet" }),
            json!({ "call": "sessionSet", "key": "a", "value": 1 }),
            json!({ "call": "sessionClear" }),
            json!({ "call": "sessionRest", "minutes": 5 }),
            json!({ "call": "copySecret", "text": "a" }),
            json!({ "call": "storageGet" }),
            json!({ "call": "storageSet", "key": "a", "value": 1 }),
            json!({ "call": "storageRemove", "key": "a" }),
            json!({ "call": "fetch", "url": "https://api.test/", "method": "GET" }),
        ] {
            let call = call(json);
            assert!(call.check(&manifest, false).is_ok() && call.check(&manifest, true).is_err(), "{call:?}");
        }
    }

    /// The names in `api.js` are the ones here.
    #[test]
    fn every_call_of_the_script_exists() {
        let script = concat!(include_str!("api.js"), include_str!("page.js"));
        let mut found = 0;
        for part in script.split("ask(\"").skip(1) {
            let name = part.split('"').next().unwrap_or_default();
            let error = serde_json::from_value::<Call>(json!({ "call": name })).err().map(|e| e.to_string()).unwrap_or_default();
            assert!(!error.contains("unknown variant"), "{name}: {error}");
            found += 1;
        }
        assert_eq!(found, 19);
    }
}
