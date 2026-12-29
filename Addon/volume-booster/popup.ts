const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const slider = byId<HTMLInputElement>("slider");
const state = byId("state");
const usual = state.textContent;

interface Answer { level: number; media: number; problem: string }

function show(answer: Answer): void {
  byId("level").textContent = `${answer.level} %`;
  slider.value = String(answer.level);
  state.textContent = answer.media ? answer.problem || usual : "Nothing here makes sound yet. The volume counts for what starts later.";
}

async function set(level: number): Promise<void> {
  byId("level").textContent = `${level} %`;
  show(await xgn.tabs.send({ do: "set", level }));
  await xgn.badge(level === 100 ? "" : String(level));
}

slider.addEventListener("input", () => void set(Number(slider.value)));
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-level]")) {
  button.addEventListener("click", () => void set(Number(button.dataset.level)));
}

try {
  show(await xgn.tabs.send({ do: "get" }));
} catch {
  slider.disabled = true;
  document.querySelectorAll<HTMLButtonElement>("[data-level]").forEach((b) => (b.disabled = true));
  state.textContent = "Open a website first, or reload this one.";
}
