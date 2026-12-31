// Reading a page on by cursor: it goes on in the read that gave the cursor,
// without reading the page's tree again, and everything else it says is of
// the page as it is now. A new document, or an action in between where the
// page's words are read, is read afresh.
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type { SnapshotInput } from "../src/inputs.js";
import type { AgentActor } from "../src/pages/model.js";
import { type BrowserRig, browserRig } from "./browser-rig.js";
import { agent, through } from "./rig.js";
import { calls, handleIn, open } from "./tools-rig.js";

const own = agent("own");
const other = agent("own", "agent-two");
const A = "https://a.test:443";
const ROWS = 2_400;
const TREE = ["Accessibility.getFullAXTree", "DOMSnapshot.captureSnapshot"];
const numbers = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at) => from + at);

/** An agent's tab on a long page of rows, a button and words each. The page
 * says `said` of each row, and draws those `inView`. */
const longPage = Effect.gen(function* () {
  const r = yield* browserRig;
  const { tab } = yield* open(r, own);
  const handle = yield* handleIn(r, tab);
  const page = { said: "Row", inView: (row: number) => row <= 20 };
  const rows = numbers(1, ROWS);
  r.core.knobs.instead = ({ method }) => {
    if (method === "Accessibility.getFullAXTree")
      return Effect.succeed({
        nodes: [
          {
            nodeId: "1",
            role: { value: "RootWebArea" },
            name: { value: "a.test" },
            childIds: rows.flatMap((row) => [`b${row}`, `p${row}`]),
          },
          ...rows.flatMap((row) => [
            {
              nodeId: `b${row}`,
              parentId: "1",
              role: { value: "button" },
              name: { value: `Act ${row}` },
              backendDOMNodeId: 1_000 + row,
            },
            {
              nodeId: `p${row}`,
              parentId: "1",
              role: { value: "paragraph" },
              childIds: [`t${row}`],
              backendDOMNodeId: 10_000 + row,
            },
            {
              nodeId: `t${row}`,
              parentId: `p${row}`,
              role: { value: "StaticText" },
              name: { value: `${page.said} ${row}.` },
              backendDOMNodeId: 20_000 + row,
            },
          ]),
        ],
      });
    if (method === "DOMSnapshot.captureSnapshot")
      return Effect.succeed({
        documents: [
          {
            nodes: { backendNodeId: rows.map((row) => 1_000 + row) },
            layout: {
              nodeIndex: rows.map((_, at) => at),
              styles: rows.map(() => [0]),
              bounds: rows.map((row) => [10, page.inView(row) ? 20 + row : 5_000 + row, 80, 1]),
            },
          },
        ],
        strings: ["1"],
      });
    return undefined;
  };
  return { r, tab, handle, page, ...reader(r, tab) };
});

const reader = (r: BrowserRig, tab: string) => ({
  /** How many commands reading the page's tree have gone out. */
  trees: () => r.core.sent.filter((each) => TREE.includes(each.method)).length,
  snapshot: (input: Omit<SnapshotInput, "tab"> = {}, as: AgentActor = own) =>
    through(r.calling(as, r.tools.snapshot({ tab, ...input }))),
});

const cursorIn = (text: string) => Number(/cursor: (\d+)/.exec(text)?.[1]);
const idIn = (text: string) => /\(snapshot (s\d+)/.exec(text)?.[1] as string;
/** Every row `text` names by `how`, in order. */
const rowsIn = (text: string, how: RegExp) =>
  [...text.matchAll(how)].map((each) => Number(each[1]));
const acts = (text: string) => rowsIn(text, /button "Act (\d+)"/g);
const words = (text: string, said = "Row") => rowsIn(text, new RegExp(`${said} (\\d+)\\.`, "g"));

it.effect(
  "a first view reads on to its end in the read that gave the cursor: no tree read again, no new snapshot, past the five kept",
  () =>
    Effect.gen(function* () {
      const { tab, page, r, snapshot, trees } = yield* longPage;
      let text = yield* snapshot();
      const id = idIn(text);
      const seen = acts(text);
      const before = trees();
      // The page scrolls and changes meanwhile: the view's order stays.
      page.inView = (row) => row > ROWS - 20;
      page.said = "Later";
      let pages = 1;
      while (Number.isFinite(cursorIn(text))) {
        text = yield* snapshot({ cursor: cursorIn(text) });
        expect(idIn(text)).toBe(id);
        seen.push(...acts(text));
        pages += 1;
      }
      expect(pages).toBeGreaterThan(6);
      expect(seen).toEqual(numbers(1, ROWS));
      expect(trees()).toBe(before);
      // What changed is told from that read, which the agent saw.
      const since = yield* snapshot({ of: id });
      expect(since).toContain(`changes since ${id}`);
      expect(since).toContain("+ Later 1.");
      yield* snapshot();
      const last = idIn(yield* snapshot());
      const acted = yield* through(
        r.calling(own, r.tools.act({ tab, action: "press", key: "End" })),
      );
      expect(acted).toContain(`(snapshot s${Number(last.slice(1)) + 1})`);
    }),
);

it.effect(
  "the page's words, whole tree and a find read on in the same read, though the page changes itself between two pages",
  () =>
    Effect.gen(function* () {
      const { page, snapshot, trees } = yield* longPage;
      for (const input of [{ of: "text" }, { of: "full" }, { find: "row" }] as const) {
        page.said = "Row";
        let text = yield* snapshot(input);
        const id = idIn(text);
        const rows = words(text);
        const before = trees();
        page.said = "Later";
        while (Number.isFinite(cursorIn(text))) {
          text = yield* snapshot({ ...input, cursor: cursorIn(text) });
          expect(idIn(text)).toBe(id);
          rows.push(...words(text));
        }
        expect(rows).toEqual(numbers(1, ROWS));
        expect(trees()).toBe(before);
      }
    }),
);

it.effect(
  "words read on after an action, a script, a wait, a dialog or another read are of the page as it is then",
  () =>
    Effect.gen(function* () {
      const { r, tab, handle, page, snapshot } = yield* longPage;
      const said = (method: string, params: object) =>
        r.core.emit({ type: "cdp", handle, method, params: params as Record<string, unknown> });
      const between: Record<string, Effect.Effect<unknown, unknown>> = {
        action: r.calling(own, r.tools.act({ tab, action: "press", key: "End" })),
        script: r.calling(own, r.tools.evaluate({ tab, script: "1" })),
        wait: r.calling(own, r.tools.waitFor({ tab })),
        "another read": r.calling(other, r.tools.snapshot({ tab })),
        dialog: Effect.gen(function* () {
          said("Page.javascriptDialogOpening", { type: "confirm", message: "Sure?" });
          yield* r.until(tab, (each) => each.page.state === "open" && !!each.page.now?.dialog);
          yield* r.calling(own, r.tools.dialog({ tab, accept: true }));
          said("Page.javascriptDialogClosed", { result: true });
          yield* r.until(tab, (each) => each.page.state === "open" && !each.page.now?.dialog);
        }),
      };
      for (const [what, happens] of Object.entries(between)) {
        page.said = "Row";
        const first = yield* snapshot({ of: "text" });
        page.said = "Later";
        yield* through(happens);
        const more = yield* snapshot({ of: "text", cursor: cursorIn(first) });
        expect(words(more), what).toEqual([]);
        expect(words(more, "Later")[0], what).toBe(words(first).length + 1);
        // Which gives a cursor of its own to go on in.
        page.said = "Last";
        const next = yield* snapshot({ of: "text", cursor: cursorIn(more) });
        expect(idIn(next), what).toBe(idIn(more));
        expect(words(next, "Later").length, what).toBeGreaterThan(0);
      }
    }),
);

it.effect("another document is read afresh, its own snapshot and address heading it", () =>
  Effect.gen(function* () {
    const { r, tab, handle, page, snapshot, trees } = yield* longPage;
    for (const input of [{}, { of: "text" }] as const) {
      const first = yield* snapshot(input);
      const before = trees();
      page.said = "Later";
      const url = `https://a.test/${input.of ?? "view"}`;
      r.core.wander(handle, url);
      yield* r.until(tab, (each) => each.url === url);
      const more = yield* snapshot({ ...input, cursor: cursorIn(first) });
      expect(more.split("\n")[0]).toContain(url);
      expect(idIn(more)).not.toBe(idIn(first));
      expect(trees()).toBe(before + TREE.length);
    }
  }),
);

it.effect(
  "who drives, a waiting dialog and new errors are said as they are now, and a denied site reads as it did",
  () =>
    Effect.gen(function* () {
      const { r, tab, handle, snapshot, trees } = yield* longPage;
      const first = yield* snapshot();
      const cursor = cursorIn(first);
      const more = (as?: AgentActor) => snapshot({ cursor }, as);
      const before = trees();
      const next = acts(yield* more());
      const emit = (method: string, params: Record<string, unknown>) =>
        r.core.emit({ type: "cdp", handle, method, params });
      emit("Runtime.consoleAPICalled", { type: "error", args: [{ value: "Boom" }] });
      yield* r.settled(tab);
      expect(yield* more()).toContain("1 console error: read them with logs.");
      expect(yield* more(other)).toContain("drives this tab: read it, act in a tab of your own.");
      // Reading asks nobody: a site denied to agents since is theirs to read, not to act on.
      yield* r.pages.answer((yield* r.browser.defaultProfile).id, A, "agents", false);
      expect(acts(yield* more())).toEqual(next);
      r.core.personInput(handle);
      yield* r.until(
        tab,
        (each) => each.page.state === "open" && each.page.now?.driver.kind === "person",
      );
      const taken = yield* more();
      expect(taken).toContain("The person drives this tab.");
      expect(acts(taken)).toEqual(next);
      emit("Page.javascriptDialogOpening", { type: "confirm", message: "Sure?" });
      yield* r.until(tab, (each) => each.page.state === "open" && !!each.page.now?.dialog);
      const held = yield* more();
      expect(held).toContain('A confirm dialog waits: "Sure?". Answer it with dialog.');
      expect(acts(held)).toEqual(next);
      // It is the same snapshot still, so what an action changed is told from what was read.
      expect(idIn(held)).toBe(idIn(first));
      expect(trees()).toBe(before);
    }),
);

it.effect("an app's page at another address is read afresh, though its document is the same", () =>
  Effect.gen(function* () {
    const { r, tab, handle, page, snapshot } = yield* longPage;
    const moveTo = (url: string, said: string) => {
      const at = r.core.page(handle);
      at.history = [...at.history, url];
      at.index = at.history.length - 1;
      page.said = said;
      r.core.emit({ type: "cdp", handle, method: "Page.loadEventFired", params: {} });
      return r.until(tab, (each) => each.url === url);
    };
    const text = yield* snapshot({ of: "text" });
    yield* moveTo("https://a.test/mail/2", "Mail");
    const more = yield* snapshot({ of: "text", cursor: cursorIn(text) });
    expect([words(more).length, words(more, "Mail").length > 0]).toEqual([0, true]);
    const view = yield* snapshot();
    yield* moveTo("https://a.test/mail/3", "Note");
    const on = yield* snapshot({ cursor: cursorIn(view) });
    expect([words(on, "Mail").length, words(on, "Note").length > 0]).toEqual([0, true]);
  }),
);

it.effect("a page read on while a script ran in it is read afresh after", () =>
  Effect.gen(function* () {
    const { r, tab, page, snapshot } = yield* longPage;
    const first = yield* snapshot({ of: "text" });
    const [asked, answer] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    r.core.knobs.after = ({ method }) =>
      method === "Page.getLayoutMetrics"
        ? Deferred.succeed(asked, undefined).pipe(Effect.andThen(Deferred.await(answer)))
        : Effect.void;
    const on = yield* Effect.forkChild(snapshot({ of: "text", cursor: cursorIn(first) }));
    yield* Deferred.await(asked);
    page.said = "Later";
    yield* through(r.calling(own, r.tools.evaluate({ tab, script: "1" })));
    yield* Deferred.succeed(answer, undefined);
    const more = yield* Fiber.join(on);
    const after = yield* snapshot({ of: "text", cursor: cursorIn(more) });
    expect([words(after).length, words(after, "Later").length > 0]).toEqual([0, true]);
  }),
);

it.effect("a picture asked for as it reads on is of the page now, beside the same read", () =>
  Effect.gen(function* () {
    const { r, tab, snapshot, trees } = yield* longPage;
    const { attached, calling } = calls();
    const first = yield* snapshot({ of: "text" });
    const before = trees();
    const more = yield* through(
      calling(own, r.tools.snapshot({ tab, of: "text", cursor: cursorIn(first), image: true })),
    );
    expect(attached).toHaveLength(1);
    expect(words(more)[0]).toBe(words(first).length + 1);
    expect(trees()).toBe(before);
  }),
);

it.effect("a page made again after its tab slept is read afresh", () =>
  Effect.gen(function* () {
    const { r, tab, handle, snapshot, trees } = yield* longPage;
    const first = yield* snapshot();
    const before = trees();
    r.core.emit({ type: "closed", handle, reason: "closed" });
    yield* r.until(tab, (each) => each.page.state === "asleep");
    expect(idIn(yield* snapshot({ cursor: cursorIn(first) }))).not.toBe(idIn(first));
    expect(trees()).toBe(before + TREE.length);
  }),
);
