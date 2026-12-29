// The address decides, so the page goes on after it was loaded again. Without an entry nothing runs here.

const here = () => location.href.split("#")[0];
let timer = 0;
let next = 0;

function writes(): boolean {
  const at = document.activeElement;
  return at instanceof HTMLElement && (at.isContentEditable || ((at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) && at.value !== ""));
}

function plan(seconds: number): void {
  clearTimeout(timer);
  next = 0;
  if (!(seconds >= 5)) return;
  next = Date.now() + seconds * 1000;
  timer = window.setTimeout(function again() {
    if (writes()) timer = window.setTimeout(again, 5000);
    else location.reload();
  }, seconds * 1000);
}

async function start(): Promise<void> {
  const pages: Record<string, number> = (await xgn.storage.get("pages")) ?? {};
  plan(pages[here()] ?? 0);
}

xgn.onMessage(async (message: { do: string }) => {
  if (message.do === "again") await start();
  return { url: here(), left: next ? Math.max(0, Math.round((next - Date.now()) / 1000)) : null };
});
await start();
