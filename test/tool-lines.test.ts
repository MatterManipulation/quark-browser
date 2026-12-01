import { expect, it } from "@effect/vitest";
import { defineQuark, implement } from "@matter/sdk/backend";
import { startQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import { pageOf } from "../src/tabs/state.js";
import { browserTools } from "../src/tools.js";
import { type BrowserRig, browserRig } from "./browser-rig.js";
import { agent, through } from "./rig.js";
import { open } from "./tools-rig.js";

const own = agent("own");
const kept = (r: BrowserRig) =>
  Effect.all(
    ["tabs.json", "profiles.json", "choices.json", "downloads.json", "grants.json"].map((file) =>
      r.keptNow(file),
    ),
  );

it.effect("the mode card shows the action's text, selection, key, script and dialog answer", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, own);
    const say = r.tools.describe;
    expect(yield* say.act({ tab, action: "type", ref: "e3", text: "Hello", replace: true })).toBe(
      'Replace textbox "Email" with "Hello" on a.test',
    );
    expect(yield* say.act({ tab, action: "select", ref: "e3", values: ["Green"] })).toBe(
      'Choose "Green" in textbox "Email" on a.test',
    );
    expect(yield* say.act({ tab, action: "press", ref: "e3", key: "Control+A" })).toBe(
      'Press Control+A in textbox "Email" on a.test',
    );
    expect(yield* say.act({ tab, action: "scroll", direction: "up" })).toBe("Scroll up on a.test");
    expect(yield* say.act({ tab, action: "click", x: 10, y: 20 })).toBe(
      "Click point 10, 20 on a.test",
    );
    expect(yield* say.act({ tab, action: "drag", x: 10, y: 20, to: "e3" })).toBe(
      'Drag point 10, 20 to textbox "Email" on a.test',
    );
    expect(yield* say.evaluate({ tab, script: "document.title\n// next line" })).toBe(
      "Run a script on a.test: document.title // next line",
    );
    const handle = (yield* r.browser.tab(tab)).handle as string;
    r.core.emit({
      type: "cdp",
      handle,
      method: "Page.javascriptDialogOpening",
      params: {
        type: "confirm",
        message: "Send the report?",
        url: "https://a.test/",
      },
    });
    yield* r.until(tab, (each) => pageOf(each)?.dialog !== undefined);
    expect(yield* say.dialog({ tab, accept: true })).toBe('Accept "Send the report?" on a.test');
    expect(yield* say.dialog({ tab, accept: false })).toBe('Dismiss "Send the report?" on a.test');
  }),
);

it.effect("long requested input keeps the field and site on the person's card", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, own);
    const say = r.tools.describe;
    for (const replace of [false, true]) {
      const line = yield* say.act({
        tab,
        action: "type",
        ref: "e3",
        text: "Hello ".repeat(200),
        replace,
        submit: true,
      });
      expect(line).toContain('textbox "Email"');
      expect(line).toContain('"Hello');
      expect(line).toMatch(/ on a.test and submit$/u);
      expect([...(line ?? "")].length).toBeLessThanOrEqual(120);
    }
    const selected = yield* say.act({
      tab,
      action: "select",
      ref: "e3",
      values: ["Choice ".repeat(100)],
    });
    expect(selected).toContain('textbox "Email"');
    expect(selected).toContain('"Choice');
    expect(selected).toMatch(/ on a.test$/u);
    expect([...(selected ?? "")].length).toBeLessThanOrEqual(120);
    r.core.knobs.instead = ({ method }) =>
      method === "Accessibility.getFullAXTree"
        ? Effect.succeed({
            nodes: [
              { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["2", "3"] },
              {
                nodeId: "2",
                role: { value: "button" },
                name: { value: `Source${"s".repeat(200)}` },
                backendDOMNodeId: 11,
              },
              {
                nodeId: "3",
                role: { value: "textbox" },
                name: { value: `Destination${"d".repeat(200)}` },
                backendDOMNodeId: 12,
              },
            ],
          })
        : undefined;
    yield* through(r.calling(own, r.tools.snapshot({ tab })));
    const dragged = yield* say.act({ tab, action: "drag", ref: "e1", to: "e3" });
    expect(dragged).toContain('button "Source');
    expect(dragged).toContain('to textbox "Destination');
    expect(dragged).toMatch(/ on a.test$/u);
    expect([...(dragged ?? "")].length).toBeLessThanOrEqual(120);
  }),
);

it.effect(
  "every changing tool says its call from held names without changing Browser or the page",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      yield* r.settled(tab);
      const before = structuredClone({
        tab: yield* r.browser.tab(tab),
        files: yield* kept(r),
        sent: r.core.sent,
      });
      const say = r.tools.describe;
      expect(
        yield* say.open({ url: "http://user:secret@localhost:4173/private?token=secret#secret" }),
      ).toBe("Open localhost:4173");
      expect(yield* say.act({ tab, action: "click", ref: "e1", element: "caller-made name" })).toBe(
        'Click button "Sign in" on a.test',
      );
      expect(yield* say.navigate({ tab, to: "https://b.test/private?token=secret#secret" })).toBe(
        "Go to b.test from a.test",
      );
      expect(yield* say.navigate({ tab, to: "back" })).toBe("Go back in a.test");
      expect(yield* say.navigate({ tab, to: "forward" })).toBe("Go forward in a.test");
      expect(yield* say.navigate({ tab, to: "reload" })).toBe("Reload a.test");
      expect(yield* say.dialog({ tab, accept: false })).toBe("Dismiss the dialog on a.test");
      expect(yield* say.dialog({ tab, accept: true })).toBe("Accept the dialog on a.test");
      expect(yield* say.resize({ tab, size: "phone" })).toBe("Resize a.test to phone size");
      expect(yield* say.resize({ tab, size: "window" })).toBe("Resize a.test to the window's size");
      expect(yield* say.resize({ tab, size: { width: 320, height: 640, mobile: true } })).toBe(
        "Resize a.test to 320 × 640 with touch",
      );
      expect(yield* say.record({ tab, action: "start" })).toBe("Start recording a.test");
      expect(yield* say.record({ tab, action: "stop" })).toBe("Stop recording a.test");
      expect(yield* say.close({ tab })).toBe("Close a.test");
      expect({ tab: yield* r.browser.tab(tab), files: yield* kept(r), sent: r.core.sent }).toEqual(
        before,
      );
    }),
);

it.effect("missing tabs and addresses with no site leave every tool's title to Matter", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const before = yield* kept(r);
    const say = r.tools.describe;
    const tab = "missing";
    expect(yield* say.open({ url: "file:///private/secret" })).toBeUndefined();
    expect(yield* say.act({ tab, action: "click", ref: "e1" })).toBeUndefined();
    expect(yield* say.navigate({ tab, to: "https://b.test/" })).toBeUndefined();
    expect(yield* say.dialog({ tab, accept: true })).toBeUndefined();
    expect(yield* say.resize({ tab, size: "phone" })).toBeUndefined();
    expect(yield* say.record({ tab, action: "start" })).toBeUndefined();
    expect(yield* say.close({ tab })).toBeUndefined();
    expect(yield* kept(r)).toEqual(before);
    expect(r.core.pages.size).toBe(0);
  }),
);

it.effect(
  "element actions use snapshot names and the requested input, never a caller label or the previous field value",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const say = r.tools.describe.act;
      for (const [action, verb] of [
        ["double-click", "Double-click"],
        ["right-click", "Right-click"],
        ["hover", "Hover over"],
      ] as const)
        expect(yield* say({ tab, action, ref: "e1", values: ["secret"] })).toBe(
          `${verb} button "Sign in" on a.test`,
        );
      expect(yield* say({ tab, action: "drag", ref: "e1", to: "e3" })).toBe(
        'Drag button "Sign in" to textbox "Email" on a.test',
      );
      expect(yield* say({ tab, action: "type", ref: "e3", text: "secret", submit: true })).toBe(
        'Type "secret" into textbox "Email" on a.test and submit',
      );
      expect(yield* say({ tab, action: "press", key: "secret" })).toBe("Press secret on a.test");
      expect(yield* say({ tab, action: "scroll", direction: "up" })).toBe("Scroll up on a.test");
      expect(yield* say({ tab, action: "click", ref: "e99", element: "secret" })).toBe(
        "Click on a.test",
      );
      expect(
        yield* say({ tab, action: "type", x: 10, y: 20, element: "secret", text: "secret" }),
      ).toBe('Type "secret" into point 10, 20 on a.test');
      // A field's previous value is in Browser's held outline, too. Only its name enters the line.
      r.core.knobs.instead = ({ method }) =>
        method === "Accessibility.getFullAXTree"
          ? Effect.succeed({
              nodes: [
                { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["2"] },
                {
                  nodeId: "2",
                  role: { value: "textbox" },
                  name: { value: "Search" },
                  value: { value: "previous-secret" },
                  backendDOMNodeId: 12,
                },
              ],
            })
          : undefined;
      yield* through(r.calling(own, r.tools.snapshot({ tab })));
      expect(yield* say({ tab, action: "type", ref: "e3", text: "next-secret" })).toBe(
        'Type "next-secret" into textbox "Search" on a.test',
      );
    }),
);

it.effect(
  "a cached ref's name is dropped after navigation and an unread tab is never read to describe it",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const handle = (yield* r.browser.tab(tab)).handle as string;
      const document = (yield* r.browser.need(tab)).document;
      r.core.wander(handle, "https://b.test/private?token=secret");
      yield* r.until(tab, (each) => each.document !== document);
      expect(yield* r.tools.describe.act({ tab, action: "click", ref: "e1" })).toBe(
        "Click on b.test",
      );
      const unread = yield* r.tab("https://c.test/private?token=secret");
      const before = structuredClone(r.core.sent);
      expect(yield* r.tools.describe.act({ tab: unread, action: "click", ref: "e1" })).toBe(
        "Click on c.test",
      );
      expect(r.core.sent).toEqual(before);
    }),
);

it.effect(
  "long and multiline element names keep the site and submit clause through Matter's cleaner",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const { describe: descriptions, openTab: _openTab, ...handlers } = r.tools;
      const q = yield* startQuark(
        defineQuark({
          services: [browserTools],
          start: Effect.succeed([implement(browserTools, handlers, { describe: descriptions })]),
        }),
        { permissions: { use: true } },
      );
      for (const title of ["T".repeat(200), "Draft\nSecond line", '"Quoted" C:\\qa\\draft']) {
        r.core.knobs.instead = ({ method }) =>
          method === "Accessibility.getFullAXTree"
            ? Effect.succeed({
                nodes: [
                  { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["2"] },
                  {
                    nodeId: "2",
                    role: { value: "textbox" },
                    name: { value: title },
                    backendDOMNodeId: 12,
                  },
                ],
              })
            : undefined;
        yield* through(r.calling(own, r.tools.snapshot({ tab })));
        const line = yield* q.agent.describe(browserTools.act, {
          tab,
          action: "type",
          ref: "e3",
          text: "secret",
          submit: true,
        });
        expect(line).toMatch(/^Type "secret" into textbox .+ on a.test and submit$/u);
        expect([...(line ?? "")].length).toBeLessThanOrEqual(120);
        expect(line).not.toMatch(/[\r\n]/u);
        if (title.includes("\n"))
          expect(line).toBe('Type "secret" into textbox "Draft Second line" on a.test and submit');
        if (title.startsWith('"Quoted"'))
          expect(line).toBe(
            'Type "secret" into textbox ""Quoted" C:\\qa\\draft" on a.test and submit',
          );
      }
      const host = `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.test`;
      const line = yield* q.agent.describe(browserTools.navigate, { tab, to: `https://${host}/` });
      expect(line).toMatch(/ from a.test$/u);
      expect([...(line ?? "")].length).toBeLessThanOrEqual(120);
    }),
);
