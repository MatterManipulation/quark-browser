// @vitest-environment jsdom
// Where Browser's input landed, decided by its own page functions
// (`NOTE_LANDING`, `LANDED`, `LANDED_ON`) run against a DOM. A page's
// script can't make a trusted event, so each event the test dispatches is
// handed to Browser's listener at the moment the window's capture phase
// reaches it, marked as Browser's input would be: before any of the page's
// own handlers run, as in Chromium.
import { afterEach, expect, test } from "vitest";
import { LANDED, LANDED_ON, NOTE_LANDING, STOP_LANDING } from "../src/devtools/functions.js";

type Listener = (event: unknown) => void;
const run = (source: string) =>
  new Function(`return (${source})`)() as (...args: unknown[]) => unknown;
const noteLanding = run(NOTE_LANDING);
const landed = run(LANDED);
const landedOn = run(LANDED_ON);
const stopLanding = run(STOP_LANDING);
const KEY = Symbol.for("browser.landed");

const frames: HTMLIFrameElement[] = [];
afterEach(() => {
  stopLanding(undefined);
  for (const frame of frames.splice(0)) frame.remove();
});

/** A page of its own (a frame's document), its body built by `html`, where
 * Browser's listener hears what the test dispatches as trusted input. */
function page(html: string) {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  frames.push(frame);
  const view = frame.contentWindow as Window & typeof globalThis;
  const doc = view.document;
  doc.body.innerHTML = html;
  const browsers: { kind: string; listener: Listener }[] = [];
  const add = view.addEventListener.bind(view);
  // Browser's listener is kept to be called as Chromium would call it.
  view.addEventListener = ((kind: string, listener: Listener) =>
    browsers.push({ kind, listener })) as typeof view.addEventListener;
  view.removeEventListener = ((kind: string, listener: Listener) => {
    const at = browsers.findIndex((each) => each.kind === kind && each.listener === listener);
    if (at >= 0) browsers.splice(at, 1);
  }) as typeof view.removeEventListener;
  for (const kind of ["mousemove", "mousedown"])
    add(
      kind,
      (event: Event) => {
        const trusted = {
          type: event.type,
          isTrusted: true,
          composedPath: () => event.composedPath(),
        };
        for (const each of browsers) if (each.kind === kind) each.listener(trusted);
      },
      true,
    );
  const press = (element: Element, type = "mousedown") =>
    element.dispatchEvent(new view.MouseEvent(type, { bubbles: true, composed: true }));
  /** Each watched press's answer as the page decided it. */
  const answers = () =>
    ((window as unknown as Record<symbol, { answers: unknown[] }>)[KEY]?.answers ?? []).map(
      (answer) =>
        answer === true
          ? true
          : (answer as { hit: Element; body: boolean }).body
            ? "body"
            : (answer as { hit: Element }).hit,
    );
  /** How many of Browser's listeners the page's window has. */
  const listening = () => browsers.length;
  return { view, doc, press, answers, listening };
}

test("a press that reached its button is reached, though the button's handler then changes what it holds", () => {
  const { doc, press, answers } = page('<button id="b"><span id="s">Count</span></button>');
  const button = doc.getElementById("b") as HTMLElement;
  const aimed = doc.getElementById("s") as HTMLElement;
  noteLanding.call(button, aimed, "press");
  // After aim the button's words change, and its handler drops them as it handles the press.
  const now = doc.createElement("em");
  aimed.replaceWith(now);
  let handled = 0;
  button.addEventListener("mousedown", () => {
    handled += 1;
    now.remove();
  });
  press(now);
  expect(handled).toBe(1);
  expect(landed.call(button)).toBeNull();
  expect(answers()).toEqual([true]);
});

test("a press on an element its own handler removes is reached", () => {
  const { doc, press, answers } = page('<button id="b">Close</button>');
  const button = doc.getElementById("b") as HTMLElement;
  noteLanding.call(button, button, "press");
  button.addEventListener("mousedown", () => button.remove());
  press(button);
  expect(landed.call(button)).toBeNull();
  expect(answers()).toEqual([true]);
});

test("each press of a double click is decided: the second, on the body once the button moved, is told", () => {
  const { doc, press, answers } = page('<button id="b">Count</button>');
  const button = doc.getElementById("b") as HTMLElement;
  noteLanding.call(button, button, "press");
  press(button);
  press(doc.body);
  expect(answers()).toEqual([true, "body"]);
  expect(landed.call(button)).toEqual({ press: 2, of: 2, body: true });
});

test("a press that reached another element is told, and names it", () => {
  const { doc, press, answers } = page('<button id="b">Count</button><input id="f">');
  const button = doc.getElementById("b") as HTMLElement;
  const field = doc.getElementById("f") as HTMLElement;
  noteLanding.call(button, button, "press");
  press(field);
  expect(answers()).toEqual([field]);
  expect(landed.call(button)).toEqual({ press: 1, of: 1, body: false });
  expect(landedOn.call(button, 1)).toBe(field);
});

test("where the hit test named the body, a press on the body didn't reach the button", () => {
  const { doc, press, answers } = page('<button id="b">Count</button>');
  const button = doc.getElementById("b") as HTMLElement;
  noteLanding.call(button, doc.body, "press");
  press(doc.body);
  expect(answers()).toEqual(["body"]);
});

test("where the hit test named what holds the target (a label around its box), a press there reached it", () => {
  const { doc, press, answers } = page('<label id="l"><input id="c" type="checkbox"> Keep</label>');
  const label = doc.getElementById("l") as HTMLElement;
  noteLanding.call(doc.getElementById("c"), label, "press");
  press(label);
  expect(answers()).toEqual([true]);
});

test("a press inside a shadow root reaches its host's element; in a closed one, the host the page names stands for it", () => {
  const { doc, press, answers } = page('<div id="open"></div><div id="closed"></div>');
  const open = (doc.getElementById("open") as HTMLElement).attachShadow({ mode: "open" });
  open.innerHTML = '<button id="in">In</button>';
  const inner = open.getElementById("in") as HTMLElement;
  noteLanding.call(doc.getElementById("open"), inner, "press");
  press(inner);
  expect(answers()).toEqual([true]);
  const host = doc.getElementById("closed") as HTMLElement;
  const closed = host.attachShadow({ mode: "closed" });
  closed.innerHTML = '<span id="day">13</span>';
  const day = closed.getElementById("day") as HTMLElement;
  noteLanding.call(day, day, "press");
  press(day);
  expect(answers()).toEqual([true]);
});

test("a hover is decided by its first move alone", () => {
  const { doc, press, answers } = page('<a id="a" href="#">Menu</a><p id="p">Text</p>');
  const link = doc.getElementById("a") as HTMLElement;
  noteLanding.call(link, link, "move");
  press(link, "mousemove");
  press(doc.getElementById("p") as HTMLElement, "mousemove");
  press(doc.getElementById("p") as HTMLElement);
  expect(answers()).toEqual([true]);
});

test("an operation's end ends its own watch, in a frame's window too: the person's next press isn't heard, and nothing is kept", () => {
  const { doc, press, answers, listening } = page('<button id="b">Count</button>');
  const button = doc.getElementById("b") as HTMLElement;
  noteLanding.call(button, button, "press", "one");
  press(button);
  expect(landed.call(button)).toBeNull();
  // Called in Browser's world, whose window isn't the frame's.
  stopLanding("one");
  // The listener goes too: what it closes over would keep the button's view.
  expect(listening()).toBe(0);
  expect(KEY in window).toBe(false);
  press(doc.body);
  expect(answers()).toEqual([]);
});

test("the end of an earlier operation leaves the next one's watch: its miss is still told", () => {
  const { doc, press, listening } = page('<button id="b">Count</button>');
  const button = doc.getElementById("b") as HTMLElement;
  noteLanding.call(button, button, "press", "one");
  noteLanding.call(button, button, "press", "two");
  // The next watch took the first's place.
  expect(listening()).toBe(1);
  stopLanding("one");
  press(doc.body);
  expect(landed.call(button)).toEqual({ press: 1, of: 1, body: true });
});

test("a watch in a frame that went on to another site ends too, though its window takes no more calls", () => {
  const { view, doc } = page('<button id="b">Sign in</button>');
  const button = doc.getElementById("b") as HTMLElement;
  noteLanding.call(button, button, "press", "one");
  view.removeEventListener = () => {
    throw new DOMException("Blocked a frame", "SecurityError");
  };
  expect(() => stopLanding("one")).toThrow("Blocked a frame");
  expect(KEY in window).toBe(false);
});
