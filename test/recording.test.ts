// A tab's page recorded and inspected, over the stand-in for Matter's core:
// Stop keeps the file as a finished download, Matter's own end of a
// recording keeps nothing and says so, and the inspector takes the page from
// an agent as the person's own input would.
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import type { SavedTab } from "../src/model.js";
import { handleOf, pageOf } from "../src/tabs/state.js";
import { recordingEndedWords } from "../ui/Recording.js";
import { type BrowserRig, browserRig, browserRigWith } from "./browser-rig.js";
import { DEFAULT_ID } from "./identities.js";
import { agent, codeOf, through } from "./rig.js";

const PERSON = { kind: "person" } as const;

/** The person's tab on a.test, its page loaded, with their own downloads folder. */
const theirs = (r: BrowserRig) =>
  Effect.gen(function* () {
    r.core.knobs.recordingsAt = join(r.dataDir, "web-recordings");
    const folder = join(r.dataDir, "Downloads");
    yield* Effect.promise(() => mkdir(folder, { recursive: true }));
    yield* r.browser.configure({ downloadsFolder: folder });
    const id = yield* r.tab("https://a.test/");
    return { id, handle: handleOf(yield* r.browser.need(id)) as string, folder };
  });

it.effect(
  "the person records a tab's page, and Stop keeps it as a finished download in their folder",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { id, folder } = yield* theirs(r);
      yield* r.browser.recordings.start(id);
      // Matter says the page records, as it shows the person.
      yield* r.until(id, (tab) => pageOf(tab)?.recording !== undefined);
      expect((yield* r.browser.tab(id)).recording).toBeDefined();
      const kept = yield* r.browser.recordings.stop(id, PERSON);
      expect(kept).toMatchObject({ tab: id, state: "done", by: PERSON });
      expect(kept.name).toMatch(/^a\.test \d{4}-\d{2}-\d{2} at \d{2}\.\d{2}\.\d{2}\.webm$/);
      expect(kept.path).toBe(join(folder, kept.name));
      expect(existsSync(kept.path ?? "")).toBe(true);
      expect((yield* r.browser.tab(id)).recording).toBeUndefined();
      const listed = yield* r.view((view) => view.downloads.some((each) => each.id === kept.id));
      expect(listed?.downloads.find((each) => each.id === kept.id)?.name).toBe(kept.name);
    }),
);

it.effect("a recording at its limit waits, whole, for Stop, which still keeps it", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { id, handle } = yield* theirs(r);
    yield* r.browser.recordings.start(id);
    r.core.recordingEnded(handle, "limit");
    const atLimit = yield* r.view((view) =>
      view.tabs.some((tab) => tab.id === id && !!tab.recording && "limit" in tab.recording),
    );
    expect(atLimit?.tabs.find((tab) => tab.id === id)?.recording).toEqual({ limit: true });
    expect((yield* r.browser.recordings.stop(id, PERSON)).state).toBe("done");
  }),
);

it.effect("a recording its page ended keeps nothing, and the tab says so until the next one", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { id, handle } = yield* theirs(r);
    yield* r.browser.recordings.start(id);
    r.core.recordingEnded(handle, "page-ended");
    const ended = yield* r.view((view) =>
      view.tabs.some((tab) => tab.id === id && tab.recordingEnded === "page-ended"),
    );
    const shown = ended?.tabs.find((tab) => tab.id === id);
    expect(shown?.recordingEnded).toBe("page-ended");
    expect(shown?.recording).toBeUndefined();
    expect(yield* codeOf(r.browser.recordings.stop(id, PERSON))).toBe("NOT_RECORDING");
    yield* r.browser.recordings.start(id);
    expect((yield* r.browser.tab(id)).recordingEnded).toBeUndefined();
  }),
);

it.effect(
  "the inspector opened on a page an agent drives makes it the person's, and the agent waits for Resume",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const own = agent("own");
      const said = yield* through(r.calling(own, r.tools.open({ url: "https://a.test/" })));
      const tab = /Opened tab (\S+):/.exec(said)?.[1] as string;
      yield* r.browser.inspect(tab, true);
      yield* r.until(tab, (each) => pageOf(each)?.inspector === true);
      const shown = yield* r.browser.tab(tab);
      expect(shown.inspector).toBe(true);
      expect(shown.driver).toMatchObject({ kind: "person", from: { id: own.agent.id } });
      expect(
        yield* codeOf(r.calling(own, r.tools.act({ tab, action: "press", key: "Enter" }))),
      ).toBe("WEB_PERSON_DRIVING");
      yield* r.browser.inspect(tab, false);
      yield* r.until(tab, (each) => pageOf(each)?.inspector === undefined);
      expect(r.core.inspectors.map((each) => each.open)).toEqual([true, false]);
    }),
);

it.effect(
  "an agent records a tab of its own as any change is asked, by its mode, and its stop answers the file in Browser's folder",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      r.core.knobs.recordingsAt = join(r.dataDir, "web-recordings");
      const asks = agent("asks");
      const said = yield* through(r.calling(asks, r.tools.open({ url: "https://a.test/" })));
      const tab = /Opened tab (\S+):/.exec(said)?.[1] as string;
      const record = (action: "start" | "stop") => r.calling(asks, r.tools.record({ tab, action }));
      expect(yield* through(record("start"))).toMatch(/^Recording tab /);
      expect(r.asked).toEqual([]);
      const stopped = yield* through(record("stop"));
      const path = /: (\/.+?\.webm)\. A WebM/.exec(stopped)?.[1] ?? "";
      expect(path.startsWith(join(r.dataDir, "downloads"))).toBe(true);
      expect(existsSync(path)).toBe(true);
    }),
);

it.effect("the person's Stop files an agent's recording as theirs, in their downloads folder", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { folder } = yield* theirs(r);
    const own = agent("own");
    const said = yield* through(r.calling(own, r.tools.open({ url: "https://a.test/" })));
    const tab = /Opened tab (\S+):/.exec(said)?.[1] as string;
    expect(yield* through(r.calling(own, r.tools.record({ tab, action: "start" })))).toMatch(
      /^Recording tab /,
    );
    const kept = yield* r.browser.recordings.stop(tab, PERSON);
    expect(kept.by).toEqual(PERSON);
    expect(kept.path).toBe(join(folder, kept.name));
  }),
);

it.effect(
  "a recording Matter ends before it answers is still said ended, and leaves nothing behind it",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { id } = yield* theirs(r);
      r.core.knobs.recordingEndsAtOnce = true;
      yield* r.browser.recordings.start(id);
      const ended = yield* r.view((view) =>
        view.tabs.some((tab) => tab.id === id && tab.recordingEnded === "page-ended"),
      );
      expect(ended?.tabs.find((tab) => tab.id === id)?.recording).toBeUndefined();
      expect(yield* codeOf(r.browser.recordings.stop(id, PERSON))).toBe("NOT_RECORDING");
    }),
);

it.effect(
  "an agent can't record the person's tab, nor stop a recording the person started on its own",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { id } = yield* theirs(r);
      const own = agent("own");
      expect(yield* codeOf(r.calling(own, r.tools.record({ tab: id, action: "start" })))).toBe(
        "TAB_NOT_YOURS",
      );
      const said = yield* through(r.calling(own, r.tools.open({ url: "https://a.test/" })));
      const tab = /Opened tab (\S+):/.exec(said)?.[1] as string;
      expect(yield* codeOf(r.calling(own, r.tools.record({ tab, action: "stop" })))).toBe(
        "NOT_RECORDING",
      );
      yield* r.browser.recordings.start(tab);
      expect(yield* codeOf(r.calling(own, r.tools.record({ tab, action: "stop" })))).toBe(
        "NOT_YOUR_RECORDING",
      );
    }),
);

it.effect(
  "a test's recording with no folder chosen stays in the test's own folder, never the person's Downloads",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      r.core.knobs.recordingsAt = join(r.dataDir, "web-recordings");
      const id = yield* r.tab("https://a.test/");
      yield* r.browser.recordings.start(id);
      yield* r.until(id, (tab) => pageOf(tab)?.recording !== undefined);
      const kept = yield* r.browser.recordings.stop(id, PERSON);
      expect(kept.path?.startsWith(join(r.dataDir, "Downloads"))).toBe(true);
    }),
);

it.effect(
  "a Start on a tab that records, or waits at its limit, is refused before anything is dropped: the person's video stays theirs",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      yield* theirs(r);
      const own = agent("own");
      const said = yield* through(r.calling(own, r.tools.open({ url: "https://a.test/" })));
      const tab = /Opened tab (\S+):/.exec(said)?.[1] as string;
      const handle = handleOf(yield* r.browser.need(tab)) as string;
      yield* r.browser.recordings.start(tab);
      const refused = yield* Effect.flip(r.calling(own, r.tools.record({ tab, action: "start" })));
      expect(refused).toMatchObject({ code: "ALREADY_RECORDING" });
      expect(refused.message).toBe("The person is already recording this page.");
      expect(yield* r.browser.recordings.by(tab)).toEqual(PERSON);
      // At its limit the video waits for the person's Save: still refused.
      r.core.recordingEnded(handle, "limit");
      yield* r.view((view) => view.tabs.some((each) => each.id === tab && !!each.recording));
      const waiting = yield* Effect.flip(r.calling(own, r.tools.record({ tab, action: "start" })));
      expect(waiting.message).toBe(
        "The person's recording of this page waits at its limit for them to save it.",
      );
      const kept = yield* r.browser.recordings.stop(tab, PERSON);
      expect(existsSync(kept.path ?? "")).toBe(true);
    }),
);

it.effect(
  "the stand-in, as Matter: a recording discarded at its limit is gone, and a late stop keeps nothing",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { handle } = yield* theirs(r);
      const scope = yield* Scope.make();
      const page = r.core.page(handle as never);
      const recorder = yield* r.core.service
        .record(handle as never, { expectedRevision: page.state.revision })
        .pipe(Scope.provide(scope));
      r.core.recordingEnded(handle as never, "limit");
      // Its owner let it go before Save: Matter discards it and its file.
      yield* Scope.close(scope, Exit.void);
      const late = yield* Effect.flip(recorder.stop);
      expect(late).toMatchObject({ reason: "WEB_RECORDING_GONE" });
      expect(existsSync(join(r.dataDir, "web-recordings", `${recorder.id}.webm`))).toBe(false);
    }),
);

it.effect(
  "a recording running as Matter quits is said after the restart: its tab says it ended and nothing was kept",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { id, handle } = yield* theirs(r);
      yield* r.browser.recordings.start(id);
      // Kept with the tabs while it goes, so a restart knows it was cut off.
      yield* r.kept<{ tabs: SavedTab[] }>("tabs.json", (file) =>
        file.tabs.some((tab) => tab.id === id && tab.recording === true),
      );
      // As Matter quits, in whichever order: the recording ends with its
      // page, which goes to no other document, then the page closes as
      // Browser stops. The tab still says it was cut off.
      r.core.recordingEnded(handle, "page-ended");
      yield* r.view((view) => view.tabs.some((each) => each.id === id && !!each.recordingEnded));
      expect(
        (yield* r.keptNow<{ tabs: SavedTab[] }>("tabs.json")).tabs.find((tab) => tab.id === id)
          ?.recording,
      ).toBe(true);
      r.core.emit({ type: "closed", handle, reason: "stopping" });
      const kept = yield* r.kept<{ tabs: SavedTab[] }>("tabs.json", (file) =>
        file.tabs.some((tab) => tab.id === id && tab.recording === true),
      );
      const saved = kept.tabs.find((tab) => tab.id === id);
      expect(saved?.recording).toBe(true);
      const after = yield* browserRigWith({
        "profiles.json": { profiles: [{ id: DEFAULT_ID, name: "Default", default: true }] },
        "tabs.json": { tabs: [{ ...saved, profile: DEFAULT_ID }] },
      });
      const tab = yield* after.browser.tab(id);
      expect(tab.recordingEnded).toBe("quit");
      expect(recordingEndedWords("quit")).toBe(
        "The recording ended when Matter quit, and nothing was kept.",
      );
      expect(tab.recording).toBeUndefined();
    }),
);

it.effect(
  "Browser stopping (Matter quitting) keeps a running recording's mark: what Matter says of it on the way down isn't saved",
  () =>
    Effect.gen(function* () {
      const running = yield* Scope.make();
      const r = yield* browserRig.pipe(Scope.provide(running));
      const { id } = yield* theirs(r);
      yield* r.browser.recordings.start(id);
      yield* r.kept<{ tabs: SavedTab[] }>("tabs.json", (file) =>
        file.tabs.some((tab) => tab.id === id && tab.recording === true),
      );
      // Browser stops first; Matter discards the recording and says it ended.
      yield* Scope.close(running, Exit.void);
      const kept = yield* r.keptNow<{ tabs: SavedTab[] }>("tabs.json");
      expect(kept.tabs.find((tab) => tab.id === id)?.recording).toBe(true);
    }),
);

it.effect(
  "a recording that ended as its page went to another document isn't kept as cut off by a quit",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { id, handle } = yield* theirs(r);
      yield* r.browser.recordings.start(id);
      yield* r.kept<{ tabs: SavedTab[] }>("tabs.json", (file) =>
        file.tabs.some((tab) => tab.id === id && tab.recording === true),
      );
      r.core.recordingEnded(handle, "page-ended");
      yield* r.view((view) => view.tabs.some((each) => each.id === id && !!each.recordingEnded));
      r.core.wander(handle as never, "https://b.test/");
      // Its page's next document: the mark goes.
      const kept = yield* r.kept<{ tabs: SavedTab[] }>("tabs.json", (file) =>
        file.tabs.some(
          (tab) => tab.id === id && tab.url === "https://b.test/" && tab.recording === undefined,
        ),
      );
      expect(kept.tabs.find((tab) => tab.id === id)?.recording).toBeUndefined();
    }),
);
