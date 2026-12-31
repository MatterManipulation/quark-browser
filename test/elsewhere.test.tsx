// @vitest-environment jsdom
// Browser's window where the person isn't at its computer (another
// computer's Matter, a phone): a tab's page shows only in Matter on that
// computer, so its place holds the tab as a card, and the tools that need the
// page in sight, or that computer's own screen, aren't offered.

import { testPeers, testWindowPort } from "@matter/testing";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import type { TabView } from "../src/view.js";
import { moreGroups } from "../ui/more-menu.js";
import { PageTools } from "../ui/PageTools.js";
import { Stage } from "../ui/Stage.js";
import { TabCard } from "../ui/TabCard.js";
import { CLAUDE, DEFAULT_ID } from "./identities.js";
import { webPages } from "./web-pages.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
});
/** Draws `node` in a window of Browser, at its computer or away from it. */
function draw(node: ReactNode, here: boolean) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const peers = testPeers([{ name: "studio", port: testWindowPort(), here }]);
  act(() => root?.render(peers.window(node).element));
  return host;
}
const buttons = () => [...document.querySelectorAll("button")];
const button = (name: string) =>
  buttons().find((each) => (each.getAttribute("aria-label") ?? each.textContent?.trim()) === name);
const click = (name: string) => act(async () => button(name)?.click());

const tab = (over: Partial<TabView> = {}): TabView => ({
  id: "babcdef01",
  profile: DEFAULT_ID,
  url: "https://shop.test/cart",
  title: "Cart",
  owner: { kind: "person" },
  driver: { kind: "free" },
  visit: 1,
  state: { state: "ready" },
  back: false,
  forward: false,
  zoom: 1,
  log: [],
  notes: [],
  ...over,
});

test("away from its computer, a tab's page has no place here: the stage draws what Browser gives it instead", () => {
  const page = tab({ handle: "h-cart" });
  const pages = webPages();
  const stage = (here: boolean) =>
    draw(
      pages.wrap(
        <Stage tabs={[page]} front={page}>
          <p>The card</p>
        </Stage>,
      ),
      here,
    );
  stage(true);
  expect(pages.places("h-cart")).toEqual(["here"]);
  act(() => root?.unmount());
  const away = stage(false);
  expect(pages.places("h-cart")).toEqual([]);
  expect(away.textContent).toBe("The card");
});

test("away from its computer, the page's place says where the page shows and offers it on this device alone; who works there is said beside the address", async () => {
  const openExternal = vi.fn(async () => {});
  const card = draw(
    <TabCard
      tab={tab({ driver: { kind: "agent", agent: CLAUDE } as TabView["driver"] })}
      client={{ openExternal }}
    />,
    false,
  );
  expect([...card.querySelectorAll("p")].map((line) => line.textContent)).toEqual([
    "This page shows in Matter on studio.",
    "Opens in this device's browser, without that computer's sign‑ins.",
  ]);
  // The head, the tab's row and the address bar already say its title and address.
  expect(card.textContent).not.toContain("Cart");
  expect(card.textContent).not.toContain("shop.test");
  expect(buttons().map((each) => each.textContent)).toEqual(["Open on this device"]);
  await click("Open on this device");
  expect(openExternal).toHaveBeenCalledWith("https://shop.test/cart");
});

// A download's rows, at its computer and away, are drawn whole in `place.test.tsx`.

test("away from its computer, the page's tools aren't in the toolbar or More", () => {
  const tools = {
    tab: tab({ handle: "h-cart" }),
    annotating: false,
    busy: { record: false, inspect: false },
    on: { record() {}, stop() {}, inspect() {}, annotate() {} },
  };
  draw(<PageTools {...tools} narrow={false} />, false);
  expect(buttons()).toEqual([]);
  const labels = (here: boolean) =>
    moreGroups({
      here,
      narrow: true,
      tools,
      named: [],
      front: tools.tab,
      sizes: [],
      act: {
        openTab() {},
        find() {},
        zoom() {},
        pictureInPicture() {},
        mini() {},
        savePicture() {},
        settings() {},
      },
    })
      .flat()
      .map((entry) => entry.label);
  expect(labels(false)).toEqual(["New tab", "Browser settings"]);
  expect(labels(true)).toEqual([
    "New tab",
    "Record the page",
    "Inspect page",
    "Add notes",
    "Find in page",
    "Zoom",
    "Page size",
    "Picture in picture",
    "Mini player",
    "Save a picture of the page…",
    "Browser settings",
  ]);
});
