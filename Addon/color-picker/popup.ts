const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const state = byId("state");

function rgb(color: string): string {
  const n = parseInt(color.slice(1), 16);
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
}

function show(id: string, colors: string[]): void {
  const box = byId(id);
  box.hidden = !colors.length;
  box.querySelector(".colors")!.replaceChildren(...colors.map((color) => {
    const button = document.createElement("button");
    button.type = "button";
    button.style.background = color;
    button.title = `${color}  ${rgb(color)}\nClick copies it, with Shift as rgb()`;
    button.setAttribute("aria-label", color);
    button.addEventListener("click", (e) => {
      const text = e.shiftKey ? rgb(color) : color;
      const field = document.createElement("textarea");
      field.value = text;
      document.body.append(field);
      field.select();
      document.execCommand("copy");
      field.remove();
      state.textContent = `${text} copied`;
    });
    return button;
  }));
}

byId("pick").addEventListener("click", async () => {
  await xgn.tabs.send({ do: "pick" });
  await xgn.close();
});

show("history", (await xgn.storage.get("colors")) ?? []);
try {
  show("page", await xgn.tabs.send({ do: "palette" }));
} catch {
  byId<HTMLButtonElement>("pick").disabled = true;
  state.textContent = "Open a website first, or reload this one.";
}
