// @vitest-environment jsdom
// Browser's scripts in a page, run in a document as the page has it.
import { expect, test, vi } from "vitest";
import {
  COVERING,
  EDIT,
  FILE_FIELD,
  GIVE_FILES,
  LABEL_TO_PRESS,
  POLL_QUIET,
  PREPARE_ACT,
  SELECT_WORD,
  SOURCE_AT,
  WATCH_QUIET,
} from "../src/devtools/functions.js";
import {
  PAGE_WHITE,
  PLAIN_PAGE,
  PROMPT_ASKED,
  PROMPT_RETURNS_NULL,
} from "../src/devtools/guards.js";

// Which pages paint no background of their own, which Browser gives the
// canvas a browser paints, whatever Matter's theme.
test("a page that paints no background is plain, whatever colour scheme it declares; one that paints one keeps its own", () => {
  const plain = (head: string, body = "<p>Words</p>") => {
    document.head.innerHTML = head;
    document.body.innerHTML = body;
    for (const each of [document.documentElement, document.body]) each.removeAttribute("style");
    return new Function(`return ${PLAIN_PAGE}`)().call(document) as boolean;
  };
  expect(plain("")).toBe(true);
  expect(plain("<style>body { background: white }</style>")).toBe(false);
  expect(plain("<style>html { background-image: linear-gradient(red, blue) }</style>")).toBe(false);
  // Its own dark text, with no background, is still a plain page: the text stays its own.
  expect(plain("<style>body { color: #222 }</style>")).toBe(true);
  expect(plain('<meta name="color-scheme" content="light dark">')).toBe(true);
});

test("a page that paints no background gets the canvas a browser paints, white or, if it declares a dark colour scheme, dark; one that paints its own keeps it", () => {
  const painted = (head: string) => {
    document.head.innerHTML = head;
    document.body.innerHTML = "<h1>Search tags</h1>";
    document.adoptedStyleSheets = [];
    // Each document runs it anew, as Browser adds it to every one.
    delete (window as unknown as Record<symbol, unknown>)[Symbol.for("matter.page-white")];
    new Function(PAGE_WHITE)();
    return document.adoptedStyleSheets.flatMap((sheet) =>
      [...sheet.cssRules].map((rule) => rule.cssText),
    );
  };
  // Canvas is the colour of the scheme the page uses: white, or dark when it declares dark.
  expect(painted("")).toEqual([":root { background-color: canvas; }"]);
  expect(painted('<meta name="color-scheme" content="dark">')).toEqual([
    ":root { background-color: canvas; }",
  ]);
  expect(painted("<style>body { background: #102030 }</style>")).toEqual([]);
});

test("typing into a date, time or number field sets its value as the field takes it, and says when it won't", () => {
  document.body.innerHTML = `<input type="date" id="date"><input type="number" id="count">`;
  const field = (id: string) => document.getElementById(id) as HTMLInputElement;
  const heard: string[] = [];
  for (const type of ["input", "change"])
    field("date").addEventListener(type, () => heard.push(type));
  const type = (id: string, text: string) =>
    new Function(`return ${EDIT}`)().call(field(id), text, true) as string;
  expect(type("date", "2026-11-04")).toBe("typed");
  expect(field("date").value).toBe("2026-11-04");
  expect(heard).toEqual(["input", "change"]);
  // A value the field refuses is said, and the field keeps what it had.
  expect(type("date", "04/11/2026")).toBe("invalid:date");
  expect(field("date").value).toBe("2026-11-04");
  expect(type("count", "42")).toBe("typed");
  expect(field("count").value).toBe("42");
});

test("a page's prompt gets no answer, as Electron gives none, and Browser hears what it asked", () => {
  const said: unknown[] = [];
  const debug = vi.spyOn(console, "debug").mockImplementation((...what) => void said.push(what));
  new Function(PROMPT_RETURNS_NULL)();
  expect(window.prompt("Your name?", "default")).toBeNull();
  expect(said).toEqual([
    [PROMPT_ASKED, JSON.stringify({ message: "Your name?", defaultText: "default" })],
  ]);
  debug.mockRestore();
});

test("the word at a field's caret is chosen whole, without the space after it, for a spelling suggestion to replace", () => {
  document.body.innerHTML = `<input id="field" value="say helo there">`;
  const field = document.getElementById("field") as HTMLInputElement;
  field.focus();
  field.setSelectionRange(6, 6);
  expect(new Function(`return (${SELECT_WORD})()`)()).toBe("helo");
  expect([field.selectionStart, field.selectionEnd]).toEqual([4, 8]);
});

test("a page is quiet only once its scrolling stops: a key's smooth scroll is waited for, not answered mid-way", async () => {
  vi.useFakeTimers();
  try {
    const watch = new Function(`return (${WATCH_QUIET})`)() as () => void;
    const poll = new Function(`return (${POLL_QUIET})`)() as (
      needMs: number,
      activeNeedMs?: number,
    ) => {
      done: boolean;
      idle: number;
      active: boolean;
    };
    watch();
    // The page scrolls a frame at a time for 600 ms.
    for (let at = 0; at <= 600; at += 50) {
      window.dispatchEvent(new Event("scroll"));
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(poll(120, 120)).toMatchObject({ done: false, active: true });
    await vi.advanceTimersByTimeAsync(50);
    // Activity promotes a fast 60 ms window to the full 120 ms quiet window.
    expect(poll(60, 120)).toMatchObject({ done: false, active: true });
    await vi.advanceTimersByTimeAsync(75);
    expect(poll(60, 120)).toMatchObject({ done: true, active: true });
    // Once quiet, the watcher has disconnected itself cleanly.
    expect((window as unknown as Record<symbol, unknown>)[Symbol.for("browser.quiet")]).toBe(
      undefined,
    );
  } finally {
    vi.useRealTimers();
  }
});

test("what covers a target is named by its words, else the words of the shadow component it is in, else its tag", () => {
  document.body.innerHTML = `<div id="cmpwrapper"></div><p id="said">Sign up today</p><section><div id="plain"></div></section>`;
  const host = document.getElementById("cmpwrapper") as HTMLElement;
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<div id="backdrop"></div><div role="dialog"><h2>Manage Your Privacy</h2><p>We use cookies</p></div>`;
  const covering = (element: Element | null) =>
    new Function(`return ${COVERING}`)().call(element) as Record<string, string>;
  expect(covering(document.getElementById("said"))).toEqual({ words: "Sign up today" });
  expect(covering(root.getElementById("backdrop"))).toEqual({
    words: "Manage Your Privacy We use cookies",
    within: '<div id="cmpwrapper">',
  });
  expect(covering(document.getElementById("plain"))).toEqual({ tag: '<div id="plain">' });
});

test("what a development build says draws a point is looked for among at most 100 components in all, however many elements it climbs", () => {
  // Forty nested elements, each with a long run of unnamed components above it.
  let node: HTMLElement = document.createElement("div");
  document.body.replaceChildren(node);
  for (let n = 0; n < 39; n++) {
    const inner = document.createElement("div");
    node.append(inner);
    node = inner;
  }
  let visited = 0;
  const unnamed = (left: number): object | null =>
    left === 0
      ? null
      : {
          type: "div",
          get return() {
            visited += 1;
            return unnamed(left - 1);
          },
        };
  for (let each: HTMLElement | null = node; each; each = each.parentElement)
    (each as unknown as Record<string, unknown>).__reactFiber$test = unnamed(200);
  // jsdom lays nothing out: the point is on the innermost element.
  Object.defineProperty(document, "elementFromPoint", { value: () => node, configurable: true });
  const found = new Function(`return ${SOURCE_AT}`)()(10, 10);
  Reflect.deleteProperty(document, "elementFromPoint");
  expect(found).toBeNull();
  expect(visited).toBeLessThanOrEqual(100);
});

// The file field an agent's upload names: the field, its label's, or the one
// beside an upload widget's button, never one a page holds elsewhere.
test("an upload's ref names the field, its label's field, or the one file field beside it", () => {
  document.body.innerHTML = `
    <label id="label">Photo <input type="file" id="photo"></label>
    <div><div><div><div><label id="apart" for="avatar">Avatar</label></div></div></div></div>
    <div class="widget"><input type="file" id="report" hidden><div><button id="choose">Choose</button></div></div>
    <div><input type="file" id="a"><input type="file" id="b"><button id="two">Either</button></div>
    <div><input type="file" id="outside"><form><button id="far">Far</button></form></div>
    <div><div><div><div><div><button id="deep">Deep</button></div></div></div></div><input type="file"></div>
    <input type="file" id="avatar">`;
  const field = (id: string) => {
    const found = new Function(`return ${FILE_FIELD}`)().call(
      document.getElementById(id),
    ) as HTMLElement | null;
    return found?.id ?? null;
  };
  expect(field("photo")).toBe("photo");
  expect(field("label")).toBe("photo");
  // A label names its field wherever the field is.
  expect(field("apart")).toBe("avatar");
  expect(field("choose")).toBe("report");
  // Two fields around it: which one is unsaid, so none.
  expect(field("two")).toBe(null);
  // Never past its form, nor further than three elements up.
  expect(field("far")).toBe(null);
  expect(field("deep")).toBe(null);
});

// The attach itself: the field the card was about gets the files, or nothing does.
test("the files go to the field only while its ref still names it, in the page, enabled, taking what it took", () => {
  document.body.innerHTML = `
    <div id="widget"><input type="file" id="report"><button id="choose">Choose</button></div>
    <fieldset id="set"><input type="file" id="inner"></fieldset>`;
  const own = document.createElement("input");
  own.type = "file";
  const byId = (id: string) => document.getElementById(id) as HTMLInputElement;
  const give = (field: HTMLInputElement, ref: Element, multiple = false, accept = "") =>
    new Function(`return ${GIVE_FILES}`)().call(field, ref, own, multiple, accept) as boolean;
  const report = byId("report");
  const heard: string[] = [];
  for (const type of ["input", "change"]) report.addEventListener(type, () => heard.push(type));
  const choose = byId("choose");
  // Taking several now, or other kinds, isn't the field the person saw.
  expect(give(report, choose, true)).toBe(false);
  expect(give(report, choose, false, "image/*")).toBe(false);
  // Disabled, by itself or by its fieldset.
  report.disabled = true;
  expect(give(report, choose)).toBe(false);
  report.disabled = false;
  byId("set").disabled = true;
  expect(give(byId("inner"), byId("inner"))).toBe(false);
  // The ref names another field now.
  expect(give(report, byId("inner"))).toBe(false);
  expect(heard).toEqual([]);
  // The files themselves move: what Browser's own field holds is what the page's gets.
  const picked = { length: 1, 0: { name: "report.pdf", size: 27 } };
  let given: unknown;
  Object.defineProperty(own, "files", { get: () => picked });
  Object.defineProperty(report, "files", {
    get: () => given,
    set: (files) => {
      given = files;
    },
  });
  expect(give(report, choose)).toBe(true);
  expect(given).toBe(picked);
  expect(heard).toEqual(["input", "change"]);
  // Re-rendered: the page put new nodes in place of the ones the card was about.
  const widget = byId("widget");
  widget.replaceWith(widget.cloneNode(true));
  expect(give(report, choose)).toBe(false);
});

test("PREPARE_ACT checks coverage, disabled, file picker, and landing in one turn", () => {
  document.body.innerHTML = `
    <button id="ok"><span id="child">Save</span></button>
    <div id="cover">Modal</div>
    <button id="off" disabled>Off</button>
    <label id="lbl"><input id="pick" type="file"> Upload</label>`;
  const prepare = new Function(`return (${PREPARE_ACT})`)() as (
    over: Element | null,
    checkDisabled: boolean,
    checkFile: boolean,
    judging: "press" | "move" | null,
  ) => string;
  const ok = document.getElementById("ok") as HTMLElement;
  const child = document.getElementById("child") as HTMLElement;
  const cover = document.getElementById("cover") as HTMLElement;
  const off = document.getElementById("off") as HTMLElement;
  const lbl = document.getElementById("lbl") as HTMLElement;
  expect(prepare.call(ok, cover, true, true, "press")).toBe("covered");
  expect(prepare.call(ok, child, true, true, "press")).toBe("ok");
  expect(prepare.call(child, ok, true, true, null)).toBe("ok");
  expect(prepare.call(off, null, true, true, "press")).toBe("disabled");
  expect(prepare.call(off, null, false, true, "press")).toBe("ok");
  expect(prepare.call(lbl, null, true, true, "press")).toBe("file-picker");
  expect(prepare.call(lbl, null, true, false, "press")).toBe("ok");
});

test("a click on a checkbox or radio that isn't at its own middle presses its first label drawn, unless what is there is on its label already", () => {
  document.body.innerHTML = `
    <div id="row"><input type="checkbox" id="apart"><label id="unseen" for="apart" hidden>A</label><label id="for" for="apart">Apart</label></div>
    <label id="around"><input type="radio" id="in"><span id="drawn"></span><a id="terms" href="#">terms</a></label>
    <input type="checkbox" id="bare"><input type="text" id="text"><label for="text">Text</label>`;
  // jsdom lays nothing out.
  for (const label of document.querySelectorAll("label"))
    for (const side of ["offsetWidth", "offsetHeight"])
      Object.defineProperty(label, side, { value: label.hidden ? 0 : 40 });
  const pressed = (id: string, over: string | null) =>
    new Function(`return (${LABEL_TO_PRESS})`)().call(
      document.getElementById(id),
      over && document.getElementById(over),
    )?.id ?? null;
  // What holds it is there, or it has no size, so nothing is.
  expect(pressed("apart", "row")).toBe("for");
  expect(pressed("in", null)).toBe("around");
  // What its label draws over it: pressed where it is. A link in the label isn't.
  expect(pressed("in", "drawn")).toBe(null);
  expect(pressed("in", "terms")).toBe("around");
  // No label of its own, or a field that isn't ticked.
  expect(pressed("bare", "row")).toBe(null);
  expect(pressed("text", "row")).toBe(null);
});

test("PREPARE_ACT takes an element's own ::before or ::after as on it, but not one of what holds it, and a slotted label's words as in it", () => {
  document.body.innerHTML = `
    <button id="button">Save</button><a id="link" href="#">Card</a>
    <input type="checkbox" id="tick"><label id="label" for="tick">Keep</label><p id="host"><b id="words">Slotted</b></p>`;
  const byId = (id: string) => document.getElementById(id) as HTMLElement;
  const prepare = new Function(`return (${PREPARE_ACT})`)();
  // Chromium's CSSPseudoElement: no node, so no parentNode; its element is `element`.
  const after = (id: string) => ({ type: "::after", element: byId(id) });
  expect(prepare.call(byId("button"), after("button"), true, true, "press")).toBe("ok");
  expect(prepare.call(byId("link"), after("link"), true, false, "move")).toBe("ok");
  expect(prepare.call(byId("button"), after("link"), true, true, "press")).toBe("covered");
  // A card's loading cover, or the page's own behind a dialog.
  document.body.append(byId("button"));
  const holding = { type: "::after", element: document.body };
  expect(prepare.call(byId("button"), holding, true, true, "press")).toBe("covered");
  expect(prepare.call(byId("tick"), holding, true, true, "press")).toBe("covered");
  expect(prepare.call(byId("tick"), after("label"), true, true, "press")).toBe("ok");
  const shadow = byId("host").attachShadow({ mode: "open" });
  shadow.innerHTML = `<label><input type="checkbox"><slot></slot></label>`;
  const slotted = shadow.querySelector("input");
  expect(prepare.call(slotted, byId("words"), true, true, "press")).toBe("ok");
});

test("PREPARE_ACT takes a click on a checkbox's own label as on it, but not on a link, a button or another field there, nor for another action", () => {
  document.body.innerHTML = `
    <label id="around"><input type="checkbox" id="tick"><span id="drawn"></span>I accept <a href="#"><b id="terms">the terms</b></a>
      <button id="more">More</button><input id="other"></label>
    <label id="off"><input type="radio" id="disabled" disabled><i id="dot"></i></label>
    <label id="elsewhere">Another</label>
    <label id="named">Name <i id="star">*</i><input id="name"></label>`;
  const byId = (id: string) => document.getElementById(id);
  const verdict = (id: string, over: string, click = true) =>
    new Function(`return (${PREPARE_ACT})`)().call(byId(id), byId(over), true, click, null);
  expect(verdict("tick", "drawn")).toBe("ok");
  expect(verdict("tick", "around")).toBe("ok");
  for (const over of ["terms", "more", "other", "elsewhere"])
    expect(verdict("tick", over)).toBe("covered");
  expect(verdict("tick", "drawn", false)).toBe("covered");
  expect(verdict("disabled", "dot")).toBe("disabled");
  expect(verdict("name", "star")).toBe("covered");
});
