// Whose a download or a new tab is: the agent's or the person's when their
// input, or Browser's own navigation for them, started it, else nobody's for
// sure; and a tab a page asks for is made from the page as it was then.
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import type { PageEvent } from "../src/pages/model.js";
import { A, agent, click, PERSON, PROFILE, type Rig, rig, through } from "./rig.js";

/** Each download Browser told of, by whom it says it is. */
const whose = (events: readonly PageEvent[]) =>
  events.flatMap((event) =>
    event.type === "download" ? [[event.download.id, event.download.by.kind]] : [],
  );

/** The first new tab a page asked for, once one has. */
const tabAsked = (r: Rig) =>
  r
    .happened((events) => events.some((each) => each.type === "open"))
    .pipe(
      Effect.flatMap((events) => {
        const open = events.flatMap((each) => (each.type === "open" ? [each] : [])).at(0);
        return open ? Effect.succeed(open) : Effect.die("No tab was asked for");
      }),
    );

const AGENT_ONE = { kind: "agent", agent: { id: "agent-one", name: "Matter's agent" } };

it.effect(
  "a download is the agent's only when it acted on the document, the person's when they did, else nobody's for sure",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const own = agent("own");
      const handle = yield* r.opened(own);
      yield* through(r.calling(own, r.pages.act(handle, click(), own)));
      r.core.download({ id: "d1", handle, state: "progressing" });
      r.core.download({ id: "d2", handle, state: "progressing", gesture: false });
      r.core.personInput(handle);
      r.core.download({ id: "d3", handle, state: "progressing" });
      const events = yield* r.happened((all) => whose(all).length === 3);
      expect(whose(events)).toEqual([
        ["d1", "agent"],
        ["d2", "unknown"],
        ["d3", "person"],
      ]);
    }),
);

it.effect(
  "a tab a page asks for is held to its document's agent, and driven by it only where it may go unasked",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const decides = agent("decides");
      yield* r.pages.answer(PROFILE.id, A, "agents", true);
      const handle = yield* r.opened(decides);
      yield* through(r.calling(decides, r.pages.act(handle, click(), decides)));
      r.core.emit({ type: "popup", handle, url: "https://a.test/more", background: false });
      const open = yield* tabAsked(r);
      expect(open).toMatchObject({
        url: "https://a.test/more",
        from: { holder: { kind: "agent", agent: { id: "agent-one" } } },
      });
      const allowed = yield* r.pages.create({
        profile: PROFILE,
        url: "https://a.test/more",
        opener: open.from,
      });
      const elsewhere = yield* r.pages.create({
        profile: PROFILE,
        url: "https://b.test/",
        opener: open.from,
      });
      expect((yield* r.state(allowed)).driver).toEqual(AGENT_ONE);
      expect((yield* r.state(elsewhere)).driver).toEqual({ kind: "free" });
    }),
);

it.effect(
  "a tab a page asks for comes from its opener as it was then: held to the same agent",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const own = agent("own");
      const tab = yield* Scope.make();
      const handle = yield* r.opened(own).pipe(Scope.provide(tab));
      yield* through(r.calling(own, r.pages.act(handle, click(), own)));
      r.core.emit({ type: "popup", handle, url: "https://a.test/more", background: false });
      const open = yield* tabAsked(r);
      // The person takes the opener and closes it before the new tab is made.
      r.core.personInput(handle);
      yield* r.heard(handle);
      yield* Scope.close(tab, Exit.void);
      const made = yield* r.pages.create({ profile: PROFILE, url: open.url, opener: open.from });
      expect((yield* r.state(made)).driver).toEqual(AGENT_ONE);
    }),
);

it.effect("a link that turns out to be a download leaves the page loaded, not loading", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.made();
    r.core.emit({ type: "navigation", handle, phase: "start", url: "https://a.test/report.csv" });
    yield* r.heard(handle);
    expect((yield* r.state(handle)).loading).toBe(true);
    r.core.download({ id: "d1", handle, state: "progressing" });
    yield* r.heard(handle);
    expect((yield* r.state(handle)).loading).toBe(false);
  }),
);

it.effect(
  "a download from an address someone went to is theirs: the person's typed address, or an agent's navigate",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      // Going to the file's address starts a download, and no page commits.
      let downloads = 0;
      r.core.knobs.instead = ({ handle: target, method, params }) => {
        const url = String(params.url);
        if (method !== "Page.navigate" || !url.endsWith(".txt")) return undefined;
        r.core.emit({ type: "navigation", handle: target, phase: "start", url });
        downloads += 1;
        r.core.download({
          id: `d${downloads}`,
          handle: target,
          state: "progressing",
          gesture: false,
        });
        // Chromium says the navigation was aborted, as it became a download.
        return Effect.succeed({ errorText: "net::ERR_ABORTED" });
      };
      yield* r.pages.go(handle, { kind: "url", url: "https://a.test/notes.txt" }, PERSON);
      yield* r.happened((all) => whose(all).length === 1);
      const own = agent("own");
      expect(
        yield* through(
          r.calling(
            own,
            r.pages.navigate(handle, { kind: "url", url: "https://a.test/data.txt" }, own),
          ),
        ),
      ).toMatchObject({ outcome: "download" });
      const events = yield* r.happened((all) => whose(all).length === 2);
      expect(whose(events)).toEqual([
        ["d1", "person"],
        ["d2", "agent"],
      ]);
      // Nothing failed: the page stays as it was, with no error page.
      expect((yield* r.state(handle)).failed).toBeUndefined();
    }),
);
