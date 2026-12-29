An add-on changes websites or adds a button to the toolbar of gunu. It is written in JavaScript or TypeScript, with pages in HTML and CSS. You need a text editor and nothing else: there is no build step.

An add-on is one file with the ending `.xgn`, which is a ZIP file with another name. Extensions of Chrome and Firefox use other commands and don't run in gunu, but their ideas are easy to bring over.

**On this page:** [The smallest add-on](#the-smallest-add-on) · [One with a button](#one-with-a-button) · [Pack and install](#pack-and-install) · [manifest.json](#manifestjson) · [What xgn can do](#what-xgn-can-do) · [Good to know](#good-to-know) · [Examples](#examples) · [Share it](#share-it)

## The smallest add-on

One file is enough. Save this as `bigger.ts`:

```ts
// ==Addon==
// @name        Bigger text
// @version     1.0
// @match       *.example.com
// ==/Addon==
document.body.style.zoom = "1.2";
```

1. In gunu, open the puzzle button in the toolbar and choose **Manage add-ons**.
2. Choose **Install from file** and pick `bigger.ts`, or drop the file on the page.
3. Read what it can do, say yes, and open `www.example.com`. The text is larger.

The lines at the top can also have `@id`, `@description`, `@author`, `@exclude`, `@permission` and `@connect` (a server that it may ask).

## One with a button

This one tells how long a page takes to read. Make a folder `reading-time` with these five files.

`manifest.json`

```json
{
  "xgn": 1,
  "id": "reading-time",
  "name": "Reading time",
  "version": "1.0.0",
  "description": "Says how long a page takes to read.",
  "permissions": ["storage"],
  "content": [{ "matches": ["*"], "js": ["page.ts"] }],
  "popup": { "page": "popup.html", "width": 260 }
}
```

The script that runs in websites:

`page.ts`

```ts
// Runs in every website that `matches` names, once the page has loaded.
xgn.onMessage((message: { do: string }) => {
  if (message.do === "count") {
    const words: number = document.body.innerText.split(/\s+/).filter(Boolean).length;
    return { words };
  }
});
```

The panel under the button:

`popup.html`

```html
<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Reading time</title>
  <link rel="stylesheet" href="popup.css">
  <script type="module" src="popup.ts"></script>
</head>
<body>
  <p id="result">…</p>
  <label>Words per minute <input id="speed" type="number" min="50" max="1000"></label>
</body>
</html>
```

`popup.css`

```css
body {
  margin: 0;
  padding: 16px;
  font: 14px/1.5 system-ui, sans-serif;
  color-scheme: light dark;
  background: light-dark(#fff, #1f2023);
  color: light-dark(#1f1f1f, #e3e3e3);
}
input { width: 70px; }
p { margin: 0 0 12px; }
```

`popup.ts`

```ts
const result = document.getElementById("result") as HTMLParagraphElement;
const speed = document.getElementById("speed") as HTMLInputElement;

speed.value = String((await xgn.storage.get("speed")) ?? 200);

async function show(): Promise<void> {
  try {
    const { words } = await xgn.tabs.send({ do: "count" });
    const minutes = Math.max(1, Math.round(words / Number(speed.value)));
    result.textContent = `${words} words, about ${minutes} min`;
    await xgn.badge(`${minutes}m`);
  } catch {
    result.textContent = "Open a website first, or reload it.";
  }
}

speed.addEventListener("change", async () => {
  await xgn.storage.set("speed", Number(speed.value));
  await show();
});

await show();
```

What happens: a click on the button opens `popup.html`. Its script asks the script in the page in front with `xgn.tabs.send`, and what the listener of `xgn.onMessage` returns is the answer. The speed is kept with `xgn.storage`, and `xgn.badge` writes the minutes on the button.

For a picture on the button, add a square PNG of 128 x 128 to the folder and `"icon": "icon.png"` to the manifest.

## Pack and install

Compress **the files, not the folder**, so that `manifest.json` is at the top of the ZIP file. Then change the ending from `.zip` to `.xgn`. With Python and a copy of this repository, one command does it:

```sh
python Addon/pack.py path/to/reading-time
```

It writes `dist/reading-time-1.0.0.xgn`. Install it from **Manage add-ons**, as above. No connection is needed.

After a change, pack and install again. The new file takes the place of the old one and keeps what the add-on had saved. Then reload the websites that are open, so that they get the new script.

## manifest.json

| Field | What it is |
| --- | --- |
| `xgn` | The version of this format. Always `1`. |
| `id` | 3 to 48 small letters, digits and `-`. Two files with the same `id` are versions of one add-on. |
| `name`, `version` | Needed. A version is up to four numbers: `1.2.3`. |
| `description`, `author`, `homepage` | Shown to the person. `homepage` starts with `https://`. |
| `icon` | A PNG file. |
| `permissions` | `storage`, `tabs`, `proxy`, `session`. See the table below. |
| `hosts` | Servers that `xgn.fetch` may ask: `api.example.com`, `*.example.com` or `*`. |
| `content` | Scripts (`js`) and styles (`css`) for the sites in `matches`, but not in `exclude`. Patterns: `*`, `*.example.com`, `example.com/path/*`. |
| `popup` | `{ "page": "popup.html", "width": 340 }`: the panel under the button. Its height follows the page, up to 600. |
| `options` | An HTML page that opens in a tab. |

Ask only for what you use: the person sees all of it before the add-on is installed.

## What `xgn` can do

| Call | Where | Needs |
| --- | --- | --- |
| `xgn.storage.get`, `set`, `remove`: values that stay, up to 1 MB | everywhere | `storage` |
| `xgn.fetch(url, options)`: asks a server, over https and without cookies | everywhere | the server in `hosts` |
| `xgn.onMessage(listener)`: answers messages | everywhere | |
| `xgn.openOptions()` | everywhere | |
| `xgn.id`, `xgn.version`, `xgn.locale`, `xgn.dark` | everywhere | |
| `xgn.tabs.send(message)`: to your script in the page in front | pages of the add-on | |
| `xgn.tabs.open(url)` | pages of the add-on | |
| `xgn.tabs.current()`, `xgn.tabs.reload()` | pages of the add-on | `tabs` |
| `xgn.badge(text, color)`: up to four letters on the button | pages of the add-on | |
| `xgn.proxy.get()`, `xgn.proxy.set(choice)` | pages of the add-on | `proxy` |
| `xgn.session`, `xgn.copySecret(text)`: secrets, in memory only | pages of the add-on | `session` |
| `xgn.close()`: closes the panel | pages of the add-on | |

*Pages of the add-on* are the panel and the options. Copy [`xgn.d.ts`](https://github.com/x-helpers/gunu/blob/@@REF@@/docs/xgn.d.ts) next to your scripts, and your editor completes and checks all of these.

## Good to know

- **Scripts in websites** start when the page has loaded. They see the page but not its variables, and the page doesn't see them. They can't `import`: each one is a file by itself.
- **There is no background script.** Nothing of an add-on runs without a page that needs it, which is why add-ons don't slow gunu down. Keep what has to last in `xgn.storage`.
- **Pages of the add-on** load nothing from the network. Put everything in the package and ask servers with `xgn.fetch`. Scripts written inside the HTML don't run, so use files.
- **TypeScript** works as it is. gunu takes the types out when the add-on is installed, and doesn't check them: your editor does.
- **Light and dark:** `light-dark()` in CSS follows the look of the browser.
- **Limits:** a package is at most 8 MB. Names of files have Latin letters, digits, spaces and `. _ - @ +`.
- **Private windows** run no add-ons. Only the proxy that an add-on chose counts there too.

## Examples

The folder [`Addon`](https://github.com/x-helpers/gunu/tree/@@REF@@/Addon) has 23 add-ons, ready to copy and change. Each [release](https://github.com/x-helpers/gunu/releases) has them packed, in the file that ends with `addons.zip`. Good ones to start from:

| Add-on | What to learn from it |
| --- | --- |
| [Translate](https://github.com/x-helpers/gunu/tree/@@REF@@/Addon/translate) | A script in every website, a button next to selected text, `xgn.fetch`, messages between the panel and the page |
| [Proxy Switch](https://github.com/x-helpers/gunu/tree/@@REF@@/Addon/proxy-switch) | A page of options, `xgn.proxy`, files that `import` each other, the badge |
| [Quick Notes](https://github.com/x-helpers/gunu/tree/@@REF@@/Addon/quick-notes) | The smallest useful panel: `xgn.storage` and nothing in websites |
| [Lights Off](https://github.com/x-helpers/gunu/tree/@@REF@@/Addon/lights-off) | Something of your own over a page, safe from the styles of the site |

## Share it

There is no store yet. Send people the `.xgn` file: they install it from **Manage add-ons**. Raise `version` with each change. The [reference](https://github.com/x-helpers/gunu/blob/@@REF@@/docs/addons.md) says more about the proxy and about how a store will work.
