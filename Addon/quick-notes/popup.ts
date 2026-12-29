interface Note { text: string; changed: number }

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const text = byId<HTMLTextAreaElement>("text");
const search = byId<HTMLInputElement>("search");
const remove = byId<HTMLButtonElement>("remove");
const state = byId("state");
let notes: Note[] = (await xgn.storage.get("notes")) ?? [];
let open: Note | null = null;

async function save(): Promise<void> {
  try {
    await xgn.storage.set("notes", notes.filter((n) => n.text.trim()));
    state.textContent = "";
  } catch (e) {
    state.textContent = `Not saved: ${(e as Error).message}`;
  }
}

const addressIn = (note: Note) => /https?:\/\/\S+/.exec(note.text)?.[0];

function show(): void {
  byId("editor").hidden = !open;
  byId("list").hidden = open !== null;
  byId("open").hidden = !open || !addressIn(open);
  remove.textContent = "Delete";
  if (open) return;
  const words = search.value.toLowerCase();
  const found = notes.filter((n) => n.text.toLowerCase().includes(words)).sort((a, b) => b.changed - a.changed);
  byId("list").replaceChildren(...found.map((note) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.className = "plain";
    button.dir = "auto";
    button.style.cssText = "width: 100%; text-align: start; color: inherit";
    const [first, ...rest] = note.text.trim().split("\n");
    const title = document.createElement("strong");
    title.textContent = first.slice(0, 120);
    const more = document.createElement("div");
    more.className = "soft";
    more.textContent = rest.join(" ").slice(0, 120);
    button.append(title, more);
    button.addEventListener("click", () => edit(note));
    item.append(button);
    return item;
  }));
  state.textContent = found.length ? "" : notes.length ? "Nothing found" : "No notes yet";
}

function edit(note: Note): void {
  open = note;
  text.value = note.text;
  state.textContent = "";
  show();
  text.focus();
}

function add(first: string): void {
  const note = { text: first, changed: Date.now() };
  notes.push(note);
  edit(note);
}

// The panel can close at any moment, so each change is saved right away.
text.addEventListener("input", () => {
  if (!open) return;
  open.text = text.value;
  open.changed = Date.now();
  byId("open").hidden = !addressIn(open);
  void save();
});
byId("done").addEventListener("click", () => {
  notes = notes.filter((n) => n.text.trim());
  open = null;
  show();
});
remove.addEventListener("click", async () => {
  if (remove.textContent === "Delete") {
    remove.textContent = "Delete it for good?";
    return;
  }
  notes = notes.filter((n) => n !== open);
  open = null;
  await save();
  show();
});
byId("open").addEventListener("click", () => {
  const url = open && addressIn(open);
  if (url) void xgn.tabs.open(url);
});
byId("new").addEventListener("click", () => add(""));
byId("page").addEventListener("click", async () => {
  const page = await xgn.tabs.current();
  if (!page) {
    state.textContent = "Open a website first.";
    return;
  }
  add(`${page.title}\n${page.url}\n`);
  await save();
});
search.addEventListener("input", () => {
  open = null;
  show();
});
show();
