interface Match {
  message: string;
  offset: number;
  length: number;
  replacements: { value: string }[];
}

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const text = byId<HTMLTextAreaElement>("text");
const check = byId<HTMLButtonElement>("check");
const state = byId("state");
const found = byId<HTMLUListElement>("found");

let matches: Match[] = [];
/** Whether `text` is still what stands in the page. */
let inPage = false;

byId("service").addEventListener("click", (e) => {
  e.preventDefault();
  void xgn.tabs.open("https://languagetool.org");
});

async function fix(match: Match, to: string): Promise<void> {
  const old = text.value.slice(match.offset, match.offset + match.length);
  if (inPage) inPage = await xgn.tabs.send({ do: "fix", fix: { at: match.offset, old, to } }).catch(() => false);
  text.value = text.value.slice(0, match.offset) + to + text.value.slice(match.offset + match.length);
  const end = match.offset + match.length;
  matches = matches.filter((m) => m !== match && (m.offset >= end || m.offset + m.length <= match.offset));
  for (const m of matches) if (m.offset >= end) m.offset += to.length - match.length;
  show(inPage ? "Changed in the page" : "Changed here. Copy it into the page.");
}

function show(note = ""): void {
  state.textContent = note || (matches.length ? `${matches.length} to look at` : "No mistakes found");
  found.replaceChildren(...matches.slice(0, 50).map((match) => {
    const item = document.createElement("li");
    const word = document.createElement("strong");
    word.textContent = text.value.slice(match.offset, match.offset + match.length).trim() || "␣";
    const why = document.createElement("div");
    why.className = "soft";
    why.textContent = match.message;
    const choices = document.createElement("div");
    choices.className = "row";
    choices.style.cssText = "flex-wrap: wrap; margin: 6px 0 0";
    for (const { value } of match.replacements.slice(0, 4)) {
      const choice = document.createElement("button");
      choice.className = "btn";
      choice.textContent = value || "Remove";
      choice.addEventListener("click", () => void fix(match, value));
      choices.append(choice);
    }
    item.append(word, why, choices);
    return item;
  }));
}

check.addEventListener("click", async () => {
  if (!text.value.trim()) return;
  check.disabled = true;
  state.textContent = "Checking…";
  try {
    const answer = await xgn.fetch("https://api.languagetool.org/v2/check", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ text: text.value, language: "auto" }).toString(),
    });
    if (answer.status === 429) throw new Error("Too many checks. Wait a minute.");
    if (!answer.ok) throw new Error(`LanguageTool says ${answer.status}`);
    matches = (await answer.json()).matches;
    show();
  } catch (e) {
    state.textContent = (e as Error).message;
  }
  check.disabled = false;
});

text.addEventListener("input", () => {
  inPage = false;
  matches = [];
  found.replaceChildren();
  state.textContent = "";
});

byId("copy").addEventListener("click", () => {
  text.select();
  document.execCommand("copy");
  state.textContent = "Copied";
});

try {
  const page: { text: string; writes: boolean } = await xgn.tabs.send({ do: "read" });
  text.value = page.text.slice(0, 18000);
  inPage = page.writes && page.text.length <= 18000;
} catch {
  // No website in front: the person can still write here.
}
text.focus();
