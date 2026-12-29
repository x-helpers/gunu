import { AUTO_COLOR, apply, hostOf, isUsable, load, type Settings } from "./model.ts";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const settings: Settings = await load();

function say(text: string, bad = false): void {
  const note = $("note");
  note.textContent = text;
  note.hidden = !text;
  note.classList.toggle("bad", bad);
}

async function choose(current: string): Promise<void> {
  const before = settings.current;
  settings.current = current;
  try {
    const { restart } = await apply(settings);
    say(restart ? "Close the browser and open it again: then the proxy works." : "");
  } catch (error) {
    settings.current = before;
    say(String((error as Error).message), true);
  }
  show();
}

function row(id: string, name: string, color: string, hint = ""): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "row";
  button.title = hint;
  button.setAttribute("role", "radio");
  button.setAttribute("aria-checked", String(settings.current === id));
  const dot = document.createElement("span");
  dot.className = "dot";
  if (color) dot.style.setProperty("--c", color);
  const text = document.createElement("span");
  text.textContent = name;
  button.append(dot, text);
  button.addEventListener("click", () => void choose(id));
  return button;
}

function show(): void {
  const usable = settings.profiles.filter(isUsable);
  $("list").replaceChildren(
    row("direct", "Direct", "", "No proxy"),
    row("system", "System proxy", "", "What the settings of this computer say"),
    ...usable.map((p) => row(p.id, p.name, p.color, `${p.type} ${p.host}:${p.port}`)),
    ...(usable.length ? [row("auto", "Auto switch", AUTO_COLOR, "Your rules for each site decide")] : []),
  );
  if (!usable.length && $("note").hidden) say("Add a server in the options first.");
}

/** The rule for the site in front. It only counts with the automatic choice, so picking one turns that on. */
async function showSite(): Promise<void> {
  const tab = await xgn.tabs.current();
  const host = tab && hostOf(tab.url)?.replace(/^www\./, "");
  const usable = settings.profiles.filter(isUsable);
  if (!host || !usable.length) return;
  const pattern = `*.${host}`;
  const mine = settings.rules.find((rule) => rule.hosts.includes(pattern));
  $("host").textContent = host;
  const pick = $<HTMLSelectElement>("use");
  pick.append(new Option("(no rule)", ""), new Option("Direct", "direct"), ...usable.map((p) => new Option(p.name, p.id)));
  pick.value = mine?.use ?? "";
  $("site").hidden = false;
  pick.addEventListener("change", async () => {
    settings.rules = settings.rules
      .map((rule) => ({ ...rule, hosts: rule.hosts.filter((h) => h !== pattern) }))
      .filter((rule) => rule.hosts.length);
    if (pick.value) settings.rules.unshift({ hosts: [pattern], use: pick.value });
    await choose("auto");
    await xgn.tabs.reload();
  });
}

$("options").addEventListener("click", () => void xgn.openOptions());
show();
await showSite();
