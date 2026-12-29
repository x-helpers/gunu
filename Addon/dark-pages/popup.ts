const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const on = byId<HTMLInputElement>("on");
const choice = byId<HTMLSelectElement>("choice");
const saved = await xgn.storage.get();
const sites: Record<string, string> = saved.sites ?? {};
let site = "";

async function apply(): Promise<void> {
  try {
    const page: { site: string; dark: boolean } = await xgn.tabs.send({ do: "apply" });
    site = page.site;
    byId("site").textContent = site;
    byId("here").hidden = false;
    byId("state").textContent = page.dark ? "" : on.checked && !sites[site] ? "This page is dark by itself, so it stays as it is." : "";
  } catch {
    byId("state").textContent = "Open a website first, or reload this one.";
  }
}

on.checked = saved.on !== false;
on.addEventListener("change", async () => {
  await xgn.storage.set("on", on.checked);
  await apply();
});
choice.addEventListener("change", async () => {
  if (choice.value) sites[site] = choice.value;
  else delete sites[site];
  await xgn.storage.set("sites", sites);
  await apply();
});
for (const id of ["brightness", "contrast"]) {
  const slider = byId<HTMLInputElement>(id);
  slider.value = String(saved[id] ?? 90);
  slider.addEventListener("change", async () => {
    await xgn.storage.set(id, Number(slider.value));
    await apply();
  });
}
await apply();
choice.value = sites[site] ?? "";
