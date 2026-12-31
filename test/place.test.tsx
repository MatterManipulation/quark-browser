// @vitest-environment jsdom
// Browser's window as Matter draws it across computers: the window's own
// computer, which the person may be away from, and another, by `testPeers`.
// What the window says and asks goes to its own computer's Browser alone.

import { testClient, testPeers } from "@matter/testing";
import { act, type ReactNode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import type { Download, Profile } from "../src/model.js";
import { browserService } from "../src/service.js";
import type { BrowserView, TabView } from "../src/view.js";
import { BrowsePlace } from "../ui/BrowsePlace.js";
import { HistoryPlace } from "../ui/HistoryPlace.js";
import { MiniPlace } from "../ui/MiniPlace.js";
import { Sidebar } from "../ui/Sidebar.js";
import { TabGluon } from "../ui/TabGluon.js";
import { TabStrip } from "../ui/TabStrip.js";
import { views } from "../ui/views.js";
import { CLAUDE, DEFAULT_ID, WORK_ID } from "./identities.js";
import { computer, tabOf } from "./place-rig.js";
import { webPages } from "./web-pages.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Element.prototype.scrollIntoView = () => undefined;

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
});
export async function draw(node: ReactNode) {
  if (!root) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => root?.render(node));
}
/** Browser's window on the first of `computers`, at the tab `tab`. */
export const windowOver = (
  computers: Parameters<typeof testPeers>[0],
  tab?: string,
  client: Record<string, unknown> = {},
) => {
  const peers = testPeers(computers, { views });
  const pages = webPages();
  const params = tab ? { tab } : {};
  const win = peers.window(<BrowsePlace params={params} client={client as never} />, {
    at: { view: "browse", params },
  });
  return draw(pages.wrap(win.element)).then(() => ({ peers, win, pages }));
};

const members = (run: ReturnType<typeof computer>["run"]) => run.calls.map((call) => call.member);

test("only a window that draws pages says it is open: one away from Browser's computer says nothing", async () => {
  const away = { ...computer("studio", [tabOf()]), here: false };
  await windowOver([away, computer("tower", [])]);
  expect(members(away.run)).not.toContain("present");
  await act(async () => root?.unmount());
  root = undefined;
  const at = computer("studio", [tabOf()]);
  await windowOver([at]);
  expect(at.run.calls.filter((call) => call.member === "present")).toEqual([
    {
      service: "tabs",
      member: "present",
      input: expect.objectContaining({ open: true, draws: true }),
    },
  ]);
});

test("Browser comes back to the tab it left, as from History, and to the first once that one closed", async () => {
  const [first, second, third] = ["b0000left1", "b0000left2", "b0000left3"].map((id) =>
    tabOf({ id, title: id, url: `https://${id}.test/` }),
  ) as [TabView, TabView, TabView];
  const address = () =>
    document.querySelector<HTMLInputElement>("[aria-label='Address and search']")?.value;
  const leave = async () => {
    await act(async () => root?.unmount());
    root = undefined;
  };
  await windowOver([computer("studio", [first, second, third])], second.id);
  expect(address()).toBe(second.url);
  // History takes the tabs' place in the window; Back to Browser names no tab.
  await leave();
  await windowOver([computer("studio", [first, second, third])]);
  expect(address()).toBe(second.url);
  await leave();
  await windowOver([computer("studio", [first, third])]);
  expect(address()).toBe(first.url);
  // A tab the place names is the one shown.
  await leave();
  await windowOver([computer("studio", [first, second, third])], third.id);
  expect(address()).toBe(third.url);
});

test("each computer's Browser comes back to its own tab", async () => {
  // The same tabs' IDs on both, as a copied Browser has.
  const [first, second] = ["b0000both1", "b0000both2"].map((id) =>
    tabOf({ id, title: id, url: `https://${id}.test/` }),
  ) as [TabView, TabView];
  const shows = async (name: string, tab?: string) => {
    await act(async () => root?.unmount());
    root = undefined;
    await windowOver([computer(name, [first, second])], tab);
    return document.querySelector<HTMLInputElement>("[aria-label='Address and search']")?.value;
  };
  expect(await shows("attic", second.id)).toBe(second.url);
  expect(await shows("cellar")).toBe(first.url);
  expect(await shows("attic")).toBe(second.url);
});

test("come back to a tab its place doesn't name, the window goes on to its neighbour as it closes elsewhere", async () => {
  const [first, second, third] = ["b0000next1", "b0000next2", "b0000next3"].map((id) =>
    tabOf({ id, title: id, url: `https://${id}.test/` }),
  ) as [TabView, TabView, TabView];
  const all = [first, second, third];
  await windowOver([computer("studio", all)], second.id);
  await act(async () => root?.unmount());
  root = undefined;
  const studio = computer("studio", all);
  const { win } = await windowOver([studio]);
  expect(win.navigationRequests).toEqual([]);
  // An agent closes it: on to the next one, not to the first.
  await act(async () =>
    studio.run.set(browserService.view, { ...studio.view, tabs: [first, third] } as never),
  );
  expect(win.navigationRequests).toEqual([
    expect.objectContaining({ view: "browse", params: { tab: third.id } }),
  ]);
});

test("the tab in front closed elsewhere, the first tab sleeps on: the window never shows it on the way", async () => {
  const [first, second, third, fourth] = [
    "b0000pass1",
    "b0000pass2",
    "b0000pass3",
    "b0000pass4",
  ].map((id) => tabOf({ id, title: id, url: `https://${id}.test/` })) as [
    TabView,
    TabView,
    TabView,
    TabView,
  ];
  const asleep = { ...first, state: { state: "asleep" } } as TabView;
  const studio = computer("studio", [asleep, second, third, fourth]);
  await windowOver([studio], second.id);
  // An agent closes two of its own in a row, before Matter's word of where the window went.
  for (const tabs of [
    [asleep, third, fourth],
    [asleep, fourth],
  ])
    await act(async () => studio.run.set(browserService.view, { ...studio.view, tabs } as never));
  expect(members(studio.run)).not.toContain("wake");
  expect(document.querySelector<HTMLInputElement>("[aria-label='Address and search']")?.value).toBe(
    fourth.url,
  );
});

test("a window on its way to a tab of its own stays with it as the one it left closes elsewhere", async () => {
  const [first, second, third, opened] = [
    "b0000stay1",
    "b0000stay2",
    "b0000stay3",
    "b0000stay4",
  ].map((id) => tabOf({ id, title: id, url: `https://${id}.test/` })) as [
    TabView,
    TabView,
    TabView,
    TabView,
  ];
  const asleep = { ...first, state: { state: "asleep" } } as TabView;
  const studio = computer("studio", [asleep, second, third]);
  let show: (tab: string) => void = () => undefined;
  const Place = () => {
    const [tab, setTab] = useState(second.id);
    show = setTab;
    return <BrowsePlace params={{ tab }} client={{} as never} />;
  };
  const win = testPeers([studio], { views }).window(<Place />, {
    at: { view: "browse", params: { tab: second.id } },
  });
  await draw(webPages().wrap(win.element));
  const lists = (tabs: TabView[]) =>
    studio.run.set(browserService.view, { ...studio.view, tabs } as never);
  // One just opened, which hasn't come yet.
  await act(async () => show(opened.id));
  await act(async () => lists([asleep, third]));
  await act(async () => lists([asleep, third, opened]));
  // One chosen at the very moment.
  await act(async () => {
    show(third.id);
    lists([asleep, third]);
  });
  expect(win.navigationRequests).toEqual([]);
  expect(members(studio.run)).not.toContain("wake");
});

test("away, with no window on its computer to draw it, a page on its way says it loads once Browser is open there, and nothing spins", async () => {
  const loading = tabOf({ state: { state: "loading" } as TabView["state"] });
  await windowOver([{ ...computer("studio", [loading], 0), here: false }]);
  expect(document.body.textContent).toContain(
    "This page loads once Browser is open in Matter on studio.",
  );
  expect(document.querySelector("[role=progressbar]")).toBeNull();
  expect(document.querySelector("[aria-label='Loading']")).toBeNull();
  expect(document.querySelector("[aria-label='Stop loading']")).toBeNull();
  // A window there draws it: it loads, and says so.
  await windowOver([{ ...computer("studio", [loading], 1), here: false }]);
  expect(document.body.textContent).not.toContain("loads once Browser is open");
  expect(document.querySelector("[aria-label='Stop loading']")).not.toBeNull();
});

test("away, a page that failed on its computer says why and offers Try again, which acts there", async () => {
  const failed = tabOf({
    url: "https://nowhere.test/",
    loadFailed: { url: "https://nowhere.test/", error: "net::ERR_NAME_NOT_RESOLVED" },
  });
  const studio = { ...computer("studio", [failed], 1), here: false };
  const tower = computer("tower", []);
  await windowOver([studio, tower]);
  expect(document.body.textContent).toContain("nowhere.test could not be found");
  await act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent?.trim() === "Try again")
      ?.click(),
  );
  expect(studio.run.calls.filter((call) => call.member === "go")).toEqual([
    {
      service: "tabs",
      member: "go",
      input: expect.objectContaining({ id: failed.id, url: "https://nowhere.test/", press: true }),
    },
  ]);
  expect(members(tower.run)).toEqual([]);
});

test("away, the page's own keys (Find, zoom) aren't taken: there is no page here for them", async () => {
  const key = async (init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    await act(async () => document.querySelector(".browser-toolbar")?.dispatchEvent(event));
    return event.defaultPrevented;
  };
  const studio = { ...computer("studio", [tabOf({ handle: "h-cart" })], 1), here: false };
  await windowOver([studio]);
  const ctrl = navigator.platform.startsWith("Mac") ? { metaKey: true } : { ctrlKey: true };
  expect(await key({ key: "f", ...ctrl })).toBe(false);
  expect(await key({ key: "=", ...ctrl })).toBe(false);
  expect(await key({ key: "0", ...ctrl })).toBe(false);
  expect(document.querySelector("[role=search], .browser-find")).toBeNull();
  expect(members(studio.run).filter((member) => member === "zoom")).toEqual([]);
  // Reload is the computer's page's, and still taken.
  expect(await key({ key: "r", ...ctrl })).toBe(true);
});

test("away, a page in full screen on its computer leaves this window's tabs and toolbar in place, and switching tabs here doesn't end it", async () => {
  const video = tabOf({ handle: "h-video", fullscreen: true });
  const other = tabOf({ id: "bother0001", title: "Other", url: "https://other.test/" });
  const studio = { ...computer("studio", [video, other], 1), here: false };
  await windowOver([studio], video.id);
  expect(document.querySelector(".browser-main")?.hasAttribute("data-fullscreen")).toBe(false);
  await windowOver([studio], other.id);
  expect(members(studio.run)).not.toContain("exitFullscreen");
});

test("away, a tab held in another quark, and the mini player, say in one line where the page shows", async () => {
  const studio = { ...computer("studio", [tabOf({ handle: "h-cart" })], 1), here: false };
  const line = "This page shows in Matter on studio.";
  await draw(
    testPeers([studio]).window(
      <TabGluon id="babcdef01" place="pane" framed open={() => {}} client={testClient()} />,
    ).element,
  );
  expect(document.querySelector(".browser-card")?.textContent).toContain(line);
  await act(async () => root?.unmount());
  root = undefined;
  await draw(
    testPeers([studio]).window(<MiniPlace params={{ tab: "babcdef01" }} client={testClient()} />)
      .element,
  );
  expect(document.querySelector(".browser-card")?.textContent).toContain(line);
  // One line at their size: no agent's line or note.
  expect(document.querySelectorAll(".browser-card p")).toHaveLength(1);
});

test("an agent's name and Take over are beside the address for as long as it has the tab, and no line takes room over the page", async () => {
  const claude = { kind: "agent", agent: CLAUDE } as TabView["driver"];
  const away = tabOf({ id: "bother0001", driver: claude, agentAt: "acting" });
  // What stands between the toolbar and the page: whatever does moves the page as it comes and goes.
  const between = () => {
    const parts = [...(document.querySelector(".browser-main")?.children ?? [])];
    const at = (name: string) => parts.findIndex((part) => part.classList.contains(name));
    return parts.slice(at("browser-toolbar") + 1, at("browser-stage")).length;
  };
  // With no layout here the toolbar is narrow: the agent's mark without its name.
  const chip = () =>
    document.querySelector(".browser-toolbar [aria-label='Agent in this tab']")?.textContent;
  for (const here of [true, false]) {
    const shown = (...tabs: TabView[]) =>
      windowOver([{ ...computer("studio", tabs, 1), here }], tabs[0]?.id);
    await shown(tabOf({ handle: "h-cart", driver: claude, agentAt: "acting" }), away);
    expect([chip(), between()]).toEqual(["Take over", 0]);
    await shown(tabOf({ handle: "h-cart", driver: claude }), away);
    expect([chip(), between()]).toEqual(["Take over", 0]);
    await shown(tabOf({ handle: "h-cart", driver: { kind: "person", from: CLAUDE } }), away);
    expect([chip(), between()]).toEqual(["Resume", 0]);
    // The person's own page in front: an agent at work behind it is the tab list's to say.
    await shown(tabOf({ handle: "h-cart" }), away);
    expect([chip(), between()]).toEqual([undefined, 0]);
  }
});

test("an agent's log closes as its page fills the window, and stays closed after", async () => {
  const shown = (fullscreen: boolean) =>
    windowOver([
      computer(
        "studio",
        [
          tabOf({
            handle: "h-cart",
            driver: { kind: "agent", agent: CLAUDE },
            log: [{ at: 1, text: "Pressed Play" }],
            ...(fullscreen ? { fullscreen } : {}),
          }),
        ],
        1,
      ),
    ]);
  const expanded = () =>
    document.querySelector(".browser-agent-who")?.getAttribute("aria-expanded");
  await shown(false);
  await act(async () => document.querySelector<HTMLElement>(".browser-agent-who")?.click());
  expect(expanded()).toBe("true");
  await shown(true);
  expect(expanded()).toBe("false");
  await shown(false);
  expect(expanded()).toBe("false");
});

const report: Download = {
  id: "d1",
  url: "https://shop.test/report.pdf",
  name: "report.pdf",
  by: { kind: "person" },
  state: "done",
  received: 10,
  risky: false,
  at: 1,
  path: "/Downloads/report.pdf",
};
const pressNamed = (name: string) =>
  act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === name)
      ?.click(),
  );

test("a download's folder that can't be shown says why", async () => {
  const showInFolder = () =>
    Promise.reject({ code: "ON_THE_COMPUTER", message: "Its folder shows on studio." });
  await windowOver([computer("studio", [tabOf()], 1, [report])], undefined, { showInFolder });
  await pressNamed("Downloads");
  await pressNamed("Show report.pdf in its folder");
  expect(document.body.textContent).toContain("Its folder shows on studio.");
});

test("away, the window's navigation acts on its own computer's Browser alone: Back, Reload, an address typed", async () => {
  const cart = tabOf({ back: true });
  const studio = { ...computer("studio", [cart], 1), here: false };
  const tower = computer("tower", [tabOf({ back: true })], 1);
  await windowOver([studio, tower]);
  await pressNamed("Back");
  await pressNamed("Reload");
  const address = document.querySelector<HTMLInputElement>("[aria-label='Address and search']");
  await act(async () => {
    address?.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      address,
      "garden.test",
    );
    address?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    address?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
  );
  const acts = studio.run.calls.filter((call) =>
    ["history", "go", "goTyped"].includes(call.member),
  );
  expect(acts).toEqual([
    { service: "tabs", member: "history", input: { id: cart.id, go: "back", press: true } },
    { service: "tabs", member: "history", input: { id: cart.id, go: "reload", press: true } },
    {
      service: "tabs",
      member: "goTyped",
      input: expect.objectContaining({ id: cart.id, text: "garden.test" }),
    },
  ]);
  expect(members(tower.run)).toEqual([]);
  // The bar lets go 120 ms after it is left: within the test, not after it.
  await act(async () => {
    address?.blur();
    await new Promise((done) => setTimeout(done, 150));
  });
});

test("away, a call the window's computer refuses is said in the window", async () => {
  const studio = {
    ...computer("studio", [tabOf({ back: true })], 1, [], (run) => {
      // A failure that arrives keeps its own words.
      run.fail(browserService.history, {
        code: "WEB_AGENT_DRIVES",
        message: "Matter's agent is working in this tab.",
        detail: { agent: "Matter's agent" },
      });
    }),
    here: false,
  };
  await windowOver([studio, computer("tower", [], 1)]);
  await pressNamed("Back");
  expect(document.body.textContent).toContain("Matter's agent is working in this tab.");
});

test("Save… asks where on the window's computer and saves there, by its call", async () => {
  const choose: Download = { ...report, state: "choose", path: undefined } as unknown as Download;
  const studio = computer("studio", [tabOf()], 1, [choose]);
  const tower = computer("tower", [], 1);
  const pickSaveFile = async () => "/Downloads/report.pdf";
  await windowOver([studio, tower], undefined, { pickSaveFile });
  await pressNamed("Downloads");
  await pressNamed("Save…");
  expect(studio.run.calls.filter((call) => call.member === "saveDownload")).toEqual([
    { service: "tabs", member: "saveDownload", input: { id: "d1", path: "/Downloads/report.pdf" } },
  ]);
  expect(members(tower.run)).toEqual([]);
});

test("a Save… whose chooser is refused says why in the window", async () => {
  const choose = { ...report, state: "choose", path: undefined } as unknown as Download;
  const studio = computer("studio", [tabOf()], 1, [choose]);
  await windowOver([studio], undefined, {
    pickSaveFile: () =>
      Promise.reject({ code: "ON_THE_COMPUTER", message: "Its folder shows on studio." }),
  });
  await pressNamed("Downloads");
  await pressNamed("Save…");
  expect(document.body.textContent).toContain("Its folder shows on studio.");
  expect(members(studio.run)).not.toContain("saveDownload");
});

test("away, a download offers neither Show in folder nor Save…, and says where it is chosen", async () => {
  const choose = { ...report, id: "d2", name: "plan.pdf", state: "choose", path: undefined };
  const studio = {
    ...computer("studio", [tabOf()], 1, [report, choose as unknown as Download]),
    here: false,
  };
  await windowOver([studio, computer("tower", [], 1)]);
  await pressNamed("Downloads");
  const names = [...document.querySelectorAll("button")].map(
    (button) => button.getAttribute("aria-label") ?? button.textContent?.trim(),
  );
  expect(names).not.toContain("Show report.pdf in its folder");
  expect(names).not.toContain("Save…");
  expect(document.body.textContent).toContain("Choose where it goes in Matter on its computer.");
});

test("the sidebar lists every connected computer under its name, searches across all of them, and adds no heading with one computer", async () => {
  const studio = computer("studio", [tabOf({ id: "babcdef01", title: "Cart" })], 1);
  await windowOver([studio], "babcdef01");
  const nav = () => document.querySelector(".browser-sidebar");
  expect(nav()?.querySelectorAll(".matter-computer-name")).toHaveLength(0);
  expect(document.querySelector('[aria-label="Run on"]')).toBeNull();

  await act(async () => root?.unmount());
  root = undefined;
  const bothProfiles: Profile[] = [
    { id: DEFAULT_ID, name: "Default", default: true },
    { id: WORK_ID, name: "Work" },
  ];
  // Both computers share the same tab ID; only the window's own is marked current.
  const studioTwo = computer(
    "studio",
    [
      tabOf({ id: "babcdef01", title: "Cart", url: "https://shop.test/cart" }),
      tabOf({ id: "babcdef02", title: "Jira", url: "https://jira.test/", profile: WORK_ID }),
    ],
    1,
    [],
    undefined,
    bothProfiles,
  );
  const tower = computer(
    "tower",
    [tabOf({ id: "babcdef01", title: "Docs", url: "https://docs.test/" })],
    1,
  );
  await windowOver([studioTwo, tower], "babcdef01");
  expect(
    [...(nav()?.querySelectorAll(".matter-computer-name") ?? [])].map((heading) =>
      heading.textContent?.trim(),
    ),
  ).toEqual(["studio", "tower"]);
  expect(
    [...(nav()?.querySelectorAll("h3") ?? [])].map((heading) => heading.textContent?.trim()),
  ).toEqual(["Default", "Work"]);
  const current = [...(nav()?.querySelectorAll('[aria-current="page"]') ?? [])];
  expect(current).toHaveLength(1);
  expect(current[0]?.textContent).toContain("Cart");

  // Search filters across every computer's tabs.
  const search = nav()?.querySelector<HTMLInputElement>('[aria-label="Search tabs"]');
  expect(search).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(search, "docs");
    search?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(
    [...(nav()?.querySelectorAll(".browser-sidebar-title") ?? [])].map((el) => el.textContent),
  ).toEqual(["Docs"]);
  expect(nav()?.textContent).toContain("No tab matches.");
});

test("pressing another computer's tab navigates there through the kit, and closing it acts on that computer", async () => {
  const studio = computer("studio", [tabOf({ id: "babcdef01", title: "Cart" })], 1);
  const tower = computer(
    "tower",
    [tabOf({ id: "babcdef09", title: "Docs", url: "https://docs.test/" })],
    1,
  );
  const { win } = await windowOver([studio, tower], "babcdef01");
  const docsButton = [...document.querySelectorAll<HTMLButtonElement>(".browser-sidebar-tab")].find(
    (button) => button.textContent?.includes("Docs"),
  );
  expect(docsButton).toBeDefined();
  await act(async () => docsButton?.click());
  expect(win.navigationRequests).toContainEqual({
    view: "browse",
    params: { tab: "babcdef09" },
    on: "tower",
    how: "navigate",
  });
  await pressNamed("Close Docs");
  expect(tower.run.calls.filter((call) => call.member === "close")).toEqual([
    { service: "tabs", member: "close", input: { id: "babcdef09" } },
  ]);
  expect(studio.run.calls.filter((call) => call.member === "close")).toEqual([]);
});

/** The sidebar, and what it offers there: each button by its name, a tab's by its page's. */
const nav = () => document.querySelector(".browser-sidebar") as HTMLElement;
const offered = () =>
  [...nav().querySelectorAll("button")].map(
    (each) =>
      each.getAttribute("aria-label") ??
      each.querySelector(".browser-sidebar-title")?.textContent ??
      each.textContent,
  );
const tabNamed = (title: string) =>
  [...nav().querySelectorAll("button")].find(
    (each) => each.querySelector(".browser-sidebar-title")?.textContent === title,
  );
const searchFor = (words: string) => {
  const field = nav().querySelector<HTMLInputElement>('[aria-label="Search tabs"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, words);
  return act(async () => field?.dispatchEvent(new Event("input", { bubbles: true })));
};
/** The right-click menu's items of the tab `title`. */
const menuOf = async (title: string) => {
  await act(async () =>
    tabNamed(title)?.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    ),
  );
  return [...document.querySelectorAll("[role=menuitem]")].map((each) => each.textContent);
};

/** studio, the window's own, with one tab, and tower with another, as the window shows them. */
const studioAndTower = async () => {
  const studio = computer("studio", [tabOf({ id: "babcdef01", title: "Cart" })], 1, [], (run) => {
    run.on(browserService.open, () => ({ id: "babcdef99" }));
  });
  const tower = computer("tower", [tabOf({ id: "babcdef02", title: "Docs" })], 1);
  const { peers, win } = await windowOver([studio, tower], "babcdef01");
  const away = async (name: string) => {
    const back = await act(async () => peers.away(name));
    return () => act(async () => back());
  };
  return { studio, tower, peers, win, away };
};

test("each computer's heading opens a new tab on it, the window's own as New tab does", async () => {
  const { studio, tower, win } = await studioAndTower();
  expect(offered().filter((name) => name?.startsWith("New tab"))).toEqual([
    "New tab",
    "New tab on studio",
    "New tab on tower",
  ]);
  expect(document.querySelector('[aria-label="Run on"]')).toBeNull();
  const opened = (run: typeof studio.run) =>
    run.calls.filter(({ member }) => member === "open").map(({ input }) => input);
  await pressNamed("New tab on studio");
  expect([opened(studio.run), opened(tower.run)]).toEqual([[{ profile: DEFAULT_ID }], []]);
  await pressNamed("New tab on tower");
  expect(opened(tower.run)).toEqual([]);
  expect(win.navigationRequests.at(-1)).toEqual({
    view: "browse",
    params: { new: true },
    on: "tower",
    how: "navigate",
  });
});

test("with one computer, away or not, the sidebar is its tabs, its search and New tab", async () => {
  const studio = computer("studio", [tabOf({ id: "babcdef01", title: "Cart" })], 1);
  const { peers } = await windowOver([studio], "babcdef01");
  expect(offered()).toEqual(["New tab", "Cart", "Close Cart"]);
  await act(async () => void peers.away("studio"));
  expect(offered()).toEqual(["New tab", "Cart", "Close Cart"]);
});

test("New tab, beside the search and across the top, is off while the window's own computer isn't reached", async () => {
  const studio = computer("studio", [tabOf({ id: "babcdef01", title: "Cart" })], 1);
  const tower = computer("tower", [tabOf({ id: "babcdef02", title: "Docs" })], 1);
  const strip = {
    tabs: [tabOf({ id: "babcdef01", title: "Cart" })],
    profiles: [{ id: DEFAULT_ID, name: "Default", default: true as const }],
    front: "babcdef01",
    onPick: () => {},
    onClose: () => {},
  };
  let asked = 0;
  const onNew = () => {
    asked += 1;
  };
  const peers = testPeers([studio, tower], { views });
  await draw(
    peers.window(
      <>
        <Sidebar {...strip} onNew={onNew} />
        <TabStrip {...strip} onMove={() => {}} onNew={onNew} />
      </>,
      { at: { view: "browse", params: {} } },
    ).element,
  );
  const newTabs = () => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="New tab"]')];
  const off = () => newTabs().map((each) => each.disabled);
  expect(off()).toEqual([false, false]);
  // Another computer's being away is nothing to them.
  const towerBack = await act(async () => peers.away("tower"));
  expect(off()).toEqual([false, false]);
  await act(async () => towerBack());
  const back = await act(async () => peers.away("studio"));
  expect(off()).toEqual([true, true]);
  for (const each of newTabs()) await act(async () => each.click());
  expect(asked).toBe(0);
  await act(async () => back());
  expect(off()).toEqual([false, false]);
});

test("an away computer's tabs stay as last read and only open; the window's own too", async () => {
  const { win, away } = await studioAndTower();
  for (const [name, title, id, other, otherTitle] of [
    ["tower", "Docs", "babcdef02", "studio", "Cart"],
    ["studio", "Cart", "babcdef01", "tower", "Docs"],
  ] as const) {
    expect(await menuOf(title)).toContain("Close tab");
    const back = await away(name);
    expect(document.querySelector("[role=menuitem]")).toBeNull();
    expect(new Set(offered())).toEqual(
      new Set(["New tab", `New tab on ${other}`, title, otherTitle, `Close ${otherTitle}`]),
    );
    expect(await menuOf(title)).toEqual([]);
    await act(async () => tabNamed(title)?.click());
    // Another computer's goes there; the window is at its own's already.
    if (name === "tower")
      expect(win.navigationRequests.at(-1)).toEqual({
        view: "browse",
        params: { tab: id },
        on: "tower",
        how: "navigate",
      });
    await back();
    expect(offered()).toContain(`Close ${title}`);
    expect(offered()).toContain(`New tab on ${name}`);
  }
});

test("an agent's tab on an away computer isn't marked as at work", async () => {
  const studio = computer("studio", [tabOf({ id: "babcdef01", title: "Cart" })], 1);
  const tower = computer(
    "tower",
    [
      tabOf({
        id: "babcdef02",
        title: "Docs",
        driver: { kind: "agent", agent: CLAUDE },
        agentAt: "acting",
      } as Partial<TabView>),
    ],
    1,
  );
  const { peers } = await windowOver([studio, tower], "babcdef01");
  const live = () => nav().querySelector("[aria-label$='is working here']")?.outerHTML;
  const working = live();
  expect(working).toBeDefined();
  await act(async () => void peers.away("tower"));
  expect(live()).toBeDefined();
  expect(live()).not.toBe(working);
});

test("a search looks among the reached computers' tabs", async () => {
  const { away } = await studioAndTower();
  await searchFor("c");
  expect([tabNamed("Cart"), tabNamed("Docs")].map(Boolean)).toEqual([true, true]);
  const back = await away("tower");
  expect([tabNamed("Cart"), tabNamed("Docs")].map(Boolean)).toEqual([true, false]);
  await searchFor("");
  expect(tabNamed("Docs")).toBeDefined();
  await back();
});

test("a computer with no tabs says so only while it is reached", async () => {
  const studio = computer("studio", [tabOf({ id: "babcdef01", title: "Cart" })], 1);
  const { peers } = await windowOver([studio, computer("tower", [], 1)], "babcdef01");
  expect(nav().textContent).toContain("No tabs open.");
  await act(async () => void peers.away("tower"));
  expect(nav().textContent).not.toContain("No tabs open.");
});

test("a computer whose Browser is still starting waits, with no list and no new tab", async () => {
  const studio = computer("studio", [tabOf({ id: "babcdef01", title: "Cart" })], 1);
  const tower = computer("tower", [], 0);
  tower.run.set(browserService.view, {
    ready: false,
    started: "run-1",
    tabs: [],
    profiles: [],
    downloads: [],
    windows: 0,
    grants: 0,
    agents: [],
  } as unknown as BrowserView);
  const { peers } = await windowOver([studio, tower], "babcdef01");
  expect(nav().querySelectorAll("[role=status]")).toHaveLength(1);
  expect(nav().textContent).not.toContain("No tabs open.");
  expect(offered()).not.toContain("New tab on tower");
  // Away, it has the kit's line alone: no wait that can't end.
  await act(async () => void peers.away("tower"));
  expect([...nav().querySelectorAll("[role=status]")].map((each) => each.textContent)).toEqual([
    "Can't reach tower now.",
  ]);
});

test("History says it is open, drawing no page, that it closed, and says it again to a Browser started since", async () => {
  const history = (studio: Parameters<typeof testPeers>[0][number]) =>
    draw(
      testPeers([studio], { views }).window(
        <HistoryPlace params={{}} client={testClient()} close={undefined} />,
        { at: { view: "history", params: {} } },
      ).element,
    );
  const away = { ...computer("studio", [tabOf()]), here: false };
  await history(away);
  expect(members(away.run)).not.toContain("present");
  await act(async () => root?.unmount());
  root = undefined;
  const at = computer("studio", [tabOf()]);
  const said = () =>
    at.run.calls.filter((call) => call.member === "present").map((call) => call.input);
  await history(at);
  const window = expect.stringMatching(/^w\d+$/);
  expect(said()).toEqual([{ window, open: true, draws: false }]);
  await act(async () => at.run.set(browserService.view, { ...at.view, started: "run-2" } as never));
  expect(said()).toEqual([
    { window, open: true, draws: false },
    { window, open: true, draws: false },
  ]);
  await act(async () => root?.unmount());
  root = undefined;
  expect(said().at(-1)).toEqual({ window, open: false, draws: false });
});

test("a page's full screen ends as the person leaves the tabs, as for History", async () => {
  const page = tabOf({ fullscreen: true, handle: "h-cart" });
  const studio = computer("studio", [page]);
  await windowOver([studio]);
  const ended = () => studio.run.calls.filter((call) => call.member === "exitFullscreen");
  expect(ended()).toEqual([]);
  await act(async () => root?.unmount());
  root = undefined;
  expect(ended().map((call) => call.input)).toEqual([{ id: page.id, press: false }]);
});

test("a new tab's address bar starts empty, whatever the tab before held, and Ctrl+L keeps what is typed", async () => {
  const cart = tabOf();
  const blank = (id: string) => tabOf({ id, url: "about:blank", title: "" });
  const [first, second] = [blank("b0000new01"), blank("b0000new02")];
  const ids = [first.id, second.id];
  const at = computer("studio", [cart], 1, [], (run) => {
    run.on(browserService.open, () => ({ id: ids.shift() as string }));
  });
  let show: (tab: string) => void = () => undefined;
  const Place = () => {
    const [tab, setTab] = useState(cart.id);
    show = setTab;
    return <BrowsePlace params={{ tab }} client={{} as never} />;
  };
  const win = testPeers([at], { views }).window(<Place />, {
    at: { view: "browse", params: { tab: cart.id } },
  });
  await draw(webPages().wrap(win.element));
  const field = () =>
    document.querySelector('[aria-label="Address and search"]') as HTMLInputElement;
  const type = (text: string) =>
    act(async () => {
      field().focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        field(),
        text,
      );
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const press = (key: string) =>
    act(async () => {
      field().dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true }));
    });
  const comes = (tabs: TabView[], tab: string) =>
    act(async () => {
      at.run.set(browserService.view, { ...at.view, tabs });
      show(tab);
    });
  await type("half typed");
  await press("l");
  expect(field().value).toBe("half typed");
  await press("t");
  await comes([cart, first], first.id);
  expect(field().value).toBe("");
  expect(document.activeElement).toBe(field());
  // From one new tab to the next, neither with an address.
  await type("half typed");
  await press("t");
  // Typed before the tab came, it stays.
  await type("typed since");
  await comes([cart, first, second], second.id);
  expect(field().value).toBe("typed since");
});
