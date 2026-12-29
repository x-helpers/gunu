//! The list of a store: a website that has add-ons for everybody. There is none yet, so
//! [`branding::ADDON_STORE`] is empty and the page of the add-ons doesn't show that part.
//!
//! The website needs no program of its own, only files (`docs/addons.md`): `index.json` with the list,
//! and the packages next to it. Each package has its SHA-256 in the list, and what comes is refused when
//! it is another file.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use url::Url;

use super::package::{MOST_PACKED, Problem};
use super::{Checked, is_id, version_numbers};
use crate::{branding, outside, proxy};

const LIST_LIMIT: u64 = 2 * 1024 * 1024;

/// One add-on in the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    /// Addresses, whole or from the folder of the list.
    pub file: String,
    pub sha256: String,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct List {
    #[serde(deserialize_with = "crate::config::each_known")]
    addons: Vec<Item>,
}

/// Where the list is. Debug builds take another address from `MB_ADDON_STORE`, to try a store.
pub fn address() -> Option<Url> {
    let chosen = cfg!(debug_assertions).then(|| std::env::var("MB_ADDON_STORE").ok()).flatten();
    Url::parse(chosen.as_deref().unwrap_or(branding::ADDON_STORE)).ok()
}

/// A package comes from the server that has the list, and not from elsewhere.
fn is_of(store: &Url, file: &Url) -> bool {
    file.origin() == store.origin()
}

fn read_list(store: &Url, text: &[u8]) -> Result<Vec<Item>, Problem> {
    let mut list: List = serde_json::from_slice(text).map_err(|_| Problem::Store)?;
    list.addons.retain_mut(|item| {
        let Ok(file) = store.join(&item.file) else { return false };
        item.name = super::line(&item.name, 60);
        item.description = super::line(&item.description, 300);
        item.author = super::line(&item.author, 80);
        let good = is_id(&item.id) && !item.name.is_empty() && version_numbers(&item.version).is_some();
        let good = good && item.sha256.len() == 64 && is_of(store, &file);
        item.file = file.into();
        good
    });
    Ok(list.addons)
}

fn get(url: &Url, most: u64) -> Result<Vec<u8>, Problem> {
    let config = ureq::Agent::config_builder()
        .tls_config(
            ureq::tls::TlsConfig::builder()
                .provider(ureq::tls::TlsProvider::NativeTls)
                .root_certs(ureq::tls::RootCerts::PlatformVerifier)
                .build(),
        )
        .timeout_global(Some(std::time::Duration::from_secs(60)))
        .user_agent(format!("{}/{}", branding::APP_NAME, branding::APP_VERSION))
        .proxy(proxy::for_own_requests())
        .max_redirects(0)
        .max_redirects_will_error(true)
        .build();
    let failed = |e: ureq::Error| {
        tracing::warn!("the store of the add-ons: {e}");
        Problem::Store
    };
    let mut answer = outside::Guard::new(url.as_str()).agent(config).get(url.as_str()).call().map_err(failed)?;
    answer.body_mut().with_config().limit(most).read_to_vec().map_err(failed)
}

/// What the store has now. Asked only when the person opens it. Not for the thread of the window.
pub fn list() -> Result<Vec<Item>, Problem> {
    let store = address().ok_or(Problem::Store)?;
    read_list(&store, &get(&store, LIST_LIMIT)?)
}

/// Gets and checks a package of the list.
pub fn fetch(id: &str) -> Result<Checked, Problem> {
    let item = list()?.into_iter().find(|item| item.id == id).ok_or(Problem::Store)?;
    let file = Url::parse(&item.file).map_err(|_| Problem::Store)?;
    let bytes = get(&file, MOST_PACKED as u64)?;
    let sum: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
    if !sum.eq_ignore_ascii_case(&item.sha256) {
        tracing::warn!("the store has another file for {id} than its list says");
        return Err(Problem::Store);
    }
    let read = Checked::read("package.xgn", &bytes)?;
    if read.manifest.id != item.id || read.manifest.version != item.version {
        return Err(Problem::Store);
    }
    Ok(read)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_list_only_names_its_own_files() {
        let store = Url::parse("https://addons.test/v1/index.json").unwrap();
        let item = |id: &str, file: &str, sum: &str| format!(r#"{{"id":"{id}","name":"N","version":"1.0","file":"{file}","sha256":"{sum}"}}"#);
        let sum = "a".repeat(64);
        let text = format!(
            r#"{{"addons":[{},{},{},{},5]}}"#,
            item("good-one", "files/good.xgn", &sum),
            item("far-away", "https://evil.test/x.xgn", &sum),
            item("no-sum", "files/x.xgn", ""),
            item("../x", "files/x.xgn", &sum),
        );
        let list = read_list(&store, text.as_bytes()).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].file, "https://addons.test/v1/files/good.xgn");
        assert_eq!(read_list(&store, b"<html>"), Err(Problem::Store));
    }
}
