import { COLORS, apply, hostOf, load, type Profile, type Settings, type SiteRule } from "./model.ts";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const settings: Settings = await load();

function say(text: string, bad = false): void {
  $("said").textContent = text;
  $("said").classList.toggle("bad", bad);
}

function field(value: string, label: string, cls: string, change: (value: string) => void, type = "text"): HTMLInputElement {
  const input = document.createElement("input");
  input.type = type;
  input.value = value;
  input.className = cls;
  input.placeholder = label;
  input.spellcheck = false;
  input.setAttribute("aria-label", label);
  input.addEventListener("input", () => {
    input.classList.remove("bad");
    change(input.value);
    say("");
  });
  return input;
}

function choice(options: [string, string][], value: string, label: string, change: (value: string) => void): HTMLSelectElement {
  const select = document.createElement("select");
  select.setAttribute("aria-label", label);
  select.append(...options.map(([id, name]) => new Option(name, id)));
  select.value = value;
  select.addEventListener("change", () => {
    change(select.value);
    say("");
  });
  return select;
}

function remove(run: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn quiet";
  button.textContent = "Remove";
  button.addEventListener("click", () => {
    run();
    show();
    say("");
  });
  return button;
}

function line(...parts: HTMLElement[]): HTMLElement {
  const box = document.createElement("div");
  box.className = "line";
  box.append(...parts);
  return box;
}

function empty(text: string): HTMLElement {
  const words = document.createElement("span");
  words.className = "note";
  words.textContent = text;
  return line(words);
}

const uses = (): [string, string][] => [["direct", "Direct"], ...settings.profiles.map((p): [string, string] => [p.id, p.name || p.host || "(no name)"])];

function profileLine(profile: Profile): HTMLElement {
  return line(
    field(profile.color, "Colour", "", (v) => (profile.color = v), "color"),
    field(profile.name, "Name", "wide", (v) => {
      profile.name = v;
      showRules();
    }),
    choice([["http", "HTTP"], ["socks5", "SOCKS5"]], profile.type, "Kind of server", (v) => (profile.type = v as Profile["type"])),
    field(profile.host, "Server", "wide", (v) => (profile.host = v.trim())),
    field(profile.port ? String(profile.port) : "", "Port", "port", (v) => (profile.port = Number(v) || 0)),
    field(profile.user, "User name", "login", (v) => (profile.user = v)),
    field(profile.password, "Password", "login", (v) => (profile.password = v), "password"),
    remove(() => {
      settings.profiles = settings.profiles.filter((p) => p !== profile);
      settings.rules = settings.rules.filter((rule) => rule.use !== profile.id);
      if (settings.otherwise === profile.id) settings.otherwise = "direct";
      if (settings.current === profile.id) settings.current = "direct";
    }),
  );
}

/** What is typed stays as it is until it is saved. */
const typed = new WeakMap<SiteRule, string>();

function showRules(): void {
  const last = document.createElement("span");
  last.className = "wide";
  last.textContent = "All other sites";
  $("rules").replaceChildren(
    ...settings.rules.map((rule) =>
      line(
        field(typed.get(rule) ?? rule.hosts.join(" "), "*.example.com", "wide hosts", (v) => typed.set(rule, v)),
        choice(uses(), rule.use, "Server for these sites", (v) => (rule.use = v)),
        remove(() => (settings.rules = settings.rules.filter((r) => r !== rule))),
      ),
    ),
    line(last, choice(uses(), settings.otherwise, "Server for all other sites", (v) => (settings.otherwise = v))),
  );
}

function show(): void {
  const profiles = settings.profiles.map(profileLine);
  $("profiles").replaceChildren(...(profiles.length ? profiles : [empty("No server yet.")]));
  showRules();
}

/** The hosts of a field, or `null` with the field marked when one is not valid. */
function hosts(input: HTMLInputElement): string[] | null {
  const all = input.value.split(/[\s,;]+/).filter(Boolean).map(hostOf);
  const valid = all.every((host) => host !== null);
  input.classList.toggle("bad", !valid);
  return valid ? (all as string[]) : null;
}

async function store(): Promise<void> {
  for (const [at, profile] of settings.profiles.entries()) {
    const [, name, server, port] = $("profiles").children[at].querySelectorAll("input");
    name.classList.toggle("bad", !profile.name.trim());
    server.classList.toggle("bad", !/^[\w.:-]+$/.test(profile.host));
    port.classList.toggle("bad", !(Number.isInteger(profile.port) && profile.port > 0 && profile.port < 65536));
  }
  const lines = [...document.querySelectorAll<HTMLInputElement>("#rules .hosts")].map(hosts);
  const bypass = hosts($<HTMLInputElement>("bypass"));
  const wrong = document.querySelector<HTMLInputElement>("input.bad");
  if (wrong) {
    wrong.focus();
    return say("Something in the marked fields is missing or not valid.", true);
  }
  settings.rules.forEach((rule, at) => (rule.hosts = lines[at] ?? []));
  settings.rules = settings.rules.filter((rule) => rule.hosts.length);
  settings.bypass = bypass ?? [];
  try {
    const { restart } = await apply(settings);
    show();
    say(restart ? "Saved. Close the browser and open it again: then the proxy works." : "Saved");
  } catch (error) {
    say(String((error as Error).message), true);
  }
}

$("add-profile").addEventListener("click", () => {
  const color = COLORS[settings.profiles.length % COLORS.length];
  const id = `p${Date.now().toString(36)}`;
  settings.profiles.push({ id, name: `Proxy ${settings.profiles.length + 1}`, color, type: "http", host: "", port: 0, user: "", password: "" });
  show();
  $("profiles").lastElementChild?.querySelectorAll("input")[2].focus();
});
$("add-rule").addEventListener("click", () => {
  settings.rules.push({ hosts: [], use: settings.profiles[0]?.id ?? "direct" });
  showRules();
  document.querySelectorAll<HTMLInputElement>("#rules .hosts")[settings.rules.length - 1].focus();
});
$("save").addEventListener("click", () => void store());
$<HTMLInputElement>("bypass").value = settings.bypass.join(" ");
$("bypass").addEventListener("input", () => say(""));
show();
