// @vitest-environment jsdom
// Browser's window parts, drawn as the window draws them and read by role,
// label and visible text.

import { StateWriteFailed } from "@matter/sdk";
import { testClient, testWindowPort } from "@matter/testing";
import { ActionMenu, type MenuGroups, useActionMenu } from "@matter/ui";
import { act, useRef, useState } from "react";
import { type Root, createRoot as reactRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { type Drawn, drawnOf } from "../src/drawn.js";
import { SaveFailed } from "../src/failures.js";
import { browserService, type Suggestion, settings } from "../src/service.js";
import type { Shortcut } from "../src/shortcuts.js";
import { type PageSize, SIZES } from "../src/sizes.js";
import { type BrowserView, noteDestinations, type TabView } from "../src/view.js";
import { AddressBar } from "../ui/AddressBar.js";
import { AgentBar, AgentsElsewhere } from "../ui/AgentBar.js";
import { AnnotateLayer, NotesTray } from "../ui/Annotate.js";
import { afterClosing, goneFront, useHeard, useNewTabAsked } from "../ui/BrowsePlace.js";
import { Downloads } from "../ui/Downloads.js";
import { windowName, workingName } from "../ui/format.js";
import { HistoryPlace } from "../ui/HistoryPlace.js";
import { Favicon } from "../ui/icons.js";
import { MiniPlace } from "../ui/MiniPlace.js";
import { DrawnContext, Hung, hungBox, OverPageContext } from "../ui/over.js";
import { pageMenuGroups } from "../ui/PageMenu.js";
import { NARROW_TOOLBAR, PageTools, pageToolRows, useNarrow } from "../ui/PageTools.js";
import { elapsed, RecordControl, recordingEndedWords } from "../ui/Recording.js";
import { FolderRow } from "../ui/SettingsPage.js";
import { groupsOf, Sidebar } from "../ui/Sidebar.js";
import { grantLabel, grantsShown, SitesPage } from "../ui/SitesPage.js";
import { CustomSize, SizeChip, sizeGroups } from "../ui/Sizes.js";
import {
  PageDialog,
  PageState,
  PasskeyWaiting,
  PermissionWaiting,
  pagePlace,
  Stage,
  sizedBox,
} from "../ui/Stage.js";
import { PageSurface } from "../ui/surface.js";
import { HeldTab, TabGluon } from "../ui/TabGluon.js";
import { TabStrip } from "../ui/TabStrip.js";
import { CLAUDE, DEFAULT_ID, WORK_ID } from "./identities.js";
import { webPages } from "./web-pages.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

/** A window whose person is at Browser's computer, where its pages show:
 * Matter says so of each window, and where nothing says, the kit reads a
 * part as away (`useHere`). Every root here draws in one. */
function createRoot(container: Element): Root {
  const root = reactRoot(container);
  const atComputer = testWindowPort();
  return {
    ...root,
    render: (node) => root.render(atComputer.window(node).element),
    unmount: () => root.unmount(),
  };
}

// jsdom lays nothing out, so it has nothing to scroll into view.
Element.prototype.scrollIntoView = () => undefined;

function addressService(items: Suggestion[]) {
  const run = testWindowPort();
  run.on(browserService.suggest, () => items);
  return run;
}

// jsdom lays nothing out and has no ResizeObserver: a box is measured once, as it is drawn.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

let root: Root | undefined;
let host: HTMLElement | undefined;
let layer: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  layer?.remove();
  layer = undefined;
});

/** A layer over the page, apart from the window, as the stage gives the toolbar. */
function overPage() {
  layer ??= document.body.appendChild(document.createElement("div"));
  return layer;
}

function draw(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}

const named = (element: Element) =>
  (
    element.getAttribute("aria-label") ??
    element
      .getAttribute("aria-labelledby")
      ?.split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ") ??
    element.textContent ??
    ""
  ).trim();
const byRole = (role: string, name: string | RegExp) =>
  [
    ...document.querySelectorAll(
      `[role="${role}"]${role === "button" ? ", button" : role === "textbox" ? ", input, textarea" : role === "region" ? ", section[aria-label]" : ""}`,
    ),
  ].find((element) =>
    typeof name === "string" ? named(element) === name : name.test(named(element)),
  ) as HTMLElement | undefined;

const typeInto = (field: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const key = (element: HTMLElement, name: string, extra: KeyboardEventInit = {}) =>
  act(() => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, ...extra }));
  });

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

test("the address bar shows the page's host, suggests as the person types, and Enter opens the highlighted one", async () => {
  const go = vi.fn();
  const switchTo = vi.fn();
  const items: Suggestion[] = [
    { kind: "go", url: "http://localhost:3000/" },
    { kind: "tab", id: "b000000002", title: "Shop", url: "http://localhost:3000/shop" },
  ];
  const window = draw(
    addressService(items).window(
      <OverPageContext.Provider value={overPage()}>
        <AddressBar
          url="https://www.shop.test/cart?step=2"
          engine="duckduckgo"
          focusRequest={0}
          profile={DEFAULT_ID}
          onGo={go}
          onSwitch={switchTo}
        />
      </OverPageContext.Provider>,
    ).element,
  );
  expect(document.querySelector(".browser-address-shown")?.textContent).toBe(
    "shop.test/cart?step=2",
  );
  const field = byRole("combobox", "Address and search") as HTMLInputElement;
  act(() => field.focus());
  // Focused, it holds the whole address, to read or copy.
  expect(field.value).toBe("https://www.shop.test/cart?step=2");
  await act(async () => typeInto(field, "localhost:3000"));
  const listbox = byRole("listbox", "Suggestions");
  expect(
    [...(listbox?.querySelectorAll('[role="option"]') ?? [])].map((option) => option.textContent),
  ).toEqual(["http://localhost:3000/", "ShopSwitch to tab"]);
  // They hang over the page, so they are drawn in its layer, not beside the bar.
  expect(window.contains(listbox ?? null)).toBe(false);
  key(field, "ArrowDown");
  key(field, "Enter");
  expect(switchTo).toHaveBeenCalledWith("b000000002");
  expect(go).not.toHaveBeenCalled();
});

test("Enter with no suggestion goes to what was typed; Escape puts the address back", async () => {
  const go = vi.fn();
  draw(
    addressService([]).window(
      <AddressBar
        url="https://shop.test/"
        engine="google"
        focusRequest={0}
        profile={DEFAULT_ID}
        onGo={go}
        onSwitch={() => undefined}
      />,
    ).element,
  );
  const field = byRole("combobox", "Address and search") as HTMLInputElement;
  act(() => field.focus());
  await act(async () => typeInto(field, "what is matter"));
  key(field, "Enter");
  expect(go).toHaveBeenCalledWith({ text: "what is matter" });
  act(() => field.focus());
  await act(async () => typeInto(field, "half typed"));
  key(field, "Escape");
  expect(field.value).toBe("https://shop.test/");
});

test("the address bar leaves no wait behind it when it goes right after a blur", () => {
  // Only the bar's kind of wait is faked: jsdom keeps one setInterval for every
  // later animation frame and focus fix, and one started on a fake clock here
  // would never fire again, leaving the rest of this file's frames unrun.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    draw(
      addressService([]).window(
        <AddressBar
          url="https://shop.test/"
          engine="google"
          focusRequest={0}
          profile={DEFAULT_ID}
          onGo={() => undefined}
          onSwitch={() => undefined}
        />,
      ).element,
    );
    const field = byRole("combobox", "Address and search") as HTMLInputElement;
    act(() => field.focus());
    // What else waits (the window's own), so only the blur's wait is counted.
    const waiting = vi.getTimerCount();
    act(() => field.blur());
    act(() => root?.unmount());
    root = undefined;
    expect(vi.getTimerCount()).toBeLessThanOrEqual(waiting);
  } finally {
    vi.useRealTimers();
  }
});

test("an agent's bar says who works here and what it did last, folds its log open, and offers Take over", () => {
  draw(
    <AgentBar
      tab={tab({
        driver: { kind: "agent", agent: CLAUDE },
        agentAt: "acting",
        log: [
          { at: 1, text: "Opened shop.test" },
          { at: 2, text: "Clicked “Checkout”" },
        ],
      })}
      onTakeOver={() => undefined}
      onResume={() => undefined}
    />,
  );
  const bar = byRole("region", "Agent in this tab");
  expect(bar?.textContent).toContain("Matter's agent is working here");
  expect(bar?.textContent).toContain("Clicked “Checkout”");
  expect(bar?.textContent).not.toContain("Opened shop.test");
  act(() => byRole("button", "Show what the agent did")?.click());
  expect(bar?.textContent).toContain("Opened shop.test");
  expect(bar?.textContent?.split("Clicked “Checkout”")).toHaveLength(2);
  expect(byRole("button", "Take over")).toBeDefined();
  act(() =>
    root?.render(
      <AgentBar
        tab={tab({ driver: { kind: "agent", agent: CLAUDE }, agentAt: "working" })}
        onTakeOver={() => undefined}
        onResume={() => undefined}
      />,
    ),
  );
  expect(byRole("region", "Agent in this tab")).toBeUndefined();
  expect(byRole("button", "Take over")).toBeUndefined();
});

test("once the person took over, the bar offers Resume; with nobody else in the tab it shows nothing", () => {
  const resume = vi.fn();
  draw(
    <AgentBar
      tab={tab({ driver: { kind: "person", from: CLAUDE } })}
      onTakeOver={() => undefined}
      onResume={resume}
    />,
  );
  expect(document.body.textContent).toContain("You took over from Matter's agent");
  act(() => byRole("button", "Resume")?.click());
  expect(resume).toHaveBeenCalled();
  act(() => root?.render(<AgentBar tab={tab()} onTakeOver={() => undefined} onResume={resume} />));
  expect(document.querySelector('[aria-label="Agent in this tab"]')).toBeNull();
});

test("the tray lists notes by number, removes one, and sends them to the conversation chosen", async () => {
  const send = vi.fn(async () => undefined);
  const remove = vi.fn();
  const notes = [
    {
      id: "n1",
      n: 1,
      comment: "Bigger",
      area: { x: 0, y: 0, width: 1, height: 1 },
      visit: 1,
      image: true,
      source: { component: "CartRow", file: "/app/src/cart/Row.tsx", line: 42 },
    },
    {
      id: "n2",
      n: 2,
      comment: "Old page",
      area: { x: 0, y: 0, width: 1, height: 1 },
      visit: 0,
      image: false,
    },
  ];
  draw(
    <NotesTray
      tab={tab({ notes })}
      conversations={[
        { to: "matter-card", title: "Matter's agent" },
        { to: "projects-1", title: "Website" },
      ]}
      onEdit={() => undefined}
      onRemove={remove}
      onSend={send}
    />,
  );
  expect(byRole("button", "Add to message")).toBeTruthy();
  choose("Conversation", "Website");
  // A note made before the page changed says so, and one Matter couldn't picture says so.
  expect(byRole("button", "Old page")?.title).toBe("Made before this page changed · Edit");
  expect(
    [...(byRole("region", "Notes")?.querySelectorAll("li") ?? [])].map((row) => row.textContent),
  ).toEqual(["1BiggerCartRow · cart/Row.tsx:42", "2Old pageNo picture"]);
  // What a local development build said a note shows, in full where the row cuts it.
  expect(document.querySelector(".browser-tray-source")?.getAttribute("title")).toBe(
    "From the page's development build: CartRow · /app/src/cart/Row.tsx:42",
  );
  act(() => byRole("button", "Remove note 2")?.click());
  expect(remove).toHaveBeenCalledWith("n2");
  await act(async () => byRole("button", "Add to message")?.click());
  expect(send).toHaveBeenCalledWith("projects-1");
});

test("notes can always go to Matter's agent, and to each agent that used Browser once it has", async () => {
  const send = vi.fn(async () => undefined);
  const front = tab({
    notes: [
      {
        id: "n1",
        n: 1,
        comment: "Here",
        area: { x: 0, y: 0, width: 1, height: 1 },
        visit: 1,
        image: true,
      },
    ],
  });
  const tray = (agents: { id: string; name: string }[]) => (
    <NotesTray
      tab={front}
      conversations={noteDestinations(front, agents)}
      onEdit={() => undefined}
      onRemove={() => undefined}
      onSend={send}
    />
  );
  draw(tray([]));
  const add = byRole("button", "Add to message for Matter's agent") as HTMLButtonElement;
  expect(add.disabled).toBe(false);
  await act(async () => add.click());
  expect(send).toHaveBeenCalledWith(undefined);
  await act(async () => root?.render(tray([{ id: "new-agent", name: "New agent" }])));
  choose("Conversation", "New agent");
  await act(async () => byRole("button", "Add to message")?.click());
  expect(send).toHaveBeenCalledWith("new-agent");
});

/** The notes layer over a page's view 1000×700 at the window's corner, as jsdom lays nothing out. */
function drawLayer(
  over: Partial<TabView> = {},
  drawn: Drawn = drawnOf({ zoom: over.zoom ?? 1 }, 1),
) {
  // Where the page says a mark is: here, the box as drawn, its view 7,9 into the page.
  const mark = vi.fn(async (shown: { x: number; y: number; width: number; height: number }) => ({
    area: shown,
    at: MARKED_AT,
  }));
  const add = vi.fn(async (_comment: string, _marked: object, _visit: number) => true);
  const measured = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(0, 0, 1000, 700));
  // jsdom has no pointer capture.
  HTMLElement.prototype.setPointerCapture = () => undefined;
  const host = draw(
    <DrawnContext.Provider value={drawn}>
      <AnnotateLayer
        tab={tab({ handle: "h1", visit: 4, ...over })}
        on
        onMark={mark}
        onAdd={add}
        onLeave={() => undefined}
      />
    </DrawnContext.Provider>,
  );
  const layer = host.firstElementChild as HTMLElement;
  const pointer = (type: string, x: number, y: number, id = 1) =>
    act(() => {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
      Object.defineProperty(event, "pointerId", { value: id });
      layer.dispatchEvent(event);
    });
  const asking = () => !!document.querySelector('form[aria-label="New note"]');
  /** Writes the person's words in the note's field and adds it. */
  const write = async (words: string) => {
    const field = byRole("textbox", "Your note") as HTMLTextAreaElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        field,
        words,
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => byRole("button", "Add note")?.click());
  };
  return { add, mark, host, pointer, asking, write, done: () => measured.mockRestore() };
}

const MARKED_AT = { pageX: 7, pageY: 9 };

test("adding notes: a click picks the area around it, a drag the box it drew, each with the page as shown and nothing named", async () => {
  const { add, mark, host, pointer, asking, write, done } = drawLayer();
  // Pointing shows nothing: no box, no name.
  pointer("pointermove", 500, 300);
  expect(host.textContent).toBe("");
  pointer("pointerdown", 500, 300);
  pointer("pointerup", 502, 301);
  // The note's field asks only for the person's words.
  expect(document.querySelector('form[aria-label="New note"]')?.textContent).toBe("CancelAdd note");
  await write("Make this bigger");
  expect(mark).toHaveBeenLastCalledWith({ x: 382, y: 221, width: 240, height: 160 });
  expect(add).toHaveBeenLastCalledWith(
    "Make this bigger",
    { area: { x: 382, y: 221, width: 240, height: 160 }, at: MARKED_AT },
    4,
  );
  expect(asking()).toBe(false);
  pointer("pointerdown", 300, 400);
  pointer("pointermove", 200, 300);
  pointer("pointerup", 100, 250);
  await write("Too cramped");
  expect(add).toHaveBeenLastCalledWith(
    "Too cramped",
    { area: { x: 100, y: 250, width: 200, height: 150 }, at: MARKED_AT },
    4,
  );
  done();
});

// `k`: the place's pixels to one of the page's view. The last two were
// measured on a real page (`test/drawn.test.ts`): laid out as a phone with no
// viewport tag, at 125%, the page is drawn at its own scale, unzoomed; as a
// tablet with one, at 80% and 0.463 of its size, at the fit alone.
for (const { said, page, fit, k } of [
  { said: "at 100%", page: { zoom: 1 }, fit: 1, k: 1 },
  {
    said: "at 100%, 0.75 of a laptop's size",
    page: { zoom: 1, size: SIZES.laptop },
    fit: 0.75,
    k: 0.75,
  },
  {
    said: "at 100%, 0.5 of a laptop's size",
    page: { zoom: 1, size: SIZES.laptop },
    fit: 0.5,
    k: 0.5,
  },
  {
    said: "at 200%, 0.5 of a laptop's size",
    page: { zoom: 2, size: SIZES.laptop },
    fit: 0.5,
    k: 1,
  },
  {
    said: "at 125% as a phone with no viewport tag",
    page: { zoom: 1.25, size: SIZES.phone, pageScale: 0.3979591727256775 },
    fit: 1,
    k: 0.3979591727256775,
  },
  {
    said: "at 80% as a tablet, 0.463 of its size",
    page: { zoom: 0.8, size: SIZES.tablet, pageScale: 1 },
    fit: 0.463,
    k: 0.463,
  },
])
  test(`a drag on a page drawn ${said} asks the page where the box it drew is, and a pin sits where the page draws its note`, async () => {
    const drawn = drawnOf(page, fit);
    const note = {
      id: "n1",
      n: 1,
      comment: "Here",
      area: { x: 400, y: 200, width: 100, height: 80 },
      visit: 4,
      image: true,
    };
    const { mark, pointer, done } = drawLayer({ ...page, notes: [note] }, drawn);
    pointer("pointerdown", 200, 100);
    pointer("pointermove", 250, 140);
    pointer("pointerup", 250, 140);
    // The box as the window drew it: the page says where that is (`markNote`).
    expect(mark).toHaveBeenLastCalledWith({ x: 200, y: 100, width: 50, height: 40 });
    const pin = document.querySelector<HTMLElement>(".browser-pin");
    // A style keeps a length to two places.
    expect([parseFloat(pin?.style.left ?? ""), parseFloat(pin?.style.top ?? "")]).toEqual([
      expect.closeTo(Math.max(500 * k, 12), 2),
      expect.closeTo(Math.max(200 * k, 12), 2),
    ]);
    done();
  });

test("the agent's pointer shows where it acted, where the page draws that point", () => {
  const pages = webPages();
  const working = tab({
    handle: "h-work",
    size: SIZES.phone,
    driver: { kind: "agent", agent: { id: "a", name: "Matter's agent" } },
    pointer: { x: 100, y: 40, at: 1 },
  });
  draw(
    pages.wrap(<PageSurface tab={working} title="Cart" focus={0} drawn={drawnOf(working, 0.5)} />),
  );
  const pointer = document.querySelector<HTMLElement>(".browser-driving-pointer");
  expect([pointer?.style.getPropertyValue("--x"), pointer?.style.getPropertyValue("--y")]).toEqual([
    "50px",
    "20px",
  ]);
});

test("the agent's pointer, on a page laid out as a phone at 125% with no viewport tag, is drawn on the button it pressed", () => {
  const pages = webPages();
  // Measured on a real page: the button at 100,200 160×48 of its view was
  // drawn at 40,80 63×18 of the place (`test/drawn.test.ts`).
  const working = tab({
    handle: "h-work",
    size: SIZES.phone,
    zoom: 1.25,
    pageScale: 0.3979591727256775,
    driver: { kind: "agent", agent: { id: "a", name: "Matter's agent" } },
    pointer: { x: 180, y: 224, at: 1 },
  });
  draw(
    pages.wrap(<PageSurface tab={working} title="Cart" focus={0} drawn={drawnOf(working, 1)} />),
  );
  const pointer = document.querySelector<HTMLElement>(".browser-driving-pointer");
  const at = ["--x", "--y"].map((name) => parseFloat(pointer?.style.getPropertyValue(name) ?? ""));
  expect(Math.abs((at[0] ?? 0) - (40 + 63 / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs((at[1] ?? 0) - (80 + 18 / 2))).toBeLessThanOrEqual(1);
});

test("a mark the page couldn't say adds nothing, and the note waits to be marked again", async () => {
  const { add, mark, pointer, asking, write, done } = drawLayer();
  mark.mockResolvedValueOnce(undefined as never);
  pointer("pointerdown", 500, 300);
  pointer("pointerup", 500, 300);
  await write("Here");
  expect(add).not.toHaveBeenCalled();
  expect(asking()).toBe(true);
  done();
});

test("a drag the system cancels, or whose pointer is lost, ends there; another pointer's release finishes nothing", () => {
  const { pointer, asking, done } = drawLayer();
  pointer("pointerdown", 100, 100);
  pointer("pointermove", 300, 250);
  pointer("pointercancel", 300, 250);
  pointer("pointermove", 400, 400);
  pointer("pointerup", 400, 400);
  expect(asking()).toBe(false);
  pointer("pointerdown", 100, 100);
  pointer("pointermove", 300, 250);
  pointer("lostpointercapture", 300, 250);
  pointer("pointerup", 300, 250);
  expect(asking()).toBe(false);
  pointer("pointerdown", 100, 100);
  pointer("pointerup", 300, 250, 2);
  expect(asking()).toBe(false);
  pointer("pointerup", 300, 250);
  expect(asking()).toBe(true);
  done();
});

test("a tab paused for the person and a page's question waiting on an agent's tab say what to press", () => {
  draw(
    <TabStrip
      tabs={[tab({ id: "babcdef02", title: "Docs", driver: { kind: "person", from: CLAUDE } })]}
      profiles={[{ id: DEFAULT_ID, name: "Default", default: true as const }]}
      front="babcdef02"
      onPick={() => undefined}
      onClose={() => undefined}
      onMove={() => undefined}
      onNew={() => undefined}
    />,
  );
  expect(document.querySelector('[title="Paused until you press Resume"]')).toBeTruthy();
  act(() =>
    root?.render(
      <PermissionWaiting
        tab={tab({
          permission: { kind: "permission", permissions: ["location"], site: "https://a.test:443" },
        })}
      />,
    ),
  );
  expect(document.body.textContent).toBe("a.test wants to use your location. Take over to answer.");
  act(() =>
    root?.render(
      <PermissionWaiting
        tab={tab({ permission: { kind: "external-app", site: "https://a.test:443" } })}
      />,
    ),
  );
  expect(document.body.textContent).toBe("a.test wants to open another app. Take over to answer.");
});

test("a page's dialog is named by its site and answered by the person", () => {
  const answer = vi.fn();
  draw(
    <PageDialog
      tab={tab({ dialog: { kind: "prompt", message: "Your name?", defaultText: "Sam" } })}
      onAnswer={answer}
    />,
  );
  const dialog = byRole("alertdialog", "shop.test says");
  expect(dialog?.textContent).toContain("Your name?");
  const field = byRole("textbox", "Your answer") as HTMLInputElement;
  expect(field.value).toBe("Sam");
  typeInto(field, "Sam Lee");
  act(() => byRole("button", "OK")?.click());
  expect(answer).toHaveBeenCalledWith(true, "Sam Lee");
  key(dialog as HTMLElement, "Escape");
  expect(answer).toHaveBeenLastCalledWith(false);
});

test("tabs carry an agent's mark while it works, and each close button names its tab", () => {
  const close = vi.fn();
  draw(
    <TabStrip
      tabs={[
        tab(),
        tab({ id: "babcdef02", title: "Docs", driver: { kind: "agent", agent: CLAUDE } }),
      ]}
      profiles={[{ id: DEFAULT_ID, name: "Default", default: true as const }]}
      front="babcdef01"
      onPick={() => undefined}
      onClose={close}
      onMove={() => undefined}
      onNew={() => undefined}
    />,
  );
  expect(document.querySelector('[aria-label="Matter\'s agent is working here"]')).toBeTruthy();
  // The agent's name is on its tab, not only in a tooltip.
  expect(byRole("tab", /Docs/)?.textContent).toBe(
    "Matter's agent is working hereDocsMatter's agent",
  );
  expect(byRole("tab", /Cart/)?.getAttribute("aria-selected")).toBe("true");
  act(() => byRole("button", "Close Docs")?.click());
  expect(close).toHaveBeenCalledWith("babcdef02");
});

test("an agent at work in a tab behind is said over the stage, with what it did and Go to tab; in front, or idle, nothing is; the window's name says who works", () => {
  const show = vi.fn();
  const docs = tab({
    id: "babcdef02",
    title: "Docs",
    driver: { kind: "agent", agent: CLAUDE },
    agentAt: "acting",
    log: [{ at: 5, text: "Clicked “Submit”" }],
  });
  const tabs = [tab(), docs];
  draw(<AgentsElsewhere tabs={tabs} front="babcdef01" onShow={show} />);
  const line = byRole("region", "Agent at work in another tab");
  expect(line?.textContent).toBe("Matter's agent is working in Docs · Clicked “Submit”Go to tab");
  act(() => byRole("button", "Go to tab")?.click());
  expect(show).toHaveBeenCalledWith("babcdef02");
  expect(workingName("Cart", tabs)).toBe("Cart · Matter's agent working");
  // Its tab in front says it on the page instead; an agent gone quiet isn't at work.
  act(() => root?.render(<AgentsElsewhere tabs={tabs} front="babcdef02" onShow={show} />));
  expect(byRole("region", "Agent at work in another tab")).toBeUndefined();
  const { agentAt: _, ...quiet } = docs;
  act(() =>
    root?.render(<AgentsElsewhere tabs={[tab(), quiet]} front="babcdef01" onShow={show} />),
  );
  expect(byRole("region", "Agent at work in another tab")).toBeUndefined();
  expect(workingName("Cart", [tab(), quiet])).toBe("Cart");
  // Every tab it drives behind counts, as the tab list marks them, though
  // only one was acted in lately.
  const more = ["babcdef03", "babcdef04"].map((id) => ({ ...quiet, id, title: id }));
  act(() =>
    root?.render(<AgentsElsewhere tabs={[tab(), docs, ...more]} front="babcdef01" onShow={show} />),
  );
  expect(byRole("region", "Agent at work in another tab")?.textContent).toBe(
    "Matter's agent is working in 3 tabsGo to tab",
  );
});

test("the sidebar groups tabs by profile, in the person's order, and its search reads titles and addresses", () => {
  const profiles = [
    { id: DEFAULT_ID, name: "Default", default: true as const },
    { id: WORK_ID, name: "Work" },
  ];
  const tabs = [
    tab({ id: "b0000000b", title: "Jira", profile: WORK_ID }),
    tab({ id: "b0000000a", title: "Bank", url: "https://bank.test/" }),
  ];
  expect(
    groupsOf(tabs, profiles, "").map((group) => [group.name, group.tabs.map((each) => each.id)]),
  ).toEqual([
    ["Default", ["b0000000a"]],
    ["Work", ["b0000000b"]],
  ]);
  expect(
    groupsOf(tabs, profiles, "bank.test").map((group) => group.tabs.map((each) => each.id)),
  ).toEqual([["b0000000a"]]);
});

test("the person's answers read plainly, filtered by kind and words", () => {
  const grants = [
    { profile: DEFAULT_ID, site: "https://a.test", kind: "agents" as const, allowed: true },
    { profile: DEFAULT_ID, site: "https://meet.test", kind: "camera" as const, allowed: false },
  ];
  expect(grants.map(grantLabel)).toEqual(["Agents can work here: Allowed", "Camera: Blocked"]);
  expect(grantsShown(grants, "", "camera").map((each) => each.site)).toEqual(["https://meet.test"]);
  expect(grantsShown(grants, "a.test agents", "all").map((each) => each.site)).toEqual([
    "https://a.test",
  ]);
});

test("two Browser windows with one tab in front: each draws a place for its page, and where it shows is Matter's to say, in Matter's words", () => {
  const page = tab({ handle: "h-cart", title: "Cart" });
  const pages = webPages();
  const Window = () =>
    pages.wrap(
      <Stage tabs={[page]} front={page}>
        {null}
      </Stage>,
    );
  const first = draw(<Window />);
  const secondRoot = document.createElement("div");
  document.body.append(secondRoot);
  const second = createRoot(secondRoot);
  act(() => second.render(<Window />));
  expect(pages.places("h-cart")).toEqual(["elsewhere", "here"]);
  // Browser says nothing of its own where the page isn't: Matter's words, and its Show here.
  expect(first.textContent).toBe("Shown in BrowserShow here");
  act(() =>
    [...first.querySelectorAll("button")].find((each) => named(each) === "Show here")?.click(),
  );
  expect(pages.places("h-cart")).toEqual(["elsewhere", "here"]);
  expect(secondRoot.textContent).toContain("Shown in Browser");
  // Closing the window that shows it leaves it to the other.
  act(() => root?.unmount());
  expect(pages.places("h-cart")).toEqual(["here"]);
  act(() => second.unmount());
  secondRoot.remove();
});
/** Browser's service as a window reaches it, its reads answered when the test says. */
function windowService(profiles: BrowserView["profiles"]) {
  const view = { profiles, tabs: [], downloads: [], grants: 0 } as unknown as BrowserView;
  const pending = new Map<
    string,
    { resolve(value: unknown): void; reject(error: unknown): void }
  >();
  const asked: { method: string; input: Record<string, unknown> }[] = [];
  const reply = (method: string) => (input: Record<string, unknown>) => {
    asked.push({ method, input });
    return new Promise((resolve, reject) =>
      pending.set(`${method} ${input.profile}`, { resolve, reject }),
    );
  };
  const service = {
    grants: reply("grants"),
    pages: reply("pages"),
    answer: reply("answer"),
    open: reply("open"),
    forgetPage: reply("forgetPage"),
  };
  const services = testWindowPort();
  for (const [name, handler] of Object.entries(service)) {
    services.on(browserService[name as keyof typeof service] as never, handler as never);
  }
  services.set(browserService.view, view);
  const answer = (method: string, profile: string, value: unknown) =>
    act(async () => pending.get(`${method} ${profile}`)?.resolve(value));
  const refuse = (method: string, profile: string, error: unknown) =>
    act(async () => pending.get(`${method} ${profile}`)?.reject(error));
  return { services, asked, answer, refuse };
}

const PROFILES = [
  { id: DEFAULT_ID, name: "Default", default: true as const },
  { id: WORK_ID, name: "Work" },
];

const menu = (name: string) => byRole("button", name) as HTMLButtonElement | undefined;
const openMenu = (name: string) => {
  const trigger = menu(name);
  expect(trigger).toBeDefined();
  act(() => trigger?.click());
};
const choose = (name: string, option: string) => {
  openMenu(name);
  const choice = byRole("option", option);
  expect(choice).toBeDefined();
  act(() => choice?.click());
};

test("each answer in Sites is a menu in plain words that switches it or has the site asked again, its filters labelled, and says when it wasn't saved", async () => {
  const { services, asked, answer, refuse } = windowService(PROFILES);
  draw(services.window(<SitesPage />).element);
  await answer("grants", DEFAULT_ID, [
    { profile: DEFAULT_ID, site: "https://a.test:443", kind: "agents", allowed: false },
    { profile: DEFAULT_ID, site: "https://b.test:443", kind: "camera", allowed: true },
  ]);
  expect(menu("a.test: Agents can work here")?.textContent).toBe("Blocked");
  expect(menu("b.test: Camera")?.textContent).toBe("Allowed");
  openMenu("a.test: Agents can work here");
  expect([...document.querySelectorAll('[role="option"]')].map(named)).toEqual([
    "Allowed",
    "Blocked",
    "Ask again",
  ]);
  key(menu("a.test: Agents can work here") as HTMLElement, "Escape");
  // The filters say what they pick, so the profile Default is no answer.
  expect(menu("Profile")?.textContent).toBe("Default");
  openMenu("Permission");
  expect([...document.querySelectorAll('[role="option"]')].map(named)).toEqual([
    "All",
    "Agents can work here",
    "Camera",
    "Microphone",
    "Location",
    "Paste from clipboard",
    "Copy to clipboard",
    "Lock the pointer",
  ]);
  act(() => byRole("option", "Camera")?.click());
  expect(menu("a.test: Agents can work here")).toBeUndefined();
  choose("Permission", "All");
  // An answer whose write failed fails the person's change, which says so.
  choose("a.test: Agents can work here", "Allowed");
  await refuse("answer", DEFAULT_ID, new StateWriteFailed({ file: "grants.json" }));
  expect(document.body.textContent).toContain("The change couldn't be saved.");
  choose("a.test: Agents can work here", "Ask again");
  expect(asked.filter((each) => each.method === "answer").map((each) => each.input)).toEqual([
    { profile: DEFAULT_ID, site: "https://a.test:443", kind: "agents", answer: "allowed" },
    { profile: DEFAULT_ID, site: "https://a.test:443", kind: "agents", answer: "default" },
  ]);
});

test("Sites lets nothing act on one profile's answers while another's are being read", async () => {
  const { services, answer } = windowService(PROFILES);
  draw(services.window(<SitesPage />).element);
  await answer("grants", DEFAULT_ID, [
    { profile: DEFAULT_ID, site: "https://a.test:443", kind: "agents", allowed: false },
  ]);
  const row = () => menu("a.test: Agents can work here");
  expect(row()?.disabled).toBe(false);
  choose("Profile", "Work");
  // Work's answers aren't read yet: Default's can't be acted on meanwhile.
  expect(row()?.disabled ?? true).toBe(true);
  await answer("grants", WORK_ID, []);
  expect(row()).toBeUndefined();
  expect(document.body.textContent).toContain("No site has asked for anything yet.");
});

test("Sites says when a profile's answers couldn't be read, with Try again, and its rows work once they are", async () => {
  const { services, asked, answer, refuse } = windowService(PROFILES);
  draw(services.window(<SitesPage />).element);
  await answer("grants", DEFAULT_ID, [
    { profile: DEFAULT_ID, site: "https://a.test:443", kind: "agents", allowed: false },
  ]);
  choose("Profile", "Work");
  await refuse("grants", WORK_ID, new SaveFailed({ cause: undefined }));
  expect(byRole("alert", /couldn't be saved/)).toBeDefined();
  // Default's answers stay in sight, unusable, while Work's aren't read.
  const row = menu;
  expect(row("a.test: Agents can work here")?.disabled ?? true).toBe(true);
  act(() => byRole("button", "Try again")?.click());
  expect(asked.filter((each) => each.method === "grants").map((each) => each.input)).toEqual([
    { profile: DEFAULT_ID },
    { profile: WORK_ID },
    { profile: WORK_ID },
  ]);
  await answer("grants", WORK_ID, [
    { profile: WORK_ID, site: "https://b.test:443", kind: "camera", allowed: true },
  ]);
  expect(byRole("alert", /couldn't be read/)).toBeUndefined();
  expect(byRole("button", "Try again")).toBeUndefined();
  expect(row("b.test: Camera")?.disabled).toBe(false);
});

test("History's Show older adds the pages before the newest, and Remove takes one off", async () => {
  const { services, asked, answer } = windowService(PROFILES);
  const now = Date.now();
  const page = (title: string, last: number) => ({
    url: `https://${title.toLowerCase()}.test/`,
    title,
    last,
    visits: 1,
  });
  draw(
    services.window(<HistoryPlace client={testClient()} params={{ profile: DEFAULT_ID }} />, {
      at: { view: "browse", params: {} },
    }).element,
  );
  await answer("pages", DEFAULT_ID, { pages: [page("Newer", now)], more: true });
  act(() => byRole("button", "Show older")?.click());
  expect(asked.at(-1)).toEqual({
    method: "pages",
    input: { profile: DEFAULT_ID, query: "", before: now },
  });
  await answer("pages", DEFAULT_ID, { pages: [page("Older", now - 1)], more: false });
  // Each page's row is named by its Remove.
  const rows = () =>
    [...document.querySelectorAll("button[aria-label$=' from history']")].map((each) =>
      each.getAttribute("aria-label"),
    );
  expect(rows()).toEqual(["Remove Newer from history", "Remove Older from history"]);
  expect(byRole("button", "Show older")).toBeUndefined();
  act(() => byRole("button", "Remove Older from history")?.click());
  await answer("forgetPage", DEFAULT_ID, undefined);
  expect(rows()).toEqual(["Remove Newer from history"]);
});

test("Show older asks once while it waits, and what it brings for a profile left behind changes nothing", async () => {
  const { services, asked, answer } = windowService(PROFILES);
  const now = Date.now();
  const page = (title: string, last: number) => ({
    url: `https://${title.toLowerCase()}.test/`,
    title,
    last,
    visits: 1,
  });
  const history = (profile: string) =>
    services.window(<HistoryPlace client={testClient()} params={{ profile }} />, {
      at: { view: "browse", params: {} },
    }).element;
  draw(history(DEFAULT_ID));
  await answer("pages", DEFAULT_ID, { pages: [page("Newer", now)], more: true });
  act(() => byRole("button", "Show older")?.click());
  act(() => byRole("button", "Show older")?.click());
  const older = () => asked.filter((each) => each.input.before !== undefined);
  expect(older()).toHaveLength(1);
  expect(byRole("button", "Show older")?.matches(":disabled")).toBe(true);
  // The person moves to Work and removes one of its pages before Default's older ones come.
  act(() => root?.render(history(WORK_ID)));
  await answer("pages", WORK_ID, {
    pages: [page("Kept", now), page("Gone", now - 1)],
    more: false,
  });
  act(() => byRole("button", "Remove Gone from history")?.click());
  await answer("forgetPage", WORK_ID, undefined);
  await answer("pages", DEFAULT_ID, { pages: [page("Older", now - 2)], more: false });
  const rows = () =>
    [...document.querySelectorAll("button[aria-label$=' from history']")].map((each) =>
      each.getAttribute("aria-label"),
    );
  expect(rows()).toEqual(["Remove Kept from history"]);
});

test("History lets nothing open one profile's pages while another's are being read", async () => {
  const { services, asked, answer } = windowService(PROFILES);
  const page = { url: "https://a.test/", title: "A", last: Date.now(), visits: 1 };
  const historyOf = (profile: string) =>
    services.window(<HistoryPlace client={testClient()} params={{ profile }} />, {
      at: { view: "browse", params: {} },
    }).element;
  draw(historyOf(DEFAULT_ID));
  await answer("pages", DEFAULT_ID, { pages: [page], more: false });
  const row = () => byRole("button", /^\d.*A/) as HTMLButtonElement | undefined;
  expect(row()?.disabled).toBe(false);
  act(() => root?.render(historyOf(WORK_ID)));
  expect(row()?.disabled ?? true).toBe(true);
  row()?.click();
  expect(asked.filter((each) => each.method === "open")).toEqual([]);
});

test("a tab's icon is the page's own, or the globe once it doesn't load", () => {
  const shown = draw(<Favicon src="https://a.test/icon.png" />);
  const image = shown.querySelector("img");
  expect(image?.getAttribute("src")).toBe("https://a.test/icon.png");
  act(() => {
    image?.dispatchEvent(new Event("error"));
  });
  expect(shown.querySelector("img")).toBeNull();
  expect(shown.querySelector("svg")).not.toBeNull();
});

test("a window asked for a new tab, as the palette's New tab asks, opens one once it has its tabs, and once per ask", () => {
  const opened: number[] = [];
  function Window({ asked, ready }: { asked: boolean; ready: boolean }) {
    useNewTabAsked(asked, ready, () => opened.push(opened.length));
    return null;
  }
  draw(<Window asked ready={false} />);
  expect(opened).toEqual([]);
  act(() => root?.render(<Window asked ready />));
  act(() => root?.render(<Window asked ready />));
  expect(opened).toHaveLength(1);
  // Its tab shown, the place no longer asks; a later ask opens another.
  act(() => root?.render(<Window asked={false} ready />));
  act(() => root?.render(<Window asked ready />));
  expect(opened).toHaveLength(2);
});

test("a sidebar row is the page's name on one line with its site beside it, and the window is named site and page", () => {
  draw(
    <Sidebar
      tabs={[
        tab({
          id: "b0000000d",
          title: "Inbox (3) - sam.harlowe@example.com - Gmail",
          url: "https://mail.google.com/mail/u/0/#inbox",
        }),
      ]}
      profiles={[{ id: DEFAULT_ID, name: "Default", default: true as const }]}
      front="b0000000d"
      onPick={() => undefined}
      onClose={() => undefined}
      onNew={() => undefined}
    />,
  );
  const row = byRole("button", /Inbox/) as HTMLElement;
  expect(row.textContent).toBe("Inbox (3) - Gmailmail.google.com");
  act(() => root?.unmount());
  draw(
    <Sidebar
      tabs={[tab({ id: "b0000000e", title: "", url: "https://nope.invalid/" })]}
      profiles={[{ id: DEFAULT_ID, name: "Default", default: true as const }]}
      front="b0000000e"
      onPick={() => undefined}
      onClose={() => undefined}
      onNew={() => undefined}
    />,
  );
  // A page with no title of its own is named by its address, once.
  expect((byRole("button", /nope/) as HTMLElement).textContent).toBe("nope.invalid");
  expect(document.body.textContent).not.toContain("sam.harlowe");
  expect(windowName(tab({ title: "Inbox (3) - Gmail", url: "https://mail.google.com/" }))).toBe(
    "mail.google.com · Inbox (3) - Gmail",
  );
});

test("New tab is an icon beside the sidebar's search, with no tab and with many", () => {
  const profiles = [{ id: DEFAULT_ID, name: "Default", default: true as const }];
  for (const tabs of [[], [tab({ id: "b-one" }), tab({ id: "b-two", title: "Two" })]]) {
    let asked = 0;
    draw(
      <Sidebar
        tabs={tabs}
        profiles={profiles}
        front={tabs[0]?.id}
        onPick={() => undefined}
        onClose={() => undefined}
        onNew={() => {
          asked += 1;
        }}
      />,
    );
    const button = byRole("button", "New tab") as HTMLButtonElement;
    expect(button.textContent).toBe("");
    expect(button.parentElement?.contains(byRole("textbox", "Search tabs") ?? null)).toBe(true);
    act(() => button.click());
    expect(asked).toBe(1);
    act(() => root?.unmount());
    host?.remove();
  }
});

test("a page that didn't load shows what happened and Try again, which loads its address again", () => {
  const tried: unknown[] = [];
  draw(
    <PageState
      tab={tab({
        url: "https://nope.invalid/",
        loadFailed: { url: "https://nope.invalid/", error: "net::ERR_NAME_NOT_RESOLVED" },
      })}
      recent={undefined}
      onReload={(press) => tried.push(["reload", press])}
      onOpen={(url, press) => tried.push([url, press])}
    />,
  );
  expect(document.querySelector("h2")?.textContent).toBe("nope.invalid could not be found");
  expect(document.querySelector('[role="alert"] p')).toBeNull();
  // Chromium's code is for agents and logs, not something the person acts on.
  expect(document.body.textContent).not.toContain("ERR_");
  act(() => byRole("button", "Try again")?.click());
  // The person's press: it may take the tab from an agent.
  expect(tried).toEqual([["https://nope.invalid/", true]]);
});

test("an offline page tries again by itself once the network is back, which is no press of the person's", () => {
  const tried: unknown[] = [];
  draw(
    <PageState
      tab={tab({
        url: "https://a.test/",
        loadFailed: { url: "https://a.test/", error: "net::ERR_INTERNET_DISCONNECTED" },
      })}
      recent={undefined}
      onReload={(press) => tried.push(["reload", press])}
      onOpen={(url, press) => tried.push([url, press])}
    />,
  );
  act(() => {
    window.dispatchEvent(new Event("online"));
  });
  expect(tried).toEqual([["https://a.test/", false]]);
});

test("a passkey request says what Browser can use, and Use another way gives the site its other ways", () => {
  const chosen: string[] = [];
  draw(
    <PasskeyWaiting tab={tab({ passkey: true })} onElsewhere={() => chosen.push("elsewhere")} />,
  );
  expect(document.body.textContent).toContain(
    "This site asks for a passkey. Browser can use a security key plugged into this computer, but not passkeys saved in iCloud Keychain or on your phone yet.",
  );
  act(() => byRole("button", "Use another way")?.click());
  expect(chosen).toEqual(["elsewhere"]);
});

test("a shortcut pressed in a page is done once, by the window showing that tab", () => {
  const done: string[] = [];
  function Window({
    pressed,
    front,
    last,
  }: {
    pressed?: { tab: string; shortcut: Shortcut; n: number };
    front: string;
    last: boolean;
  }) {
    useHeard(pressed, front, last, ({ shortcut }) => done.push(shortcut));
    return null;
  }
  draw(<Window front="b1" last pressed={{ tab: "b1", shortcut: "address", n: 1 }} />);
  act(() =>
    root?.render(<Window front="b1" last pressed={{ tab: "b1", shortcut: "address", n: 1 }} />),
  );
  expect(done).toEqual(["address"]);
  // Another tab's press, or one for a window not used last, isn't this one's.
  act(() =>
    root?.render(<Window front="b1" last pressed={{ tab: "b2", shortcut: "reload", n: 2 }} />),
  );
  act(() =>
    root?.render(
      <Window front="b1" last={false} pressed={{ tab: "b1", shortcut: "reload", n: 3 }} />,
    ),
  );
  expect(done).toEqual(["address"]);
  // The page comes to show here after: what was pressed while it showed elsewhere isn't done again.
  act(() =>
    root?.render(<Window front="b1" last pressed={{ tab: "b1", shortcut: "reload", n: 3 }} />),
  );
  expect(done).toEqual(["address"]);
  act(() =>
    root?.render(<Window front="b1" last pressed={{ tab: "b1", shortcut: "find", n: 4 }} />),
  );
  expect(done).toEqual(["address", "find"]);
});

test("the page asked for takes the keys, as after going to an address, once it shows here, and once per ask", () => {
  const page = tab({ handle: "h-cart" });
  const pages = webPages();
  const Window = ({ focus }: { focus?: { tab: string; n: number } }) =>
    pages.wrap(
      <Stage tabs={[page]} front={page} focusPage={focus}>
        {null}
      </Stage>,
    );
  draw(<Window />);
  expect(pages.focusRequests).toEqual([]);
  act(() => root?.render(<Window focus={{ tab: page.id, n: 1 }} />));
  expect(pages.focusRequests).toEqual(["h-cart"]);
  // Drawn again with the same ask, it doesn't take the keys back.
  act(() => root?.render(<Window focus={{ tab: page.id, n: 1 }} />));
  expect(pages.focusRequests).toEqual(["h-cart"]);
  act(() => root?.render(<Window focus={{ tab: page.id, n: 2 }} />));
  expect(pages.focusRequests).toEqual(["h-cart", "h-cart"]);
});
test("closing a tab hands the keys to the next one's page, or to the address bar once none is left", () => {
  const tabs = [tab({ id: "b1" }), tab({ id: "b2" }), tab({ id: "b3" })];
  expect(afterClosing(tabs, "b2", "b2")).toEqual({ show: "b3" });
  expect(afterClosing(tabs, "b3", "b3")).toEqual({ show: "b2" });
  // A tab behind the one in front leaves the front as it is.
  expect(afterClosing(tabs, "b1", "b3")).toEqual({});
  expect(afterClosing([tab({ id: "b1" })], "b1", "b1")).toEqual({ address: true });
});

test("a tab in front that closed elsewhere leaves its window on the next one, or on none; one just opened, or still there, moves nothing", () => {
  const ids = (...list: string[]) => list.map((id) => ({ id }));
  const before = ids("b1", "b2", "b3", "b4");
  // An agent closed b2, in front: the window goes on to b3.
  expect(goneFront(before, ids("b1", "b3", "b4"), "b2")).toEqual({ tab: "b3" });
  // The last ones closed together: the one before.
  expect(goneFront(before, ids("b1", "b2"), "b4")).toEqual({ tab: "b2" });
  expect(goneFront(before, ids(), "b4")).toEqual({});
  expect(goneFront(before, ids("b1", "b3", "b4"), "b3")).toBeUndefined();
  // A tab the window opened, before Browser's view lists it.
  expect(goneFront(before, before, "b9")).toBeUndefined();
});

test("the page's menu offers what Chrome's does for what was right-clicked, and each item does it", () => {
  const done: unknown[] = [];
  const acts = {
    open: (url: string) => done.push(["open", url]),
    copy: (text: string) => done.push(["copy", text]),
    search: (text: string) => done.push(["search", text]),
    edit: (edit: unknown) => done.push(["edit", edit]),
    go: (where: string) => done.push(["go", where]),
  };
  const shown = (items: ReturnType<typeof pageMenuGroups>[number]) =>
    items.flat().map((item) => (item.disabled ? `(${item.label})` : item.label));
  const page = { back: true, forward: false };
  const on = (menu: Parameters<typeof pageMenuGroups>[0]) =>
    pageMenuGroups(menu, page, "google", acts).flat();

  // Nothing in particular: the page's own moves.
  const bare = on({ at: { x: 0, y: 0 } });
  expect(shown(bare)).toEqual(["Back", "(Forward)", "Reload"]);
  bare[2]?.onSelect();

  const link = on({ at: { x: 0, y: 0 }, link: { url: "https://a.test/b", text: "B" } });
  expect(shown(link)).toEqual(["Open link in new tab", "Copy link address"]);
  link[0]?.onSelect();
  link[1]?.onSelect();

  const image = on({ at: { x: 0, y: 0 }, media: { kind: "image", url: "https://a.test/i.png" } });
  expect(shown(image)).toEqual(["Open image in new tab", "Copy image address"]);

  const words = on({
    at: { x: 0, y: 0 },
    selection: "a rather long piece of text someone chose",
  });
  expect(shown(words)).toEqual(["Copy", "Search Google for \u201ca rather long piece\u2026\u201d"]);
  words[1]?.onSelect();

  // A field: its spelling suggestions first, then its editing, each only as
  // it can. No Paste: ⌘V in the page pastes.
  const field = on({
    at: { x: 0, y: 0 },
    editable: { misspelled: "helo", suggestions: ["hello", "help"], can: ["copy", "selectAll"] },
  });
  expect(shown(field)).toEqual([
    "hello",
    "help",
    "(Undo)",
    "(Redo)",
    "(Cut)",
    "Copy",
    "Select all",
  ]);
  field[0]?.onSelect();
  field[6]?.onSelect();

  expect(done).toEqual([
    ["go", "reload"],
    ["open", "https://a.test/b"],
    ["copy", "https://a.test/b"],
    ["search", "a rather long piece of text someone chose"],
    ["edit", { word: "hello", replacing: "helo" }],
    ["edit", "selectAll"],
  ]);
});

test("a page that didn't load has no place under Browser's error page, and has one again once it loads", () => {
  const failed = tab({
    handle: "h-nope",
    url: "https://nope.invalid/",
    loadFailed: { url: "https://nope.invalid/", error: "net::ERR_NAME_NOT_RESOLVED" },
  });
  const pages = webPages();
  const Window = ({ page }: { page: TabView }) =>
    pages.wrap(
      <Stage tabs={[page]} front={page}>
        <p>Its error page</p>
      </Stage>,
    );
  const window = draw(<Window page={failed} />);
  expect(pages.handles()).toEqual([]);
  // What Browser draws in its place is in the stage itself.
  expect(window.textContent).toBe("Its error page");
  const { loadFailed: _, ...loaded } = failed;
  act(() => root?.render(<Window page={loaded} />));
  expect(pages.places("h-nope")).toEqual(["here"]);
  // Over a page that shows, it is drawn in the page's own layer, outside the window.
  expect(pages.over("h-nope")).toBe("Its error page");
  expect(window.textContent).toBe("");
});
test("what hangs from the toolbar is drawn in the layer of the page that shows here, where a page is above the rest of its window", () => {
  const page = tab({ handle: "h-cart" });
  const pages = webPages();
  function Window() {
    const [over, setOver] = useState<HTMLElement | null>(null);
    return pages.wrap(
      <>
        <OverPageContext.Provider value={over}>
          <Downloads
            downloads={[
              {
                id: "d1",
                url: "https://shop.test/report.pdf",
                name: "report.pdf",
                by: { kind: "person" },
                state: "done",
                received: 10,
                risky: false,
                at: 1,
              },
            ]}
            client={{ showInFolder: async () => undefined, pickSaveFile: async () => null }}
            onRemove={() => undefined}
            onCancel={() => undefined}
            onSave={() => undefined}
            onFailed={() => undefined}
          />
        </OverPageContext.Provider>
        <Stage tabs={[page]} front={page} onOver={setOver}>
          {null}
        </Stage>
      </>,
    );
  }
  const window = draw(<Window />);
  act(() => byRole("button", "Downloads")?.click());
  expect(pages.over("h-cart")).toContain("report.pdf");
  expect(window.textContent).not.toContain("report.pdf");
  // A press on its own button closes it, and isn't taken for a click away that opens it again.
  act(() => {
    byRole("button", "Downloads")?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    byRole("button", "Downloads")?.click();
  });
  expect(pages.over("h-cart")).not.toContain("report.pdf");
});

test("the downloads list closes when the person clicks in the page, which Matter's page hears only as its focus leaving", () => {
  const page = tab({ handle: "h-cart" });
  const pages = webPages();
  function Window() {
    const [over, setOver] = useState<HTMLElement | null>(null);
    return pages.wrap(
      <>
        <OverPageContext.Provider value={over}>
          <Downloads
            downloads={[
              {
                id: "d1",
                url: "https://shop.test/report.pdf",
                name: "report.pdf",
                path: "/Downloads/report.pdf",
                by: { kind: "person" },
                state: "done",
                received: 10,
                risky: false,
                at: 1,
              },
            ]}
            client={{ showInFolder: async () => undefined, pickSaveFile: async () => null }}
            onRemove={() => undefined}
            onCancel={() => undefined}
            onSave={() => undefined}
            onFailed={() => undefined}
          />
        </OverPageContext.Provider>
        <Stage tabs={[page]} front={page} onOver={setOver}>
          {null}
        </Stage>
      </>,
    );
  }
  draw(<Window />);
  // A press in the page takes the focus from Matter's page and raises nothing there.
  const pressInPage = () => act(() => (document.activeElement as HTMLElement | null)?.blur());
  const opened = (name: string) =>
    act(() => {
      byRole("button", name)?.focus();
      byRole("button", name)?.click();
    });
  opened("Downloads");
  expect(pages.over("h-cart")).toContain("report.pdf");
  // Focus moving within the list, or onto a part of it that takes none of its own, keeps it.
  act(() => byRole("button", "Show report.pdf in its folder")?.focus());
  act(() => byRole("dialog", "Downloads")?.focus());
  expect(pages.over("h-cart")).toContain("report.pdf");
  pressInPage();
  expect(pages.over("h-cart")).not.toContain("report.pdf");
});

test("in a window whose tab's page shows in another, what hangs from the toolbar is drawn in the window itself", () => {
  const page = tab({ handle: "h-cart" });
  const pages = webPages();
  function Window() {
    const [over, setOver] = useState<HTMLElement | null>(null);
    return pages.wrap(
      <>
        <OverPageContext.Provider value={over}>
          <Hung anchor={{ current: document.body }}>
            <p>Hung here</p>
          </Hung>
        </OverPageContext.Provider>
        <Stage tabs={[page]} front={page} onOver={setOver}>
          {null}
        </Stage>
      </>,
    );
  }
  const first = draw(<Window />);
  expect(pages.over("h-cart")).toContain("Hung here");
  // Another window asks for the page: it shows there, and this one says so.
  const secondRoot = document.createElement("div");
  document.body.append(secondRoot);
  const second = createRoot(secondRoot);
  act(() =>
    second.render(
      pages.wrap(
        <Stage tabs={[page]} front={page}>
          {null}
        </Stage>,
      ),
    ),
  );
  expect(pages.places("h-cart")).toEqual(["elsewhere", "here"]);
  expect(first.textContent).toContain("Hung here");
  expect(pages.over("h-cart")).not.toContain("Hung here");
  act(() => second.unmount());
  secondRoot.remove();
});

test("whether the page of the tab in front shows here follows the tab in front, also to a tab this window kept out of sight", () => {
  const worked = { worked: true as const };
  const a = tab({ id: "b-a", handle: "h-a", ...worked });
  const b = tab({ id: "b-b", handle: "h-b", ...worked });
  const pages = webPages();
  const heres: boolean[] = [];
  const Window = ({ front }: { front: TabView }) =>
    pages.wrap(
      <Stage tabs={[a, b]} front={front} onHere={(here) => heres.push(here)}>
        {null}
      </Stage>,
    );
  draw(<Window front={a} />);
  expect(heres.at(-1)).toBe(true);
  // Another window shows B, which this one keeps out of sight.
  const otherRoot = document.createElement("div");
  document.body.append(otherRoot);
  const other = createRoot(otherRoot);
  act(() =>
    other.render(
      pages.wrap(
        <Stage tabs={[b]} front={b}>
          {null}
        </Stage>,
      ),
    ),
  );
  // This window switches to B, whose page still shows in the other.
  act(() => root?.render(<Window front={b} />));
  expect(pages.places("h-b").at(0)).toBe("elsewhere");
  expect(heres.at(-1)).toBe(false);
  act(() => other.unmount());
  otherRoot.remove();
  expect(heres.at(-1)).toBe(true);
});

test("a page laid out at a size of its own is drawn as large as fits, never larger, and the window says how much smaller", () => {
  const sized = tab({ handle: "h-sized", size: SIZES.phone });
  const pages = webPages();
  const fits: [string, number][] = [];
  // The stage's room, which jsdom doesn't lay out.
  const room = { width: 1000, height: 454 };
  const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    get: () => room.width,
    configurable: true,
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    get: () => room.height,
    configurable: true,
  });
  try {
    const window = draw(
      pages.wrap(
        <Stage tabs={[sized]} front={sized} onFit={(id, fit) => fits.push([id, fit])}>
          {null}
        </Stage>,
      ),
    );
    const place = window.querySelector<HTMLElement>(".browser-page");
    // 844 tall in 454 less its gaps: half its size, in the middle at the top.
    expect(place?.style.height).toBe("422px");
    expect(place?.style.width).toBe("195px");
    expect(place?.style.left).toBe("403px");
    expect(fits).toEqual([[sized.id, 0.5]]);
    // At its window's size again, the page fills the stage.
    const { size: _size, ...whole } = sized;
    act(() =>
      root?.render(
        pages.wrap(
          <Stage tabs={[whole]} front={whole}>
            {null}
          </Stage>,
        ),
      ),
    );
    expect(window.querySelector<HTMLElement>(".browser-page")?.style.height).toBe("");
  } finally {
    if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
    if (height) Object.defineProperty(HTMLElement.prototype, "clientHeight", height);
  }
});

test("a page laid out at a size of its own always fits where it shows, however small; a stage with no room draws no box", () => {
  const huge = { width: 3840, height: 3840, mobile: false };
  for (const room of [
    { width: 360, height: 200 },
    { width: 1000, height: 120 },
    { width: 40, height: 40 },
  ]) {
    const box = sizedBox(huge, room);
    expect(box, JSON.stringify(room)).toBeDefined();
    const { left, top, width, height } = box?.style ?? { left: 0, top: 0, width: 0, height: 0 };
    expect(top + height).toBeLessThanOrEqual(room.height);
    expect(left + width).toBeLessThanOrEqual(room.width);
    expect(left).toBeGreaterThanOrEqual(0);
  }
  expect(sizedBox(huge, { width: 30, height: 30 })).toBeUndefined();
  expect(sizedBox(huge, { width: 0, height: 0 })).toBeUndefined();
});

/** The control a menu drops from, inside its anchor, as the toolbar draws it. */
function opener(label: string) {
  const at = document.body.appendChild(document.createElement("div"));
  const button = at.appendChild(document.createElement("button"));
  button.setAttribute("aria-label", label);
  return { anchor: { current: at }, button, remove: () => at.remove() };
}

const pressEscape = (element: Element) =>
  act(() => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });

test("Escape or Cancel on the person's own size gives the keys back to the control it was opened from", () => {
  const more = opener("More");
  draw(
    <CustomSize
      size={undefined}
      anchor={more.anchor}
      onPick={() => undefined}
      onClose={() => undefined}
    />,
  );
  pressEscape(byRole("textbox", "Width") as HTMLElement);
  expect(document.activeElement).toBe(more.button);
  act(() => (byRole("textbox", "Width") as HTMLElement).focus());
  act(() => byRole("button", "Cancel")?.click());
  expect(document.activeElement).toBe(more.button);
  more.remove();
});

test.each(["button", "right click", "Menu", "Shift+F10"])(
  "the size chip opens checked choices directly by %s",
  (entrance) => {
    const picked: (PageSize | undefined)[] = [];
    let custom = 0;
    function Sizes() {
      const [size, setSize] = useState<PageSize | undefined>(SIZES.tablet);
      return (
        <SizeChip
          size={size}
          anchor={useRef(null)}
          groups={sizeGroups(
            size,
            (next) => {
              picked.push(next);
              setSize(next);
            },
            () => {
              custom += 1;
            },
          )}
        />
      );
    }
    draw(<Sizes />);
    const chip = document.querySelector("button") as HTMLButtonElement;
    const open = () =>
      act(() => {
        chip.focus();
        if (entrance === "button") chip.click();
        else if (entrance === "right click")
          chip.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        else
          chip.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: entrance === "Menu" ? "ContextMenu" : "F10",
              shiftKey: entrance === "Shift+F10",
              bubbles: true,
              cancelable: true,
            }),
          );
      });
    const items = () => [...document.querySelectorAll('[role="menuitemradio"]')];
    open();
    expect(items().map((item) => item.textContent)).toEqual([
      "Window",
      "Phone · 390 × 844",
      "Tablet · 820 × 1180",
      "Laptop · 1280 × 800",
      "Desktop · 1920 × 1080",
      "Custom…",
    ]);
    expect(items().map((item) => item.getAttribute("aria-checked"))).toEqual([
      "false",
      "false",
      "true",
      "false",
      "false",
      "false",
    ]);
    act(() => (items()[1] as HTMLElement).click());
    expect(document.activeElement).toBe(chip);
    expect(byRole("menu", "Page size")).toBeUndefined();
    open();
    expect(items()[1]?.getAttribute("aria-checked")).toBe("true");
    act(() => (items()[0] as HTMLElement).click());
    open();
    expect(items()[0]?.getAttribute("aria-checked")).toBe("true");
    act(() => (items()[5] as HTMLElement).click());
    expect(picked).toEqual([SIZES.phone, undefined]);
    expect(custom).toBe(1);
    expect(document.activeElement).toBe(chip);
  },
);

test("Page size in More opens those choices as a submenu, including a checked custom size", () => {
  const picked: (PageSize | undefined)[] = [];
  let custom = 0;
  draw(
    <TestActions
      groups={[
        [
          {
            kind: "submenu",
            label: "Page size",
            groups: sizeGroups(
              { width: 999, height: 777, mobile: false },
              (size) => picked.push(size),
              () => {
                custom += 1;
              },
            ),
          },
        ],
      ]}
    />,
  );
  act(() => byRole("button", "More")?.click());
  act(() => byRole("menuitem", "Page size")?.click());
  const choices = [...document.querySelectorAll('[role="menuitemradio"]')];
  expect(choices).toHaveLength(6);
  expect(
    choices
      .filter((item) => item.getAttribute("aria-checked") === "true")
      .map((item) => item.textContent),
  ).toEqual(["Custom…"]);
  act(() => (choices[5] as HTMLElement).click());
  expect(custom).toBe(1);
  expect(picked).toEqual([]);
  expect(byRole("menu", "More")).toBeUndefined();
});

test("a custom page size accepts only sides in bounds", () => {
  const anchor = { current: document.body };
  // The person's own: each side in bounds, or it can't be laid out.
  const own: PageSize[] = [];
  draw(
    <CustomSize
      size={undefined}
      anchor={anchor}
      onPick={(size) => own.push(size)}
      onClose={() => undefined}
    />,
  );
  const lay = byRole("button", "Lay out") as HTMLButtonElement;
  typeInto(byRole("textbox", "Width") as HTMLInputElement, "100");
  expect(lay.disabled).toBe(true);
  expect(document.body.textContent).toContain("Each side 240 to 3840 pixels");
  typeInto(byRole("textbox", "Width") as HTMLInputElement, "600");
  typeInto(byRole("textbox", "Height") as HTMLInputElement, "900");
  expect(document.querySelector(".browser-custom-size-note")?.textContent).toBe("Pixels");
  act(() => lay.click());
  expect(own).toEqual([{ width: 600, height: 900, mobile: false }]);
});

test("a box hung under a toolbar control sits at the control's bottom edge across its width, never above the page's layer", () => {
  const rect = (left: number, top: number, width: number, height: number) =>
    new DOMRect(left, top, width, height);
  // The control ends where the page begins.
  expect(hungBox(rect(300, 60, 40, 30), rect(20, 90, 900, 600))).toEqual({
    left: 280,
    width: 40,
    top: 0,
  });
  // A bar sits between them: the box starts at the layer's top, where Matter cuts what is over a page.
  expect(hungBox(rect(300, 20, 40, 30), rect(20, 90, 900, 600)).top).toBe(0);
  // A control inside the page's box hangs from its own bottom edge.
  expect(hungBox(rect(300, 100, 40, 30), rect(20, 90, 900, 600)).top).toBe(40);
  // A list wider than its button ends at the button's right edge and has
  // the layer's width up to there, so a narrow window cuts none of it.
  expect(hungBox(rect(300, 60, 40, 30), rect(20, 90, 340, 600), "end")).toEqual({
    left: 0,
    width: 320,
    top: 0,
  });
  // A page laid out narrower than the stage: what hangs from beyond its box stays inside it.
  expect(hungBox(rect(900, 60, 40, 30), rect(400, 90, 200, 600), "end")).toEqual({
    left: 0,
    width: 200,
    top: 0,
  });
  expect(hungBox(rect(100, 60, 700, 30), rect(400, 90, 200, 600))).toEqual({
    left: 0,
    width: 200,
    top: 0,
  });
});

test("a tab that records keeps its page drawn out of sight behind the one in front, and both lists of tabs mark it", () => {
  const front = tab({ id: "b-front", handle: "h-front" });
  const recording = tab({
    id: "b-record",
    handle: "h-record",
    title: "Clock",
    recording: { startedAt: 0 },
  });
  expect(pagePlace(recording, front)).toBe("out-of-sight");
  const profiles = [{ id: DEFAULT_ID, name: "Default", default: true as const }];
  draw(
    <>
      <Sidebar
        tabs={[front, recording]}
        profiles={profiles}
        front="b-front"
        onPick={() => undefined}
        onClose={() => undefined}
        onNew={() => undefined}
      />
      <TabStrip
        tabs={[front, recording]}
        profiles={profiles}
        front="b-front"
        onPick={() => undefined}
        onClose={() => undefined}
        onMove={() => undefined}
        onNew={() => undefined}
      />
    </>,
  );
  expect(document.querySelectorAll('[role="img"][aria-label="Recording"]')).toHaveLength(2);
});

test("a tab an agent drives or works in, or a phone shows, behind the one in front keeps a place out of sight; the person's tabs behind have none, and their pages rest", () => {
  const front = tab({ id: "b-front", handle: "h-front" });
  const agents = tab({
    id: "b-agent",
    handle: "h-agent",
    driver: { kind: "agent", agent: { id: "a", name: "Matter's agent" } },
  });
  const read = tab({ id: "b-read", handle: "h-read", worked: true });
  expect(pagePlace(tab({ id: "b-phone", handle: "h-phone", watched: true }), front)).toBe(
    "out-of-sight",
  );
  expect(pagePlace({ ...front, watched: true }, front)).toBe("front");
  const persons = tab({ id: "b-person", handle: "h-person" });
  const asleep = tab({ id: "b-asleep", state: { state: "asleep" } });
  const all = [front, agents, read, persons, asleep];
  expect(all.map((each) => pagePlace(each, front))).toEqual([
    "front",
    "out-of-sight",
    "out-of-sight",
    undefined,
    undefined,
  ]);
  const pages = webPages();
  draw(
    pages.wrap(
      <Stage tabs={all} front={front}>
        {null}
      </Stage>,
    ),
  );
  expect(pages.handles()).toEqual(["h-front", "h-agent", "h-read"]);
  expect([pages.places("h-front"), pages.places("h-agent"), pages.places("h-read")]).toEqual([
    ["here"],
    ["out of sight"],
    ["out of sight"],
  ]);
});
test("a page's dialog on a tab an agent drives is the agent's to answer: Browser's card waits for the person to hold it", () => {
  const answer = vi.fn();
  draw(
    <PageDialog
      tab={tab({
        dialog: { kind: "confirm", message: "Proceed?" },
        driver: { kind: "agent", agent: { id: "a", name: "Matter's agent" } },
      })}
      onAnswer={answer}
    />,
  );
  expect(byRole("alertdialog", "shop.test says")).toBeUndefined();
});

/** What a held tab's chrome asks for, recorded. */
const heldCalls = () => ({
  wake: vi.fn(),
  fit: vi.fn(),
  history: vi.fn(),
  go: vi.fn(),
  openInBrowser: vi.fn(),
  control: vi.fn(),
});

test("a held tab draws its page where it is held, with back, forward, reload, its address and Open in Browser", () => {
  const pages = webPages();
  const on = heldCalls();
  draw(
    pages.wrap(
      addressService([]).window(
        <HeldTab tab={tab({ handle: "h-cart", back: true })} engine="google" on={on} />,
      ).element,
    ),
  );
  expect(pages.places("h-cart")).toEqual(["here"]);
  expect((byRole("button", "Forward") as HTMLButtonElement).disabled).toBe(true);
  act(() => byRole("button", "Back")?.click());
  act(() => byRole("button", "Reload")?.click());
  expect(on.history.mock.calls).toEqual([["back"], ["reload"]]);
  expect((byRole("textbox", "Address and search") as HTMLInputElement).value).toContain(
    "shop.test",
  );
  act(() => byRole("button", "Open in Browser")?.click());
  expect(on.openInBrowser).toHaveBeenCalledOnce();
});

test("a held tab's page moves between Browser's window and its holder as each asks, the one page, never loaded again", () => {
  const page = tab({ handle: "h-cart" });
  const pages = webPages();
  draw(
    pages.wrap(
      <Stage tabs={[page]} front={page}>
        {null}
      </Stage>,
    ),
  );
  const holderRoot = document.createElement("div");
  document.body.append(holderRoot);
  const holder = createRoot(holderRoot);
  act(() =>
    holder.render(
      pages.wrap(
        addressService([]).window(<HeldTab tab={page} engine="google" on={heldCalls()} />).element,
      ),
    ),
  );
  // The holder asked last: the page shows there, and Browser's window says where.
  expect(pages.places("h-cart")).toEqual(["elsewhere", "here"]);
  act(() => holder.unmount());
  holderRoot.remove();
  expect(pages.places("h-cart")).toEqual(["here"]);
});

test("a held tab while an agent works in it says so and offers Take over, as Browser's window does", () => {
  const on = heldCalls();
  draw(
    webPages().wrap(
      addressService([]).window(
        <HeldTab
          tab={tab({
            handle: "h-cart",
            driver: { kind: "agent", agent: CLAUDE },
            agentAt: "acting",
            log: [{ at: 1, text: "Clicked Pay" }],
          })}
          engine="google"
          on={on}
        />,
      ).element,
    ),
  );
  expect(byRole("region", "Agent in this tab")?.textContent).toContain("Clicked Pay");
  act(() => byRole("button", "Take over")?.click());
  expect(on.control.mock.calls).toEqual([["take"]]);
});

/** Browser's service as a held tab reaches it: its view, which the test
 * changes, and each call, answered at once. */
function heldService(
  tabs: TabView[],
  windows = 1,
  picture: () => Promise<{ png: string }> = async () => ({ png: "aGVsZA==" }),
) {
  let view = { ready: true, tabs, profiles: [], downloads: [], windows } as unknown as BrowserView;
  const run = testWindowPort();
  run.on(browserService.picture, () => picture());
  // Browser's Search with row, as Matter answers it.
  run.set(settings.search, "google");
  run.set(browserService.view, view);
  const change = (next: TabView[]) =>
    act(() => {
      view = { ...view, tabs: next };
      run.set(browserService.view, view);
    });
  /** Browser's windows open, as the view counts them. */
  const opened = (count: number) =>
    act(() => {
      view = { ...view, windows: count };
      run.set(browserService.view, view);
    });
  return {
    ...run,
    get asked() {
      return run.calls.map(({ member, input }) => ({ method: member, input }));
    },
    change,
    opened,
  };
}

/** A held tab's preview of `page`, drawn in a root of its own beside Browser's. */
async function previewOf(
  page: TabView,
  pages: ReturnType<typeof webPages>,
  service: ReturnType<typeof heldService>,
) {
  const root = document.createElement("div");
  document.body.append(root);
  const preview = createRoot(root);
  await act(async () =>
    preview.render(
      pages.wrap(
        service.window(
          <TabGluon id={page.id} place="preview" framed open={vi.fn()} client={testClient()} />,
        ).element,
      ),
    ),
  );
  // The out-of-sight place is asked for first, the picture a frame later.
  await act(async () => new Promise((done) => requestAnimationFrame(() => done(undefined))));
  return {
    root,
    close: async () => {
      await act(async () => preview.unmount());
      root.remove();
    },
  };
}

test("a held tab's preview pictures the page without claiming it from Browser", async () => {
  const page = tab({ id: "bheld00001", handle: "h-cart", title: "My cart" });
  const pages = webPages();
  const service = heldService([page]);
  draw(
    pages.wrap(
      <Stage tabs={[page]} front={page}>
        {null}
      </Stage>,
    ),
  );
  const preview = await previewOf(page, pages, service);
  try {
    // Browser's window keeps showing the page throughout: looking moves nothing.
    expect(pages.places("h-cart")).toEqual(["here"]);
    expect(service.asked).toEqual([{ method: "picture", input: { id: page.id } }]);
    // The holder's head names it; the preview says where it is.
    expect(preview.root.textContent).toContain(new URL(page.url).host);
    expect(preview.root.querySelector('img[alt="My cart"]')?.getAttribute("src")).toBe(
      "data:image/png;base64,aGVsZA==",
    );
    expect(preview.root.querySelectorAll("button")).toHaveLength(0);
  } finally {
    await preview.close();
  }
});

test("a page no place draws is drawn out of sight for its picture, and let go once it has come", async () => {
  const page = tab({ id: "bheld00002", handle: "h-behind", title: "Behind" });
  const pages = webPages();
  let give: (value: { png: string }) => void = () => undefined;
  const service = heldService([page], 1, () => new Promise((resolve) => (give = resolve)));
  const preview = await previewOf(page, pages, service);
  try {
    expect(pages.places("h-behind")).toEqual(["out of sight"]);
    expect(preview.root.textContent).toContain("Taking a picture…");
    await act(async () => give({ png: "YmVoaW5k" }));
    expect(pages.places("h-behind")).toEqual([]);
    expect(preview.root.querySelector('img[alt="Behind"]')?.getAttribute("src")).toBe(
      "data:image/png;base64,YmVoaW5k",
    );
  } finally {
    await preview.close();
  }
});

test("a sleeping tab's preview leaves it asleep and asks for no picture", async () => {
  const page = tab({ id: "bheld00003", title: "Asleep", state: { state: "asleep" } });
  const pages = webPages();
  const service = heldService([page]);
  const preview = await previewOf(page, pages, service);
  try {
    expect(pages.handles()).toEqual([]);
    expect(service.asked).toEqual([]);
    expect(preview.root.textContent).toContain("Asleep. It wakes when you open it.");
  } finally {
    await preview.close();
  }
});

test.each([true, false])(
  "a held pane leaves Open in Browser to its frame only when framed=%s",
  (framed) => {
    const pages = webPages();
    draw(
      pages.wrap(
        addressService([]).window(
          <HeldTab
            tab={tab({ handle: "h-cart" })}
            framed={framed}
            engine="google"
            on={heldCalls()}
          />,
        ).element,
      ),
    );
    expect(pages.places("h-cart")).toEqual(["here"]);
    const waysOut = host?.querySelectorAll('button[aria-label="Open in Browser"]');
    expect(waysOut).toHaveLength(framed ? 0 : 1);
  },
);

test("a held tab that slept wakes as it is held, opens in Browser on it, and once closed says so", async () => {
  const asleep = tab({ id: "bheld00001", state: { state: "asleep" } });
  const service = heldService([asleep]);
  const open = vi.fn();
  await act(async () => {
    draw(
      webPages().wrap(
        service.window(
          <TabGluon
            id="bheld00001"
            place="pane"
            framed={false}
            open={open}
            client={testClient()}
          />,
        ).element,
      ),
    );
  });
  expect(service.asked).toEqual([{ method: "wake", input: { id: "bheld00001" } }]);
  act(() => byRole("button", "Open in Browser")?.click());
  expect(open).toHaveBeenCalledWith("browse", { tab: "bheld00001" });
  await act(async () => service.change([]));
  expect(host?.textContent).toContain("This tab was closed.");
});

test("the Record control records, then says how long and offers Stop; at its limit it says so and offers Save", () => {
  const on = { record: vi.fn(), stop: vi.fn() };
  const Control = ({ shown }: { shown: TabView }) => (
    <RecordControl tab={shown} busy={false} onRecord={on.record} onStop={on.stop} />
  );
  draw(<Control shown={tab({ handle: "h-cart" })} />);
  act(() => byRole("button", "Record the page")?.click());
  expect(on.record).toHaveBeenCalledOnce();
  act(() =>
    root?.render(
      <Control shown={tab({ handle: "h-cart", recording: { startedAt: Date.now() - 7_000 } })} />,
    ),
  );
  expect(document.querySelector('fieldset[aria-label="Recording"]')?.textContent).toBe("0:07Stop");
  act(() => byRole("button", "Stop")?.click());
  expect(on.stop).toHaveBeenCalledOnce();
  act(() =>
    root?.render(<Control shown={tab({ handle: "h-cart", recording: { limit: true } })} />),
  );
  expect(document.querySelector('fieldset[aria-label="Recording"]')?.textContent).toBe(
    "Limit reachedSave",
  );
  expect(elapsed(61_000)).toBe("1:01");
  expect(recordingEndedWords("page-ended")).toBe(
    "The recording ended as the page went to another one. Nothing was kept.",
  );
});

test("the mini player draws the tab's page with Back to tab, which closes its window; once the tab is closed it says so", async () => {
  const page = tab({ id: "bmini00001", handle: "h-cart" });
  const service = heldService([page]);
  const pages = webPages();
  const close = vi.fn();
  const win = service.window(
    <MiniPlace params={{ tab: "bmini00001" }} close={close} client={testClient()} />,
    { at: { view: "browse", params: {} } },
  );
  await act(async () => {
    draw(pages.wrap(win.element));
  });
  expect(pages.places("h-cart")).toEqual(["here"]);
  act(() => byRole("button", "Back to tab")?.click());
  expect(close).toHaveBeenCalledOnce();
  expect(win.navigationRequests).toEqual([]);
  await act(async () => service.change([]));
  expect(host?.textContent).toContain("This tab was closed.");
});

/** Runs `draw` with every element `room` large, which jsdom doesn't lay out. */
function inRoom<A>(room: { width: number; height: number }, draw: () => A): A {
  const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    get: () => room.width,
    configurable: true,
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    get: () => room.height,
    configurable: true,
  });
  try {
    return draw();
  } finally {
    if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
    if (height) Object.defineProperty(HTMLElement.prototype, "clientHeight", height);
  }
}

test("a sized page held in another quark, or in the mini player, says how much smaller it is drawn there, as Browser's window does", async () => {
  const sized = tab({ id: "bsized0001", handle: "h-sized", size: SIZES.phone });
  const on = heldCalls();
  inRoom({ width: 1000, height: 454 }, () =>
    draw(
      webPages().wrap(
        addressService([]).window(<HeldTab tab={sized} engine="google" on={on} />).element,
      ),
    ),
  );
  expect(on.fit.mock.calls).toEqual([[0.5]]);
  act(() => root?.unmount());
  root = undefined;
  const service = heldService([sized]);
  await act(async () => {
    inRoom({ width: 1000, height: 454 }, () =>
      draw(
        webPages().wrap(
          service.window(
            <MiniPlace params={{ tab: "bsized0001" }} close={vi.fn()} client={testClient()} />,
            { at: { view: "browse", params: {} } },
          ).element,
        ),
      ),
    );
  });
  expect(service.asked).toContainEqual({ method: "fit", input: { id: "bsized0001", fit: 0.5 } });
});

test("after Stop the Downloads list opens once, on the video just kept", () => {
  const video = {
    id: "recording-1",
    url: "https://shop.test/",
    name: "shop.test 2026-11-11 at 12.00.00.webm",
    path: "/Downloads/shop.test 2026-11-11 at 12.00.00.webm",
    by: { kind: "person" as const },
    state: "done" as const,
    received: 4,
    risky: false,
    at: 1,
  };
  const List = ({ kept }: { kept?: { id: string; n: number } }) => (
    <OverPageContext.Provider value={overPage()}>
      <Downloads
        downloads={[video]}
        kept={kept}
        client={{ showInFolder: async () => undefined, pickSaveFile: async () => null }}
        onRemove={() => undefined}
        onCancel={() => undefined}
        onSave={() => undefined}
        onFailed={() => undefined}
      />
    </OverPageContext.Provider>
  );
  draw(<List />);
  expect(document.querySelector('[role="dialog"][aria-label="Downloads"]')).toBeNull();
  act(() => root?.render(<List kept={{ id: "recording-1", n: 1 }} />));
  const row = document.querySelector('.browser-download[aria-current="true"]');
  expect(row?.textContent).toContain("shop.test 2026-11-11 at 12.00.00.webm");
});

test("a recording that ended by itself offers Record again, never Save, and the window says nothing was kept", () => {
  draw(
    <RecordControl
      tab={tab({ handle: "h-cart", recordingEnded: "page-ended" })}
      busy={false}
      onRecord={() => undefined}
      onStop={() => undefined}
    />,
  );
  expect(byRole("button", "Record the page")).toBeTruthy();
  expect(byRole("button", "Save")).toBeUndefined();
  expect(recordingEndedWords("failed")).toBe("The recording failed. Nothing was kept.");
});

test("the suggestions hang as wide as the toolbar the address sits in, not the field", async () => {
  const measured = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("browser-toolbar")) return new DOMRect(0, 0, 360, 40);
      if (this === layer) return new DOMRect(0, 40, 360, 600);
      return new DOMRect(110, 4, 90, 32);
    });
  draw(
    addressService([{ kind: "go", url: "http://127.0.0.1:4173/" }]).window(
      <OverPageContext.Provider value={overPage()}>
        <div className="browser-toolbar">
          <AddressBar
            url=""
            engine="duckduckgo"
            focusRequest={0}
            profile={DEFAULT_ID}
            onGo={() => undefined}
            onSwitch={() => undefined}
          />
        </div>
      </OverPageContext.Provider>,
    ).element,
  );
  const field = byRole("combobox", "Address and search") as HTMLInputElement;
  act(() => field.focus());
  await act(async () => typeInto(field, "127.0.0.1:4173"));
  const hung = byRole("listbox", "Suggestions")?.parentElement;
  expect([hung?.style.left, hung?.style.width]).toEqual(["0px", "360px"]);
  measured.mockRestore();
});

function TestActions({ groups }: { groups: MenuGroups }) {
  const menu = useActionMenu();
  return (
    <div {...menu.target}>
      <button {...menu.button} type="button" aria-label="More" />
      <ActionMenu menu={menu} label="More" groups={groups} />
    </div>
  );
}

test("below the toolbar width where the address would have under 200 px, Record, Inspect and Add notes are rows of More", () => {
  let width = NARROW_TOOLBAR - 1;
  const measured = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(() => new DOMRect(0, 0, width, 40));
  const on = { record: vi.fn(), stop: vi.fn(), inspect: vi.fn(), annotate: vi.fn() };
  const front = tab({ handle: "h-cart" });
  const Toolbar = ({ shown = front }: { shown?: TabView }) => {
    const toolbar = useRef<HTMLDivElement>(null);
    const narrow = useNarrow(toolbar, NARROW_TOOLBAR);
    return (
      <div ref={toolbar}>
        <PageTools tab={shown} narrow={narrow} annotating={false} busy={{}} on={on} />
        <TestActions
          groups={[narrow ? pageToolRows({ tab: shown, annotating: false, busy: {}, on }) : []]}
        />
      </div>
    );
  };
  draw(<Toolbar />);
  act(() => byRole("button", "More")?.click());
  const more = byRole("menu", "More");
  expect([...(more?.querySelectorAll('[role^="menuitem"]') ?? [])].map(named)).toEqual([
    "Record the page",
    "Inspect page",
    "Add notes",
  ]);
  // The toolbar's own buttons are named by their labels; the menu's rows by their text.
  expect(document.querySelector('[aria-label="Inspect the page"]')).toBeNull();
  act(() => more?.querySelector<HTMLButtonElement>('[role^="menuitem"]')?.click());
  expect(on.record).toHaveBeenCalledOnce();
  // A recording keeps its clock and Stop on the toolbar, however narrow.
  act(() =>
    root?.render(<Toolbar shown={tab({ handle: "h-cart", recording: { startedAt: 0 } })} />),
  );
  expect(byRole("button", "Stop")).toBeTruthy();
  act(() => root?.unmount());
  root = undefined;
  width = NARROW_TOOLBAR;
  draw(<Toolbar />);
  expect(document.querySelector('[aria-label="Inspect the page"]')).toBeTruthy();
  expect(document.querySelector('[aria-label="Add notes"]')).toBeTruthy();
  expect(byRole("menu", "More")).toBeUndefined();
  measured.mockRestore();
});

test("Back to tab with no Browser window open opens one at the tab first, and closes the mini once it is there, so the page is never left without a place", async () => {
  const page = tab({ id: "bmini00001", handle: "h-cart" });
  const service = heldService([page], 0);
  const close = vi.fn();
  const win = service.window(
    <MiniPlace params={{ tab: "bmini00001" }} close={close} client={testClient()} />,
    { at: { view: "browse", params: {} } },
  );
  await act(async () => {
    draw(webPages().wrap(win.element));
  });
  act(() => byRole("button", "Back to tab")?.click());
  expect(win.navigationRequests).toEqual([
    { how: "open", view: "browse", params: { tab: "bmini00001" } },
  ]);
  expect(close).not.toHaveBeenCalled();
  service.opened(1);
  expect(close).toHaveBeenCalledOnce();
});

test("the downloads folder's Change… says it waits for the chooser, stays usable if none answers, and says why if it fails", async () => {
  let answer: ((folder: string | null) => void) | undefined;
  const pick = vi.fn(
    () =>
      new Promise<string | null>((resolve) => {
        answer = resolve;
      }),
  );
  const chosen = vi.fn();
  const failed = vi.fn();
  draw(<FolderRow folder={undefined} pick={pick} onChosen={chosen} onFailed={failed} />);
  expect(host?.textContent).toContain("Your Downloads folder");
  await act(async () => byRole("button", "Change…")?.click());
  expect(host?.textContent).toContain(
    "Waiting for the folder chooser. If no window opened, press Change… again.",
  );
  // Nobody answered: it can be pressed again.
  expect((byRole("button", "Change…") as HTMLButtonElement).disabled).toBe(false);
  await act(async () => answer?.(null));
  expect(host?.textContent).not.toContain("Waiting for the folder chooser");
  pick.mockImplementationOnce(() => Promise.reject(new Error("no portal")));
  await act(async () => byRole("button", "Change…")?.click());
  expect(failed).toHaveBeenCalledOnce();
  expect(host?.textContent).not.toContain("Waiting for the folder chooser");
  pick.mockImplementationOnce(() => Promise.resolve("/tmp/elsewhere"));
  await act(async () => byRole("button", "Change…")?.click());
  expect(chosen).toHaveBeenCalledWith("/tmp/elsewhere");
});

for (const failure of [
  {
    changes: {
      state: { state: "failed" as const, problem: { code: "PAGE_GONE", message: "Page ended" } },
    },
    title: "This page crashed",
    reload: true,
  },
  {
    changes: { loadFailed: { url: "https://a.test/", error: "net::ERR_SOMETHING_NEW" } },
    title: "a.test could not be opened",
    reload: false,
  },
])
  test(`a failed page says ${failure.title} once and keeps Try again`, () => {
    const tried: boolean[] = [];
    draw(
      <PageState
        tab={tab(failure.changes)}
        recent={undefined}
        onReload={() => tried.push(true)}
        onOpen={() => tried.push(false)}
      />,
    );
    expect(document.querySelector("h2")?.textContent).toBe(failure.title);
    expect(document.querySelector('[role="alert"] p')).toBeNull();
    act(() => byRole("button", "Try again")?.click());
    expect(tried).toEqual([failure.reload]);
  });

test("a download the person starts opens the list once, on where it goes; an agent's doesn't", () => {
  const file = (id: string, by: { kind: "person" } | { kind: "agent"; agent: typeof CLAUDE }) => ({
    id,
    url: "https://shop.test/report.pdf",
    name: `${id}.pdf`,
    path: `/Downloads/${id}.pdf`,
    by,
    state: "going" as const,
    received: 1,
    total: 10,
    risky: false,
    at: 1,
  });
  const List = ({ files }: { files: Parameters<typeof Downloads>[0]["downloads"] }) => (
    <OverPageContext.Provider value={overPage()}>
      <Downloads
        downloads={files}
        client={{ showInFolder: async () => undefined, pickSaveFile: async () => null }}
        onRemove={() => undefined}
        onCancel={() => undefined}
        onSave={() => undefined}
        onFailed={() => undefined}
      />
    </OverPageContext.Provider>
  );
  const listed = () => document.querySelector('[role="dialog"][aria-label="Downloads"]');
  draw(<List files={[file("old", { kind: "person" })]} />);
  expect(listed()).toBeNull();
  act(() =>
    root?.render(
      <List
        files={[file("old", { kind: "person" }), file("theirs", { kind: "agent", agent: CLAUDE })]}
      />,
    ),
  );
  expect(listed()).toBeNull();
  act(() =>
    root?.render(
      <List
        files={[
          file("old", { kind: "person" }),
          file("theirs", { kind: "agent", agent: CLAUDE }),
          file("mine", { kind: "person" }),
        ]}
      />,
    ),
  );
  expect(listed()?.textContent).toContain("mine.pdf");
});

test("with one profile the sidebar names no profile; with two, each group is headed", () => {
  const one = [{ id: DEFAULT_ID, name: "Default", default: true as const }];
  const draws = (profiles: Parameters<typeof Sidebar>[0]["profiles"]) =>
    draw(
      <Sidebar
        tabs={[tab({ id: "b0000000f", title: "Docs" })]}
        profiles={profiles}
        front="b0000000f"
        onPick={() => undefined}
        onClose={() => undefined}
        onNew={() => undefined}
      />,
    );
  draws(one);
  expect(document.querySelector(".browser-sidebar-group h3")).toBeNull();
  draws([...one, { id: WORK_ID, name: "Work" }]);
  expect(document.querySelector(".browser-sidebar-group h3")?.textContent).toBe("Default");
});

test("History chooses a profile from fifty by its name and navigates to that exact profile", async () => {
  const profiles = Array.from({ length: 50 }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    name: `Profile ${index + 1}`,
    ...(index === 0 ? { default: true as const } : {}),
  }));
  const { services, answer } = windowService(profiles);
  const win = services.window(
    <HistoryPlace client={testClient()} params={{ profile: profiles[0]?.id }} />,
    { at: { view: "browse", params: {} } },
  );
  draw(win.element);
  await answer("pages", profiles[0]?.id ?? "", { pages: [], more: false });
  openMenu("Profile");
  expect(document.querySelectorAll('[role="option"]').length).toBe(50);
  key(document.activeElement as HTMLElement, "End");
  expect(document.activeElement?.textContent).toBe("Profile 50");
  act(() => (document.activeElement as HTMLButtonElement).click());
  expect(win.navigationRequests).toEqual([
    { how: "navigate", view: "history", params: { profile: profiles[49]?.id } },
  ]);
});

test.each(["contextmenu", "ContextMenu", "F10"])(
  "both tab lists close the chosen tab through %s",
  (way) => {
    for (const across of [false, true]) {
      const closed: string[] = [];
      const tabs = [
        tab({ id: "baaa00001", title: "First" }),
        tab({ id: "bbbb00002", title: "Second" }),
      ];
      const shared = {
        tabs,
        profiles: [{ id: DEFAULT_ID, name: "Default", default: true as const }],
        front: tabs[0]?.id,
        onPick: () => {},
        onClose: (id: string) => closed.push(id),
        onNew: () => {},
      };
      draw(across ? <TabStrip {...shared} onMove={() => {}} /> : <Sidebar {...shared} />);
      const target = across
        ? byRole("tab", "Second")
        : [...document.querySelectorAll("button")].find((each) =>
            each.textContent?.startsWith("Second"),
          );
      expect(target).toBeDefined();
      act(() => {
        target?.focus();
        target?.dispatchEvent(
          way === "contextmenu"
            ? new MouseEvent(way, { bubbles: true, cancelable: true, clientX: 60, clientY: 80 })
            : new KeyboardEvent("keydown", {
                key: way,
                shiftKey: way === "F10",
                bubbles: true,
                cancelable: true,
              }),
        );
      });
      expect(byRole("menu", "Options for Second")).toBeDefined();
      act(() => byRole("menuitem", "Close tab")?.click());
      expect(closed).toEqual(["bbbb00002"]);
      act(() => root?.unmount());
      root = undefined;
      host?.remove();
    }
  },
);
