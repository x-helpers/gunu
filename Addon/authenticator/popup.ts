import { type Account, code, read } from "./totp.ts";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const list = byId<HTMLUListElement>("accounts");
const form = byId<HTMLFormElement>("form");
const problem = byId("problem");
const accounts: Account[] = (await xgn.storage.get("accounts")) ?? [];
let rows: { account: Account; code: HTMLElement; left: HTMLElement; shown: number }[] = [];

function copy(text: string): void {
  const field = document.createElement("textarea");
  field.value = text;
  document.body.append(field);
  field.select();
  document.execCommand("copy");
  field.remove();
}

function row(account: Account): HTMLLIElement {
  const item = document.createElement("li");
  item.className = "row";
  item.style.margin = "0";
  const take = document.createElement("button");
  take.className = "plain grow";
  take.style.textAlign = "start";
  take.title = "Copy the code";
  const name = document.createElement("div");
  name.textContent = account.name;
  const digits = document.createElement("div");
  digits.className = "big";
  digits.style.color = "var(--accent)";
  take.append(name, digits);
  const left = document.createElement("span");
  left.className = "soft";
  take.addEventListener("click", () => {
    copy(digits.textContent!.replace(" ", ""));
    name.textContent = "Copied";
    setTimeout(() => (name.textContent = account.name), 1200);
  });
  const remove = document.createElement("button");
  remove.className = "plain";
  remove.textContent = "✕";
  remove.title = `Remove ${account.name}`;
  remove.addEventListener("click", async () => {
    // Without the key there is no way back into some accounts, so once is not enough.
    if (remove.textContent === "✕") {
      remove.textContent = "Remove?";
      return;
    }
    accounts.splice(accounts.indexOf(account), 1);
    await xgn.storage.set("accounts", accounts);
    show();
  });
  item.append(take, left, remove);
  rows.push({ account, code: digits, left, shown: -1 });
  return item;
}

function show(): void {
  rows = [];
  list.replaceChildren(...accounts.map(row));
  byId("empty").hidden = accounts.length > 0;
  void tick();
}

async function tick(): Promise<void> {
  const now = Date.now();
  for (const one of rows) {
    const { period } = one.account;
    const step = Math.floor(now / 1000 / period);
    one.left.textContent = `${period - (Math.floor(now / 1000) % period)} s`;
    if (step === one.shown) continue;
    one.shown = step;
    const digits = await code(one.account, now);
    const half = Math.ceil(digits.length / 2);
    one.code.textContent = `${digits.slice(0, half)} ${digits.slice(half)}`;
  }
}

function openForm(open: boolean): void {
  form.hidden = !open;
  byId("add").hidden = open;
  form.reset();
  if (open) byId("name").focus();
}

byId("add").addEventListener("click", () => openForm(true));
byId("cancel").addEventListener("click", () => openForm(false));
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    accounts.push(read(byId<HTMLInputElement>("key").value, byId<HTMLInputElement>("name").value));
  } catch (error) {
    problem.textContent = (error as Error).message;
    return;
  }
  await xgn.storage.set("accounts", accounts);
  openForm(false);
  show();
});

show();
setInterval(tick, 1000);
