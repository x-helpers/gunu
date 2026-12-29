// One dark layer over the page, with a hole where the video is.

const host = document.createElement("div");
host.dataset.xgn = "";
const inside = host.attachShadow({ mode: "closed" });
const sheet = new CSSStyleSheet();
sheet.replaceSync(`
:host { all: initial !important; filter: var(--xgn-filter) !important; position: fixed !important; inset: 0 !important; z-index: 2147483646 !important; pointer-events: none !important; }
div { position: absolute; inset: 0; background: #000; pointer-events: auto; }`);
inside.adoptedStyleSheets = [sheet];
const layer = document.createElement("div");
inside.append(layer);

let video: HTMLVideoElement | null = null;
let sizes: ResizeObserver | null = null;

function largest(): HTMLVideoElement | undefined {
  const size = (v: HTMLVideoElement) => v.offsetWidth * v.offsetHeight;
  return [...document.querySelectorAll("video")].filter((v) => size(v) > 0).sort((a, b) => Number(a.paused) - Number(b.paused) || size(b) - size(a))[0];
}

function place(): void {
  if (!video?.isConnected) return on();
  const { left, top, right, bottom } = video.getBoundingClientRect();
  // Around the page, then around the video the other way: what lies between is dark.
  layer.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${top}px)`;
}

function key(e: KeyboardEvent): void {
  if (e.key === "Escape" && !document.fullscreenElement) on();
}

function on(): void {
  host.remove();
  sizes?.disconnect();
  sizes = video = null;
  removeEventListener("scroll", place, true);
  removeEventListener("resize", place);
  document.removeEventListener("keydown", key, true);
}

function off(dark: number): boolean {
  video = largest() ?? null;
  if (!video) return false;
  layer.style.opacity = String(dark / 100);
  document.documentElement.append(host);
  sizes = new ResizeObserver(place);
  sizes.observe(video);
  sizes.observe(document.body);
  addEventListener("scroll", place, { capture: true, passive: true });
  addEventListener("resize", place);
  document.addEventListener("keydown", key, true);
  place();
  return true;
}

layer.addEventListener("click", on);

xgn.onMessage((message: { do: string; dark?: number }) => {
  const dark = message.dark ?? 90;
  if (message.do === "dark") layer.style.opacity = String(dark / 100);
  if (message.do === "turn") {
    if (host.isConnected) on();
    else if (!off(dark)) return "none";
  }
  return host.isConnected ? "off" : "on";
});
