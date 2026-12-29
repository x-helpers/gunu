// What an add-on can use: `xgn`. The same code stands in the pages of an add-on and next to its scripts in
// websites; `send` differs. Everything is asked from Rust, which knows what the add-on may do: nothing here
// decides about that. `docs/xgn.d.ts` has the types, for people who write add-ons.
(send, about) => {
  const waiting = new Map();
  const listeners = new Set();
  let count = 0;

  const ask = (call, data) => new Promise((done, failed) => {
    const n = ++count;
    waiting.set(n, [done, failed]);
    send({ n, ask: { call, ...data } });
  });
  // A value that JSON can't write (a page node, a function) fails here, with a reason.
  const plain = (value) => {
    const text = JSON.stringify(value);
    return text === undefined ? null : JSON.parse(text);
  };

  const xgn = Object.freeze({
    id: about.id,
    version: about.version,
    /** The language of the browser: "en", "pt-BR", … */
    locale: about.locale,
    /** The look of the browser. */
    dark: about.dark,
    storage: Object.freeze({
      /** All values, or the one of `key`. */
      get: async (key) => {
        const all = await ask("storageGet", {});
        return key === undefined ? all : all[key];
      },
      set: async (key, value) => ask("storageSet", { key: String(key), value: plain(value) }),
      remove: (key) => ask("storageRemove", { key: String(key) }),
    }),
    /** In memory only, and only for the pages of the add-on. */
    session: Object.freeze({
      get: async (key) => {
        const all = await ask("sessionGet", {});
        return key === undefined ? all : all[key];
      },
      set: async (key, value) => ask("sessionSet", { key: String(key), value: plain(value) }),
      clear: () => ask("sessionClear", {}),
      rest: (minutes) => ask("sessionRest", { minutes: Math.max(0, Math.round(Number(minutes) || 0)) }),
    }),
    /** Without a trace in the clipboard history, and gone after a while. */
    copySecret: (text) => ask("copySecret", { text: String(text) }),
    fetch: async (url, options = {}) => {
      const answer = await ask("fetch", {
        url: String(url),
        method: options.method || "GET",
        headers: Object.fromEntries(Object.entries(options.headers || {}).map(([k, v]) => [k, String(v)])),
        body: options.body === undefined ? null : String(options.body),
      });
      const { status, body, headers } = answer;
      return { status, ok: status >= 200 && status < 300, headers, text: async () => body, json: async () => JSON.parse(body) };
    },
    tabs: Object.freeze({
      current: () => ask("tabCurrent", {}),
      open: (url) => ask("tabOpen", { url: String(url) }),
      reload: () => ask("tabReload", {}),
      /** To the scripts of this add-on in the page in front. The answer is what its listener returns. */
      send: async (message, options = {}) => ask("tabSend", { message: plain(message), origin: options.origin ?? null }),
    }),
    proxy: Object.freeze({
      get: () => ask("proxyGet", {}),
      set: async (choice) => ask("proxySet", { choice: plain(choice) }),
    }),
    /** A few letters on the button in the toolbar. `""` takes them away. */
    badge: (text, color = "") => ask("badge", { text: String(text), color: String(color) }),
    onMessage: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    openOptions: () => ask("openOptions", {}),
    close: () => ask("close", {}),
  });

  /** An answer of the browser, or a message of another page of the add-on. */
  const take = async (what) => {
    if (what.message === undefined) {
      const [done, failed] = waiting.get(what.n) || [];
      waiting.delete(what.n);
      if (what.error !== undefined) failed?.(new Error(what.error));
      else done?.(what.value);
      return;
    }
    let value = null, error;
    try {
      if (!listeners.size) throw new Error("nobody listens in this page");
      for (const listener of listeners) {
        const answer = await listener(what.message);
        if (answer !== undefined) {
          value = plain(answer);
          break;
        }
      }
    } catch (e) {
      error = String(e?.message || e);
    }
    send({ n: 0, ask: { call: "answer", to: what.n, value, error } });
  };
  return { xgn, take, ask };
}
