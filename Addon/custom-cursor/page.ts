// The panel draws the pointer and keeps it as a style. Here it is only put into the page.

const sheet = new CSSStyleSheet();

async function apply(): Promise<void> {
  const css: string | undefined = await xgn.storage.get("css");
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
  if (!css) return;
  sheet.replaceSync(css);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}

xgn.onMessage(async (message: { do: string }) => {
  if (message.do === "apply") {
    await apply();
    return true;
  }
});
await apply();
