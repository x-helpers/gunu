interface Settings { speed?: number; keep?: boolean; keys?: boolean }

let settings: Settings = await xgn.storage.get();
let speed = settings.keep ? (settings.speed ?? 1) : 1;

const videos = () => [...document.querySelectorAll<HTMLMediaElement>("video, audio")];
/** The one that plays, or else the largest. */
function inFront(): HTMLMediaElement | undefined {
  const size = (v: HTMLMediaElement) => v.offsetWidth * v.offsetHeight;
  return videos().sort((a, b) => Number(a.paused) - Number(b.paused) || size(b) - size(a))[0];
}

let host: HTMLElement | null = null;
let timer = 0;

/** A word in the corner of the video for a second. */
function say(text: string, at: HTMLMediaElement): void {
  if (!host) {
    host = document.createElement("div");
    host.dataset.xgn = "";
    const inside = host.attachShadow({ mode: "closed" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`:host { all: initial !important; filter: var(--xgn-filter) !important; position: fixed !important; left: var(--x) !important; top: var(--y) !important; z-index: 2147483647 !important; pointer-events: none !important; }
      div { padding: 6px 12px; border-radius: 8px; background: #000b; color: #fff; font: 600 16px/1.4 system-ui, sans-serif; }`);
    inside.adoptedStyleSheets = [sheet];
    inside.append(document.createElement("div"));
    labels.set(host, inside.firstElementChild as HTMLElement);
  }
  labels.get(host)!.textContent = text;
  const box = at.getBoundingClientRect();
  host.style.setProperty("--x", `${Math.max(8, box.left + 12)}px`);
  host.style.setProperty("--y", `${Math.max(8, box.top + 12)}px`);
  // Only what is inside the full screen can be seen there.
  (document.fullscreenElement && !(document.fullscreenElement instanceof HTMLMediaElement) ? document.fullscreenElement : document.documentElement).append(host);
  clearTimeout(timer);
  timer = window.setTimeout(() => host?.remove(), 1000);
}
const labels = new WeakMap<HTMLElement, HTMLElement>();

function set(to: number): void {
  speed = Math.min(4, Math.max(0.25, Math.round(to * 100) / 100));
  for (const video of videos()) video.playbackRate = speed;
  const at = inFront();
  if (at) say(`${speed}×`, at);
  if (settings.keep) void xgn.storage.set("speed", speed);
}

function key(e: KeyboardEvent): void {
  if (settings.keys === false || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  // By their place, so that they work with every keyboard language.
  const act = { KeyS: -0.1, KeyD: 0.1, KeyR: 0, KeyZ: -10, KeyX: 10 }[e.code];
  if (act === undefined) return;
  const at = e.composedPath()[0];
  if (at instanceof HTMLElement && (at.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName))) return;
  const video = inFront();
  if (!video) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (Math.abs(act) === 10) {
    video.currentTime += act;
    say(act > 0 ? "+10 s" : "−10 s", video);
  } else set(act ? video.playbackRate + act : 1);
}

document.addEventListener("keydown", key, true);
document.addEventListener("play", (e) => {
  if (speed !== 1 && e.target instanceof HTMLMediaElement) e.target.playbackRate = speed;
}, true);
if (speed !== 1) for (const video of videos()) video.playbackRate = speed;

xgn.onMessage(async (message: { do: string; speed?: number }) => {
  if (message.do === "settings") settings = await xgn.storage.get();
  if (message.do === "set" && message.speed) set(message.speed);
  return { speed: inFront()?.playbackRate ?? speed, videos: videos().length };
});
