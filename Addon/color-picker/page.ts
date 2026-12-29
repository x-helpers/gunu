// The panel starts it. A small label follows the pointer until a click takes the colour, or Escape ends it.

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`;

/** The colour of a style, or `null` when one can see through it. */
function read(color: string): string | null {
  const [r, g, b, a = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return color.startsWith("rgb") && a >= 0.5 ? hex(r, g, b) : null;
}

const canvas = document.createElement("canvas");
canvas.width = canvas.height = 1;

/** The point of a picture. Pictures of other servers can't be read. */
function pixel(image: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement, x: number, y: number): string | null {
  const box = image.getBoundingClientRect();
  const [w, h] = image instanceof HTMLImageElement ? [image.naturalWidth, image.naturalHeight]
    : image instanceof HTMLVideoElement ? [image.videoWidth, image.videoHeight] : [image.width, image.height];
  try {
    const draw = canvas.getContext("2d", { willReadFrequently: true })!;
    draw.clearRect(0, 0, 1, 1);
    draw.drawImage(image, ((x - box.left) / box.width) * w, ((y - box.top) / box.height) * h, 1, 1, 0, 0, 1, 1);
    const [r, g, b, a] = draw.getImageData(0, 0, 1, 1).data;
    return a > 127 ? hex(r, g, b) : null;
  } catch {
    return null;
  }
}

function under(x: number, y: number): string {
  const [top] = document.elementsFromPoint(x, y).filter((e) => e !== host);
  if (top instanceof HTMLImageElement || top instanceof HTMLCanvasElement || top instanceof HTMLVideoElement) {
    const found = pixel(top, x, y);
    if (found) return found;
  }
  // On letters it is the colour of the text, beside them the one behind.
  const text = top && letter(top, x, y) && read(getComputedStyle(top).color);
  if (text) return text;
  for (let at: Element | null = top ?? null; at; at = at.parentElement) {
    const found = read(getComputedStyle(at).backgroundColor);
    if (found) return found;
  }
  return "#ffffff";
}

function letter(element: Element, x: number, y: number): boolean {
  const range = document.createRange();
  return [...element.childNodes].some((node) => {
    if (!(node instanceof Text) || !node.data.trim()) return false;
    range.selectNodeContents(node);
    return [...range.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
  });
}

const host = document.createElement("div");
host.dataset.xgn = "";
const inside = host.attachShadow({ mode: "closed" });
const sheet = new CSSStyleSheet();
sheet.replaceSync(`
:host { all: initial !important; filter: var(--xgn-filter) !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; cursor: crosshair !important; }
div { position: absolute; display: flex; align-items: center; gap: 8px; padding: 6px 10px 6px 6px; border-radius: 8px; background: #1f2023; color: #fff;
  font: 13px/20px ui-monospace, monospace; box-shadow: 0 1px 6px #0006; }
i { width: 24px; height: 24px; border: 1px solid #fff6; border-radius: 5px; }`);
inside.adoptedStyleSheets = [sheet];
const label = document.createElement("div");
const patch = document.createElement("i");
const name = document.createElement("span");
label.append(patch, name);
inside.append(label);

function move(e: MouseEvent): void {
  const color = under(e.clientX, e.clientY);
  patch.style.background = color;
  name.textContent = color;
  label.style.left = `${Math.min(e.clientX + 16, innerWidth - 130)}px`;
  label.style.top = `${Math.min(e.clientY + 16, innerHeight - 50)}px`;
}

function end(): void {
  host.remove();
  document.removeEventListener("keydown", key, true);
}

function key(e: KeyboardEvent): void {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  end();
}

async function take(color: string): Promise<void> {
  const field = document.createElement("textarea");
  field.value = color;
  inside.append(field);
  field.select();
  document.execCommand("copy");
  field.remove();
  const last: string[] = (await xgn.storage.get("colors")) ?? [];
  await xgn.storage.set("colors", [color, ...last.filter((c) => c !== color)].slice(0, 24));
  name.textContent = `${color} copied`;
  setTimeout(end, 900);
}

host.addEventListener("mousemove", move);
host.addEventListener("click", (e) => {
  e.preventDefault();
  void take(under(e.clientX, e.clientY));
}, { once: false });

/** The colours that cover or mark most of the page. */
function palette(): string[] {
  const count = new Map<string, number>();
  for (const element of [...document.querySelectorAll("body, body *")].slice(0, 3000)) {
    const style = getComputedStyle(element);
    for (const color of [style.backgroundColor, style.color, style.borderTopWidth === "0px" ? "" : style.borderTopColor]) {
      const found = read(color);
      if (found) count.set(found, (count.get(found) ?? 0) + 1);
    }
  }
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 24).map(([color]) => color);
}

xgn.onMessage(async (message: { do: string }) => {
  if (message.do === "palette") return palette();
  if (message.do === "pick") {
    document.documentElement.append(host);
    document.addEventListener("keydown", key, true);
    name.textContent = "Point at a colour";
    return true;
  }
});
