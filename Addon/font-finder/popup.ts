const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

byId("find").addEventListener("click", async () => {
  await xgn.tabs.send({ do: "find" });
  await xgn.close();
});

try {
  const fonts: { font: string; count: number }[] = await xgn.tabs.send({ do: "used" });
  const all = fonts.reduce((sum, f) => sum + f.count, 0);
  byId("state").textContent = fonts.length ? "Fonts in this page:" : "There is no text in this page.";
  byId("fonts").append(...fonts.map(({ font, count }) => {
    const item = document.createElement("li");
    item.className = "row";
    item.style.margin = "0";
    const name = document.createElement("span");
    name.className = "grow";
    name.textContent = font;
    const part = document.createElement("span");
    part.className = "soft";
    part.textContent = `${Math.max(1, Math.round((count / all) * 100))} %`;
    item.append(name, part);
    return item;
  }));
} catch {
  byId<HTMLButtonElement>("find").disabled = true;
  byId("state").textContent = "Open a website first, or reload this one.";
}
