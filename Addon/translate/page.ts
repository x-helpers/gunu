// In each website: a small button next to selected text, and the translation of the whole page when the
// panel asks for it. Until then it listens to the end of a selection and does nothing else.

const SERVER = "https://translate.googleapis.com/translate_a/t";
const RIGHT_TO_LEFT = /^(fa|ar|iw|ur|ku)$/;

interface Settings {
  to: string;
  bubble: boolean;
}

let settings: Settings | null = null;

async function readSettings(): Promise<Settings> {
  const saved = await xgn.storage.get();
  settings = { to: saved.to ?? "fa", bubble: saved.bubble !== false };
  return settings;
}

async function ask(texts: string[], from: string, to: string): Promise<string[]> {
  const body = new URLSearchParams();
  for (const text of texts) body.append("q", text);
  const answer = await xgn.fetch(`${SERVER}?client=gtx&dt=t&format=text&sl=${encodeURIComponent(from)}&tl=${encodeURIComponent(to)}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!answer.ok) throw new Error(`Google says ${answer.status}`);
  // `["…"]`, or `[["…", "en"]]` when the language was not told.
  const found = (await answer.json()) as (string | [string, string])[];
  return found.map((one) => (Array.isArray(one) ? one[0] : one));
}

// ---------- The whole page ----------

const LEAVE_OUT = "script,style,noscript,textarea,input,select,code,pre,kbd,samp,svg,math,[translate=no],.notranslate,[contenteditable=''],[contenteditable=true]";
const AT_ONCE = 60;
const LETTERS = 3000;

/** What each piece of text was, and what we made of it. */
const before = new Map<Text, { old: string; now: string }>();
const directions = new Map<HTMLElement, string | null>();
let target = "";
let source = "auto";
let watch: MutationObserver | null = null;
let round = 0;

function textsIn(root: Node): Text[] {
  const found: Text[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (node) => {
    if (node instanceof Element) return node.matches(LEAVE_OUT) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    const text = node as Text;
    if (!/\p{L}/u.test(text.data) || before.get(text)?.now === text.data) return NodeFilter.FILTER_REJECT;
    return NodeFilter.FILTER_ACCEPT;
  });
  if (root instanceof Text) return root.parentElement?.closest(LEAVE_OUT) || !/\p{L}/u.test(root.data) || before.get(root)?.now === root.data ? [] : [root];
  while (walk.nextNode()) found.push(walk.currentNode as Text);
  return found;
}

/** What is on the screen comes first. */
function byPlace(texts: Text[]): Text[] {
  const height = innerHeight;
  const far = new Map<Text, number>();
  for (const text of texts) {
    const box = text.parentElement?.getBoundingClientRect();
    far.set(text, !box || !box.height ? 1e9 : box.bottom < 0 ? 1e6 - box.bottom : Math.max(0, box.top - height));
  }
  return texts.sort((a, b) => far.get(a)! - far.get(b)!);
}

function parts(texts: Text[]): Text[][] {
  const all: Text[][] = [];
  let letters = LETTERS;
  for (const text of texts) {
    const length = text.data.length;
    if (letters + length > LETTERS || all[all.length - 1].length >= AT_ONCE) {
      all.push([]);
      letters = 0;
    }
    all[all.length - 1].push(text);
    letters += length;
  }
  return all;
}

const BLOCK = "p,li,h1,h2,h3,h4,h5,h6,td,th,dd,dt,blockquote,figcaption,label,button,summary,div,article,section";

function put(text: Text, translated: string): void {
  const old = text.data;
  const [, start, end] = /^(\s*)[^]*?(\s*)$/.exec(old)!;
  const now = start + translated.trim() + end;
  before.set(text, { old: before.get(text)?.old ?? old, now });
  text.data = now;
  if (!RIGHT_TO_LEFT.test(target)) return;
  const near = text.parentElement?.closest<HTMLElement>(BLOCK);
  // The text of a list starts where the list does, whatever its lines say.
  const block = near?.localName === "li" ? (near.closest<HTMLElement>("ul,ol") ?? near) : near;
  if (block && !directions.has(block)) {
    directions.set(block, block.getAttribute("dir"));
    block.dir = "auto";
  }
}

async function translateAll(texts: Text[]): Promise<number> {
  const mine = round;
  let done = 0;
  const waiting = parts(byPlace(texts));
  const work = async (): Promise<void> => {
    for (let part = waiting.shift(); part && mine === round; part = waiting.shift()) {
      const olds = part.map((text) => text.data);
      const answers = await ask(olds.map((old) => old.trim()), source, target);
      if (mine !== round) return;
      part.forEach((text, at) => {
        // The page can have changed it meanwhile.
        if (answers[at] && text.data === olds[at]) {
          put(text, answers[at]);
          done += 1;
        }
      });
    }
  };
  const results = await Promise.allSettled([work(), work(), work()]);
  if (!done && results.some((r) => r.status === "rejected")) throw new Error("no answer");
  return done;
}

/** New text of the page while it stays translated: more of a list, an answer in a chat. */
function follow(): void {
  let added = new Set<Node>();
  let timer = 0;
  watch = new MutationObserver((changes) => {
    for (const change of changes) {
      if (change.type === "characterData") added.add(change.target);
      else change.addedNodes.forEach((node) => added.add(node));
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      const nodes = [...added].filter((node) => node.isConnected);
      added = new Set();
      const texts = [...new Set(nodes.flatMap(textsIn))];
      if (texts.length) translateAll(texts).catch(() => {});
    }, 400);
  });
  watch.observe(document.body, { childList: true, characterData: true, subtree: true });
}

function original(): void {
  round += 1;
  watch?.disconnect();
  watch = null;
  for (const [text, { old, now }] of before) if (text.data === now) text.data = old;
  for (const [block, dir] of directions) {
    if (dir === null) block.removeAttribute("dir");
    else block.setAttribute("dir", dir);
  }
  before.clear();
  directions.clear();
}

async function translatePage(from: string, to: string): Promise<void> {
  original();
  [source, target] = [from, to];
  const texts = textsIn(document.body);
  follow();
  // The panel hears back once the first parts are there; the rest goes on by itself.
  const work = translateAll(texts);
  await Promise.race([work, new Promise<void>((done) => setTimeout(done, 4000))]);
  if (!before.size) original();
}

// ---------- The button next to a selection ----------

let host: HTMLElement | null = null;

function hide(): void {
  host?.remove();
  host = null;
}

function selected(): string {
  return (getSelection()?.toString() ?? "").trim().slice(0, 5000);
}

const STYLE = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  .box { position: fixed; z-index: 2147483647; font: 14px/1.6 system-ui, "Segoe UI", Roboto, sans-serif; color-scheme: light dark; }
  button.open { width: 30px; height: 30px; display: grid; place-items: center; padding: 0; border: 1px solid light-dark(#dadce0, #5f6368);
    border-radius: 8px; background: light-dark(#fff, #28292c); color: light-dark(#0b57d0, #a8c7fa); cursor: pointer;
    font: 600 13px/1 system-ui, sans-serif; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
  button.open:hover { background: light-dark(#f1f3f4, #3c4043); }
  .card { width: max-content; max-width: min(380px, calc(100vw - 16px)); max-height: 260px; overflow: auto; padding: 12px 14px;
    border: 1px solid light-dark(#dadce0, #3c4043); border-radius: 12px; background: light-dark(#fff, #1f2023); color: light-dark(#1f1f1f, #e3e3e3);
    box-shadow: 0 2px 10px rgba(0,0,0,.3); white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
`;

function place(box: HTMLElement, at: DOMRect): void {
  const { width, height } = box.getBoundingClientRect();
  const below = at.bottom + 8 + height <= innerHeight;
  box.style.left = `${Math.max(8, Math.min(at.right - 15, innerWidth - width - 8))}px`;
  box.style.top = `${Math.max(8, below ? at.bottom + 8 : at.top - height - 8)}px`;
}

function showButton(text: string, at: DOMRect): void {
  hide();
  host = document.createElement("div");
  // The site can't look into it, and its styles don't reach in.
  const inside = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLE);
  inside.adoptedStyleSheets = [sheet];
  const box = document.createElement("div");
  box.className = "box";
  const open = document.createElement("button");
  open.className = "open";
  open.type = "button";
  open.setAttribute("aria-label", "Translate");
  open.textContent = "文A";
  box.append(open);
  inside.append(box);
  document.documentElement.append(host);
  place(box, at);
  // The selection stays.
  open.addEventListener("mousedown", (e) => e.preventDefault());
  open.addEventListener("click", async (e) => {
    if (!e.isTrusted) return;
    const card = document.createElement("div");
    card.className = "card";
    card.dir = "auto";
    card.textContent = "…";
    box.replaceChildren(card);
    place(box, at);
    try {
      const { to } = await readSettings();
      card.textContent = (await ask([text], "auto", to))[0];
    } catch {
      card.textContent = "The translation didn't arrive. Is there a connection?";
    }
    place(box, at);
  });
}

document.addEventListener("mousedown", (e) => {
  if (host && !e.composedPath().includes(host)) hide();
}, true);
document.addEventListener("mouseup", (e) => {
  if (!e.isTrusted || (host && e.composedPath().includes(host))) return;
  // The selection of this click is only there after it.
  setTimeout(async () => {
    const text = selected();
    const range = getSelection()?.rangeCount ? getSelection()!.getRangeAt(0) : null;
    if (!text || !/\p{L}/u.test(text) || !range) return;
    const at = range.getBoundingClientRect();
    if (!at.width && !at.height) return;
    if ((settings ?? (await readSettings())).bubble) showButton(text, at);
  }, 0);
}, true);
addEventListener("scroll", () => hide(), { capture: true, passive: true });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") hide();
}, true);

xgn.onMessage(async (message) => {
  switch (message.do) {
    case "translate":
      await translatePage(message.from, message.to);
      break;
    case "original":
      original();
      break;
    case "settings":
      if (!(await readSettings()).bubble) hide();
      break;
  }
  return { translated: before.size > 0, selected: message.do === "state" ? selected() : "" };
});
