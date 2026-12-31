// The whole of Browser's backend (tabs, profiles, downloads, notes, over its
// pages) on the stand-ins of `rig.ts`.
import { join } from "node:path";
import type { SettingRef, StateRef, StateWriteFailed, WebFailed } from "@matter/sdk";
import { Agents as MatterAgents, type QuarkState, Settings, State } from "@matter/sdk/backend";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { makeAgentTools } from "../src/agents/tools.js";
import { Browser } from "../src/browser.js";
import { PageCore } from "../src/core.js";
import { Grants } from "../src/grants.js";
import { History } from "../src/history.js";
import { Pages } from "../src/pages/pages.js";
import { browserServices } from "../src/services.js";
import { pageOf, type Tab } from "../src/tabs/state.js";
import type { BrowserView } from "../src/view.js";
import { run } from "./rig.js";

/** What Browser's stored files hold as it starts, by file name, as a run
 * before this one left them. */
export type Files = Readonly<Record<string, unknown>>;

/** Browser's backend over the stand-ins, its stored files starting as `files` say. */
export const browserRigWith = (files: Files) =>
  Effect.gen(function* () {
    const stood = yield* run;
    const given = yield* Layer.build(stood.layer);
    const state = Context.get(given, State);
    const core = Context.get(given, PageCore);
    const agents = Context.get(given, MatterAgents);
    /** Each stored file Browser keeps, by its name, for a test to read what was kept. */
    const stored = new Map<string, QuarkState<never, unknown>>();
    /** What agents are told, as Matter takes it, for a test to take in order. */
    const told = yield* Queue.unbounded<{ to: string; text: string }>();
    /** Matter's rows of Browser's settings as the person set them, by key;
     * a row they haven't set is its default, as Matter reads it. */
    const rows = yield* SubscriptionRef.make<Readonly<Record<string, unknown>>>({});
    const row =
      (ref: { key: string; spec: { default: unknown } }) =>
      (all: Readonly<Record<string, unknown>>) =>
        ref.key in all ? all[ref.key] : ref.spec.default;
    /** How many times Browser has published what windows draw. */
    const published = yield* Ref.make(0);
    const knobs = {
      /** Runs as Matter clears a profile's data, before it does: it may hold or fail it. */
      clearing: Effect.void as Effect.Effect<void, WebFailed>,
      /** Runs before each picture Matter takes of a page: it may fail it. */
      capturing: Effect.void as Effect.Effect<void, WebFailed>,
      /** Runs before each change Browser makes to a stored file, by its name: it may hold it or fail it. */
      storing: (_file: string): Effect.Effect<void, StateWriteFailed> => Effect.void,
      /** Runs on the draft of what windows draw before Browser changes it: it may freeze what must stay. */
      publishing: (_draft: BrowserView): void => {},
    };
    const layer = Layer.succeedContext(
      given.pipe(
        Context.add(
          State,
          State.of({
            // Typed over a state with an object in it, so its `change` is there to wrap.
            stored: ((ref: StateRef<object>, options: { file: string; initial: unknown }) =>
              state
                .stored(ref, {
                  ...options,
                  initial: (files[options.file] ??
                    (options.file === "choices.json"
                      ? // Never the person's real Downloads folder: the test's own.
                        { downloadsFolder: join(stood.dataDir, "Downloads") }
                      : options.initial)) as never,
                })
                .pipe(
                  Effect.map((kept) => {
                    const held = Effect.suspend(() => knobs.storing(options.file));
                    const watched = {
                      ...kept,
                      set: (value: never) => held.pipe(Effect.andThen(kept.set(value))),
                      change: (change: never) => held.pipe(Effect.andThen(kept.change(change))),
                    };
                    stored.set(options.file, watched as never);
                    return watched;
                  }),
                )) as never,
            // Each publish of what windows draw is counted.
            memory: ((ref: StateRef<object>, initial: object) =>
              state.memory(ref, initial).pipe(
                Effect.map((kept) => ({
                  ...kept,
                  change: (change: (draft: object) => void) =>
                    Ref.update(published, (count) => count + 1).pipe(
                      Effect.andThen(
                        kept.change((draft) => {
                          knobs.publishing(draft as BrowserView);
                          change(draft);
                        }),
                      ),
                    ),
                })),
              )) as never,
          }),
        ),
        Context.add(
          PageCore,
          PageCore.of({
            ...core,
            clearProfile: (profile) =>
              Effect.suspend(() => knobs.clearing).pipe(Effect.andThen(core.clearProfile(profile))),
            dispatch: (handle, sent) =>
              (sent.command.kind === "capture"
                ? Effect.suspend(() => knobs.capturing)
                : Effect.void
              ).pipe(Effect.andThen(core.dispatch(handle, sent))),
          }),
        ),
        Context.add(
          Settings,
          Settings.of({
            get: (ref) => SubscriptionRef.get(rows).pipe(Effect.map(row(ref))),
            changes: (ref) =>
              SubscriptionRef.changes(rows).pipe(Stream.map(row(ref)), Stream.changes),
          }),
        ),
        Context.add(
          MatterAgents,
          MatterAgents.of({
            ...agents,
            tell: (to, text) =>
              agents
                .tell(to, text)
                .pipe(
                  Effect.andThen(Queue.offer(told, { to: to === "matter" ? to : to.id, text })),
                ),
          }),
        ),
      ),
    );
    const context = yield* Layer.build(browserServices.pipe(Layer.provideMerge(layer)));
    const browser = Context.get(context, Browser);
    const tools = yield* makeAgentTools(browser);
    /** What windows draw, once `holds` is true of it. */
    const view = (holds: (view: BrowserView) => boolean) =>
      browser.view.changes.pipe(
        Stream.map((each) => each as BrowserView),
        Stream.filter((each) => each.ready && holds(each)),
        Stream.runHead,
        Effect.map((found) => (found._tag === "Some" ? found.value : undefined)),
      );
    // Up as Matter serves it: its own work under way, its windows given what to draw.
    yield* view(() => true);
    // As a person has it: one of Browser's windows open ("w0").
    yield* browser.present("w0", true, true);
    // As Matter has it, a page is shown while a place draws it: here every
    // page while one of Browser's windows is open, and a page a place in
    // another quark draws (a box holding its tab) whatever Browser's windows do.
    const windows = yield* Ref.make<ReadonlySet<string>>(new Set(["w0"]));
    const elsewhere = yield* Ref.make<ReadonlySet<string>>(new Set());
    /** Matter says each page's place; Browser has heard it once a place went,
     * and hears a new window's places as Matter draws them, in its own time. */
    const placed = Effect.gen(function* () {
      const open = (yield* Ref.get(windows)).size > 0;
      const away = yield* Ref.get(elsewhere);
      const tabs = yield* Effect.forEach(yield* browser.tabs, (each) => browser.need(each.id));
      for (const tab of tabs) {
        if (tab.page.state !== "open") continue;
        const handle = tab.page.handle;
        const page = stood.core.pages.get(handle);
        const shown = open || away.has(handle);
        if (!page?.state.attached || page.state.shown === shown) continue;
        stood.core.said(handle, { shown });
        if (!shown) yield* browser.until(tab.id, (each) => pageOf(each)?.shown === false);
      }
    });
    /** A window opens, or closes, and with the last of them its places go. One
     * that shows History (`draws` false) draws no page. */
    const present = (window: string, open: boolean, draws = true) =>
      Effect.gen(function* () {
        yield* Ref.update(windows, (all) => {
          const next = new Set(all);
          if (open && draws) next.add(window);
          else next.delete(window);
          return next;
        });
        yield* placed;
        yield* browser.present(window, open, draws);
      });
    return {
      ...stood,
      context,
      browser: { ...browser, present },
      /** A place in another quark draws the tab's page, or no longer does. */
      drawnElsewhere: (id: string, drawn: boolean) =>
        Effect.gen(function* () {
          const tab = yield* browser.need(id);
          const handle = tab.page.state === "open" ? tab.page.handle : undefined;
          if (!handle) return yield* Effect.die(`Tab ${id} has no page`);
          yield* Ref.update(elsewhere, (all) => {
            const next = new Set(all);
            if (drawn) next.add(handle);
            else next.delete(handle);
            return next;
          });
          yield* placed;
        }),
      knobs,
      /** The person sets one of Browser's rows, as on its Settings tab. */
      setRow: <A>(ref: SettingRef<A>, value: A) =>
        SubscriptionRef.update(rows, (all) => ({ ...all, [ref.key]: value })),
      /** How many times Browser has published what windows draw so far. */
      published: Ref.get(published),
      /** What Browser keeps in its stored file `file`, once `holds` is true of it. */
      /** A stored file as it is now, read even after Browser stopped. */
      keptNow: <A>(file: string) => {
        const found = stored.get(file);
        return found ? (found.get as Effect.Effect<A>) : Effect.die(`Nothing kept in ${file}`);
      },
      kept: <A>(file: string, holds: (kept: A) => boolean = () => true) => {
        const found = stored.get(file);
        if (!found) return Effect.die(`Nothing kept in ${file}`);
        return (found.changes as Stream.Stream<A>).pipe(
          Stream.filter(holds),
          Stream.runHead,
          Effect.flatMap((first) =>
            first._tag === "Some" ? Effect.succeed(first.value) : Effect.never,
          ),
        );
      },
      /** The next thing an agent is told, once it is: whom, and what. */
      telling: Queue.take(told),
      /** Everything the tab's page said so far was taken by the tab: its
       * next word, a change of its sound, is said and awaited. */
      settled: (id: string) =>
        Effect.gen(function* () {
          const tab = yield* browser.need(id);
          if (tab.page.state !== "open") return;
          const audible = !stood.core.page(tab.page.handle).state.audible;
          stood.core.said(tab.page.handle, { audible });
          yield* browser.until(id, (each) => pageOf(each)?.audible === audible);
        }),
      /** Browser's agent tools: each needs the agent's call (`calling`). */
      tools,
      pages: Context.get(context, Pages),
      grants: Context.get(context, Grants),
      history: Context.get(context, History),
      view,
      /** The tab once `holds` is true of it. */
      until: (id: string, holds: (tab: Tab) => boolean) => browser.until(id, holds),
      /** A tab the person opened in Default, its page loaded. */
      tab: (url = "https://a.test/") =>
        Effect.gen(function* () {
          const profile = (yield* browser.defaultProfile).id;
          const id = yield* browser.open({ url, profile, owner: { kind: "person" } });
          yield* browser.until(
            id,
            (tab) =>
              tab.page.state === "open" && tab.page.arrived && tab.page.now?.loading === false,
          );
          return id;
        }),
    };
  });

export const browserRig = browserRigWith({});
export type BrowserRig = Effect.Success<typeof browserRig>;
