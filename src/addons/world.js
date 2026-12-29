// Next to the scripts of an add-on in a website, in a world that the site can't see. Nothing here runs by
// itself: messages wait in `queue` until Rust asks for them (`next`), and Rust asks again after each answer.
(api, about, css, start) => {
  const w = globalThis;
  if (w.__xgn) {
    // The page came back from the history with its scripts still there.
    w.__xgn.renew(about.key);
    return "";
  }
  let queue = [], hand = null, key = about.key;
  const give = () => {
    if (!hand || !queue.length) return;
    const now = hand;
    hand = null;
    now(JSON.stringify(queue.splice(0, 50)));
  };
  const runtime = api((message) => { queue.push(message); give(); }, about);
  w.__xgn = {
    next: (k) => k !== key ? "" : new Promise((done) => { hand?.(""); hand = done; give(); }),
    take: (k, message) => { if (k === key) runtime.take(message); return ""; },
    renew: (k) => { key = k; hand?.(""); hand = null; },
  };
  if (css) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } catch {
      const style = document.createElement("style");
      style.textContent = css;
      (document.head || document.documentElement).append(style);
    }
  }
  start(runtime.xgn);
  return "";
}
