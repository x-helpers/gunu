# Add-ons

23 add-ons for gunu, with all their code. Each folder is one. They do what the most popular extensions of Chrome do, written anew for this browser: small, without a background script, without counting anybody. None of them is made by, or connected with, the extensions and services named here.

**Install:** take `gunu-…-addons.zip` from a [release](https://github.com/x-helpers/gunu/releases) and unpack it. Then open the puzzle button in the toolbar, choose **Manage add-ons** and **Install from file**, and pick an `.xgn` file. Install the ones you use: each one that works in every website costs a little there.

**Make your own:** copy a folder and change it. The [wiki](https://github.com/x-helpers/gunu/wiki) shows how, and `python Addon/pack.py Addon/<name>` packs it.

| Add-on | What it does | In Chrome one uses | Asks a server |
| --- | --- | --- | --- |
| [Grammar Check](grammar-check) | Finds mistakes in what you write and corrects them in the page | Grammarly, LanguageTool | languagetool.org, when you press Check |
| [Translate](translate) | Translates a page, a selection or your text | Google Translate | Google, when you ask |
| [Vault for Bitwarden](bitwarden) | Finds and fills the logins of your Bitwarden vault | Bitwarden | bitwarden.com or bitwarden.eu, to sign in and to read the vault |
| [Read Aloud](read-aloud) | Reads a page or a selection to you | Read&Write, Read Aloud | |
| [Proxy Switch](proxy-switch) | Changes between proxy servers, by site too | ZeroOmega | |
| [Authenticator](authenticator) | Codes for signing in with two steps | Authenticator | |
| [Cite This Page](cite) | APA, MLA, Chicago, BibTeX and RIS | Zotero Connector, MyBib | |
| [Volume Booster](volume-booster) | Sound up to 600 % | Volume Master | |
| [Dark Pages](dark-pages) | Makes bright websites dark | Dark Reader | |
| [Quick Notes](quick-notes) | Notes in the toolbar | Google Keep | |
| [Custom Cursor](custom-cursor) | Eight pointers, any colour and size | Custom Cursor | |
| [Pin Images](pin-images) | A button on pictures that saves them to Pinterest | Save to Pinterest | |
| [YouTube Dislikes](youtube-dislikes) | How many people disliked a video | Return YouTube Dislike | returnyoutubedislike.com, for each video you open |
| [Color Picker](color-picker) | Takes colours from a page | ColorZilla | |
| [Virtual Keyboard](virtual-keyboard) | Persian, Arabic, Russian, Ukrainian, Greek, Hebrew | Google Input Tools | |
| [Video Speed](video-speed) | Slower and faster, with keys | Video Speed Controller | |
| [Pop-out Video](pop-out-video) | A video in a small window on top | Picture-in-Picture | |
| [Site Technology](site-tech) | What a website is built with | Wappalyzer | |
| [Dictionary](dictionary) | What English words mean | Google Dictionary | dictionaryapi.dev, for the words you look up |
| [Sponsor Skip](sponsor-skip) | Skips paid parts of YouTube videos | SponsorBlock | sponsor.ajay.app, four letters of a hash for each video |
| [Font Finder](font-finder) | Font, size and colour of a text | WhatFont | |
| [Lights Off](lights-off) | Darkens the page around a video | Turn Off the Lights | |
| [Auto Refresh](auto-refresh) | Loads a page again every few seconds | Auto Refresh Plus | |

## Good to know

- **Read Aloud** and **Pop-out Video** need an engine that can do it. On Windows it can. The one of Linux (WebKitGTK) has no voices and no small window, and the add-ons say so.
- **Videos in a frame of another site** can't be reached by Video Speed, Volume Booster, Lights Off and Pop-out Video.
- **Volume Booster** can't make sound louder that a site takes from another server without allowing it, or that is protected.
- **Dark Pages** starts when a page has loaded, so a bright page shows for a moment first.
- **Authenticator** keeps its keys in your profile, without a password of their own.
- Data of **YouTube Dislikes** comes from [returnyoutubedislike.com](https://returnyoutubedislike.com), and those of **Sponsor Skip** from [SponsorBlock](https://sponsor.ajay.app) under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).

## Vault for Bitwarden

It isn't made by Bitwarden. It speaks the language of Bitwarden's servers, as other free programs do, so a change there can stop it until it is adapted.

- **Where the secrets are.** The master password is never kept and never sent: the server gets a hash of it, as from Bitwarden's own programs. The open vault is only in the memory of the browser and locks after 15 minutes without use (you can choose), or when the browser closes. On the disk is only what the master password has to open first.
- **Who can't read it.** Websites and other add-ons. A website gets the one login that you click, only when its address fits the one in your vault, and only while that page is still in front. From then on the page can read it, as if you had typed it.
- **What it can do.** Sign in with PBKDF2 and Argon2id accounts; codes of an app, codes by mail and YubiKeys as the second step; logins of organizations; logins that ask for the master password again; codes of the second step (TOTP).
- **What it can't do.** Save or change logins, cards, notes, passkeys, attachments, sign in through a company (SSO), or fill a form in a frame of another site. Without a connection a locked vault stays locked. Logins in Bitwarden's newest kind of encryption (XChaCha20) are counted, and not shown.
- **A server of your own** (Vaultwarden too): unpack the add-on, add the name of the server to `hosts` in `manifest.json`, for example `"vault.example.com"`, compress it again and install it. It needs `https`, and an address outside the local network.

## What is not here

- **Already in gunu:** ad blockers, Tampermonkey and Stylish (`Settings → Site scripts & styles`), PDF viewers.
- **Needs a service or an account of its own:** VPNs, Honey and other coupons, Teleparty, ChatGPT and other assistants, Shazam, Loom, Keepa.
- **Can't be done by an add-on of gunu yet:** downloading videos and pictures, pictures of a whole page, lists of all tabs, developer tools.
