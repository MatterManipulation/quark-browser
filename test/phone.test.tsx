// @vitest-environment jsdom
// Browser on a phone, away from its computer: the list of tabs, and a tab's
// page with what can be done from there, each acting on the tab at its computer.

import { testClient, testFrame, testPeers } from "@matter/testing";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { browserService } from "../src/service.js";
import type { TabView } from "../src/view.js";
import { BrowsePlace } from "../ui/BrowsePlace.js";
import ui from "../ui/index.js";
import { Layout } from "../ui/Layout.js";
import { PhoneTab, standing } from "../ui/PhoneTab.js";
import { Sidebar } from "../ui/Sidebar.js";
import { views } from "../ui/views.js";
import { DEFAULT_ID, WORK_ID } from "./identities.js";
import { computer, tabOf } from "./place-rig.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  root = undefined;
});

/** Draws `node` in a phone's window of the first of `computers`, away from it. */
async function draw(
  [own, ...others]: [ReturnType<typeof computer>, ...ReturnType<typeof computer>[]],
  node: ReactNode,
) {
  const frame = testFrame({ hand: true });
  const peers = testPeers([{ ...own, here: false }, ...others], { views });
  const at = { view: "browse" as const, params: {} };
  root ??= createRoot(document.body.appendChild(document.createElement("div")));
  const win = peers.window(node, { at });
  await act(async () => root?.render(frame.wrap(win.element)));
  return { ...frame, navigate: win.navigate };
}
const agent = { id: "claude", name: "Claude" };
const agents: Partial<TabView> = {
  driver: { kind: "agent", agent },
  owner: { kind: "agent", agent },
};
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((each) =>
    // A row's words, past its mark, which is no part of its name.
    (
      each.getAttribute("aria-label") ??
      (each.querySelector(".browser-phone-words") ?? each).textContent
    )?.startsWith(name),
  );
const press = (name: string) => act(async () => button(name)?.click());
const rows = () =>
  [...document.querySelectorAll("nav .browser-phone-words")].map((row) =>
    [...row.children].map((line) => line.textContent),
  );
const none = () => {};

const list = (
  studio: ReturnType<typeof computer>,
  over: Partial<React.ComponentProps<typeof Sidebar>> = {},
) => (
  <Sidebar
    tabs={studio.view.tabs}
    profiles={studio.view.profiles}
    front={undefined}
    onPick={none}
    onClose={none}
    onNew={none}
    phone={{
      client: testClient(),
      drawn: studio.view.windows > 0,
      problem: undefined,
      onHistory: none,
      onNewIn: none,
    }}
    {...over}
  />
);
const page = (
  studio: ReturnType<typeof computer>,
  over: Partial<React.ComponentProps<typeof PhoneTab>> = {},
) => (
  <PhoneTab
    view={studio.view}
    tab={studio.view.tabs[0]}
    client={testClient()}
    problem={undefined}
    notes={undefined}
    onOpen={none}
    onShow={none}
    onClose={none}
    onHistory={none}
    {...over}
  />
);

test("a phone's list says of each tab its title and address, who works in it, or that it asks something; New tab is the bar's", async () => {
  const onNew = vi.fn();
  const studio = computer("studio", [
    tabOf(),
    tabOf({ id: "bb", title: "Orders", ...agents }),
    tabOf({ id: "cc", title: "Bank", dialog: { kind: "confirm", message: "Stay signed in?" } }),
    // An agent answers what a page it drives asks.
    tabOf({ id: "dd", title: "Form", ...agents, dialog: { kind: "alert", message: "Saved" } }),
  ]);
  const frame = await draw([studio], list(studio, { onNew }));
  expect(rows()).toEqual([
    ["Cart", "shop.test/cart"],
    ["Orders", "Claude is working here"],
    ["Bank", "The page asks you something"],
    ["Form", "Claude is working here"],
  ]);
  const { dock, more } = frame.actions();
  expect(dock?.label).toBe("New tab");
  dock?.onSelect?.();
  expect(onNew).toHaveBeenCalledOnce();
  expect(more.flat().map(({ label }) => label)).toEqual(["Show history", "Browser settings"]);
});

test("a phone's list leads each tab with its site: its icon once it is there, else a letter in the site's colour, a plus for a new tab", async () => {
  const studio = computer("studio", [
    tabOf({ id: "aa", icon: "https://shop.test/icon.png" }),
    tabOf({ id: "bb", url: "https://www.shop.test/orders", title: "Orders" }),
    tabOf({ id: "cc", url: "http://127.0.0.1:5173/", title: "Vite app" }),
    tabOf({ id: "dd", url: "http://127.0.0.1:5174/", title: "Vite docs" }),
    tabOf({ id: "ee", url: "about:blank", title: "" }),
  ]);
  const asked = "data:image/png;base64,aGk=";
  studio.run.on(browserService.icon, () => ({ data: asked }));
  await draw([studio], list(studio));
  const marks = () =>
    [...document.querySelectorAll<HTMLElement>("nav .browser-site-mark")].map((mark) => [
      mark.textContent,
      mark.dataset.hue,
    ]);
  const [shop, orders, app, docs, blank] = marks();
  // Its icon stands in for the letter only once it has loaded.
  expect(shop?.[0]).toBe("S");
  expect(orders).toEqual(shop);
  expect(app?.[0]).toBe("V");
  expect(docs?.[0]).toBe("V");
  expect(app?.[1]).not.toBe(docs?.[1]);
  expect(blank).toEqual(["", undefined]);
  // The phone draws what the computer read, never the site's own address.
  const icon = document.querySelector<HTMLImageElement>("nav .browser-site-mark img");
  expect(icon?.getAttribute("src")).toBe(asked);
  expect(document.body.innerHTML).not.toContain("https://shop.test/icon.png");
  expect(studio.run.callsOf(browserService.icon)).toEqual([
    { id: "aa", icon: "https://shop.test/icon.png" },
  ]);
  await act(async () => icon?.dispatchEvent(new Event("load")));
  expect(marks()[0]).toEqual(["", undefined]);
  await act(async () => icon?.dispatchEvent(new Event("error")));
  expect(marks()[0]).toEqual(shop);
});

test("a site's icon that can't be had, or isn't data, is its letter on a phone, and nothing is said", async () => {
  const studio = computer("studio", [tabOf({ icon: "https://shop.test/icon.png" })]);
  const mark = () => document.querySelector("nav .browser-site-mark");
  studio.run.fail(browserService.icon, { code: "WEB_SURFACE_GONE", message: "Gone." });
  await draw([studio], list(studio));
  expect([mark()?.textContent, mark()?.querySelector("img")]).toEqual(["S", null]);
  expect(document.body.textContent).not.toContain("Gone.");
  await act(async () => root?.unmount());
  root = undefined;
  studio.run.on(browserService.icon, () => ({ data: "https://shop.test/icon.png" }));
  await draw([studio], list(studio));
  expect([mark()?.textContent, mark()?.querySelector("img")]).toEqual(["S", null]);
});

test("a phone's list leaves out a computer with no tab open", async () => {
  const studio = computer("studio", [tabOf()]);
  await draw([studio, computer("tower", [])], list(studio));
  expect(document.body.textContent).not.toContain("tower");
  await draw([studio, computer("tower", [tabOf({ id: "tt", title: "Docs" })])], list(studio));
  expect(document.body.textContent).toContain("tower");
  expect(rows().map(([title]) => title)).toEqual(["Cart", "Docs"]);
});

test("a phone's list names the profiles only where tabs of more than one are listed", async () => {
  const profiles = [
    { id: DEFAULT_ID, name: "Default", default: true as const },
    { id: WORK_ID, name: "Work" },
  ];
  const headings = () => [...document.querySelectorAll("h3")].map((each) => each.textContent);
  const studio = (tabs: TabView[]) => computer("studio", tabs, 1, [], undefined, profiles);
  const one = studio([tabOf()]);
  await draw([one], list(one));
  expect(headings()).toEqual([]);
  const both = studio([tabOf(), tabOf({ id: "ww", profile: WORK_ID })]);
  await draw([both], list(both));
  expect(headings()).toEqual(["Default", "Work"]);
});

test("a tab's page on a phone says where it is open, opens its address in the phone's browser, and reloads it there", async () => {
  const openExternal = vi.fn(async () => {});
  const studio = computer("studio", [tabOf()]);
  studio.run.on(browserService.history, () => undefined);
  await draw([studio], page(studio, { client: testClient({ openExternal }) }));
  expect(document.body.textContent).toContain("Open in Matter on studio.");
  await press("Open in this phone's browser");
  expect(openExternal).toHaveBeenCalledWith("https://shop.test/cart");
  await press("Reload");
  expect(studio.run.callsOf(browserService.history)).toEqual([
    { id: "babcdef01", go: "reload", press: true },
  ]);
});

test("an address only its own computer can open isn't offered to the phone's browser, and says why", async () => {
  const studio = computer("studio", [tabOf({ url: "http://localhost:5173/" })]);
  await draw([studio], page(studio));
  expect(button("Open in this phone's browser")?.disabled).toBe(true);
  expect(document.body.textContent).toContain("Only studio can open this address");
});

test("a tab's page on a phone shows its picture while its computer can take one, else its site's mark, and says when Browser isn't on screen there", async () => {
  const shown = computer("studio", [tabOf({ handle: "h1" })]);
  shown.run.on(browserService.picture, () => ({ png: "aGk=" }));
  shown.run.set(browserService.watch, true, { id: "babcdef01" });
  await draw([shown], page(shown));
  expect(document.querySelector("img[alt=Cart]")?.getAttribute("src")).toBe(
    "data:image/png;base64,aGk=",
  );
  expect(shown.run.callsOf(browserService.picture)).toEqual([{ id: "babcdef01" }]);
  await act(async () => root?.unmount());
  root = undefined;
  // No page is there to picture: none is asked for.
  const asleep = computer("studio", [tabOf({ state: { state: "asleep" } })]);
  await draw([asleep], page(asleep));
  expect(document.querySelector("img")).toBeNull();
  expect(asleep.run.callsOf(browserService.picture)).toEqual([]);
  expect(document.querySelector(".browser-phone-unpictured")?.textContent).toBe("S");
  await act(async () => root?.unmount());
  root = undefined;
  // Its window is put away there: Matter's picture of the page times out.
  const covered = computer("studio", [tabOf({ handle: "h1" })], 1);
  covered.run.fail(browserService.picture, {
    code: "WEB_FAILED",
    message: "The page's picture didn't come in time.",
  });
  covered.run.set(browserService.watch, true, { id: "babcdef01" });
  await draw([covered], page(covered));
  expect(document.querySelector(".browser-phone-unpictured")?.textContent).toBe(
    "SBrowser isn't on screen on studio.",
  );
});

test("a tab's page on a phone says Browser isn't on screen there when a page that stays awake has no window to draw it", async () => {
  const unpictured = () => document.querySelector(".browser-phone-unpictured")?.textContent;
  // It plays sound, so it stays ready; its watch waits for a window, and no picture fails.
  const closed = computer("studio", [tabOf({ handle: "h1" })], 0);
  await draw([closed], page(closed));
  expect(closed.run.callsOf(browserService.picture)).toEqual([]);
  expect(unpictured()).toBe("SBrowser isn't on screen on studio.");
  // With a window open there its picture may be on its way.
  const open = computer("studio", [tabOf({ handle: "h1" })], 1);
  await draw([open], page(open));
  expect(unpictured()).toBe("S");
  // A page that isn't there has its own reason, said above the mark.
  const failed = tabOf({ loadFailed: { url: "https://shop.test/", error: "net::ERR_FAILED" } });
  for (const tab of [failed, tabOf({ state: { state: "asleep" } })]) {
    const studio = computer("studio", [tab], 0);
    await draw([studio], page(studio));
    expect(unpictured()).toBe("S");
  }
});

test("a tab's page on a phone says so when its picture couldn't be taken, whatever the reason", async () => {
  const studio = computer("studio", [tabOf({ handle: "h1" })], 1);
  studio.run.fail(browserService.picture, {
    code: "RESULT_TOO_LARGE",
    message: "picture answered 5000 KB; at most 4096 KB goes through.",
  });
  studio.run.set(browserService.watch, true, { id: "babcdef01" });
  await draw([studio], page(studio));
  expect(document.querySelector(".browser-phone-unpictured")?.textContent).toBe(
    "SIts picture couldn't be taken.",
  );
});

test("a tab's picture on a phone is taken at most every 3 seconds while an agent's steps keep coming, and once after the last", async () => {
  vi.useFakeTimers();
  const studio = computer("studio", []);
  const taken = () => studio.run.callsOf(browserService.picture).length;
  studio.run.on(browserService.picture, () => ({ png: `${taken()}` }));
  studio.run.set(browserService.watch, true, { id: "babcdef01" });
  const step = async (at: number) => {
    const tab = tabOf({ handle: "h1", ...agents, log: [{ at, text: "Clicked" }] });
    await draw([studio], page({ ...studio, view: { ...studio.view, windows: 1, tabs: [tab] } }));
  };
  const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
  await step(0);
  expect(taken()).toBe(1);
  // Ten seconds of a step each half second.
  for (let at = 1; at <= 20; at++) {
    await wait(500);
    await step(at);
  }
  expect(taken()).toBe(4);
  await wait(3_000);
  expect(taken()).toBe(5);
  await wait(60_000);
  expect(taken()).toBe(5);
  // One still on its way is waited for, never begun again.
  let come = (_: { png: string }) => {};
  studio.run.on(browserService.picture, () => new Promise((done) => (come = done)));
  await step(21);
  await wait(0);
  expect(taken()).toBe(6);
  await step(22);
  await wait(10_000);
  expect(taken()).toBe(6);
  await act(async () => come({ png: "late" }));
  await wait(0);
  expect(taken()).toBe(7);
});

test("a tab's picture on a phone keeps that pace from page to page too: the first at once, and the last always", async () => {
  vi.useFakeTimers();
  const studio = computer("studio", []);
  const taken = () => studio.run.callsOf(browserService.picture).length;
  studio.run.on(browserService.picture, () => ({ png: `${taken()}` }));
  studio.run.set(browserService.watch, true, { id: "babcdef01" });
  const at = async (visit: number, state: "loading" | "ready") => {
    const tab = tabOf({ handle: "h1", visit, state: { state } });
    await draw([studio], page({ ...studio, view: { ...studio.view, windows: 1, tabs: [tab] } }));
  };
  const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
  await at(0, "loading");
  expect(taken()).toBe(0);
  await at(0, "ready");
  expect(taken()).toBe(1);
  // Four seconds of a new page each half second.
  for (let visit = 1; visit <= 8; visit++) {
    await at(visit, "loading");
    await wait(250);
    await at(visit, "ready");
    await wait(250);
  }
  expect(taken()).toBe(2);
  await wait(3_000);
  expect(taken()).toBe(3);
  expect(document.querySelector("img[alt=Cart]")?.getAttribute("src")).toBe(
    "data:image/png;base64,3",
  );
  await wait(60_000);
  expect(taken()).toBe(3);
  // The pace has passed: the next page is pictured as it is there.
  await at(9, "loading");
  await at(9, "ready");
  expect(taken()).toBe(4);
});

test("a page that goes on loading is pictured on a phone once it is usable, and anew once it loaded", async () => {
  vi.useFakeTimers();
  const studio = computer("studio", []);
  const taken = () => studio.run.callsOf(browserService.picture).length;
  studio.run.on(browserService.picture, () => ({ png: `${taken()}` }));
  studio.run.set(browserService.watch, true, { id: "babcdef01" });
  const at = async (over: Partial<TabView>) => {
    const tab = tabOf({ handle: "h1", ...over });
    await draw([studio], page({ ...studio, view: { ...studio.view, windows: 1, tabs: [tab] } }));
  };
  await at({ state: { state: "loading" } });
  expect(taken()).toBe(0);
  expect(document.body.textContent).toContain("Loading on studio.");
  await at({ state: { state: "loading" }, usable: true });
  expect(taken()).toBe(1);
  expect(document.body.textContent).toContain("Open in Matter on studio.");
  await at({});
  await act(async () => vi.advanceTimersByTime(3_000));
  expect(taken()).toBe(2);
});

test("a page still loading is stopped from a phone where one that loaded, or that no window draws, is reloaded", async () => {
  const waits = computer("studio", [tabOf({ state: { state: "loading" } })], 0);
  await draw([waits], page(waits));
  expect(button("Stop")).toBeUndefined();
  expect(button("Reload")).toBeDefined();
  const studio = computer("studio", [tabOf({ state: { state: "loading" } })], 1);
  studio.run.on(browserService.history, () => undefined);
  await draw([studio], page(studio));
  expect(button("Reload")).toBeUndefined();
  await press("Stop");
  expect(studio.run.callsOf(browserService.history)).toEqual([
    { id: "babcdef01", go: "stop", press: true },
  ]);
});

test("a page that goes on to another address without loading is pictured anew on a phone, and once it names what it shows", async () => {
  vi.useFakeTimers();
  const studio = computer("studio", []);
  const taken = () => studio.run.callsOf(browserService.picture).length;
  studio.run.on(browserService.picture, () => ({ png: `${taken()}` }));
  studio.run.set(browserService.watch, true, { id: "babcdef01" });
  const at = async (url: string, title: string) => {
    const tab = tabOf({ handle: "h1", url, title });
    await draw([studio], page({ ...studio, view: { ...studio.view, windows: 1, tabs: [tab] } }));
  };
  const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
  await at("https://mail.test/inbox", "Inbox");
  await wait(3_000);
  expect(taken()).toBe(1);
  await at("https://mail.test/7", "Inbox");
  expect(taken()).toBe(2);
  await at("https://mail.test/7", "Lunch on Friday");
  await wait(3_000);
  expect(taken()).toBe(3);
  await wait(60_000);
  expect(taken()).toBe(3);
});

test("a tab's page on a phone never says a page is open that waits for Browser to open there", async () => {
  const studio = computer("studio", [tabOf({ handle: "h1", state: { state: "loading" } })]);
  await draw([studio], <BrowsePlace params={{ tab: "babcdef01" }} client={testClient()} />);
  expect(document.body.textContent).toContain("Loads once Browser is open on studio.");
});

test("the next tab's page on a phone has its own picture alone, once the one before closed", async () => {
  const studio = computer("studio", []);
  studio.run.on(browserService.picture, ({ id }) => ({ png: id }));
  for (const id of ["aa", "bb"]) {
    const tab = tabOf({ id, title: id, handle: `h-${id}` });
    studio.run.set(browserService.watch, true, { id });
    const notes = <p key={id}>Notes</p>;
    await draw([studio], page({ ...studio, view: { ...studio.view, tabs: [tab] } }, { notes }));
  }
  expect([...document.querySelectorAll("img")].map((each) => each.alt)).toEqual(["bb"]);
});

test("a new tab on a phone lists the last pages by title, then address, and goes to the one picked", async () => {
  const studio = computer("studio", [tabOf({ url: "about:blank", title: "" })]);
  studio.run.on(browserService.go, () => undefined);
  studio.run.on(browserService.pages, () => ({
    pages: [
      { url: "https://shop.test/cart", title: "Cart", visits: 2, last: 1 },
      { url: "https://docs.test/", title: "", visits: 1, last: 0 },
    ],
    more: false,
  }));
  await draw([studio], page(studio));
  expect(rows()).toEqual([["Cart", "shop.test/cart"], ["docs.test"]]);
  await press("Cart");
  expect(studio.run.callsOf(browserService.go)).toEqual([
    { id: "babcdef01", url: "https://shop.test/cart", press: true },
  ]);
});

/** Browser's own places on a phone, at the tab `id`, its row pressed. */
const atTab = async (studio: ReturnType<typeof computer>, id: string, title: string) => {
  const params = { tab: id };
  const client = testClient();
  const frame = await draw(
    [studio],
    <Layout place={{ view: "browse", params }} client={client}>
      <BrowsePlace params={params} client={client} />
    </Layout>,
  );
  expect(shows(frame)).toBe("list");
  await press(title);
  expect(shows(frame)).toBe("tab");
  return frame;
};
/** The page that shows: New tab is the list's bar's alone. */
const shows = (frame: Awaited<ReturnType<typeof draw>>) =>
  frame.actions().dock?.label === "New tab" ? "list" : "tab";
const orders = tabOf({ id: "bb", title: "Orders" });

test("closing a tab from its page on a phone returns to the list, not to the tab beside it", async () => {
  const studio = computer("studio", [tabOf(), orders]);
  studio.run.on(browserService.close, () =>
    studio.run.set(browserService.view, { ...studio.view, tabs: [orders] }),
  );
  const frame = await atTab(studio, tabOf().id, "Cart");
  await press("Close tab");
  expect(studio.run.callsOf(browserService.close)).toEqual([{ id: tabOf().id }]);
  expect(shows(frame)).toBe("list");
  expect(rows()).toEqual([["Orders", "shop.test/cart"]]);
  // Nothing of the tab beside it shows as the closed one's page leaves.
  expect(document.querySelector(".browser-phone")?.textContent).not.toContain("Open in Matter");
});

test("a tab closed elsewhere while its page shows on a phone returns to the list; another's closing leaves it", async () => {
  const studio = computer("studio", [tabOf(), orders]);
  const frame = await atTab(studio, tabOf().id, "Cart");
  const only = (tabs: TabView[]) =>
    act(async () => studio.run.set(browserService.view, { ...studio.view, tabs }));
  await only([tabOf()]);
  expect(shows(frame)).toBe("tab");
  await only([]);
  expect(shows(frame)).toBe("list");
});

test("New tab on a phone goes to the tab's page once it opened, and stays at the list to say why it didn't", async () => {
  const studio = computer("studio", [orders]);
  const client = testClient();
  const frame = await draw(
    [studio],
    <Layout place={{ view: "browse", params: {} }} client={client}>
      <BrowsePlace params={{}} client={client} />
    </Layout>,
  );
  studio.run.on(browserService.open, () => {
    throw new Error("No room");
  });
  await act(async () => frame.actions().dock?.onSelect?.());
  expect(shows(frame)).toBe("list");
  studio.run.on(browserService.open, () => ({ id: "cc" }) as never);
  await act(async () => frame.actions().dock?.onSelect?.());
  expect(shows(frame)).toBe("tab");
});

let phoneSays = "";
beforeEach(() => {
  phoneSays = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)";
});
/** Browser's places on a phone, at the list, and what has the focus as it moves:
 * an iPhone's keyboard comes for a field that takes it in the press itself, and
 * stays while it goes from field to field. */
const atList = async (...computers: Parameters<typeof draw>[0]) => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(phoneSays);
  const [studio] = computers;
  const View = ui.View;
  if (!View) throw new Error("No Browser view");
  const frame = await draw(computers, <View client={testClient()} />);
  const held: (Element | null)[] = [];
  const hear = ({ target }: Event) => held.push(target as Element);
  document.addEventListener("focusin", hear);
  return {
    frame,
    held,
    field: () => document.activeElement as HTMLInputElement,
    /** What is typed in the field that has the focus. */
    type: (text: string) =>
      act(async () => {
        const field = document.activeElement as HTMLInputElement;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          field,
          text,
        );
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }),
    /** The new tab comes, as its computer says it. */
    comes: (id: string) =>
      act(async () =>
        studio.run.set(browserService.view, {
          ...studio.view,
          tabs: [...studio.view.tabs, tabOf({ id, url: "about:blank", title: "" })],
        }),
      ),
  };
};
const isField = (each: Element | null) => each instanceof HTMLInputElement;
const address = () => document.querySelector(".matter-sidebar-main .browser-address-input");

test.each(["New tab", "New tab in Work", "New tab on studio"])(
  "%s on a phone has a field take the focus in the press itself, and the tab's address goes on from it with what was typed",
  async (name) => {
    const profiles = [
      { id: DEFAULT_ID, name: "Default", default: true as const },
      { id: WORK_ID, name: "Work" },
    ];
    const studio = computer("studio", [orders], 0, [], undefined, profiles as never);
    const tower = computer("tower", [tabOf({ id: "tt" })]);
    let answer = (_: { id: string }) => {};
    studio.run.on(
      browserService.open,
      () => new Promise((done) => (answer = done as never)) as never,
    );
    const { frame, held, field, type, comes } = await atList(studio, tower);
    const { dock, more } = frame.actions();
    const inMenu = more.flat().find(({ label }) => label === name);
    await act(async () => {
      if (name === "New tab") dock?.onSelect?.();
      else if (inMenu) (inMenu as { onSelect(): void }).onSelect();
      else button(name)?.click();
      // Before anything the computer answers.
      expect(isField(field())).toBe(true);
    });
    expect(shows(frame)).toBe("list");
    await type("shop");
    // Another press while it opens changes nothing.
    await act(async () => dock?.onSelect?.());
    await act(async () => answer({ id: "bnewtab01" }));
    await comes("bnewtab01");
    expect(shows(frame)).toBe("tab");
    expect(field()).toBe(address());
    expect(field().value).toBe("shop");
    expect(held.every(isField)).toBe(true);
  },
);

test.each(["comes", "fails"])(
  "New tab on another computer has a field take the focus in the press itself, until its tab %s",
  async (how) => {
    const studio = computer("studio", [orders]);
    const { frame, field, type, comes } = await atList(
      studio,
      computer("tower", [tabOf({ id: "tt" })]),
    );
    await act(async () => {
      button("New tab on tower")?.click();
      expect(isField(field())).toBe(true);
    });
    await type("shop");
    // The window goes there asking for one, as `navigate` on that computer does.
    studio.run.on(browserService.open, () => {
      if (how === "fails") throw new Error("No room");
      return { id: "bnewtab01" } as never;
    });
    await act(async () => frame.navigate({ view: "browse", params: { new: true } }));
    if (how === "fails") return expect(isField(field())).toBe(false);
    await comes("bnewtab01");
    expect(field()).toBe(address());
    expect(field().value).toBe("shop");
  },
);

test("a new tab that couldn't be opened on a phone gives the focus back, and keeps nothing typed for the next", async () => {
  const studio = computer("studio", [orders]);
  const { frame, field, type, comes } = await atList(studio);
  let fail = (_: Error) => {};
  studio.run.on(browserService.open, () => new Promise((_, no) => (fail = no)) as never);
  const row = button("Orders");
  row?.focus();
  await act(async () => frame.actions().dock?.onSelect?.());
  await type("lost");
  await act(async () => fail(new Error("No room")));
  expect(shows(frame)).toBe("list");
  expect(field()).toBe(row);
  studio.run.on(browserService.open, () => ({ id: "bnewtab01" }) as never);
  await act(async () => frame.actions().dock?.onSelect?.());
  await comes("bnewtab01");
  expect(field()).toBe(address());
  expect(field().value).toBe("");
});

test("New tab on an Android phone leaves the focus alone until the tab's address takes it", async () => {
  phoneSays = "Mozilla/5.0 (Linux; Android 16; SM-S928B; wv)";
  const studio = computer("studio", [orders]);
  studio.run.on(browserService.open, () => ({ id: "bnewtab01" }) as never);
  const { frame, held, field, comes } = await atList(studio);
  await act(async () => {
    frame.actions().dock?.onSelect?.();
    expect(held).toEqual([]);
  });
  await comes("bnewtab01");
  expect(field()).toBe(address());
});

test("a tab opened by an agent or at its computer takes no focus on a phone's list", async () => {
  const { held, comes } = await atList(computer("studio", [orders]));
  await comes("bnewtab01");
  expect(held).toEqual([]);
});

test("a tab an agent drives can be taken over from a phone whether or not the agent acts right then", async () => {
  const studio = computer("studio", [tabOf(agents)]);
  studio.run.on(browserService.control, () => undefined);
  await draw([studio], page(studio));
  await press("Take over");
  expect(studio.run.callsOf(browserService.control)).toEqual([{ id: "babcdef01", change: "take" }]);
});

test("what an agent did is listed whole on a phone, its last step no longer beside its name", async () => {
  const log = ["Opened shop.test", "Typed into “Notes”"].map((text, at) => ({ at, text }));
  const studio = computer("studio", [tabOf({ ...agents, log })]);
  await draw([studio], page(studio));
  const said = () => document.querySelector(".browser-phone-agent")?.textContent;
  expect(said()).toBe("Claude is working hereTyped into “Notes”Take over");
  await press("Show what the agent did");
  const steps = [...document.querySelectorAll(".browser-agent-log span")];
  expect(steps.map((step) => step.textContent)).toEqual(["Typed into “Notes”", "Opened shop.test"]);
  expect(button("Hide what the agent did")?.textContent).toBe("Hide");
});

test("a page's question is answered from the phone, in the site's name", async () => {
  const studio = computer("studio", [
    tabOf({ dialog: { kind: "prompt", message: "Your name?", defaultText: "Ada" } }),
  ]);
  studio.run.on(browserService.answerDialog, () => undefined);
  await draw([studio], page(studio));
  expect(document.querySelector("[role=dialog] h2")?.textContent).toBe("shop.test says");
  await press("OK");
  await press("Cancel");
  expect(studio.run.callsOf(browserService.answerDialog)).toEqual([
    { id: "babcdef01", accept: true, text: "Ada", press: true },
    { id: "babcdef01", accept: false, press: true },
  ]);
});

test("a picture that comes once its tab moved on never stands for the page after it", async () => {
  vi.useFakeTimers();
  const studio = computer("studio", []);
  let come = (_: { png: string }) => {};
  studio.run.on(browserService.picture, () => new Promise((done) => (come = done)));
  studio.run.set(browserService.watch, true, { id: "babcdef01" });
  const at = (visit: number) => {
    const tab = tabOf({ handle: "h1", visit });
    return draw([studio], page({ ...studio, view: { ...studio.view, windows: 1, tabs: [tab] } }));
  };
  await at(1);
  await at(2);
  await act(async () => come({ png: "one" }));
  studio.run.fail(browserService.picture, { code: "WEB_FAILED", message: "Not in time." });
  await act(async () => vi.advanceTimersByTime(3_000));
  expect(document.querySelector(".browser-phone-picture")).toBeNull();
  expect(document.querySelector(".browser-phone-unpictured")?.textContent).toBe(
    "SBrowser isn't on screen on studio.",
  );
});

test("a tab that went to another page while Browser's window was closed is pictured on a phone once one is back, never as the page before", async () => {
  vi.useFakeTimers();
  const studio = computer("studio", []);
  const at = async (visit: number, windows: number, drawn = windows > 0) => {
    studio.run.on(browserService.picture, () => ({ png: `page${visit}` }));
    studio.run.set(browserService.watch, drawn, { id: "babcdef01" });
    const tab = tabOf({ handle: `h${visit}`, visit });
    await draw([studio], page({ ...studio, view: { ...studio.view, windows, tabs: [tab] } }));
    await act(async () => vi.advanceTimersByTime(3_000));
    return (
      document.querySelector(".browser-phone-picture")?.getAttribute("src") ??
      document.querySelector(".browser-phone-unpictured")?.textContent
    );
  };
  expect(await at(1, 1)).toBe("data:image/png;base64,page1");
  // The page it shows still stands as its window closes.
  expect(await at(1, 0)).toBe("data:image/png;base64,page1");
  expect(await at(2, 0)).toBe("SBrowser isn't on screen on studio.");
  // A window is back, and draws it a moment after.
  expect(await at(2, 1, false)).toBe("S");
  expect(await at(2, 1)).toBe("data:image/png;base64,page2");
});

test("a page's prompt on a phone starts empty, whatever was typed in the one before and cancelled", async () => {
  const studio = computer("studio", []);
  studio.run.on(browserService.answerDialog, () => undefined);
  const asks = (over: Partial<TabView>) =>
    draw([studio], page({ ...studio, view: { ...studio.view, tabs: [tabOf(over)] } }));
  const field = () => document.querySelector<HTMLInputElement>("[role=dialog] input");
  const type = (text: string) =>
    act(async () => {
      const input = field();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const pin = { kind: "prompt", message: "Your PIN?" } as const;
  await asks({ dialog: pin });
  await type("1234");
  // The tab's view comes anew as they type: what they typed stays.
  await asks({ dialog: { ...pin }, title: "Bank" });
  expect(field()?.value).toBe("1234");
  await press("Cancel");
  // The same question at once, with nothing seen between, and once the first has gone.
  await asks({ dialog: { ...pin } });
  expect(field()?.value).toBe("");
  await type("1234");
  await asks({});
  await asks({ dialog: { ...pin } });
  expect(field()?.value).toBe("");
  await type("1234");
  // Another site's, with nothing seen between the two.
  await asks({ url: "https://other.test/", visit: 2, dialog: { ...pin } });
  expect(field()?.value).toBe("");
});

test("a phone says why a tab's page isn't there: on its way, failed, or its computer offline", () => {
  const says = (over: Partial<TabView>, drawn = true) => standing(tabOf(over), "studio", { drawn });
  const failed = (error: string) => says({ loadFailed: { url: "https://shop.test/", error } });
  expect(says({ state: { state: "loading" } })).toBe("Loading on studio.");
  // None of its windows is there to draw the page.
  expect(says({ state: { state: "asleep" } }, false)).toBe("Loads once Browser is open on studio.");
  expect(failed("net::ERR_CONNECTION_REFUSED")).toBe(
    "This site can't be reached. shop.test refused to connect.",
  );
  expect(failed("net::ERR_INTERNET_DISCONNECTED")).toBe("studio is offline.");
  expect(standing(tabOf(), "studio", { drawn: true, profile: "Work" })).toBe(
    "Open in Matter on studio, in Work.",
  );
});
