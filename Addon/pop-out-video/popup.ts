const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const state = byId("state");

byId("out").addEventListener("click", async () => {
  try {
    const problem: string = await xgn.tabs.send({ do: "out" });
    if (problem) state.textContent = problem;
    else await xgn.close();
  } catch {
    state.textContent = "Open a website first, or reload this one.";
  }
});
