import { account, lockAfter, setLockAfter, SignIn, signOut } from "./vault.ts";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const field = (id: string) => byId<HTMLInputElement>(id);
const server = byId<HTMLSelectElement>("server");
let now: SignIn | undefined;

function say(what: string, problem = false): void {
  const state = byId("state");
  state.textContent = what;
  state.className = problem ? "problem" : "soft";
  state.hidden = !what;
}

function show(id: "sign-in" | "second" | "signed-in"): void {
  for (const part of ["sign-in", "second", "signed-in"]) byId(part).hidden = part !== id;
}

async function start(): Promise<void> {
  const me = await account();
  show(me ? "signed-in" : "sign-in");
  if (!me) return field("email").focus();
  byId("who").textContent = `${me.email}, ${/^https/.test(me.server) ? new URL(me.server).host : `bitwarden.${me.server}`}`;
  byId<HTMLSelectElement>("lock-after").value = String(await lockAfter());
}

/** One request after the other, and every failure as a text. */
async function run(form: HTMLElement, act: () => Promise<void>): Promise<void> {
  const button = form.querySelector<HTMLButtonElement>("[type=submit]")!;
  if (button.disabled) return;
  button.disabled = true;
  say("One moment…");
  await new Promise((done) => setTimeout(done, 30));
  try {
    await act();
  } catch (error) {
    say((error as Error).message, true);
  }
  button.disabled = false;
}

async function done(): Promise<void> {
  now = undefined;
  await start();
  say("The vault is open. Its button is in the toolbar.");
}

byId("sign-in").addEventListener("submit", (e) => {
  e.preventDefault();
  void run(byId("sign-in"), async () => {
    let at = server.value;
    if (at === "own") {
      const url = URL.parse(field("address").value.trim());
      if (url?.protocol !== "https:") throw new Error("The address of the server starts with https://.");
      at = url.origin + url.pathname.replace(/\/+$/, "");
    }
    now = new SignIn(at, field("email").value);
    const second = await now.start(field("password").value);
    field("password").value = "";
    if (!second) return done();
    byId("second-why").textContent = second.kind === "device" ? "Bitwarden doesn't know this browser yet and sent a code to your email. Write it here."
      : second.provider === 0 ? "Write the code of your authenticator app."
      : second.provider === 1 ? "Bitwarden sent a code to your email. Write it here."
      : "Click here and touch your YubiKey.";
    show("second");
    say("");
    field("code").value = "";
    field("code").focus();
  });
});

byId("second").addEventListener("submit", (e) => {
  e.preventDefault();
  void run(byId("second"), async () => {
    if (!now || !field("code").value.trim()) return say("Write the code first.", true);
    await now.code(field("code").value);
    await done();
  });
});

byId("back").addEventListener("click", () => {
  now = undefined;
  say("");
  show("sign-in");
});
server.addEventListener("change", () => (byId("own").hidden = server.value !== "own"));
byId("lock-after").addEventListener("change", (e) => void setLockAfter(Number((e.target as HTMLSelectElement).value)));
byId("sign-out").addEventListener("click", async () => {
  await signOut();
  say("Signed out. Nothing of the vault is left in this browser.");
  await start();
});

void start();
