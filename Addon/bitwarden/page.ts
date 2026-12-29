// In websites. It does nothing until the panel asks, and it never sees more than the login that the person chose.
type Fields = { name?: HTMLInputElement; password?: HTMLInputElement; code?: HTMLInputElement };
type Message = { ask: "fields" } | { fill: { name?: string; password?: string; code?: string } };

const CODE = /otp|2fa|mfa|two.?factor|one.?time|verification.?code|auth.?code|security.?code/i;
const NAME = /user|login|e-?mail|account|ident|phone/i;

function inputs(root: Document | ShadowRoot): HTMLInputElement[] {
  const found: HTMLInputElement[] = [];
  for (const element of root.querySelectorAll<HTMLElement>("*")) {
    if (element instanceof HTMLInputElement) found.push(element);
    else if (element.shadowRoot) found.push(...inputs(element.shadowRoot));
  }
  return found;
}

function isUsable(field: HTMLInputElement): boolean {
  const box = field.getBoundingClientRect();
  // A field that nobody sees could take a password without anybody noticing.
  return !field.disabled && !field.readOnly && box.width > 8 && box.height > 8 && field.checkVisibility({ opacityProperty: true, visibilityProperty: true });
}

function find(): Fields {
  const all = inputs(document).filter(isUsable);
  const says = (field: HTMLInputElement) => `${field.name} ${field.id} ${field.placeholder} ${field.getAttribute("aria-label") ?? ""}`;
  const hint = (field: HTMLInputElement) => field.autocomplete.toLowerCase();
  const isText = (field: HTMLInputElement) => ["text", "email", "tel", "number"].includes(field.type);
  const isCode = (field: HTMLInputElement) => hint(field).includes("one-time-code") || (isText(field) && CODE.test(says(field)));
  const code = all.find(isCode);
  const passwords = all.filter((field) => field.type === "password" && !isCode(field));
  const active = document.activeElement;
  const old = passwords.filter((field) => !hint(field).includes("new-password"));
  const password = old.find((field) => field === active) ?? old[0] ?? passwords[0];
  const texts = all.filter((field) => isText(field) && !isCode(field));
  let name: HTMLInputElement | undefined;
  if (password) {
    const before = texts.filter((field) => field.form === password.form && all.indexOf(field) < all.indexOf(password));
    name = before.find((field) => hint(field).includes("username")) ?? before.at(-1);
  } else {
    // Sites that ask for the name first and for the password on the next page.
    name = texts.find((field) => /username|email/.test(hint(field))) ?? texts.find((field) => field.type === "email" || NAME.test(says(field)));
  }
  return { ...(name && { name }), ...(password && { password }), ...(code && { code }) };
}

function write(field: HTMLInputElement, text: string): void {
  field.focus();
  // Frameworks replace `value` on the field itself to notice changes.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
  field.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertReplacementText" }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

xgn.onMessage((message: Message) => {
  const fields = find();
  if ("ask" in message) return { name: Boolean(fields.name), password: Boolean(fields.password), code: Boolean(fields.code) };
  const done: string[] = [];
  for (const kind of ["name", "code", "password"] as const) {
    const text = message.fill[kind], field = fields[kind];
    if (!text || !field) continue;
    write(field, text);
    done.push(kind);
  }
  return done;
});
