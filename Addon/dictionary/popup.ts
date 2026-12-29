interface Meaning { partOfSpeech: string; definitions: { definition: string; example?: string }[]; synonyms?: string[] }
interface Entry { word: string; phonetic?: string; phonetics?: { text?: string }[]; meanings: Meaning[] }

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const word = byId<HTMLInputElement>("word");
const state = byId("state");
const entry = byId("entry");

function add<K extends keyof HTMLElementTagNameMap>(to: HTMLElement, tag: K, text = "", kind = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = kind;
  to.append(element);
  return element;
}

function show(entries: Entry[]): void {
  const [first] = entries;
  const head = add(entry, "div", "", "row");
  add(head, "strong", first.word, "big");
  const said = first.phonetic ?? first.phonetics?.find((p) => p.text)?.text;
  if (said) add(head, "span", said, "soft");
  if ("speechSynthesis" in window) {
    const say = add(head, "button", "🔊", "plain");
    say.title = "Say it";
    say.addEventListener("click", () => {
      const speech = new SpeechSynthesisUtterance(first.word);
      speech.lang = "en";
      speechSynthesis.speak(speech);
    });
  }
  for (const meaning of entries.flatMap((e) => e.meanings).slice(0, 6)) {
    add(entry, "div", meaning.partOfSpeech, "soft");
    const list = add(entry, "ol");
    list.style.cssText = "margin: 4px 0 12px; padding-inline-start: 20px";
    for (const { definition, example } of meaning.definitions.slice(0, 4)) {
      const item = add(list, "li", definition);
      if (example) add(item, "div", `“${example}”`, "soft");
    }
    if (meaning.synonyms?.length) add(entry, "p", `Similar: ${meaning.synonyms.slice(0, 6).join(", ")}`, "soft");
  }
}

async function look(): Promise<void> {
  const text = word.value.trim();
  if (!text) return;
  entry.replaceChildren();
  state.textContent = "Looking…";
  try {
    const answer = await xgn.fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(text.toLowerCase())}`);
    if (answer.status === 404) {
      state.textContent = `“${text}” is not in the dictionary.`;
      return;
    }
    if (!answer.ok) throw new Error(`The dictionary says ${answer.status}`);
    show(await answer.json());
    state.textContent = "";
  } catch (e) {
    state.textContent = (e as Error).message;
  }
}

byId("form").addEventListener("submit", (e) => {
  e.preventDefault();
  void look();
});
byId("source").addEventListener("click", (e) => {
  e.preventDefault();
  void xgn.tabs.open("https://dictionaryapi.dev");
});

const selected: string = await xgn.tabs.send({ do: "selection" }).catch(() => "");
word.focus();
// Only one or two words are looked up by themselves. A longer selection was not meant for this.
if (/^[\p{L}'’-]+( [\p{L}'’-]+)?$/u.test(selected)) {
  word.value = selected;
  await look();
}
