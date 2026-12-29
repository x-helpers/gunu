// The server learns only the first four letters of a hash, which many videos share, and never which video it is.

interface Segment { segment: [number, number]; category: string; UUID: string }

const NAMES: Record<string, string> = {
  sponsor: "Sponsor", selfpromo: "Own advertising", interaction: "Like and subscribe", intro: "Intro", outro: "End cards", preview: "Preview", music_offtopic: "Part without music",
};
let segments: Segment[] = [];
let left = new Set<string>();
let id = "";

function video(): HTMLVideoElement | null {
  return document.querySelector<HTMLVideoElement>("#movie_player video.html5-main-video, #movie_player video");
}

async function load(): Promise<void> {
  const url = new URL(location.href);
  const next = url.pathname === "/watch" ? (url.searchParams.get("v") ?? "") : "";
  id = next;
  segments = [];
  left = new Set();
  if (!/^[\w-]{11}$/.test(next)) return;
  const kinds: string[] = (await xgn.storage.get("kinds")) ?? ["sponsor"];
  if (!kinds.length) return;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(next));
  const prefix = [...new Uint8Array(hash)].slice(0, 2).map((b) => b.toString(16).padStart(2, "0")).join("");
  const answer = await xgn.fetch(`https://sponsor.ajay.app/api/skipSegments/${prefix}?${new URLSearchParams({ categories: JSON.stringify(kinds), actionTypes: '["skip"]' })}`);
  // 404: nobody marked anything.
  if (!answer.ok || id !== next) return;
  const all: { videoID: string; segments: Segment[] }[] = await answer.json();
  segments = all.find((v) => v.videoID === next)?.segments ?? [];
}

let notice: HTMLElement | null = null;

function say(part: Segment, at: HTMLVideoElement): void {
  notice?.remove();
  const host = (notice = document.createElement("div"));
  host.dataset.xgn = "";
  const inside = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`:host { all: initial !important; filter: var(--xgn-filter) !important; position: absolute !important; right: 16px !important; bottom: 72px !important; z-index: 9999 !important; }
    div { display: flex; align-items: center; gap: 12px; padding: 8px 8px 8px 14px; border-radius: 8px; background: #000c; color: #fff; font: 14px/1.4 system-ui, sans-serif; }
    button { padding: 6px 10px; border: 0; border-radius: 6px; background: #fff2; color: inherit; font: inherit; cursor: pointer; }`);
  inside.adoptedStyleSheets = [sheet];
  const box = document.createElement("div");
  box.textContent = `Skipped: ${NAMES[part.category] ?? part.category}`;
  const back = document.createElement("button");
  back.type = "button";
  back.textContent = "Go back";
  back.addEventListener("click", (e) => {
    e.stopPropagation();
    left.add(part.UUID);
    at.currentTime = part.segment[0];
    host.remove();
  });
  box.append(back);
  inside.append(box);
  (document.getElementById("movie_player") ?? document.body).append(host);
  setTimeout(() => host.remove(), 5000);
}

document.addEventListener("timeupdate", (e) => {
  if (!segments.length || e.target !== video()) return;
  const at = e.target as HTMLVideoElement;
  // While YouTube plays an advertisement the time is not the one of the video.
  if (document.querySelector("#movie_player.ad-showing")) return;
  const part = segments.find((s) => at.currentTime >= s.segment[0] && at.currentTime < s.segment[1] - 0.3 && !left.has(s.UUID));
  if (!part) return;
  at.currentTime = Math.min(part.segment[1], at.duration || part.segment[1]);
  say(part, at);
}, true);

const again = () => void load().catch((e) => console.debug("No marks:", e));
document.addEventListener("yt-navigate-finish", again);
xgn.onMessage(async (message: { do: string }) => {
  if (message.do === "again") await load();
  return { watching: id !== "", segments: segments.length };
});
again();
