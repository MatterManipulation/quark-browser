// @vitest-environment jsdom
// A tab of another computer's Browser whose address is that computer's own
// localhost: the person's own view of that page, here (`LoopbackView`), beside
// what the toolbar, the agent's bar and the keys then say and do. Where no
// view can be drawn (a phone, any other address) the card stays.

import { testClient, testLoopback, testPeers } from "@matter/testing";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { browserService } from "../src/service.js";
import type { TabView } from "../src/view.js";
import { BrowsePlace } from "../ui/BrowsePlace.js";
import { MiniPlace } from "../ui/MiniPlace.js";
import { TabGluon } from "../ui/TabGluon.js";
import { views } from "../ui/views.js";
import { CLAUDE } from "./identities.js";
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

const DEV = "http://localhost:5173/cart";
/** An agent's tab at its dev server, which it opened and drives. */
const agents = (over: Partial<TabView> = {}) =>
  tabOf({
    url: DEV,
    title: "Cart (1)",
    handle: "h-dev",
    back: true,
    forward: true,
    owner: { kind: "agent", agent: CLAUDE } as TabView["owner"],
    driver: { kind: "agent", agent: CLAUDE } as TabView["driver"],
    ...over,
  });
const mine = (over: Partial<TabView> = {}) => tabOf({ url: DEV, title: "Cart", ...over });

let root: Root;
let container: HTMLElement;
let asked: string[];
/** How Matter's window answers a view: `why`, where its page can't load. */
let why: Error | undefined;
const desktop = testLoopback({
  show: async (id) => {
    asked.push(`show ${id}`);
    return `loopback:${id}`;
  },
  check: async (_id, url) => {
    asked.push(`check ${url}`);
    if (why) throw why;
  },
  hide: (id) => void asked.push(`hide ${id}`),
});
beforeEach(() => {
  asked = [];
  why = undefined;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const around = (loopback: ReturnType<typeof testLoopback> | null, node: ReactNode) => {
  const inner = webPages().wrap(node);
  return loopback ? loopback.wrap(inner) : inner;
};
/** Tower's Browser, its first tab in front, from another computer's window
 * (`here` false) or its own, on a desktop or (`loopback` null) a phone. */
async function windowOn(
  tabs: readonly TabView[],
  {
    here = false,
    loopback = desktop,
  }: { here?: boolean; loopback?: ReturnType<typeof testLoopback> | null } = {},
) {
  const tower = { ...computer("tower", tabs, 1), here };
  const peers = testPeers([tower], { views });
  const pages = webPages();
  /** The window with tab `tab` in front. */
  const front = (tab: string) =>
    act(async () => {
      const inner = pages.wrap(
        peers.window(
          <BrowsePlace params={{ tab }} client={testClient()} />,
          // The one window, wherever its tabs are: going to another keeps it.
          { at: { view: "browse", params: {} } },
        ).element,
      );
      root.render(loopback ? loopback.wrap(inner) : inner);
    });
  await front(tabs[0]?.id ?? "");
  return {
    tower,
    peers,
    front,
    /** Browser's tabs there become `next`. */
    become: (...next: readonly TabView[]) =>
      act(async () => tower.run.set(browserService.view, { ...tower.view, tabs: next } as never)),
    calls: () => tower.run.calls.map((call) => call.member),
  };
}
const webview = () => container.querySelector("webview");
const card = () => container.querySelector(".browser-card");
const button = (name: string) =>
  [...container.querySelectorAll("button")].find(
    (each) => (each.getAttribute("aria-label") ?? each.textContent?.trim()) === name,
  );
const lines = () =>
  [...container.querySelectorAll(".browser-agentbar")].map((each) => each.textContent);
const press = (name: string) => act(async () => button(name)?.click());
const address = () =>
  container.querySelector<HTMLInputElement>("[aria-label='Address and search']");
/** What the backend was asked that acts on a tab or its page. */
const acts = (calls: readonly string[]) =>
  calls.filter(
    (each) => !["view", "search", "suggest", "theme", "present", "pages"].includes(each),
  );
const key = (init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => void container.querySelector(".browser-main")?.dispatchEvent(event));
  return event.defaultPrevented;
};

test.each([
  ["http://localhost:5173/cart"],
  ["http://127.0.0.1:5173/"],
  ["http://[::1]:5173/"],
  ["http://0.0.0.0:5173/"],
])(
  "from another computer, a tab at its computer's %s is the person's own view of it",
  async (url) => {
    await windowOn([agents({ url })]);
    expect(webview()?.getAttribute("partition")).toBe("loopback:tower");
    expect(container.textContent).toContain("Your view of tower's localhost:5173".slice(0, 21));
    expect(card()).toBeNull();
  },
);

test("any other address, a new tab and a phone keep what they show today, and its acts", async () => {
  await windowOn([tabOf({ back: true })]);
  expect(card()?.textContent).toContain("This page shows in Matter on tower.");
  expect(webview()).toBeNull();
  expect(button("Back")?.disabled).toBe(false);
  act(() => root.unmount());
  root = createRoot(container);
  await windowOn([tabOf({ url: "about:blank" })]);
  expect(container.querySelector(".browser-start")).not.toBeNull();
  act(() => root.unmount());
  root = createRoot(container);
  const phone = await windowOn([agents()], { loopback: null });
  expect(card()?.textContent).toContain("This page shows in Matter on tower.");
  await press("Back");
  await press("Reload");
  expect(acts(phone.calls())).toEqual(["history", "history"]);
  expect(address()?.readOnly).toBe(false);
  expect(asked).toEqual([]);
});

test("at its own computer nothing is a view", async () => {
  await windowOn([agents()], { here: true });
  expect(webview()).toBeNull();
  // Its page's layer is the document's, not the window's.
  expect(document.querySelector(".browser-local")).toBeNull();
  expect(asked).toEqual([]);
  expect(button("Back")?.disabled).toBe(false);
});

test("a view's acts are its own: Back and Forward aren't offered, Reload opens it anew, and nothing reaches the agent's tab", async () => {
  const { calls } = await windowOn([agents({ state: { state: "loading" } as TabView["state"] })]);
  expect(button("Back")?.disabled).toBe(true);
  expect(button("Forward")?.disabled).toBe(true);
  // The agent's page loading there is no word of this one's.
  expect(button("Stop loading")).toBeUndefined();
  expect(container.querySelector(".browser-loading")).toBeNull();
  const before = webview();
  await press("Reload");
  expect(asked.filter((each) => each.startsWith("show"))).toHaveLength(2);
  expect(webview()).not.toBe(before);
  // Keys: Reload is the view's too; Back, Forward and the page's own are left alone.
  expect(key({ key: "r", ctrlKey: true })).toBe(true);
  await act(async () => {});
  expect(asked.filter((each) => each.startsWith("show"))).toHaveLength(3);
  for (const each of ["[", "]", "f", "0"])
    expect(key({ key: each, ctrlKey: true }), each).toBe(false);
  expect(acts(calls())).toEqual([]);
});

test("a view of an agent's tab has an address to read and copy, not to go by; of the person's own, to go by", async () => {
  await windowOn([agents()]);
  expect(address()?.value).toBe(DEV);
  expect(address()?.readOnly).toBe(true);
  act(() => root.unmount());
  root = createRoot(container);
  await windowOn([mine()]);
  expect(webview()).not.toBeNull();
  expect(address()?.readOnly).toBe(false);
});

test("the tab's own questions and recording there aren't drawn over a view, which isn't that page", async () => {
  await windowOn([
    agents({
      driver: { kind: "free" },
      dialog: { kind: "alert", message: "Saved" } as TabView["dialog"],
      permission: { kind: "external-app", site: "http://localhost:5173" } as TabView["permission"],
      passkey: true as unknown as TabView["passkey"],
    }),
  ]);
  expect(webview()).not.toBeNull();
  expect(container.querySelector("[role=alertdialog]")).toBeNull();
  expect(container.querySelector(".browser-permission-waiting")).toBeNull();
  expect(container.querySelector(".browser-passkey")).toBeNull();
});

test("a view of an agent's tab says once, in a line, that the agent's tab is its own; the person's own says nothing", async () => {
  await windowOn([agents()]);
  expect(lines()).toEqual(["This view and the agent's tab on tower don't move each other."]);
  await windowOn([agents({ agentAt: "acting" })]);
  expect(lines()).toHaveLength(1);
  expect(lines()[0]).toContain("is working in its own tab on tower");
  expect(button("Take over")).toBeDefined();
  act(() => root.unmount());
  root = createRoot(container);
  await windowOn([mine()]);
  expect(webview()).not.toBeNull();
  expect(lines()).toEqual([]);
});

test("a view wakes no sleeping tab there, in the window, held or in the mini player; a card does", async () => {
  const asleep = agents({ state: { state: "asleep" } as TabView["state"] });
  const { calls } = await windowOn([asleep]);
  expect(webview()).not.toBeNull();
  expect(calls()).not.toContain("wake");
  for (const loopback of [desktop, null]) {
    act(() => root.unmount());
    root = createRoot(container);
    const tower = { ...computer("tower", [asleep], 1), here: false };
    const held = (
      <TabGluon id="babcdef01" place="pane" framed open={() => {}} client={testClient()} />
    );
    await act(async () => root.render(around(loopback, testPeers([tower]).window(held).element)));
    expect(tower.run.calls.map((call) => call.member).includes("wake")).toBe(loopback === null);
  }
});

test("a server that doesn't answer is said in Matter's words with Try again, also where the tab there failed on it", async () => {
  why = Object.assign(new Error("Nothing answers at tower's localhost:5173."), {
    code: "LOOPBACK_NOTHING_ANSWERS",
  });
  const { calls } = await windowOn([
    agents({ loadFailed: { url: DEV, error: "ERR_CONNECTION_REFUSED" } }),
  ]);
  expect(container.textContent).toContain("Nothing answers at tower's localhost:5173.");
  expect(container.querySelector(".browser-error")).toBeNull();
  why = undefined;
  await press("Try again");
  expect(webview()?.getAttribute("src")).toBe(DEV);
  expect(acts(calls())).toEqual([]);
});

test("a tab at any other address that failed there says so, as it does today", async () => {
  const url = "https://shop.test/cart";
  await windowOn([tabOf({ url, loadFailed: { url, error: "ERR_NAME_NOT_RESOLVED" } })]);
  expect(container.querySelector(".browser-error")).not.toBeNull();
  expect(webview()).toBeNull();
});

test("held in another quark, and in the mini player, the view is drawn in the card's place", async () => {
  const tower = { ...computer("tower", [agents()], 1), here: false };
  for (const node of [
    <TabGluon
      key="held"
      id="babcdef01"
      place="pane"
      framed
      open={() => {}}
      client={testClient()}
    />,
    <MiniPlace key="mini" params={{ tab: "babcdef01" }} client={testClient()} />,
  ]) {
    await act(async () => root.render(around(desktop, testPeers([tower]).window(node).element)));
    expect(webview()?.getAttribute("src")).toBe(DEV);
    expect(card()).toBeNull();
  }
  await act(async () =>
    root.render(
      around(
        desktop,
        testPeers([tower]).window(
          <TabGluon id="babcdef01" place="pane" framed open={() => {}} client={testClient()} />,
        ).element,
      ),
    ),
  );
  expect(button("Back")?.disabled).toBe(true);
  expect(address()?.readOnly).toBe(true);
  expect(acts(tower.run.calls.map((call) => call.member))).toEqual([]);
});

const shows = () => asked.filter((each) => each.startsWith("show")).length;

test("a view drawn stays through its computer's going and coming back; one that couldn't load opens by itself then", async () => {
  const { peers } = await windowOn([agents()]);
  const drop = async () => {
    let back = () => {};
    await act(async () => {
      back = peers.away("tower");
    });
    await act(async () => back());
  };
  const before = webview();
  expect(before).not.toBeNull();
  await drop();
  expect(shows()).toBe(1);
  expect(webview()).toBe(before);
  why = new Error("Matter can't reach tower right now.");
  await press("Reload");
  expect(webview()).toBeNull();
  why = undefined;
  await drop();
  expect(webview()?.getAttribute("src")).toBe(DEV);
});

test("a sleeping localhost tab brought in front of a card isn't woken by the card's answer; a sleeping card is, after a view", async () => {
  const asleep = agents({ id: "babcdef02", state: { state: "asleep" } as TabView["state"] });
  const { front, calls } = await windowOn([tabOf(), asleep]);
  expect(card()).not.toBeNull();
  await front(asleep.id);
  expect(webview()).not.toBeNull();
  expect(calls()).not.toContain("wake");
  act(() => root.unmount());
  root = createRoot(container);
  const other = tabOf({ id: "babcdef03", state: { state: "asleep" } as TabView["state"] });
  const again = await windowOn([agents(), other]);
  await again.front(other.id);
  expect(card()).not.toBeNull();
  expect(again.calls()).toContain("wake");
});

test("a view stays at the address it was opened at; where the agent's tab goes is said, and a press goes there", async () => {
  const { become, calls } = await windowOn([agents()]);
  const opened = webview();
  await become(agents({ url: "http://localhost:5173/pay?ref=1", visit: 2 }));
  expect(webview()).toBe(opened);
  expect(webview()?.getAttribute("src")).toBe(DEV);
  expect(shows()).toBe(1);
  expect(address()?.value).toBe(DEV);
  expect(lines()).toEqual(["The agent's tab is at /pay?ref=1.Go there"]);
  await press("Go there");
  expect(webview()?.getAttribute("src")).toBe("http://localhost:5173/pay?ref=1");
  expect(lines()).toEqual(["This view and the agent's tab on tower don't move each other."]);
  // Another site: its host is said, and the press shows what that tab shows here, its card.
  await become(agents({ url: "https://shop.test/thanks", visit: 3 }));
  expect(webview()).not.toBeNull();
  expect(lines()).toEqual(["The agent's tab is at shop.test/thanks.Go there"]);
  await press("Go there");
  expect(card()).not.toBeNull();
  expect(acts(calls())).toEqual([]);
});

test("the person's own tab goes where they send it, and the view with it, once; what its page does next is said", async () => {
  const own = mine({ back: true, handle: "h" });
  const { become, calls } = await windowOn([own]);
  expect(button("Back")?.disabled).toBe(false);
  await press("Back");
  expect(calls()).toContain("history");
  await become({ ...own, url: "http://localhost:5173/", visit: 2 });
  expect(webview()?.getAttribute("src")).toBe("http://localhost:5173/");
  await become({ ...own, url: "http://localhost:5173/callback?code=1", visit: 3 });
  expect(webview()?.getAttribute("src")).toBe("http://localhost:5173/");
  expect(lines()).toEqual(["The tab on tower is at /callback?code=1.Go there"]);
});

test("a press that led nowhere follows nothing later", async () => {
  const own = mine({ back: true, handle: "h" });
  const { become } = await windowOn([own]);
  await press("Back");
  await become({ ...own, state: { state: "loading" } as TabView["state"] });
  await become(own);
  await become({ ...own, url: "http://localhost:5173/later", visit: 2 });
  expect(webview()?.getAttribute("src")).toBe(DEV);
});

test("entering an address while the tab has moved on holds the view until the tab moves from there", async () => {
  const own = mine({ back: true, handle: "h" });
  const { become, calls } = await windowOn([own]);
  const B = "http://localhost:5173/checkout";
  const C = "http://localhost:5173/orders";
  const D = "http://localhost:5173/receipt";
  const E = "http://localhost:5173/later";
  await become({ ...own, url: B, visit: 2 });
  expect(webview()?.getAttribute("src")).toBe(DEV);
  const input = address();
  await act(async () => {
    input?.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, C);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
  );
  expect(calls()).toContain("goTyped");
  // Still at B there: the view stays at A instead of jumping to B and spending the follow.
  expect(webview()?.getAttribute("src")).toBe(DEV);
  await become({ ...own, url: C, visit: 3 });
  expect(webview()?.getAttribute("src")).toBe(C);
  expect(lines()).toEqual([]);
  // The follow is spent once the tab moves to C; a later move to D is only reported.
  await become({ ...own, url: D, visit: 4 });
  expect(webview()?.getAttribute("src")).toBe(C);
  expect(lines()).toEqual(["The tab on tower is at /receipt.Go there"]);
  // Moving back to the address the view already holds still spends the follow.
  await press("Back");
  expect(webview()?.getAttribute("src")).toBe(C);
  await become({ ...own, url: C, visit: 5 });
  await become({ ...own, url: E, visit: 6 });
  expect(webview()?.getAttribute("src")).toBe(C);
});

test("an agent's tab the person took over is theirs to move: its address, Back and Forward", async () => {
  const { calls } = await windowOn([
    agents({ driver: { kind: "person", from: CLAUDE } as TabView["driver"] }),
  ]);
  expect(webview()).not.toBeNull();
  expect(address()?.readOnly).toBe(false);
  expect(button("Back")?.disabled).toBe(false);
  expect(button("Forward")?.disabled).toBe(false);
  expect(button("Resume")).toBeDefined();
  expect(key({ key: "[", ctrlKey: true })).toBe(true);
  await act(async () => {});
  expect(acts(calls())).toEqual(["history"]);
});

test("what a tab waits on there is said in a line, with Take over where an agent drives it", async () => {
  const permission = {
    kind: "permission",
    permissions: ["camera"],
    site: "http://localhost:5173",
  } as TabView["permission"];
  const { calls } = await windowOn([agents({ permission })]);
  expect(webview()).not.toBeNull();
  expect(lines().join()).toContain(
    "http://localhost:5173 wants to use your camera in the agent's tab on tower. Take over to answer.",
  );
  await press("Take over");
  expect(acts(calls())).toEqual(["control"]);
  // While it acts its bar offers Take over: once is enough.
  await windowOn([agents({ permission, agentAt: "acting" })]);
  expect(
    [...container.querySelectorAll("button")].filter((each) => each.textContent === "Take over"),
  ).toHaveLength(1);
  act(() => root.unmount());
  root = createRoot(container);
  await windowOn([mine({ dialog: { kind: "confirm", message: "Sure?" } as TabView["dialog"] })]);
  expect(lines()).toEqual(["http://localhost:5173 has a message open in the tab on tower."]);
  expect(container.querySelector("[role=alertdialog]")).toBeNull();
  expect(button("Take over")).toBeUndefined();
});
