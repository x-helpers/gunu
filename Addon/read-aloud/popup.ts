const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const rate = byId<HTMLInputElement>("rate");
const voice = byId<HTMLSelectElement>("voice");
const state = byId("state");
const saved = await xgn.storage.get();
rate.value = String(saved.rate ?? 1);

function voices(): void {
  const all = speechSynthesis.getVoices();
  voice.replaceChildren(new Option("By the language of the page", ""), ...all.map((v) => new Option(`${v.name} (${v.lang})`, v.name)));
  voice.value = saved.voice ?? "";
  if (voice.selectedIndex < 0) voice.value = "";
  if (!all.length) state.textContent = "Your system has no voices for this browser yet.";
  else if (state.textContent?.startsWith("Your system")) state.textContent = "";
}

async function send(what: string): Promise<void> {
  const started = await xgn.tabs.send({ do: what, rate: Number(rate.value), voice: voice.value });
  if (what === "change") return;
  if (started) await xgn.close();
  else state.textContent = "There is no text to read.";
}

byId("page").addEventListener("click", () => void send("page"));
byId("selection").addEventListener("click", () => void send("selection"));
for (const [id, field] of [["rate", rate], ["voice", voice]] as const) {
  field.addEventListener("change", async () => {
    saved[id] = id === "rate" ? Number(field.value) : field.value;
    await xgn.storage.set(id, saved[id]);
    await send("change").catch(() => {});
  });
}

if (!("speechSynthesis" in window)) {
  for (const id of ["page", "selection", "rate", "voice"]) byId<HTMLButtonElement>(id).disabled = true;
  state.textContent = "The web engine of this system has no voices.";
} else try {
  speechSynthesis.addEventListener("voiceschanged", voices);
  voices();
  const page: { selected: boolean } = await xgn.tabs.send({ do: "state" });
  byId<HTMLButtonElement>("selection").disabled = !page.selected;
} catch {
  byId<HTMLButtonElement>("page").disabled = byId<HTMLButtonElement>("selection").disabled = true;
  state.textContent = "Open a website first, or reload this one.";
}
