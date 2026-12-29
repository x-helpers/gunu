function largest(): HTMLVideoElement | undefined {
  const size = (v: HTMLVideoElement) => v.offsetWidth * v.offsetHeight;
  const ready = [...document.querySelectorAll("video")].filter((v) => v.readyState > 0 && v.videoWidth > 0);
  return ready.sort((a, b) => Number(a.paused) - Number(b.paused) || size(b) - size(a))[0];
}

async function toggle(video: HTMLVideoElement): Promise<void> {
  if (document.pictureInPictureElement) return document.exitPictureInPicture();
  video.disablePictureInPicture = false;
  await video.requestPictureInPicture();
}

let host: HTMLElement | null = null;

/** A button on the video. The engine opens the window only for a click in the page itself. */
function offer(video: HTMLVideoElement): void {
  host?.remove();
  host = document.createElement("div");
  host.dataset.xgn = "";
  const inside = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`:host { all: initial !important; filter: var(--xgn-filter) !important; position: fixed !important; left: var(--x) !important; top: var(--y) !important; z-index: 2147483647 !important; }
    button { height: 44px; padding: 0 22px; border: 0; border-radius: 22px; background: #1a73e8; color: #fff; font: 600 15px system-ui, sans-serif; cursor: pointer; box-shadow: 0 1px 8px #0008; }`);
  inside.adoptedStyleSheets = [sheet];
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Pop out this video";
  button.addEventListener("click", () => {
    host?.remove();
    void toggle(video);
  });
  inside.append(button);
  video.scrollIntoView({ block: "nearest" });
  const box = video.getBoundingClientRect();
  document.documentElement.append(host);
  host.style.setProperty("--x", `${box.left + box.width / 2 - host.offsetWidth / 2}px`);
  host.style.setProperty("--y", `${box.top + box.height / 2 - host.offsetHeight / 2}px`);
  setTimeout(() => host?.remove(), 8000);
}

document.addEventListener("keydown", (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.code !== "KeyP" || !document.pictureInPictureEnabled) return;
  const video = largest();
  if (!video) return;
  e.preventDefault();
  void toggle(video).catch((error) => console.debug(error));
}, true);

xgn.onMessage(async (message: { do: string }) => {
  if (message.do !== "out") return;
  if (!document.pictureInPictureEnabled) return "The web engine of this system can’t do it, or the site doesn’t allow it.";
  const video = largest();
  if (!video) return "There is no video in this page. Videos in a frame of another site can’t be reached.";
  try {
    await toggle(video);
  } catch {
    offer(video);
  }
  return "";
});
