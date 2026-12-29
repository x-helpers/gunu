// Reads one paragraph after the other and marks the one it is at. Nothing is there before the panel asks.

interface Part { text: string; element: HTMLElement | null }

const BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, blockquote, dt, dd, figcaption, td";
let parts: Part[] = [];
let at = 0;
let paused = false;
let rate = 1;
let voice = "";
/** Each start has a number: the end of what was stopped says nothing about what came after. */
let turn = 0;
let marked: HTMLElement | null = null;

const host = document.createElement("div");
host.dataset.xgn = "";
const inside = host.attachShadow({ mode: "closed" });
const sheet = new CSSStyleSheet();
sheet.replaceSync(`
:host { all: initial !important; filter: var(--xgn-filter) !important; position: fixed !important; inset: auto 0 16px !important; z-index: 2147483647 !important; pointer-events: none !important; }
div { pointer-events: auto; display: flex; align-items: center; gap: 4px; width: fit-content; margin: auto; padding: 6px 8px; border-radius: 24px;
  background: #202124; color: #e8eaed; font: 13px/1 system-ui, sans-serif; box-shadow: 0 1px 6px #0006; }
button { width: 36px; height: 36px; border: 0; border-radius: 50%; background: none; color: inherit; font-size: 16px; cursor: pointer; }
button:hover { background: #3c4043; }
span { min-width: 64px; text-align: center; }`);
const mark = new CSSStyleSheet();
mark.replaceSync("[data-read-aloud] { outline: 3px solid #8ab4f8 !important; outline-offset: 4px !important; border-radius: 2px; }");
inside.adoptedStyleSheets = [sheet];
const bar = document.createElement("div");
const place = document.createElement("span");
const play = button("⏸", "Pause", () => (paused ? go() : pause()));
bar.append(button("⏮", "Paragraph before", () => jump(-1)), play, button("⏭", "Next paragraph", () => jump(1)), place, button("✕", "Stop", stop));
inside.append(bar);

function button(text: string, title: string, press: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("click", press);
  return b;
}

/** Long texts in pieces: some voices stop by themselves after a quarter of a minute. */
function pieces(text: string, element: HTMLElement | null): Part[] {
  const sentences = text.replace(/\s+/g, " ").trim().match(/[^.!?。！？؟۔]+[.!?。！？؟۔]*\s*/g) ?? [];
  const out: Part[] = [];
  for (const sentence of sentences) {
    const last = out.at(-1);
    if (last && last.text.length + sentence.length < 200) last.text += sentence;
    else for (let i = 0; i < sentence.length; i += 400) out.push({ text: sentence.slice(i, i + 400), element });
  }
  return out;
}

function ofPage(): Part[] {
  const articles = [...document.querySelectorAll<HTMLElement>("article")].sort((a, b) => b.innerText.length - a.innerText.length);
  const root = (articles[0]?.innerText.length ?? 0) > 500 ? articles[0] : (document.querySelector<HTMLElement>("main, [role=main]") ?? document.body);
  const found = [...root.querySelectorAll<HTMLElement>(BLOCKS)].filter((e) =>
    !e.querySelector(BLOCKS) && !e.closest("nav, footer, aside, form, [aria-hidden=true]") && e.checkVisibility?.() !== false && /\p{L}/u.test(e.innerText));
  const all = found.flatMap((e) => pieces(e.innerText, e));
  return all.length ? all : pieces(root.innerText, null);
}

function language(element: HTMLElement | null): string {
  return (element?.closest<HTMLElement>("[lang]") ?? document.documentElement).lang;
}

function show(): void {
  marked?.removeAttribute("data-read-aloud");
  marked = parts[at]?.element ?? null;
  marked?.setAttribute("data-read-aloud", "");
  const box = marked?.getBoundingClientRect();
  if (box && (box.top < 0 || box.bottom > innerHeight - 80)) marked!.scrollIntoView({ block: "center", behavior: "smooth" });
  place.textContent = `${at + 1} / ${parts.length}`;
  play.textContent = paused ? "▶" : "⏸";
  play.title = paused ? "Go on" : "Pause";
}

function go(): void {
  const mine = ++turn;
  speechSynthesis.cancel();
  paused = false;
  const part = parts[at];
  if (!part) return stop();
  const words = new SpeechSynthesisUtterance(part.text);
  const chosen = speechSynthesis.getVoices().find((v) => v.name === voice);
  if (chosen) words.voice = chosen;
  words.lang = chosen?.lang ?? language(part.element);
  words.rate = rate;
  words.onend = () => {
    if (mine !== turn) return;
    at++;
    go();
  };
  words.onerror = (e) => {
    if (mine !== turn || e.error === "canceled" || e.error === "interrupted") return;
    // The engine wants a click in the page first: the button in the bar is one.
    pause();
    if (e.error !== "not-allowed") place.textContent = "No voice";
  };
  speechSynthesis.speak(words);
  show();
}

function pause(): void {
  turn++;
  speechSynthesis.cancel();
  paused = true;
  show();
}

function jump(by: number): void {
  at = Math.min(parts.length - 1, Math.max(0, at + by));
  go();
}

function stop(): void {
  turn++;
  speechSynthesis.cancel();
  marked?.removeAttribute("data-read-aloud");
  marked = null;
  parts = [];
  host.remove();
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== mark);
  removeEventListener("pagehide", stop);
}

xgn.onMessage((message: { do: string; rate?: number; voice?: string }) => {
  rate = message.rate ?? rate;
  voice = message.voice ?? voice;
  if (message.do === "state") return { selected: String(getSelection()).trim().length > 0, lang: document.documentElement.lang };
  if (message.do === "change") {
    if (parts.length && !paused) go();
    return true;
  }
  const next = message.do === "selection" ? pieces(String(getSelection()), null) : ofPage();
  if (!next.length) return false;
  stop();
  parts = next;
  at = 0;
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, mark];
  document.documentElement.append(host);
  addEventListener("pagehide", stop);
  go();
  return true;
});
