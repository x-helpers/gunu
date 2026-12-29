//! What a pause over a link asks from the network ahead of the click. The script runs in WebKit's own
//! JavaScript engine.
#![cfg(target_os = "linux")]

use gunu::preload::{PreloadMode, build_hover_preload_script};
use javascriptcore::{Context, ContextExt, ExceptionExt};

/// The addresses that the script asks for, one after the other, when the pointer rests on `link`.
fn asked(link: &str) -> String {
    let script = build_hover_preload_script(PreloadMode::Standard, false, false);
    let code = format!(
        "var window = this, asked = [], over, location = {{ origin: 'https://here.test', href: 'https://here.test/' }};
         function URL(href) {{ var p = /^(\\w+:)\\/\\/(\\[[^\\]]*\\]|[^:\\/]*)(:\\d+)?/.exec(href);
           this.protocol = p[1]; this.hostname = p[2]; this.origin = p[0]; }}
         function setTimeout(run) {{ run(); }} function clearTimeout() {{}}
         var document = {{ head: {{ appendChild: function (link) {{ asked.push(link.href); }} }},
           createElement: function () {{ return {{ setAttribute: function () {{}} }}; }},
           addEventListener: function (name, run) {{ if (name === 'mouseover') over = run; }} }};
         {script}
         var link = {{ href: {link:?}, hasAttribute: function () {{ return false; }} }};
         over({{ target: {{ closest: function () {{ return link; }} }} }});
         asked.join(' ');"
    );
    let context = Context::new();
    let answer = context.evaluate_with_source_uri(&code, "preload", 1).map(|a| a.to_string()).unwrap_or_default();
    if let Some(e) = context.exception() {
        panic!("{}", e.report().unwrap_or_default());
    }
    answer
}

#[test]
fn nothing_of_the_own_network_is_asked_ahead() {
    assert_eq!(asked("https://a.test/page"), "https://a.test");
    for local in [
        "http://localhost/", "http://localhost./", "http://127.0.0.2/", "http://192.168.0.1/", "http://10.1.2.3:8080/",
        "http://169.254.1.1/", "http://[::1]/", "http://[fe80::1]/", "http://router/", "http://nas.local/", "http://nas.local./",
    ] {
        assert_eq!(asked(local), "", "{local}");
    }
}
