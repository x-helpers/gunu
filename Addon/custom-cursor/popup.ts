interface Shape {
  name: string;
  /** In a square of 32 x 32. `C` is the colour. */
  svg: string;
  /** The point that clicks. */
  at: [number, number];
}

const EDGE = 'stroke="#fff" stroke-width="2" stroke-linejoin="round"';
const SHAPES: Shape[] = [
  { name: "Arrow", at: [4, 3], svg: `<path d="M4 3v22l6-6 4 9 5-2-4-9h9z" fill="C" ${EDGE}/>` },
  { name: "Round arrow", at: [4, 4], svg: `<path d="M4 4l9 23q2 3 3-1l2-8 8-2q4-1 1-3z" fill="C" ${EDGE}/>` },
  { name: "Ring", at: [16, 16], svg: '<circle cx="16" cy="16" r="11" fill="none" stroke="#fff" stroke-width="5"/><circle cx="16" cy="16" r="11" fill="none" stroke="C" stroke-width="3"/><circle cx="16" cy="16" r="2" fill="C"/>' },
  { name: "Cross", at: [16, 16], svg: '<path d="M16 3v10M16 19v10M3 16h10M19 16h10" stroke="#fff" stroke-width="5"/><path d="M16 3v10M16 19v10M3 16h10M19 16h10" stroke="C" stroke-width="2.5"/>' },
  { name: "Pencil", at: [3, 29], svg: `<path d="M3 29l3-9L22 4l6 6L12 26z" fill="C" ${EDGE}/>` },
  { name: "Heart", at: [16, 5], svg: `<path d="M16 28C4 19 3 13 4 9c2-6 9-6 12-1 3-5 10-5 12 1 1 4 0 10-12 19z" fill="C" ${EDGE}/>` },
  { name: "Star", at: [16, 2], svg: `<path d="M16 2l4 9 10 1-7 7 2 10-9-5-9 5 2-10-7-7 10-1z" fill="C" ${EDGE}/>` },
  { name: "Dot", at: [16, 16], svg: `<circle cx="16" cy="16" r="9" fill="C" ${EDGE}/>` },
];

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const size = byId<HTMLInputElement>("size");
const color = byId<HTMLInputElement>("color");
const saved = await xgn.storage.get();
let shape: string = saved.shape ?? "";
size.value = String(saved.size ?? 40);
color.value = saved.color ?? "#1a73e8";

const draw = (s: Shape, px: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 32 32">${s.svg.replaceAll('"C"', `"${color.value}"`)}</svg>`;

function css(s: Shape): string {
  const px = Number(size.value);
  const [x, y] = s.at.map((n) => Math.round((n * px) / 32));
  const url = `url("data:image/svg+xml,${encodeURIComponent(draw(s, px))}") ${x} ${y}`;
  return `*, *::before, *::after { cursor: ${url}, auto !important; }
a[href], a[href] *, button, button *, [role="button"], select, summary, label { cursor: ${url}, pointer !important; }
input:not([type="button"], [type="submit"], [type="checkbox"], [type="radio"], [type="range"]), textarea, [contenteditable="true"] { cursor: text !important; }`;
}

function show(): void {
  byId("shapes").replaceChildren(...SHAPES.map((s) => {
    const button = document.createElement("button");
    button.className = "btn";
    button.style.cssText = `height: 56px; padding: 0; border-radius: 12px;${s.name === shape ? "border: 2px solid var(--accent)" : ""}`;
    button.title = s.name;
    button.setAttribute("aria-pressed", String(s.name === shape));
    const picture = new Image(32, 32);
    picture.alt = s.name;
    picture.src = `data:image/svg+xml,${encodeURIComponent(draw(s, 32))}`;
    button.append(picture);
    button.addEventListener("click", () => {
      shape = s.name;
      void change();
    });
    return button;
  }));
}

async function change(): Promise<void> {
  show();
  const chosen = SHAPES.find((s) => s.name === shape);
  for (const [key, value] of Object.entries({ shape, size: Number(size.value), color: color.value, css: chosen ? css(chosen) : "" })) {
    await xgn.storage.set(key, value);
  }
  const there = await xgn.tabs.send({ do: "apply" }).catch(() => false);
  byId("state").textContent = there ? "Other open pages show it after a reload." : "Websites that you open from now on show it.";
}

size.addEventListener("change", change);
color.addEventListener("change", change);
byId("usual").addEventListener("click", () => {
  shape = "";
  void change();
});
show();
