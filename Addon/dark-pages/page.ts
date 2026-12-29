// Turns the colours of a bright page around with one style sheet: no look at single elements, and no
// observer, so a long page costs as much as a short one.

interface Settings { on?: boolean; sites?: Record<string, string>; brightness?: number; contrast?: number }

const sheet = new CSSStyleSheet();

/** How bright a colour is, from 0 to 1. `null`: one can see through it. */
function brightness(color: string): number | null {
  const [r, g, b, a = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
  if (!color.startsWith("rgb") || a < 0.5) return null;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function isDark(): boolean {
  for (const part of [document.body, document.documentElement]) {
    const found = part && brightness(getComputedStyle(part).backgroundColor);
    if (found !== null) return found < 0.4;
  }
  // Without a colour of its own the page has the one of the engine, which is dark only for pages that say so.
  return /dark/.test(getComputedStyle(document.documentElement).colorScheme) && matchMedia("(prefers-color-scheme: dark)").matches;
}

function css(s: Settings): string {
  return `
html { background-color: #fff !important; filter: invert(1) hue-rotate(180deg) brightness(${s.brightness ?? 90}%) contrast(${s.contrast ?? 90}%) !important; }
img, video, canvas, iframe, embed, object, svg image, [style*="background-image"]:empty { filter: invert(1) hue-rotate(180deg) !important; }
/* What other add-ons lay over the page keeps its colours: they mark it, and use this for themselves. */
[data-xgn] { --xgn-filter: invert(1) hue-rotate(180deg); }
/* What fills the screen stands beside the page, not in it. */
:fullscreen, :fullscreen * { filter: none !important; }
@media print { html, html * { filter: none !important; } }`;
}

async function apply(): Promise<boolean> {
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
  const settings: Settings = await xgn.storage.get();
  const choice = settings.sites?.[location.hostname];
  const dark = choice ? choice === "dark" : settings.on !== false && !isDark();
  if (dark) {
    sheet.replaceSync(css(settings));
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
  return dark;
}

xgn.onMessage(async (message: { do: string }) => {
  if (message.do === "apply") return { site: location.hostname, dark: await apply() };
});
await apply();
