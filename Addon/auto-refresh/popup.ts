const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const number = byId<HTMLInputElement>("number");
const unit = byId<HTMLSelectElement>("unit");
const state = byId("state");
const pages: Record<string, number> = (await xgn.storage.get("pages")) ?? {};
let url = "";

function words(seconds: number): string {
  const [size, name] = seconds % 3600 === 0 ? [3600, "h"] : seconds % 60 === 0 ? [60, "min"] : [1, "s"];
  return `${seconds / size} ${name}`;
}

async function save(): Promise<void> {
  await xgn.storage.set("pages", pages);
  await show("again");
  await xgn.badge(pages[url] ? words(pages[url]).replace(" ", "").replace("min", "m").slice(0, 4) : "");
}

async function show(what: string): Promise<void> {
  try {
    const page: { url: string; left: number | null } = await xgn.tabs.send({ do: what });
    url = page.url;
    state.textContent = page.left === null ? "" : `Again in ${page.left} s`;
  } catch {
    // Right after a refresh the script of the page is not there yet.
    if (!url) {
      byId<HTMLButtonElement>("start").disabled = true;
      state.textContent = "Open a website first, or reload this one.";
    }
  }
  byId("start").textContent = pages[url] ? "Change" : "Start";
  byId("stop").hidden = !pages[url];
  const others = Object.entries(pages);
  byId("others").hidden = !others.length;
  if (what === "state" && byId("list").childElementCount === others.length) return;
  byId("list").replaceChildren(...others.map(([address, seconds]) => {
    const item = document.createElement("li");
    item.className = "row";
    item.style.margin = "0";
    const name = document.createElement("span");
    name.className = "grow";
    name.textContent = `${address.replace(/^https?:\/\//, "").slice(0, 60)}, ${words(seconds)}`;
    const remove = document.createElement("button");
    remove.className = "plain";
    remove.type = "button";
    remove.textContent = "✕";
    remove.title = "Stop";
    remove.addEventListener("click", () => {
      delete pages[address];
      void save();
    });
    item.append(name, remove);
    return item;
  }));
}

byId("form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!url) return;
  // Faster than this is an attack on the server and no use to a person.
  pages[url] = Math.max(5, Number(number.value) * Number(unit.value));
  void save();
});
byId("stop").addEventListener("click", () => {
  delete pages[url];
  void save();
});

await show("state");
const mine = pages[url];
if (mine) {
  unit.value = String([3600, 60, 1].find((size) => mine % size === 0));
  number.value = String(mine / Number(unit.value));
}
setInterval(() => void show("state"), 1000);
