import { matches, opens } from "./match.ts";
import { code, read } from "./totp.ts";
import { account, check, lock, type Login, secretOf, sync, unlock, vault, type Vault } from "./vault.ts";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const MOST = 60;
const OLD = 30 * 60_000;

const search = byId<HTMLInputElement>("search");
const again = byId<HTMLFormElement>("again");
const tab = await xgn.tabs.current();
const page = tab && new URL(tab.url);
let open: Vault | undefined;
/** What waits for the master password. */
let waiting: (() => Promise<void>) | undefined;

const text = (error: unknown) => (error as Error).message;

function say(what: string, problem = false): void {
  const state = byId("state");
  state.textContent = what;
  state.className = problem ? "problem" : "soft";
  state.hidden = !what;
}

function show(id: "signed-out" | "locked" | "open"): void {
  for (const section of ["signed-out", "locked", "open"]) byId(section).hidden = section !== id;
}

async function start(): Promise<void> {
  open = await vault();
  if (open) {
    show("open");
    list();
    search.focus();
    if (Date.now() - open.synced > OLD) void refresh(false);
    return;
  }
  const me = await account();
  show(me ? "locked" : "signed-out");
  byId("who").textContent = me?.email ?? "";
  if (me) byId("password").focus();
}

const isHere = (login: Login) => page !== null && login.uris.some(([uri, match]) => matches(uri, match, page, tab!.site));

function list(): void {
  if (!open) return;
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
  const all = words.length
    ? open.logins.filter((login) => {
        const where = `${login.name}\n${login.user}\n${login.uris.map(([uri]) => uri).join("\n")}`.toLowerCase();
        return words.every((word) => where.includes(word));
      })
    : open.logins.filter(isHere);
  byId("title").textContent = words.length ? (all.length ? "Found in the vault" : "Nothing found")
    : all.length ? `For ${tab!.site}` : page ? `No login for ${tab!.site}` : "Open a website, or search";
  byId("list").replaceChildren(...all.slice(0, MOST).map(row));
  if (all.length > MOST) {
    const more = document.createElement("li");
    more.className = "soft";
    more.textContent = `${all.length - MOST} more. Write another word.`;
    byId("list").append(more);
  }
  const minutes = Math.round((Date.now() - open.synced) / 60_000);
  const left = open.unreadable ? ` · ${open.unreadable} can't be read here` : "";
  byId("synced").textContent = `${open.logins.length} logins · ${minutes < 1 ? "synced now" : `synced ${minutes} min ago`}${left}`;
}

function row(login: Login): HTMLLIElement {
  const item = document.createElement("li");
  item.className = "login";
  const main = document.createElement("button");
  main.type = "button";
  main.className = "main-part";
  const [name, user] = [document.createElement("div"), document.createElement("div")];
  name.className = "name";
  name.textContent = login.name;
  user.className = "user";
  user.textContent = login.user || "Without a user name";
  main.append(name, user);
  const here = isHere(login);
  main.title = here ? "Fill" : "Open the website";
  main.addEventListener("click", () => {
    if (here) return void ask(login, () => fill(login));
    const address = opens(login.uris);
    if (address) void xgn.tabs.open(address);
    else say("This login has no address.");
  });
  item.append(main);
  const button = (label: string, title: string, act: () => Promise<void>) => {
    const small = document.createElement("button");
    small.type = "button";
    small.className = "plain";
    small.textContent = label;
    small.title = title;
    small.addEventListener("click", () => void run(act));
    item.append(small);
  };
  if (login.user) button("Name", "Copy the user name", () => copy(login.user, "The user name"));
  if (login.hasPassword && !login.hidden) button("Pass", "Copy the password", () => ask(login, async () => copy(await secretOf(login.id, "password"), "The password")));
  if (login.hasCode) button("Code", "Copy the code of the second step", () => ask(login, async () => copy(await codeOf(login), "The code")));
  return item;
}

async function run(act: () => Promise<void>): Promise<void> {
  say("");
  try {
    await act();
  } catch (error) {
    // The time without use ended while the panel was open.
    if (!(await vault())) return void start();
    say(text(error), true);
  }
}

/** Some logins want the master password each time. */
async function ask(login: Login, act: () => Promise<void>): Promise<void> {
  if (!login.asks) {
    again.hidden = true;
    return run(act);
  }
  waiting = act;
  byId("again-why").textContent = `“${login.name}” asks for the master password each time.`;
  again.hidden = false;
  byId("again-password").focus();
}

async function copy(what: string, name: string): Promise<void> {
  const seconds = await xgn.copySecret(what);
  say(seconds ? `${name} is copied, for ${seconds} seconds.` : `${name} is copied.`);
}

const codeOf = async (login: Login) => code(read(await secretOf(login.id, "code"), login.name), Date.now());

let plainOk = "";
async function fill(login: Login): Promise<void> {
  if (!page) return;
  if (page.protocol !== "https:" && plainOk !== login.id && !/^(localhost|127\.|\[::1\])/.test(page.host)) {
    plainOk = login.id;
    return say("This page has no secure connection: others in the network could read the password. Click again to fill it anyway.", true);
  }
  const to = { origin: page.origin };
  const fields = await xgn.tabs.send({ ask: "fields" }, to);
  // Only what the page has a field for leaves the vault.
  const done: string[] = await xgn.tabs.send({
    fill: {
      ...(fields.name && login.user && { name: login.user }),
      ...(fields.password && login.hasPassword && { password: await secretOf(login.id, "password") }),
      ...(fields.code && login.hasCode && { code: await codeOf(login) }),
    },
  }, to);
  if (done.length) return xgn.close();
  say("No field for a login was found in this page. If it is in a frame of another site, copy the parts.", true);
}

async function refresh(asked: boolean): Promise<void> {
  const button = byId<HTMLButtonElement>("sync");
  button.disabled = true;
  if (asked) say("Asking the server…");
  try {
    await sync();
    open = (await vault()) ?? open;
    list();
    if (asked) say("");
  } catch (error) {
    if (asked) say(text(error), true);
  }
  button.disabled = false;
}

byId("sign-in").addEventListener("click", () => void xgn.openOptions());
document.querySelectorAll(".account").forEach((button) => button.addEventListener("click", () => void xgn.openOptions()));
byId("lock").addEventListener("click", async () => {
  await lock();
  search.value = "";
  byId("list").replaceChildren();
  await start();
});
byId("sync").addEventListener("click", () => void refresh(true));
search.addEventListener("input", list);
search.addEventListener("keydown", (e) => {
  if (e.key === "Enter") byId("list").querySelector<HTMLElement>(".main-part")?.click();
});

byId("locked").addEventListener("submit", async (e) => {
  e.preventDefault();
  const field = byId<HTMLInputElement>("password"), button = byId<HTMLButtonElement>("unlock"), wrong = byId("wrong");
  if (!field.value || button.disabled) return;
  button.disabled = true;
  button.textContent = "Opening…";
  wrong.hidden = true;
  // Argon2 keeps this page busy for a moment: draw first.
  await new Promise((done) => setTimeout(done, 30));
  try {
    await unlock(field.value);
    field.value = "";
    await start();
  } catch (error) {
    wrong.textContent = text(error);
    wrong.hidden = false;
    field.select();
  }
  button.disabled = false;
  button.textContent = "Unlock";
});

again.addEventListener("submit", (e) => {
  e.preventDefault();
  const field = byId<HTMLInputElement>("again-password");
  const act = waiting;
  void run(async () => {
    await check(field.value);
    again.hidden = true;
    waiting = undefined;
    await act?.();
  }).finally(() => (field.value = ""));
});

void start();
