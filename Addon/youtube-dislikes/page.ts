// Asks for the number once for each video. YouTube changes pages without loading them, and says so with an event.

const SERVER = "https://returnyoutubedislikeapi.com/votes?videoId=";
const known = new Map<string, number>();
let current = "";

function video(): string {
  const url = new URL(location.href);
  return (url.pathname === "/watch" ? url.searchParams.get("v") : /^\/shorts\/([\w-]+)/.exec(url.pathname)?.[1]) ?? "";
}

function button(): HTMLButtonElement | null {
  const all = document.querySelectorAll<HTMLButtonElement>(
    "ytd-watch-metadata dislike-button-view-model button, #segmented-dislike-button button, ytd-reel-video-renderer[is-active] dislike-button-view-model button, #dislike-button button",
  );
  return [...all].find((b) => b.offsetWidth > 0) ?? null;
}

const short = (n: number) => new Intl.NumberFormat(document.documentElement.lang || "en", { notation: "compact", maximumFractionDigits: 1 }).format(n);

function write(count: number): boolean {
  const at = button();
  if (!at) return false;
  let label = at.querySelector<HTMLElement>("[data-dislikes]");
  if (!label) {
    label = document.createElement("span");
    label.dataset.dislikes = "";
    label.style.marginInlineStart = "6px";
    at.append(label);
    at.style.width = "auto";
    at.style.paddingInlineEnd = "16px";
  }
  label.textContent = short(count);
  at.title = `${count.toLocaleString()} dislikes, estimated by returnyoutubedislike.com`;
  return true;
}

async function show(): Promise<void> {
  const id = video();
  current = id;
  if (!/^[\w-]{11}$/.test(id)) return;
  let count = known.get(id);
  if (count === undefined) {
    const answer = await xgn.fetch(SERVER + id);
    if (!answer.ok) return;
    count = Number((await answer.json()).dislikes);
    if (!Number.isFinite(count)) return;
    if (known.size > 200) known.clear();
    known.set(id, count);
  }
  // The button comes some time after the page, and YouTube draws it again when the likes arrive.
  for (let tries = 0; tries < 20 && current === id; tries++) {
    write(count);
    await new Promise((done) => setTimeout(done, 500));
  }
}

const again = () => void show().catch((e) => console.debug("No dislikes:", e));
document.addEventListener("yt-navigate-finish", again);
again();
