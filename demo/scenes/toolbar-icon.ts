import { everythingElseText } from "../../src/app/release-highlights.ts";
import type { Scene } from "./index.ts";

// The toolbar icon color, picked in Settings → Customizations. The film shows no browser
// toolbar (the panes are pages), so the scene shows the picker and reads the choice back from
// storage; the color that was ticked is picked again at the end — the Settings stills of the
// scenes after this one show the picker as it was.
export const toolbarIcon: Scene = {
  id: "toolbar-icon",
  settings: "#toolbarIcon",
  title: "Choose the toolbar icon color",
  feature: everythingElseText("toolbar-icon"),
  newIn: "1.1.2",
  covers: /toolbar's icon/i,
  async run(stage) {
    const settings = stage.aside.settings;
    const picker = settings.locator("#toolbarIcon");
    // the Settings pane has no cursor, and the radio is clicked in the page: after a real mouse
    // click on this pane the next scene found no window header in the panel (seen filming `parked`)
    const pick = (color: string) =>
      picker.locator(`input[value="${color}"]`).evaluate((radio) => {
        radio.click();
      });
    const ticked = () =>
      picker.evaluate((element) => element.querySelector<HTMLInputElement>("input:checked")?.value ?? "");
    const stored = () =>
      stage.worker.evaluate(async () => {
        const { ui } = await chrome.storage.local.get("ui");
        return (ui as { toolbarIcon?: string } | undefined)?.toolbarIcon ?? "";
      });
    const before = await ticked();
    stage.check(before !== "", "toolbar-icon: no color is ticked in the picker");
    await stage.caption(`${stage.release} — Taboom's toolbar button in a color of your choice`, 1800);
    await picker.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await stage.pause(900);
    await stage.caption("Settings → General → Customizations: eleven moons, one click", 1200);
    await pick("purple");
    await stage.pause(1200);
    stage.check((await stored()) === "purple", "toolbar-icon: the picked color was not stored");
    await stage.still("settings-toolbar-icon", "settings");
    await stage.caption("The toolbar button changes at once and stays that color after a restart", 1600);
    await pick("teal");
    await stage.pause(1000);
    await stage.caption("White with a border reads on any toolbar, plain black on a light one", 1400);
    await pick(before || "yellow");
    await stage.pause(900);
    stage.check((await ticked()) === (before || "yellow"), "toolbar-icon: the first color was not ticked again");
    await stage.caption("", 300);
  },
};
