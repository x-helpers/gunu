const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const KINDS = {
  sponsor: "Sponsors", selfpromo: "Own advertising", interaction: "“Like and subscribe”", intro: "Intros", outro: "End cards", preview: "Previews and recaps", music_offtopic: "Parts without music in music videos",
};
const state = byId("state");
const kinds = new Set<string>((await xgn.storage.get("kinds")) ?? ["sponsor"]);

async function show(what: string): Promise<void> {
  try {
    const page: { watching: boolean; segments: number } = await xgn.tabs.send({ do: what });
    state.textContent = !page.watching ? "" : page.segments ? `${page.segments} marked in this video` : "Nothing marked in this video";
  } catch {
    state.textContent = "Open a video on YouTube to use it.";
  }
}

for (const [kind, name] of Object.entries(KINDS)) {
  const label = document.createElement("label");
  label.className = "check";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = kinds.has(kind);
  box.addEventListener("change", async () => {
    if (box.checked) kinds.add(kind);
    else kinds.delete(kind);
    await xgn.storage.set("kinds", [...kinds]);
    await show("again");
  });
  label.append(box, name);
  byId("kinds").append(label);
}
byId("source").addEventListener("click", (e) => {
  e.preventDefault();
  void xgn.tabs.open("https://sponsor.ajay.app");
});
await show("state");
