//! Which pages are saved at all, and what of their address. A key that opens an account must never
//! reach the disk, also not as a part of an address.

use percent_encoding::percent_decode_str;
use url::Url;

use crate::{navigation, privacy};

/// Why a page is not saved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// A page of the browser, a file, or nothing at all.
    NotWeb,
    /// On the list of the person.
    Never,
    /// A login, a payment, or a form for one.
    Sensitive,
}

impl Refusal {
    /// The end of its key in the locale files.
    pub fn key(self) -> &'static str {
        match self {
            Self::NotWeb => "refusedNotWeb",
            Self::Never => "refusedNever",
            Self::Sensitive => "refusedSensitive",
        }
    }
}

/// First part of a host that is there only for accounts and payments.
const SENSITIVE_HOSTS: &[&str] = &[
    "account", "accounts", "auth", "checkout", "idp", "login", "logon", "oauth", "passport", "pay", "payment", "payments",
    "signin", "sso",
];

/// Whole parts of a path, without their ending.
const SENSITIVE_PATHS: &[&str] = &[
    "2fa", "auth", "authenticate", "authorize", "billing", "checkout", "forgot-password", "log-in", "login", "logon", "mfa",
    "oauth", "oauth2", "otp", "password", "passwordreset", "password-reset", "payment", "payments", "reset-password", "saml",
    "saml2", "servicelogin", "sign-in", "sign-up", "sign_in", "sign_up", "signin", "signup", "sso", "wp-login",
];

/// Whether `host` is one of these domains, or a part of one.
pub fn is_listed(host: &str, domains: &[String]) -> bool {
    domains.iter().any(|d| host == d || host.strip_suffix(d.as_str()).is_some_and(|rest| rest.ends_with('.')))
}

/// The name that a page is listed under: its host, without `www.`.
pub fn domain_of(url: &str) -> Option<String> {
    let host = navigation::host_of(url)?.to_ascii_lowercase();
    Some(host.strip_prefix("www.").map_or_else(|| host.clone(), str::to_string)).filter(|h| !h.is_empty())
}

/// What the address alone says against saving this page.
pub fn refusal(url: &str, never: &[String]) -> Option<Refusal> {
    let Some(parsed) = Url::parse(url).ok().filter(|u| matches!(u.scheme(), "http" | "https")) else {
        return Some(Refusal::NotWeb);
    };
    let Some(host) = domain_of(url) else { return Some(Refusal::NotWeb) };
    if is_listed(&host, never) {
        return Some(Refusal::Never);
    }
    let first = host.split('.').next().unwrap_or_default();
    let part_is_sensitive = |part: &str| {
        let name = part.split('.').next().unwrap_or_default().to_ascii_lowercase();
        SENSITIVE_PATHS.contains(&name.as_str())
    };
    let sensitive = SENSITIVE_HOSTS.contains(&first) || parsed.path().split('/').any(part_is_sensitive);
    sensitive.then_some(Refusal::Sensitive)
}

/// Names of parameters that are keys. The first ones count wherever they appear in a name.
const SECRET_PARTS: &[&str] = &["token", "secret", "passw", "csrf", "xsrf", "session", "signature", "credential", "apikey", "jwt"];
const SECRET_NAMES: &[&str] = &[
    "auth", "authkey", "authorization", "api_key", "api-key", "assertion", "bearer", "hash", "hmac", "key", "nonce", "otp", "pass",
    "pin", "policy", "pwd", "samlrequest", "samlresponse", "sid", "sig", "sign", "ticket", "verifier", "x-amz-security-token",
];

fn is_secret(key: &str) -> bool {
    let name = percent_decode_str(key).decode_utf8_lossy().to_ascii_lowercase();
    SECRET_PARTS.iter().any(|part| name.contains(part)) || SECRET_NAMES.contains(&name.as_str())
}

fn without_secrets(query: &str) -> String {
    let name = |pair: &str| pair.split('=').next().unwrap_or_default().to_ascii_lowercase();
    // An answer of a login: `code` alone is a word that shops use too.
    let answer = query.split('&').any(|pair| name(pair) == "state");
    let kept = |pair: &&str| !pair.is_empty() && !is_secret(&name(pair)) && !(answer && matches!(name(pair).as_str(), "code" | "state"));
    query.split('&').filter(kept).collect::<Vec<_>>().join("&")
}

/// The address as it is saved: without login, keys and what only follows people around. A place in
/// the page goes too, unless the page is an app that has its addresses there.
pub fn clean(url: &str) -> String {
    let url = navigation::without_credentials(url);
    let Ok(mut parsed) = Url::parse(&privacy::strip_tracking_params(&url)) else { return url.into_owned() };
    if let Some(query) = parsed.query() {
        let kept = without_secrets(query);
        parsed.set_query((!kept.is_empty()).then_some(kept.as_str()));
    }
    let route = parsed.fragment().filter(|f| f.starts_with('/') || f.starts_with("!/")).map(|f| {
        let (path, query) = f.split_once('?').unwrap_or((f, ""));
        match without_secrets(query) {
            kept if kept.is_empty() => path.to_string(),
            kept => format!("{path}?{kept}"),
        }
    });
    parsed.set_fragment(route.as_deref());
    if let Some((path, _)) = parsed.path().to_ascii_lowercase().split_once(";jsessionid=") {
        let path = parsed.path().get(..path.len()).unwrap_or("/").to_string();
        parsed.set_path(&path);
    }
    parsed.into()
}

/// A link on a page: like [`clean`], and it keeps its place in the page it leads to.
pub fn clean_link(url: &str) -> String {
    let cleaned = clean(url);
    let place = Url::parse(url).ok().and_then(|u| u.fragment().map(str::to_string));
    match place.filter(|p| !p.contains(['=', '/']) && !cleaned.contains('#')) {
        Some(place) if !place.is_empty() => format!("{cleaned}#{place}"),
        _ => cleaned,
    }
}

/// An address that says whether two links or pictures are the same one: numbers behind the `?` change
/// with every visit on many sites.
pub fn without_query(url: &str) -> &str {
    url.split(['?', '#']).next().unwrap_or(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logins_payments_and_the_list_of_the_person_are_not_saved() {
        let never = vec!["bank.example".to_string(), "mail.example.org".to_string()];
        let refused = |url: &str| refusal(url, &never);
        for url in ["https://news.example/2026/login-tips", "http://en.wikipedia.org/wiki/Password_(film)", "https://example.org/", "https://shop.example/pay-less"] {
            assert_eq!(refused(url), None, "{url}");
        }
        for url in ["https://bank.example/", "https://www.bank.example/x", "https://my.bank.example/x", "https://mail.example.org/u/0"] {
            assert_eq!(refused(url), Some(Refusal::Never), "{url}");
        }
        assert_eq!(refused("https://notbank.example/"), None, "another site with a similar name");
        for url in [
            "https://accounts.google.com/v3/x", "https://login.microsoftonline.com/", "https://shop.example/checkout", "https://a.example/user/login?next=/",
            "https://a.example/wp-login.php", "https://a.example/OAuth2/authorize", "https://a.example/en/Sign-In/",
        ] {
            assert_eq!(refused(url), Some(Refusal::Sensitive), "{url}");
        }
        for url in ["file:///c:/x.html", "about:blank", "gunu://settings", "data:text/html,x", "ftp://a.example/", ""] {
            assert_eq!(refused(url), Some(Refusal::NotWeb), "{url}");
        }
    }

    #[test]
    fn keys_never_stay_in_an_address() {
        for (from, to) in [
            ("https://a.example/x?id=4&token=abc&page=2", "https://a.example/x?id=4&page=2"),
            ("https://a.example/x?access_token=abc", "https://a.example/x"),
            ("https://a.example/x?Access%5FToken=abc&q=keel", "https://a.example/x?q=keel"),
            ("https://a.example/x?key=1&auth=2&sid=3&sig=4&X-Amz-Signature=5&csrfmiddlewaretoken=6&q=7", "https://a.example/x?q=7"),
            ("https://a.example/back?code=abc&state=xyz&lang=en", "https://a.example/back?lang=en"),
            ("https://a.example/shop?code=BLUE", "https://a.example/shop?code=BLUE"),
            ("https://me:pw@a.example/x", "https://a.example/x"),
            ("https://a.example/x#part", "https://a.example/x"),
            ("https://a.example/#access_token=abc&id=1", "https://a.example/"),
            ("https://a.example/#/inbox/4?token=abc&tab=2", "https://a.example/#/inbox/4?tab=2"),
            ("https://a.example/x;JSESSIONID=12AB?q=1", "https://a.example/x?q=1"),
            ("https://a.example/x?utm_source=news&q=keel", "https://a.example/x?q=keel"),
            ("https://a.example/monkey?keyboard=us&keyword=x", "https://a.example/monkey?keyboard=us&keyword=x"),
        ] {
            assert_eq!(clean(from), to, "{from}");
        }
        assert_eq!(clean_link("https://a.example/x?token=1#part"), "https://a.example/x#part");
        assert_eq!(clean_link("https://a.example/x#id_token=1"), "https://a.example/x");
    }

    #[test]
    fn a_page_is_listed_under_its_host() {
        assert_eq!(domain_of("https://www.Example.org:8080/x").as_deref(), Some("example.org"));
        assert_eq!(domain_of("https://en.wikipedia.org/wiki/Keel").as_deref(), Some("en.wikipedia.org"));
        assert_eq!(domain_of("about:blank"), None);
    }
}
