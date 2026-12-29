export interface Source {
  title: string;
  authors: string[];
  date: string;
  site: string;
  journal: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  url: string;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

interface Day { year: string; month: number; day: number }

/** Sites write dates in many ways. The day is taken as it is written, and never moved to another time zone. */
function dayOf(date: string): Day | null {
  const written = /^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?/.exec(date.trim());
  if (written) return { year: written[1], month: Number(written[2] ?? 0), day: Number(written[3] ?? 0) };
  const read = new Date(date);
  return date && !isNaN(read.getTime()) ? { year: String(read.getFullYear()), month: read.getMonth() + 1, day: read.getDate() } : null;
}

/** "Jane van Dyke" and "van Dyke, Jane" are both `["van Dyke", "Jane"]`. A name in one word is a last name. */
function parts(name: string): [string, string] {
  const comma = name.indexOf(",");
  if (comma > 0) return [name.slice(0, comma).trim(), name.slice(comma + 1).trim()];
  const words = name.trim().split(/\s+/);
  let last = words.length - 1;
  while (last > 1 && /^(van|von|de|der|den|del|della|di|da|la|le|bin|al)$/i.test(words[last - 1])) last--;
  return [words.slice(last).join(" "), words.slice(0, last).join(" ")];
}

const initials = (first: string) => first.split(/[\s.]+/).filter(Boolean).map((w) => `${w[0].toUpperCase()}.`).join(" ");
const ended = (text: string) => (/[.?!…]$/.test(text) ? text : `${text}.`);
const link = (s: Source) => (s.doi ? `https://doi.org/${s.doi}` : s.url);

function apa(s: Source): string {
  const names = s.authors.map(parts).map(([last, first]) => (first ? `${last}, ${initials(first)}` : last));
  const shown = names.length > 20 ? [...names.slice(0, 19), `… ${names.at(-1)}`] : names;
  const who = shown.length > 1 ? `${shown.slice(0, -1).join(", ")}${names.length > 20 ? ", " : ", & "}${shown.at(-1)}` : shown[0];
  const d = dayOf(s.date);
  let when = "n.d.";
  if (d) when = d.year + (!s.journal && d.month ? `, ${MONTHS[d.month - 1]}${d.day ? ` ${d.day}` : ""}` : "");
  const where = s.journal
    ? [s.journal, s.volume + (s.issue ? `(${s.issue})` : ""), s.pages].filter(Boolean).join(", ")
    : s.site;
  // Without an author the title comes first.
  return who ? `${ended(who)} (${when}). ${ended(s.title)} ${ended(where)} ${link(s)}` : `${ended(s.title)} (${when}). ${ended(where)} ${link(s)}`;
}

function several(s: Source, others: string): string {
  if (!s.authors.length) return "";
  const [last, first] = parts(s.authors[0]);
  const lead = first ? `${last}, ${first}` : last;
  if (s.authors.length === 1) return ended(lead);
  if (s.authors.length > 2) return others === "mla" ? `${lead}, et al.` : ended(`${lead}, ${s.authors.slice(1, -1).map(plainName).join(", ")}, and ${plainName(s.authors.at(-1)!)}`);
  return ended(`${lead}, and ${plainName(s.authors[1])}`);
}

function plainName(name: string): string {
  const [last, first] = parts(name);
  return first ? `${first} ${last}` : last;
}

function mla(s: Source): string {
  const d = dayOf(s.date);
  const month = d?.month ? (MONTHS[d.month - 1].length > 4 ? `${d.month === 9 ? "Sept" : MONTHS[d.month - 1].slice(0, 3)}.` : MONTHS[d.month - 1]) : "";
  const when = d ? [d.day || "", month, d.year].filter(Boolean).join(" ") : "";
  const where = [s.site, s.volume && `vol. ${s.volume}`, s.issue && `no. ${s.issue}`, when, s.pages && `pp. ${s.pages}`, link(s).replace(/^https?:\/\/(?!doi)/, "")];
  return `${several(s, "mla")} “${ended(s.title)}” ${ended(where.filter(Boolean).join(", "))}`.trim();
}

function chicago(s: Source): string {
  const d = dayOf(s.date);
  const when = d ? (d.month ? `${MONTHS[d.month - 1]}${d.day ? ` ${d.day}` : ""}, ${d.year}` : d.year) : "";
  const where = s.journal
    ? `${[s.journal, s.volume].filter(Boolean).join(" ")}${s.issue ? `, no. ${s.issue}` : ""}${d ? ` (${d.year})` : ""}${s.pages ? `: ${s.pages}` : ""}`
    : [s.site, when].filter(Boolean).join(", ");
  return `${several(s, "chicago")} “${ended(s.title)}” ${ended(where)} ${ended(link(s))}`.trim();
}

function bibtex(s: Source): string {
  const d = dayOf(s.date);
  const safe = (text: string) => text.replace(/[\\{}]/g, "").replace(/([&%$#_])/g, "\\$1");
  const name = s.authors.length ? parts(s.authors[0])[0] : s.site;
  const key = `${name.normalize("NFD").replace(/[^a-z0-9]/gi, "").toLowerCase() || "source"}${d?.year ?? ""}`;
  const rows: [string, string][] = [
    ["title", `{${safe(s.title)}}`],
    ["author", s.authors.map((a) => { const [last, first] = parts(a); return safe(first ? `${last}, ${first}` : `{${last}}`); }).join(" and ")],
    [s.journal ? "journal" : "howpublished", safe(s.journal || s.site)],
    ["year", d?.year ?? ""], ["month", d?.month ? String(d.month) : ""],
    ["volume", s.volume], ["number", s.issue], ["pages", s.pages.replace("-", "--")], ["doi", s.doi], ["url", s.url],
  ];
  return `@${s.journal ? "article" : "misc"}{${key},\n${rows.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(",\n")}\n}`;
}

function ris(s: Source): string {
  const d = dayOf(s.date);
  const two = (n: number) => (n ? String(n).padStart(2, "0") : "");
  const [first, last] = s.pages.split("-");
  const rows: [string, string][] = [
    ["TY", s.journal ? "JOUR" : "ELEC"], ["TI", s.title],
    ...s.authors.map((a): [string, string] => ["AU", parts(a).filter(Boolean).join(", ")]),
    [s.journal ? "JO" : "PB", s.journal || s.site], ["PY", d?.year ?? ""],
    ["DA", d?.month ? `${d.year}/${two(d.month)}/${two(d.day)}` : ""],
    ["VL", s.volume], ["IS", s.issue], ["SP", first ?? ""], ["EP", last ?? ""], ["DO", s.doi], ["UR", s.url],
  ];
  return [...rows.filter(([, v]) => v).map(([k, v]) => `${k}  - ${v}`), "ER  - "].join("\n");
}

export const STYLES: Record<string, (s: Source) => string> = { apa, mla, chicago, bibtex, ris };
