# Add-ons

An add-on is a file with the ending `.xgn`: a ZIP file with another name. It has a `manifest.json`, scripts in
JavaScript or TypeScript, pages in HTML, and an icon. [`Addon/`](../Addon) has 23 complete ones. Two to read first:
`proxy-switch` and `translate`.

These are add-ons of this browser. Extensions of Chrome or Firefox use other commands and don't run here.

## Install one

1. Open the puzzle button in the toolbar and choose **Manage add-ons**.
2. Choose **Install from file**, or drop the file on the page. No connection is needed.
3. The browser shows what the add-on can do. Nothing is written before you say yes.

A package that you downloaded opens the same page when you open it from the list of downloads. A newer file of
the same add-on takes the place of the older one and keeps what it saved; if it can do more than before, the
question names what is new.

## Make one

```
my-addon/
  manifest.json
  icon.png        square, 128 x 128
  page.ts
```

```json
{
  "xgn": 1,
  "id": "my-addon",
  "name": "My add-on",
  "version": "1.0.0",
  "description": "What it does, in one sentence.",
  "icon": "icon.png",
  "content": [{ "matches": ["*.example.com"], "js": ["page.ts"] }]
}
```

Compress the files and change the ending to `.xgn`, or run `python Addon/pack.py my-addon`.

| Field | What it is |
| --- | --- |
| `xgn` | The version of this format. Always `1`. |
| `id` | 3 to 48 small letters, digits and `-`. Two files with the same one are versions of one add-on. |
| `name`, `version` | Needed. A version is up to four numbers: `1.2.3`. |
| `description`, `author`, `homepage` | For the page of the add-ons. `homepage` starts with `https://`. |
| `icon` | A PNG file. |
| `permissions` | `storage` (values that stay), `tabs` (address and title of the page in front), `proxy`, `session` (secrets in memory). |
| `hosts` | Servers that `xgn.fetch` may ask: `api.example.com`, `*.example.com` or `*`. |
| `content` | Scripts (`js`) and styles (`css`) for the sites in `matches`, but not in `exclude`. Patterns: `*`, `*.example.com`, `example.com/path/*`. |
| `popup` | `{ "page": "popup.html", "width": 340 }`: the panel under the button. Its height follows the page, up to 600. |
| `options` | An HTML page that opens in a tab. |

A package is at most 8 MB, and names of files have Latin letters, digits, spaces and `. _ - @ +`.

### TypeScript

`.ts` files work as they are, in `content` and in pages (`<script type="module" src="popup.ts">`). The browser
takes the types out once, when the add-on is installed, and keeps the JavaScript. It doesn't check the types: an
editor does that with [`xgn.d.ts`](xgn.d.ts). Pages can import other files of the package
(`import { x } from "./model.ts"`). Scripts for websites can't import: each one is a file by itself.

### One file

One `.ts` or `.js` file is enough for a small add-on. Its first lines say what a manifest says:

```ts
// ==Addon==
// @name        Bigger text
// @version     1.0
// @match       *.example.com
// @permission  storage
// @connect     api.example.com
// ==/Addon==
document.body.style.zoom = "1.2";
```

### `xgn`

Everything that an add-on can ask is in the object `xgn`: [`xgn.d.ts`](xgn.d.ts) has all of it.

Scripts in websites start when the page has loaded. They see the page but not its variables, and the page
doesn't see them. They reach `storage`, `fetch`, `openOptions` and `onMessage`. The tabs, the proxy and the
button are only for the pages of the add-on, which talk with the scripts through `xgn.tabs.send`.

Pages of an add-on load nothing from the network: everything has to be in the package, and `xgn.fetch` asks
the servers. Scripts inside the HTML don't run; use files. `light-dark()` in CSS follows the look of the browser.

### Secrets

An add-on with a password or a key in it needs the permission `session`. `xgn.session` keeps values in the memory of the
browser: never on the disk, and gone after 15 minutes without use. Its scripts in websites then reach neither
`storage` nor `fetch`: they only get what a page of the add-on sends them. Send a password with
`xgn.tabs.send(message, { origin })`, so that it never reaches another site that came meanwhile, and copy one with
`xgn.copySecret`. `Addon/bitwarden` does all of this.

## What it costs

Nothing of an add-on stays loaded without a page that needs it: no process, no timer, no background script. A
page that no add-on names costs nothing. The panel has a process of its own while it is open, and none after.

## The proxy

An add-on with the right to it hands over servers and rules, and a small relay inside the browser sends each
connection the right way. A change counts at once, for all windows, the private ones too.

- Servers: HTTP and SOCKS5, with user name and password. Not yet: HTTPS and SOCKS4 servers, and PAC files.
- When a server doesn't answer the page fails. The browser never goes around it.
- Windows reads the proxy only when it starts. After the first add-on with this right the browser has to be closed
  and opened once; from then on changes count at once.
- macOS needs version 14.
- Calls in websites (WebRTC) don't go through it. `Settings → Privacy & security` can block calls.
- Other programs of this computer can use the relay while the browser is open, as with any local proxy.

## A store

There is none yet. The browser is ready for one: with its address in `branding::ADDON_STORE` the page of the add-ons
shows a section for it. The website only needs files:

```json
{
  "addons": [
    {
      "id": "translate",
      "name": "Translate",
      "version": "1.0.0",
      "description": "Translates a page.",
      "author": "…",
      "file": "files/translate-1.0.0.xgn",
      "sha256": "…"
    }
  ]
}
```

`python Addon/pack.py` prints the SHA-256. A package has to be on the same server as the list, and one with
another SHA-256 is refused. The person sees the same question as with a file. Debug builds read the address of the list
from `MB_ADDON_STORE`.
