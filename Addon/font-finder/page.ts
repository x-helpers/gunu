// The panel starts it. A card follows the pointer; a click holds it, Escape ends it.

const draw = document.createElement("canvas").getContext("2d")!;
const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[\w-]+|math|emoji|-apple-system|BlinkMacSystemFont)$/i;

/** Whether the computer or the page has a font: text in it is not as wide as in the one that comes after it. */
function exists(font: string): boolean {
  const text = "mmmMMMwwwiiillQ@&0123";
  return ["monospace", "serif"].some((other) => {
    draw.font = `72px ${other}`;
    const plain = draw.measureText(text).width;
    draw.font = `72px "${font}", ${other}`;
    return draw.measureText(text).width !== plain;
  });
}

const known = new Map<string, string>();

/** The first font of the list that is there: the one that one sees. */
function shown(family: string): string {
  let found = known.get(family);
  if (found === undefined) {
    const all = (family.match(/"[^"]*"|'[^']*'|[^,]+/g) ?? []).map((f) => f.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
    found = all.find((f) => GENERIC.test(f) || exists(f)) ?? all[0] ?? family;
    known.set(family, found);
  }
  return found;
}

const host = document.createElement("div");
host.dataset.xgn = "";
const inside = host.attachShadow({ mode: "closed" });
const sheet = new CSSStyleSheet();
sheet.replaceSync(`
:host { all: initial !important; filter: var(--xgn-filter) !important; position: fixed !important; left: var(--x) !important; top: var(--y) !important; z-index: 2147483647 !important; pointer-events: none !important; }
div { width: max-content; max-width: 320px; padding: 10px 14px; border-radius: 10px; background: #202124; color: #e8eaed; font: 13px/1.6 system-ui, sans-serif; box-shadow: 0 1px 8px #0008; }
strong { display: block; font-size: 15px; }
.hint { color: #9aa0a6; }`);
inside.adoptedStyleSheets = [sheet];
const card = document.createElement("div");
inside.append(card);
let held = false;

function show(e: MouseEvent): void {
  if (held) return;
  const element = document.elementFromPoint(e.clientX, e.clientY);
  if (!element) return;
  const s = getComputedStyle(element);
  const name = document.createElement("strong");
  name.textContent = shown(s.fontFamily);
  const [r, g, b] = (s.color.match(/[\d.]+/g) ?? []).map(Number);
  const color = s.color.startsWith("rgb") ? `#${[r, g, b].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}` : s.color;
  const lines = [
    `${Math.round(parseFloat(s.fontSize) * 10) / 10} px, weight ${s.fontWeight}${s.fontStyle === "normal" ? "" : `, ${s.fontStyle}`}`,
    `Line ${s.lineHeight === "normal" ? "normal" : `${Math.round(parseFloat(s.lineHeight) * 10) / 10} px`}, colour ${color}`,
  ].map((text) => {
    const line = document.createElement("span");
    line.style.display = "block";
    line.textContent = text;
    return line;
  });
  const hint = document.createElement("span");
  hint.className = "hint";
  hint.textContent = "Click holds it, Escape ends";
  card.replaceChildren(name, ...lines, hint);
  host.style.setProperty("--x", `${Math.max(8, Math.min(e.clientX + 16, innerWidth - host.offsetWidth - 8))}px`);
  host.style.setProperty("--y", `${e.clientY + 20 + host.offsetHeight > innerHeight ? e.clientY - host.offsetHeight - 12 : e.clientY + 20}px`);
}

function click(e: MouseEvent): void {
  e.preventDefault();
  e.stopImmediatePropagation();
  held = !held;
  show(e);
}

function key(e: KeyboardEvent): void {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopImmediatePropagation();
  end();
}

function end(): void {
  held = false;
  host.remove();
  document.removeEventListener("mousemove", show, true);
  document.removeEventListener("click", click, true);
  document.removeEventListener("keydown", key, true);
}

function used(): { font: string; count: number }[] {
  const count = new Map<string, number>();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let i = 0, node = walk.nextNode(); node && i < 5000; i++, node = walk.nextNode()) {
    const letters = (node as Text).data.trim().length;
    const parent = node.parentElement;
    if (!letters || !parent || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(parent.tagName)) continue;
    const font = shown(getComputedStyle(parent).fontFamily);
    count.set(font, (count.get(font) ?? 0) + letters);
  }
  return [...count].map(([font, count]) => ({ font, count })).sort((a, b) => b.count - a.count).slice(0, 10);
}

xgn.onMessage((message: { do: string }) => {
  if (message.do === "used") return used();
  if (message.do === "find") {
    end();
    card.textContent = "Point at a text";
    host.style.setProperty("--x", "16px");
    host.style.setProperty("--y", "16px");
    document.documentElement.append(host);
    document.addEventListener("mousemove", show, true);
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key, true);
    return true;
  }
});
