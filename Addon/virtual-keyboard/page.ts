// A keyboard at the bottom of the page. The panel opens it; before that nothing listens to the keys.

interface Layout { name: string; dir: "ltr" | "rtl"; plain: string[]; shift?: string[] }

// The keys of each row by their place, whatever stands on them.
const CODES = [
  "Backquote Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal",
  "KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Backslash",
  "KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote",
  "KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash",
].map((row) => row.split(" "));

const ZWNJ = "\u200c";
/** Waits for a vowel and goes on top of it. */
const TONOS = "΄";

// One text for each row, its keys apart from each other by a space.
const LAYOUTS: Record<string, Layout> = {
  fa: {
    name: "فارسی", dir: "rtl",
    plain: [`${ZWNJ} ۱ ۲ ۳ ۴ ۵ ۶ ۷ ۸ ۹ ۰ - =`, "ض ص ث ق ف غ ع ه خ ح ج چ \\", "ش س ی ب ل ا ت ن م ک گ", "ظ ط ز ر ذ د پ و . /"],
    shift: ["÷ ! ٬ ٫ ﷼ ٪ × ، * ) ( ـ +", "\u0652 \u064c \u064d \u064b \u064f \u0650 \u064e \u0651 ] [ } { |", "ؤ ئ ي إ أ آ ة » « : ؛", `ك \u0653 ژ \u0670 ${ZWNJ} \u0654 ء > < ؟`],
  },
  ar: {
    name: "العربية", dir: "rtl",
    plain: ["ذ ١ ٢ ٣ ٤ ٥ ٦ ٧ ٨ ٩ ٠ - =", "ض ص ث ق ف غ ع ه خ ح ج د \\", "ش س ي ب ل ا ت ن م ك ط", "ئ ء ؤ ر لا ى ة و ز ظ"],
    shift: ["\u0651 ! @ # $ % ^ & * ) ( _ +", "\u064e \u064b \u064f \u064c لإ إ ‘ ÷ × ؛ < > |", '\u0650 \u064d ] [ لأ أ ـ ، / : "', "~ \u0652 } { لآ آ ’ , . ؟"],
  },
  ru: {
    name: "Русский", dir: "ltr",
    plain: ["ё 1 2 3 4 5 6 7 8 9 0 - =", "й ц у к е н г ш щ з х ъ \\", "ф ы в а п р о л д ж э", "я ч с м и т ь б ю ."],
    shift: ['Ё ! " № ; % : ? * ( ) _ +', "Й Ц У К Е Н Г Ш Щ З Х Ъ /", "Ф Ы В А П Р О Л Д Ж Э", "Я Ч С М И Т Ь Б Ю ,"],
  },
  uk: {
    name: "Українська", dir: "ltr",
    plain: ["' 1 2 3 4 5 6 7 8 9 0 - =", "й ц у к е н г ш щ з х ї ґ", "ф і в а п р о л д ж є", "я ч с м и т ь б ю ."],
    shift: ['₴ ! " № ; % : ? * ( ) _ +', "Й Ц У К Е Н Г Ш Щ З Х Ї Ґ", "Ф І В А П Р О Л Д Ж Є", "Я Ч С М И Т Ь Б Ю ,"],
  },
  el: {
    name: "Ελληνικά", dir: "ltr",
    plain: ["` 1 2 3 4 5 6 7 8 9 0 - =", "; ς ε ρ τ υ θ ι ο π [ ] \\", `α σ δ φ γ η ξ κ λ ${TONOS} '`, "ζ χ ψ ω β ν μ , . /"],
    shift: ["~ ! @ # $ % ^ & * ( ) _ +", ": Σ Ε Ρ Τ Υ Θ Ι Ο Π { } |", 'Α Σ Δ Φ Γ Η Ξ Κ Λ ¨ "', "Ζ Χ Ψ Ω Β Ν Μ < > ?"],
  },
  he: {
    name: "עברית", dir: "rtl",
    plain: ["; 1 2 3 4 5 6 7 8 9 0 - =", "/ ' ק ר א ט ו ן ם פ ] [ \\", "ש ד ג כ ע י ח ל ך ף ,", "ז ס ב ה נ מ צ ת ץ ."],
    shift: ["~ ! @ # $ % ^ & * ) ( _ +", "/ ' ק ר א ט ו ן ם פ } { |", 'ש ד ג כ ע י ח ל ך : "', "ז ס ב ה נ מ צ > < ?"],
  },
};

let layout = LAYOUTS.fa;
let shifted = false;
let waiting = "";

const host = document.createElement("div");
host.dataset.xgn = "";
const inside = host.attachShadow({ mode: "closed" });
const sheet = new CSSStyleSheet();
sheet.replaceSync(`
:host { all: initial !important; filter: var(--xgn-filter) !important; position: fixed !important; inset: auto 0 12px !important; z-index: 2147483647 !important; pointer-events: none !important; }
.board { pointer-events: auto; box-sizing: border-box; width: min(760px, calc(100vw - 16px)); margin: auto; padding: 8px; border: 1px solid #3c4043; border-radius: 12px;
  background: #202124; color: #e8eaed; font: 18px/1 system-ui, sans-serif; user-select: none; }
.row { display: flex; gap: 4px; margin-top: 4px; }
button { flex: 1; min-width: 0; height: 40px; padding: 0; border: 0; border-radius: 6px; background: #3c4043; color: inherit; font: inherit; cursor: pointer; }
button:hover { background: #5f6368; }
button.wide { flex: 2; font-size: 13px; }
button.small { font-size: 10px; }
button.space { flex: 8; font-size: 13px; }
button.on { background: #8ab4f8; color: #202124; }`);
inside.adoptedStyleSheets = [sheet];

function field(): HTMLElement | null {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  if (at instanceof HTMLTextAreaElement) return at;
  if (at instanceof HTMLInputElement) return /^(text|search|url|email|tel|password)$/.test(at.type) ? at : null;
  return at instanceof HTMLElement && at.isContentEditable ? at : null;
}

function write(text: string): void {
  if (text === TONOS || text === "¨") {
    waiting = text;
    return;
  }
  if (waiting) {
    const joined = (text + (waiting === TONOS ? "\u0301" : "\u0308")).normalize("NFC");
    text = joined.length === 1 ? joined : waiting + text;
    waiting = "";
  }
  if (field()) document.execCommand("insertText", false, text);
}

const rows = () => ((shifted && layout.shift) || layout.plain).map((row) => row.split(" "));
const nameOf = (key: string) => (key === ZWNJ ? "نیم‌فاصله" : /\p{M}/u.test(key) ? `◌${key}` : key);

function button(text: string, press: () => void, kind = "", title = ""): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.tabIndex = -1;
  b.className = kind;
  b.textContent = text;
  b.title = title;
  b.addEventListener("click", press);
  return b;
}

function draw(): void {
  const board = document.createElement("div");
  board.className = "board";
  // The text keeps the cursor.
  board.addEventListener("mousedown", (e) => e.preventDefault());
  for (const keys of rows()) {
    const row = document.createElement("div");
    row.className = "row";
    row.append(...keys.map((key) => button(nameOf(key), () => {
      write(key);
      if (shifted) turn(false);
    }, key === ZWNJ ? "small" : "", key === ZWNJ ? "Half space" : "")));
    board.append(row);
  }
  const last = document.createElement("div");
  last.className = "row";
  last.append(
    button("Shift", () => turn(!shifted), shifted ? "wide on" : "wide"),
    button(layout.name, () => write(" "), "space", "Space"),
    button("⌫", () => { if (field()) document.execCommand("delete"); }, "wide", "Delete"),
    button("✕", hide, "", "Close"),
  );
  board.append(last);
  inside.replaceChildren(board);
}

function turn(to: boolean): void {
  if (shifted === to) return;
  shifted = to;
  draw();
}

function down(e: KeyboardEvent): void {
  if (e.key === "Shift") turn(true);
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || !field()) return;
  if (e.code === "Space" && e.shiftKey && layout === LAYOUTS.fa) {
    e.preventDefault();
    e.stopPropagation();
    return write(ZWNJ);
  }
  const at = CODES.findIndex((row) => row.includes(e.code));
  const key = at < 0 ? undefined : ((e.shiftKey && layout.shift) || layout.plain)[at].split(" ")[CODES[at].indexOf(e.code)];
  if (!key) return;
  e.preventDefault();
  e.stopPropagation();
  write(key);
}

function up(e: KeyboardEvent): void {
  if (e.key === "Shift") turn(false);
}

function hide(): void {
  host.remove();
  document.removeEventListener("keydown", down, true);
  document.removeEventListener("keyup", up, true);
}

xgn.onMessage((message: { do: string; layout?: string }) => {
  if (message.do === "show") {
    layout = LAYOUTS[message.layout ?? "fa"] ?? LAYOUTS.fa;
    shifted = false;
    waiting = "";
    draw();
    document.documentElement.append(host);
    document.addEventListener("keydown", down, true);
    document.addEventListener("keyup", up, true);
  } else if (message.do === "hide") hide();
  return host.isConnected;
});
