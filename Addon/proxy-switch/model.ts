// What the panel and the options page share: the profiles, and the choice that comes out of them.

export interface Profile {
  id: string;
  name: string;
  color: string;
  type: "http" | "socks5";
  host: string;
  port: number;
  user: string;
  password: string;
}

/** `use`: the id of a profile, or `direct`. */
export interface SiteRule {
  hosts: string[];
  use: string;
}

export interface Settings {
  profiles: Profile[];
  rules: SiteRule[];
  /** For the sites that no rule names, with the automatic choice. */
  otherwise: string;
  /** Hosts that never go through a server. */
  bypass: string[];
  /** `system`, `direct`, `auto`, or the id of a profile. */
  current: string;
}

export const COLORS = ["#1a73e8", "#d93025", "#188038", "#e37400", "#9334e6", "#007b83", "#c5221f", "#5f6368"];
export const AUTO_COLOR = "#9334e6";

export async function load(): Promise<Settings> {
  const saved = (await xgn.storage.get("settings")) as Partial<Settings> | undefined;
  const settings: Settings = { profiles: [], rules: [], otherwise: "direct", bypass: [], current: "system", ...saved };
  // The browser forgets the choice of an add-on that was turned off.
  const active = await xgn.proxy.get();
  if (active.mode === "system") settings.current = "system";
  return settings;
}

export const save = (settings: Settings): Promise<void> => xgn.storage.set("settings", settings);

export function isUsable(profile: Profile): boolean {
  return profile.host !== "" && profile.port > 0 && profile.port < 65536;
}

function choiceOf(settings: Settings): Xgn.ProxyChoice {
  const { current, bypass } = settings;
  if (current === "system" || current === "direct") return { mode: current };
  const usable = settings.profiles.filter(isUsable);
  const servers: Record<string, Xgn.ProxyServer> = {};
  for (const { id, type, host, port, user, password } of usable) servers[id] = { type, host, port, user, password };
  // A profile that was removed, or has no server yet, must not lead to a site without a word: see `apply`.
  const known = (use: string): boolean => use === "direct" || use in servers;
  const always = bypass.length ? [{ hosts: bypass, server: "direct" }] : [];
  if (current !== "auto") return { mode: "custom", servers, rules: always, otherwise: current };
  const rules = settings.rules.filter((rule) => rule.hosts.length && known(rule.use)).map(({ hosts, use }) => ({ hosts, server: use }));
  return { mode: "custom", servers, rules: [...always, ...rules], otherwise: known(settings.otherwise) ? settings.otherwise : "direct" };
}

/** `Work` stays, `Proxy 2` becomes `P2`. */
function short(name: string): string {
  const words = name.trim().split(/\s+/);
  const letters = [...(name.length > 4 && words.length > 1 ? words.map((word) => [...word][0]).join("") : name)];
  return letters.slice(0, 4).join("");
}

/** Tells the browser, and shows it on the button. */
export async function apply(settings: Settings): Promise<{ restart: boolean }> {
  const answer = await xgn.proxy.set(choiceOf(settings));
  await save(settings);
  const profile = settings.profiles.find((p) => p.id === settings.current);
  if (settings.current === "auto") await xgn.badge("auto", AUTO_COLOR);
  else await xgn.badge(profile ? short(profile.name) : "", profile?.color);
  return answer;
}

/** `https://www.Example.com/x`, `*.example.com` and `example.com` all become a host that a rule can use. */
export function hostOf(text: string): string | null {
  const name = text.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[/?#].*$/, "").replace(/:\d+$/, "");
  return /^(\*|(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*)$/.test(name) ? name : null;
}
