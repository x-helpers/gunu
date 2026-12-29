const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const state = byId("state");

try {
  const found: { kind: string; name: string; version: string }[] = await xgn.tabs.send({ do: "look" });
  for (const kind of new Set(found.map((f) => f.kind))) {
    const title = document.createElement("div");
    title.className = "soft";
    title.textContent = kind;
    const names = document.createElement("p");
    names.textContent = found.filter((f) => f.kind === kind).map((f) => [f.name, f.version].filter(Boolean).join(" ")).join(", ");
    byId("found").append(title, names);
  }
  state.textContent = found.length ? "Read from the page itself. The server can use more." : "Nothing known found in this page.";
  await xgn.badge(found.length ? String(found.length) : "");
} catch {
  state.textContent = "Open a website first, or reload this one.";
}
