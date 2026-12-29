const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const dark = byId<HTMLInputElement>("dark");
const turn = byId<HTMLButtonElement>("turn");
dark.value = String((await xgn.storage.get("dark")) ?? 90);

async function tell(what: string): Promise<void> {
  try {
    const now: string = await xgn.tabs.send({ do: what, dark: Number(dark.value) });
    turn.textContent = now === "off" ? "Lights on" : "Lights off";
    if (now === "none") byId("state").textContent = "There is no video in this page. Videos in a frame of another site can’t be reached.";
    else if (what === "turn") await xgn.close();
  } catch {
    turn.disabled = true;
    byId("state").textContent = "Open a website first, or reload this one.";
  }
}

turn.addEventListener("click", () => void tell("turn"));
dark.addEventListener("input", () => void tell("dark"));
dark.addEventListener("change", () => void xgn.storage.set("dark", Number(dark.value)));
await tell("state");
