const LANGUAGES: Record<string, string> = {
  fa: "Persian", en: "English", ar: "Arabic", az: "Azerbaijani", "zh-CN": "Chinese (Simplified)", "zh-TW": "Chinese (Traditional)",
  nl: "Dutch", fr: "French", de: "German", el: "Greek", iw: "Hebrew", hi: "Hindi", id: "Indonesian", it: "Italian", ja: "Japanese",
  ko: "Korean", ku: "Kurdish", pl: "Polish", pt: "Portuguese", ro: "Romanian", ru: "Russian", es: "Spanish", sv: "Swedish", tr: "Turkish",
  uk: "Ukrainian", ur: "Urdu", vi: "Vietnamese",
};

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const from = $<HTMLSelectElement>("from");
const to = $<HTMLSelectElement>("to");
const text = $<HTMLTextAreaElement>("text");
const result = $("result");

const saved = await xgn.storage.get();

/** The language of the person, as the system and the browser say it. */
function usual(): string {
  const known = [...navigator.languages, xgn.locale].map((l) => l.split("-")[0]).find((l) => l !== "en" && l in LANGUAGES);
  return known ?? "fa";
}

from.append(new Option("Auto-detect", "auto"));
for (const [code, name] of Object.entries(LANGUAGES)) {
  from.append(new Option(name, code));
  to.append(new Option(name, code));
}
from.value = saved.from ?? "auto";
to.value = saved.to ?? usual();
if (!saved.to) void xgn.storage.set("to", to.value);

function note(words: string): void {
  $("note").textContent = words;
  $("note").hidden = !words;
}

async function translate(what: string): Promise<{ text: string; from: string }> {
  const query = new URLSearchParams({ client: "gtx", dt: "t", sl: from.value, tl: to.value });
  const answer = await xgn.fetch(`https://translate.googleapis.com/translate_a/single?${query}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ q: what }).toString(),
  });
  if (!answer.ok) throw new Error(`Google says ${answer.status}`);
  const [parts, , language] = (await answer.json()) as [[string][], unknown, string];
  return { text: parts.map((part) => part[0] ?? "").join(""), from: language };
}

let timer = 0;
let count = 0;
let detected = "";

async function run(): Promise<void> {
  const what = text.value.trim();
  const mine = ++count;
  if (!what) {
    result.hidden = true;
    return;
  }
  try {
    const answer = await translate(what);
    if (mine !== count) return;
    detected = answer.from;
    result.textContent = answer.text;
  } catch {
    if (mine !== count) return;
    result.textContent = "The translation didn't arrive. Is there a connection?";
  }
  result.hidden = false;
}

function soon(wait: number): void {
  clearTimeout(timer);
  timer = setTimeout(() => void run(), wait);
}

text.addEventListener("input", () => soon(500));
from.addEventListener("change", () => {
  void xgn.storage.set("from", from.value);
  soon(0);
});
to.addEventListener("change", () => {
  void xgn.storage.set("to", to.value);
  soon(0);
});
$("swap").addEventListener("click", () => {
  const source = from.value === "auto" ? detected || "en" : from.value;
  if (!(source in LANGUAGES)) return;
  [from.value, to.value] = [to.value, source];
  void xgn.storage.set("from", from.value);
  void xgn.storage.set("to", to.value);
  if (result.textContent) text.value = result.textContent;
  soon(0);
});

// ---------- The page ----------

const page = $<HTMLButtonElement>("page");
const original = $<HTMLButtonElement>("original");

interface PageState {
  translated: boolean;
  selected: string;
}

async function toPage(message: Record<string, unknown>): Promise<PageState | null> {
  try {
    return (await xgn.tabs.send(message)) as PageState;
  } catch {
    return null;
  }
}

page.addEventListener("click", async () => {
  page.disabled = true;
  note("Translating…");
  const state = await toPage({ do: "translate", from: from.value, to: to.value });
  page.disabled = false;
  original.hidden = !state?.translated;
  note(state?.translated ? "" : "This page could not be translated.");
});
original.addEventListener("click", async () => {
  await toPage({ do: "original" });
  original.hidden = true;
});

const bubble = $<HTMLInputElement>("bubble");
bubble.checked = saved.bubble !== false;
bubble.addEventListener("change", async () => {
  await xgn.storage.set("bubble", bubble.checked);
  await toPage({ do: "settings" });
});

const state = await toPage({ do: "state" });
page.disabled = !state;
if (!state) note("Open a website to translate its page.");
original.hidden = !state?.translated;
if (state?.selected) {
  text.value = state.selected;
  soon(0);
}
text.focus();
