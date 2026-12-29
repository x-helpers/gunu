// One button for the whole page. It moves to the picture under the pointer.

const SMALLEST = 150;
const host = document.createElement("div");
host.dataset.xgn = "";
const inside = host.attachShadow({ mode: "closed" });
const sheet = new CSSStyleSheet();
sheet.replaceSync(`
:host { all: initial !important; filter: var(--xgn-filter) !important; position: fixed !important; left: var(--x) !important; top: var(--y) !important; z-index: 2147483647 !important; }
a { display: block; padding: 0 14px; border-radius: 16px; background: #e60023; color: #fff;
  font: 600 13px/32px system-ui, sans-serif; text-decoration: none; }
a:hover { background: #ad081b; }`);
inside.adoptedStyleSheets = [sheet];
const pin = document.createElement("a");
pin.textContent = "Save";
pin.title = "Save to Pinterest";
pin.target = "_blank";
pin.rel = "noopener noreferrer";
inside.append(pin);

let on: HTMLImageElement | null = null;

function hide(): void {
  on = null;
  host.remove();
}

function show(image: HTMLImageElement): void {
  const box = image.getBoundingClientRect();
  const source = image.currentSrc || image.src;
  if (box.width < SMALLEST || box.height < SMALLEST || !source.startsWith("http")) return hide();
  on = image;
  const about = (image.alt || document.title).slice(0, 500);
  pin.href = `https://www.pinterest.com/pin/create/button/?${new URLSearchParams({ url: location.href, media: source, description: about })}`;
  host.style.setProperty("--x", `${Math.max(8, box.left + 10)}px`);
  host.style.setProperty("--y", `${Math.max(8, box.top + 10)}px`);
  document.documentElement.append(host);
}

document.addEventListener("mouseover", (e) => {
  if (e.target === host || e.target === on) return;
  if (e.target instanceof HTMLImageElement) show(e.target);
  else if (on) {
    // Many sites lay something over their pictures.
    const box = on.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) hide();
  }
}, { passive: true });
// It stays on its picture.
document.addEventListener("scroll", () => on && show(on), { passive: true, capture: true });
