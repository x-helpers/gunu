import { type Source, STYLES } from "./styles.ts";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const style = byId<HTMLSelectElement>("style");
const text = byId<HTMLTextAreaElement>("text");
const state = byId("state");
const kept: Source[] = (await xgn.storage.get("kept")) ?? [];
let page: Source | null = null;

function copy(what: string): void {
  const field = document.createElement("textarea");
  field.value = what;
  document.body.append(field);
  field.select();
  document.execCommand("copy");
  field.remove();
  state.textContent = "Copied";
}

function show(): void {
  const write = STYLES[style.value];
  text.value = page ? write(page) : "";
  byId<HTMLButtonElement>("copy").disabled = byId<HTMLButtonElement>("save").disabled = !page;
  byId("kept").hidden = !kept.length;
  byId("list").replaceChildren(...kept.map((source) => {
    const item = document.createElement("li");
    item.className = "row";
    item.style.margin = "0";
    const title = document.createElement("span");
    title.className = "grow";
    title.textContent = source.title;
    const remove = document.createElement("button");
    remove.className = "plain";
    remove.textContent = "✕";
    remove.title = "Take it from the list";
    remove.addEventListener("click", async () => {
      kept.splice(kept.indexOf(source), 1);
      await xgn.storage.set("kept", kept);
      show();
    });
    item.append(title, remove);
    return item;
  }));
}

style.value = (await xgn.storage.get("style")) ?? "apa";
style.addEventListener("change", () => {
  show();
  void xgn.storage.set("style", style.value);
});
byId("copy").addEventListener("click", () => copy(text.value));
byId("all").addEventListener("click", () => copy(kept.map(STYLES[style.value]).join("\n\n")));
byId("save").addEventListener("click", async () => {
  if (!page || kept.some((s) => s.url === page!.url)) {
    state.textContent = "It is in the list";
    return;
  }
  kept.push(page);
  try {
    await xgn.storage.set("kept", kept);
  } catch (e) {
    kept.pop();
    state.textContent = (e as Error).message;
  }
  show();
});

try {
  page = await xgn.tabs.send({ do: "read" });
  if (!page?.authors.length) state.textContent = "The page doesn’t say who wrote it.";
} catch {
  state.textContent = "Open a website first, or reload this one.";
}
show();
