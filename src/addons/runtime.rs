//! Puts an add-on into a page, and talks with it there.

use serde_json::json;

use super::{Installed, Registry};
use crate::page_scripts::js_string;

const API: &str = include_str!("api.js");
const WORLD: &str = include_str!("world.js");
const PAGE: &str = include_str!("page.js");

/// What `xgn` says about the browser.
#[derive(Debug, Clone)]
pub struct About<'a> {
    pub locale: &'a str,
    pub dark: bool,
}

impl About<'_> {
    fn of(&self, addon: &Installed, more: serde_json::Value) -> serde_json::Value {
        let mut about = json!({ "id": addon.manifest.id, "version": addon.manifest.version, "locale": self.locale, "dark": self.dark });
        if let (Some(about), serde_json::Value::Object(more)) = (about.as_object_mut(), more) {
            about.extend(more);
        }
        about
    }
}

/// The world of an add-on. Two of them can't see each other either.
pub fn world(id: &str) -> String {
    format!("addon-{id}")
}

/// Everything of an add-on for the page at `url`, as the body of a function. `None`: nothing for it.
/// `key`: a new one for each page, so that an answer never reaches the page after it.
///
/// The page can have changed since it was asked: the script compares the origin before anything else.
pub fn start(all: &mut Registry, id: &str, url: &str, key: u64, about: &About) -> Option<String> {
    let addon = all.active(id)?.clone();
    let origin = url::Url::parse(url).ok()?.origin();
    if !origin.is_tuple() {
        return None;
    }
    let (mut css, mut js) = (String::new(), String::new());
    for content in addon.manifest.content_for(url) {
        for name in &content.css {
            css += &all.code(id, name)?;
            css.push('\n');
        }
        for name in &content.js {
            // Each file by itself: a mistake in one doesn't stop the others, and names don't meet.
            js += &format!("(async()=>{{{}\n}})().catch(e=>console.error({},e));\n", all.code(id, name)?, js_string(&format!("{id}/{name}")));
        }
    }
    if css.is_empty() && js.is_empty() {
        return None;
    }
    let about = about.of(&addon, json!({ "key": key }));
    let origin = js_string(&origin.ascii_serialization());
    Some(format!("if(location.origin!=={origin})return '';\nreturn ({WORLD})({API},{about},{},(xgn)=>{{{js}}});", js_string(&css)))
}

/// Waits for what the add-on asks next.
pub fn next(key: u64) -> String {
    format!("return globalThis.__xgn?await __xgn.next({key}):'';")
}

/// Gives it an answer or a message.
pub fn give(key: u64, message: &serde_json::Value) -> String {
    format!("return globalThis.__xgn?__xgn.take({key},{}):'';", script_json(message))
}

/// The same for one of its own pages.
pub fn give_page(message: &serde_json::Value) -> String {
    format!("window.__xgn&&__xgn.take({})", script_json(message))
}

/// The first script of its own pages.
pub fn page_script(addon: &Installed, popup: bool, about: &About) -> String {
    format!("({PAGE})({API},{});", script_json(&about.of(addon, json!({ "popup": popup }))))
}

/// JSON is JavaScript but for two characters, which old engines take for the end of a line.
fn script_json(value: &serde_json::Value) -> String {
    value.to_string().replace('\u{2028}', "\\u2028").replace('\u{2029}', "\\u2029")
}

/// The first script of a page of an add-on. No file of a package can hide it.
pub const SCRIPT: &str = "xgn.js";

/// A page of an add-on (`popup`: the one of its panel) with our script before everything of its own.
pub fn with_script(html: &[u8], popup: bool) -> Vec<u8> {
    let text = String::from_utf8_lossy(html);
    let lower = text.to_ascii_lowercase();
    // After `<!doctype html>`, or the engine would show the page as the ones of 1998.
    let doctype = lower.find("<!doctype").and_then(|start| lower[start..].find('>').map(|end| start + end + 1));
    let (before, after) = text.split_at(doctype.unwrap_or(0));
    let popup = if popup { "?popup" } else { "" };
    format!("{before}<script src=\"/{SCRIPT}{popup}\"></script>{after}").into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::addons::Checked;
    use crate::addons::package::pack;

    #[test]
    fn a_page_gets_the_scripts_for_it_and_its_origin() {
        let dir = tempfile::tempdir().unwrap();
        let mut all = Registry::load(&dir.path().join("addons"));
        let m = json!({ "xgn": 1, "id": "one-two", "name": "x", "version": "1",
            "content": [{ "matches": ["example.com"], "js": ["a.js"], "css": ["a.css"] }] });
        let file = pack(&[("manifest.json", m.to_string().as_bytes()), ("a.js", b"xgn.badge('1') // end"), ("a.css", b"p{color:red}")]);
        all.install(Checked::read("a.xgn", &file).unwrap(), false, 1).unwrap();
        let about = About { locale: "fa", dark: true };
        let mut start = |url: &str| start(&mut all, "one-two", url, 7, &about);
        let code = start("https://example.com/x").unwrap();
        assert!(code.starts_with("if(location.origin!==\"https://example.com\")return") && code.contains("p{color:red}") && code.contains("\"key\":7"));
        // What a tool for JavaScript says about it: one mistake here and no add-on runs.
        assert!(crate::addons::script::compile("x.js", &format!("async function f(){{{code}}}"), true).is_ok(), "{code}");
        assert!(start("https://other.test/").is_none() && start("about:blank").is_none());
        let addon = all.find("one-two").unwrap();
        assert!(crate::addons::script::compile("x.js", &page_script(addon, true, &about), true).is_ok());
    }

    #[test]
    fn our_script_comes_first() {
        let with = |html: &str| String::from_utf8(with_script(html.as_bytes(), false)).unwrap();
        assert_eq!(with("<!DOCTYPE html>\n<p>"), "<!DOCTYPE html><script src=\"/xgn.js\"></script>\n<p>");
        assert!(with("<script src=a.js></script>").starts_with("<script src=\"/xgn.js\">"));
    }
}
