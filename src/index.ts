import { Call, defineQuark, implement, State } from "@matter/sdk/backend";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { browser as browserContract } from "../public/browser.js";
import { addressOf, destinationOf } from "./addresses.js";
import { makeAgentTools } from "./agents/tools.js";
import { Browser } from "./browser.js";
import { PageCore } from "./core.js";
import { describedTab } from "./described.js";
import { AddressRefused } from "./failures.js";
import { followTabs, foundTabs, TabGluon } from "./gluon.js";
import { Grants } from "./grants.js";
import { History } from "./history.js";
import type { OwnActor } from "./pages/model.js";
import { indexTabs } from "./palette.js";
import { BUDGET, clip } from "./reading.js";
import { browserCommands, browserService, settings } from "./service.js";
import { browserServices } from "./services.js";
import { suggestions } from "./suggest.js";
import { browserTools } from "./tools.js";

/** The person, by a press of theirs in Browser's window, which may take a
 * page an agent drives; Browser's window acting on its own never does. */
const windowActor = (press: boolean): OwnActor =>
  press ? { kind: "person", press: true } : { kind: "window" };

/** An answer at most BUDGET.answer characters, whatever its parts came to. */
const bounded = <E, R>(answer: Effect.Effect<string, E, R>) =>
  Effect.map(answer, (text) => clip(text, BUDGET.answer));

interface Parts {
  readonly browser: typeof Browser.Service;
  readonly grants: typeof Grants.Service;
  readonly history: typeof History.Service;
  readonly tools: Effect.Success<ReturnType<typeof makeAgentTools>>;
}

/** What the person typed, as the address it goes to: an address, or a search. */
const typed = Effect.fn(function* (browser: Parts["browser"], text: string) {
  const destination = addressOf(text, yield* browser.rows.search);
  return destination.kind === "web" ? destination.url : yield* new AddressRefused();
});

/** The profile a new tab of the person's opens in: the one they chose, else Default. */
const newTabProfile = (browser: Parts["browser"]) =>
  Effect.gen(function* () {
    return (yield* browser.choices).newTabProfile ?? (yield* browser.defaultProfile).id;
  });

/** What Browser's windows ask of it. */
const windowService = ({ browser, grants, history }: Parts) => {
  const { pages, notes, downloads } = browser;
  return implement(browserService, {
    view: browser.view,
    open: Effect.fn(function* ({ text, url, profile, opener }) {
      const id = yield* browser.open({
        url: text ? yield* typed(browser, text) : (url ?? "about:blank"),
        profile: profile ?? (yield* newTabProfile(browser)),
        owner: { kind: "person" },
        ...(opener ? { opener } : {}),
        typed: !!text,
      });
      return { id };
    }),
    close: ({ id }) => browser.close(id),
    arrange: ({ order }) => browser.arrange(order),
    go: ({ id, url, press }) => Effect.asVoid(browser.go(id, url, windowActor(press))),
    goTyped: Effect.fn(function* ({ id, text, press }) {
      yield* browser.go(id, yield* typed(browser, text), windowActor(press));
    }),
    history: ({ id, go, press }) => browser.history(id, { kind: go }, windowActor(press)),
    zoom: Effect.fn(function* ({ id, factor }) {
      yield* pages.zoom(yield* browser.handleFor(id), factor);
    }),
    resize: Effect.fn(function* ({ id, size }) {
      yield* pages.resize(yield* browser.handleFor(id), size ?? undefined);
    }),
    fit: Effect.fn(function* ({ id, fit }) {
      yield* pages.fit(yield* browser.handleFor(id), fit);
    }),
    find: Effect.fn(function* ({ id, text, forward, next }) {
      const { handle } = yield* browser.tab(id);
      if (handle) yield* pages.find(handle, { kind: "find", text, forward, next });
    }),
    stopFind: Effect.fn(function* ({ id }) {
      const { handle } = yield* browser.tab(id);
      if (handle) yield* pages.find(handle, { kind: "stop" });
    }),
    wake: ({ id }) => browser.wake(id),
    control: Effect.fn(function* ({ id, change }) {
      const tab = yield* browser.tab(id);
      if (tab.handle) yield* pages.control(tab.handle, change);
    }),
    edit: Effect.fn(function* ({ id, edit, press }) {
      yield* pages.edit(yield* browser.handleFor(id), edit, windowActor(press));
    }),
    exitFullscreen: Effect.fn(function* ({ id, press }) {
      yield* pages.exitFullscreen(yield* browser.handleFor(id), windowActor(press));
    }),
    theme: ({ backdrop }) => pages.setTheme(backdrop),
    present: ({ window, open, draws }) => browser.present(window, open, draws),
    passkeyElsewhere: Effect.fn(function* ({ id, press }) {
      yield* pages.passkeyElsewhere(yield* browser.handleFor(id), windowActor(press));
    }),
    reopenTab: Effect.fn(function* () {
      const id = yield* browser.reopen;
      yield* browser.show(id);
      return { id };
    }),
    answerDialog: Effect.fn(function* ({ id, accept, text, press }) {
      yield* pages.answerDialog(
        yield* browser.handleFor(id),
        { accept, ...(text !== undefined ? { text } : {}) },
        windowActor(press),
      );
    }),
    suggest: Effect.fn(function* ({ text, profile }) {
      const now = yield* Clock.currentTimeMillis;
      const visited = yield* history.suggest(profile, text, 8, now);
      return suggestions(text, yield* browser.rows.search, yield* browser.tabs, () => visited);
    }),
    pages: ({ profile, query, before }) => history.list(profile, query, before),
    forgetPage: ({ profile, url }) => history.forget(profile, url),
    addProfile: ({ name }) => Effect.map(browser.addProfile(name), (id) => ({ id })),
    renameProfile: ({ id, name }) => browser.renameProfile(id, name),
    removeProfile: ({ id }) => browser.removeProfile(id),
    clearProfile: ({ id }) => browser.clearProfile(id),
    grants: ({ profile }) => Effect.map(grants.answers, (answers) => [...answers.list(profile)]),
    answer: ({ profile, site, kind, answer }) =>
      pages.answer(profile, site, kind, answer === "default" ? undefined : answer === "allowed"),
    removeDownload: ({ id }) => downloads.remove(id),
    cancelDownload: ({ id }) => downloads.cancel(id),
    saveDownload: ({ id, path }) => downloads.save(id, path),
    watch: Effect.fn(function* ({ id }) {
      const drawn = yield* State.memory(browserService.watch, false);
      return { state: drawn, work: browser.watched(id, drawn.set(true)) };
    }),
    icon: Effect.fn(function* ({ id, icon }) {
      const { handle } = yield* browser.tab(id);
      const data = handle && (yield* pages.icon(handle, icon));
      return data ? { data } : {};
    }),
    picture: ({ id }) => browser.picture(id),
    savePicture: ({ id, path }) => browser.savePicture(id, path),
    inspect: ({ id, open }) => browser.inspect(id, open),
    record: ({ id }) => browser.recordings.start(id),
    stopRecording: ({ id }) =>
      Effect.map(browser.recordings.stop(id, { kind: "person" }), (kept) => ({
        id: kept.id,
        name: kept.name,
        path: kept.path ?? "",
      })),
    pictureInPicture: Effect.fn(function* ({ id }) {
      return yield* pages.floatVideo(yield* browser.handleFor(id));
    }),
    markNote: ({ id, area }) => notes.mark(id, area),
    addNote: ({ id, comment, area, at, visit }) =>
      Effect.map(notes.add(id, { comment, area, at, visit }), (note) => ({ note: note.id })),
    editNote: ({ id, note, comment }) => notes.edit(id, note, comment),
    removeNote: ({ id, note }) => notes.remove(id, note),
    handoff: ({ id }) => notes.handoff(id),
    sent: ({ id, notes: handed }) => notes.sent(id, handed),
    configure: (change) => browser.configure(change),
  });
};

/** What other quarks ask of Browser (`browser.v1`). */
const contractService = ({ browser, tools }: Parts) =>
  implement(browserContract.v1, {
    /** The person's tab comes forward, their focus with it; an agent's
     * never does: what the person sees is theirs to change. */
    open: Effect.fn(function* ({ url, profile, show }) {
      const { agent } = yield* Call;
      if (agent) return { tab: yield* tools.openTab(agent, url, profile) };
      const destination = destinationOf(url);
      if (destination.kind !== "web") return yield* new AddressRefused();
      const into = profile ? (yield* browser.profileOf(profile)).id : yield* newTabProfile(browser);
      // A holder's page (`show: false`) is the person's tab already at that
      // address in that profile, when there is one: Opens don't pile up tabs.
      if (show === false) {
        const there = yield* browser.personsTabAt(into, destination.url);
        if (there) return { tab: there };
      }
      const tab = yield* browser.open({
        url: destination.url,
        profile: into,
        owner: { kind: "person" },
      });
      if (show !== false) yield* browser.show(tab);
      return { tab };
    }),
  });

/** Each tab, as the gluon another quark holds. */
const gluonService = ({ browser }: Parts) =>
  implement(TabGluon, {
    find: ({ query, limit }) => Effect.map(browser.tabs, (tabs) => foundTabs(tabs, query, limit)),
    describe: ({ id }) =>
      Effect.map(browser.tabs, (tabs) => {
        const tab = tabs.find((each) => each.id === id);
        return tab ? describedTab(tab) : { gone: true as const };
      }),
  });

/** What agents ask of Browser, each answer within its budget. */
const toolsService = ({ tools }: Parts) =>
  implement(
    browserTools,
    {
      status: (input) => bounded(tools.status(input)),
      open: (input) => bounded(tools.open(input)),
      snapshot: (input) => bounded(tools.snapshot(input)),
      act: (input) => bounded(tools.act(input)),
      upload: (input) => bounded(tools.upload(input)),
      navigate: (input) => bounded(tools.navigate(input)),
      waitFor: (input) => bounded(tools.waitFor(input)),
      dialog: (input) => bounded(tools.dialog(input)),
      resize: (input) => bounded(tools.resize(input)),
      close: (input) => bounded(tools.close(input)),
      logs: (input) => bounded(tools.logs(input)),
      record: (input) => bounded(tools.record(input)),
      evaluate: (input) => bounded(tools.evaluate(input)),
    },
    { describe: tools.describe },
  );

export default defineQuark({
  commands: browserCommands,
  settings,
  services: [browserService, browserContract.v1, browserTools, TabGluon],
  provide: PageCore.layer,
  start: Effect.gen(function* () {
    // Built here, over the page core the run has, so a test's stand-in for
    // Matter's web core is the one Browser uses.
    const own = yield* Layer.build(browserServices);
    const browser = Context.get(own, Browser);
    const parts: Parts = {
      browser,
      grants: Context.get(own, Grants),
      history: Context.get(own, History),
      tools: yield* makeAgentTools(browser),
    };
    // Matter's palette finds each tab with a page, as they change; an equal index sends nothing.
    yield* indexTabs(browser.view.changes).pipe(Effect.forkScoped);
    // Whoever holds a tab sees it described again as it changes, and gone as it closes.
    yield* followTabs(Stream.map(browser.view.changes, (view) => view.tabs)).pipe(
      Effect.forkScoped,
    );
    return [windowService(parts), contractService(parts), toolsService(parts), gluonService(parts)];
  }),
});
