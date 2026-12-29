// First script of each page of an add-on: `xgn`, the look of the browser, and the size of the panel.
(api, about) => {
  const post = window.ipc.postMessage.bind(window.ipc);
  const runtime = api((message) => post(JSON.stringify({ cmd: "addon", ...message })), about);
  Object.defineProperty(window, "xgn", { value: runtime.xgn });
  Object.defineProperty(window, "__xgn", { value: Object.freeze({ take: runtime.take }) });
  const root = document.documentElement;
  root.style.colorScheme = about.dark ? "dark" : "light";
  if (!about.popup) return;
  const frame = new CSSStyleSheet();
  frame.replaceSync(`:root{background:transparent!important;overflow:hidden}
    body{box-sizing:border-box;margin:0;min-height:0;max-height:600px;overflow:hidden auto;background-color:light-dark(#fff,#1f2023);
    border:1px solid light-dark(#dadce0,#3c4043);}`);
  document.adoptedStyleSheets = [frame];
  document.addEventListener("DOMContentLoaded", () => {
    let last = 0;
    const tell = () => {
      // The body scrolls inside once it is as high as it may be.
      const height = Math.min(600, Math.ceil(document.body.getBoundingClientRect().height));
      if (height !== last) runtime.ask("size", { height: last = height });
    };
    new ResizeObserver(tell).observe(document.body);
    tell();
  });
  // A click anywhere else closes the panel. The list of a <select> is a window of its own on some systems.
  let list = 0;
  document.addEventListener("mousedown", (e) => { list = e.target.closest?.("select") ? Date.now() : 0; }, true);
  window.addEventListener("blur", () => setTimeout(() => {
    if (!document.hasFocus() && Date.now() - list > 600) runtime.xgn.close();
  }, 120));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.defaultPrevented) runtime.xgn.close(); });
}
