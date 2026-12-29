const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const slider = byId<HTMLInputElement>("slider");
const saved = await xgn.storage.get();

function show(speed: number): void {
  byId("speed").textContent = `${Math.round(speed * 100) / 100}×`;
  slider.value = String(speed);
}

async function set(speed: number): Promise<void> {
  show(speed);
  if (byId<HTMLInputElement>("keep").checked) await xgn.storage.set("speed", speed);
  await xgn.tabs.send({ do: "set", speed }).catch(() => {});
  await xgn.badge(speed === 1 ? "" : String(speed));
}

slider.addEventListener("input", () => void set(Number(slider.value)));
byId("usual").append(...[0.5, 1, 1.25, 1.5, 2].map((speed) => {
  const button = document.createElement("button");
  button.className = "btn grow";
  button.style.padding = "0";
  button.textContent = `${speed}×`;
  button.addEventListener("click", () => void set(speed));
  return button;
}));

for (const id of ["keep", "keys"]) {
  const box = byId<HTMLInputElement>(id);
  box.checked = saved[id] ?? id === "keys";
  box.addEventListener("change", async () => {
    await xgn.storage.set(id, box.checked);
    if (id === "keep") await xgn.storage.set("speed", Number(slider.value));
    await xgn.tabs.send({ do: "settings" }).catch(() => {});
  });
}

show(1);
try {
  const page: { speed: number; videos: number } = await xgn.tabs.send({ do: "get" });
  show(page.speed);
  if (!page.videos) byId("state").textContent = "There is no video in this page. Videos in a frame of another site can’t be reached.";
} catch {
  byId("state").textContent = "Open a website first, or reload this one.";
}
