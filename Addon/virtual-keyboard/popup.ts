const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const layout = byId<HTMLSelectElement>("layout");

for (const [id, name] of Object.entries({ fa: "فارسی", ar: "العربية", ru: "Русский", uk: "Українська", el: "Ελληνικά", he: "עברית" })) {
  layout.add(new Option(name, id));
}
layout.value = (await xgn.storage.get("layout")) ?? "fa";
layout.addEventListener("change", () => void xgn.storage.set("layout", layout.value));

try {
  const open: boolean = await xgn.tabs.send({ do: "state" });
  const button = byId("show");
  button.textContent = open ? "Hide" : "Show";
  button.addEventListener("click", async () => {
    await xgn.tabs.send({ do: open ? "hide" : "show", layout: layout.value });
    await xgn.close();
  });
} catch {
  byId<HTMLButtonElement>("show").disabled = true;
  byId("state").textContent = "Open a website first, or reload this one.";
}
