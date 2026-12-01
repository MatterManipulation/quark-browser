// The built quark through runQuark; page scenarios through startQuark on
// the same definition over a stand-in for Matter's web core (`core.ts`),
// which `src/index.ts` builds Browser's services on, so these tests never
// start a real browser.
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "@effect/vitest";
import { type JsonValue, WebFailed } from "@matter/sdk";
import {
  type HostedQuarkUnderTest,
  type QuarkUnderTest,
  runQuark,
  startQuark,
} from "@matter/testing";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { browser as contract } from "../public/browser.js";
import { PageCore } from "../src/core.js";
import { TabGluon } from "../src/gluon.js";
import definition from "../src/index.js";
import { browserService } from "../src/service.js";
import { browserTools } from "../src/tools.js";
import { BUTTON, type FakeCore, fakeCore } from "./core.js";
import { Opener } from "./fixtures/opener/src/service.js";
import { through } from "./rig.js";
import { storedJson } from "./stored.js";

const folder = resolve(import.meta.dirname, "..");

/** The built quark, run as Matter runs it. */
const built = (permissions: Record<string, boolean> = {}) =>
  runQuark({ folder, permissions, answer: () => "confirmed" });

/** Browser's definition in the test's process, over the stand-in core
 * (`service`: the core as Matter answers it, the stand-in's own by default). */
const started = (
  core: FakeCore,
  options: { permissions?: Record<string, boolean>; service?: FakeCore["service"] } = {},
) =>
  startQuark(definition, {
    permissions: options.permissions ?? {},
    answer: () => "confirmed",
    provide: Layer.succeed(PageCore, options.service ?? core.service),
  });

/** A tool's answer as the agent reads it: its JSON, or its text. */
const query = Effect.fn(function* (
  running: { agent: Pick<QuarkUnderTest["agent"], "mcp"> },
  tool: string,
  input: JsonValue = {},
  quark = "quark",
) {
  const result = yield* running.agent.mcp(`matter_${quark}_${tool}`, input);
  const first = result.content.find((item) => item.type === "text");
  const text = first?.type === "text" ? first.text : undefined;
  try {
    return JSON.parse(text ?? "null") as Record<string, unknown>;
  } catch {
    return { text };
  }
});

it.effect(
  "Default's ID is kept from the first start, so its tabs, history and sign-ins outlive a restart",
  () =>
    Effect.gen(function* () {
      const running = yield* built();
      const { profiles } = yield* running.until(
        browserService.view,
        (view) => view.profiles.length > 0,
      );
      const kept = JSON.parse(readFileSync(join(running.dataDir, "profiles.json"), "utf8"));
      expect(kept.version).toBe(1);
      expect(kept.data.profiles.map((each: { id: string }) => each.id)).toEqual(
        profiles.map((each) => each.id),
      );
      yield* running.restart;
      const again = yield* running.until(browserService.view, (view) => view.profiles.length > 0);
      expect(again.profiles).toEqual(profiles);
    }),
);

it.effect("agents reach nothing until the person allows it; seeing and using are separate", () =>
  Effect.gen(function* () {
    // Using decided off: the plain refusal, with no card and no page.
    const running = yield* built({ see: true, use: false });
    expect(yield* query(running, "open", { url: "https://example.com" }, "browser")).toMatchObject({
      ok: false,
      code: "PERMISSION_OFF",
    });
    expect(
      yield* query(running, "act", { tab: "babcdef12", action: "click", ref: "e1" }, "browser"),
    ).toMatchObject({ code: "PERMISSION_OFF" });
    expect(running.asked).toEqual([]);
    expect(running.web.requests).toEqual([]);
    expect(yield* query(running, "status", {}, "browser")).toEqual({ text: "No tabs open." });
  }),
);

it.effect(
  "an agent's first use meets Matter's card: Keep off is remembered and opens nothing, a yes turns it on and runs that call",
  () =>
    Effect.gen(function* () {
      const title = "Turn on “Open pages and act on them” for Browser?";
      const kept = yield* runQuark({
        folder,
        permissions: { see: true },
        answer: () => "cancelled",
      });
      const open = (running: HostedQuarkUnderTest) =>
        Effect.flip(running.agent.call(browserTools.open, { url: "https://example.com" }));
      expect((yield* open(kept))._tag).toBe("PERMISSION_OFF");
      expect(kept.asked.map((card) => card.input.title)).toEqual([title]);
      // Kept off: asked no more, and still nothing of Browser ran.
      expect((yield* open(kept))._tag).toBe("PERMISSION_OFF");
      expect(kept.asked).toHaveLength(1);
      expect(kept.web.requests).toEqual([]);

      // A yes: the call runs, to Browser's own answer that there is no such tab.
      const allowed = yield* built({ see: true });
      const act = Effect.flip(
        allowed.agent.call(browserTools.act, { tab: "babcdef12", action: "click", ref: "e1" }),
      );
      const ran = (yield* act)._tag;
      expect(ran).not.toBe("PERMISSION_OFF");
      expect(allowed.asked.map((card) => card.input.title)).toEqual([title]);
      // On now: the next call asks nothing.
      expect((yield* act)._tag).toBe(ran);
      expect(allowed.asked).toHaveLength(1);
    }),
);

it.effect("an agent's open, snapshot and act reach its own tab's page, through Matter's core", () =>
  Effect.gen(function* () {
    const core = fakeCore();
    const running = yield* started(core, { permissions: { see: true, use: true } });
    const answer = yield* through(query(running, "open", { url: "https://a.test/" }));
    const opened = answer.text as string;
    const tab = /^Opened tab (b\w+): a\.test · https:\/\/a\.test\//.exec(opened)?.[1];
    expect(tab).toBeTruthy();
    expect(opened).toContain('button "Sign in"');
    const [page] = [...core.pages.values()];
    expect(page?.state.profile.kind).toBe("persistent");
    expect((yield* query(running, "status")).text).toBe(
      `${tab} · you drive · a.test · https://a.test/ · yours`,
    );
    const ref = /(e\d+) button "Sign in"/.exec(opened)?.[1];
    yield* through(
      query(running, "act", {
        tab: tab ?? "",
        action: "click",
        ref: ref ?? "",
        element: "Sign in",
      }),
    );
    expect(page?.clicked).toEqual([BUTTON]);
  }),
);

it.effect(
  "the person's tabs: a new one is a start page, a typed one is the person's page, closing keeps the rest",
  () =>
    Effect.gen(function* () {
      const core = fakeCore();
      const running = yield* started(core);
      const { id: blank } = yield* running.call(browserService.open, {});
      const { id: typed } = yield* running.call(browserService.open, { text: "example.com" });
      const view = yield* running.until(
        browserService.view,
        (view) => view.tabs.find((tab) => tab.id === typed)?.state.state === "ready",
      );
      expect(view.tabs.find((tab) => tab.id === blank)?.state).toEqual({ state: "asleep" });
      expect([...core.pages.values()].map((page) => page.url)).toEqual(["https://example.com/"]);
      yield* running.call(browserService.arrange, { order: [typed, blank] });
      expect(
        (yield* running.until(browserService.view, (view) => view.tabs[0]?.id === typed)).tabs[0]
          ?.id,
      ).toBe(typed);
      const handle = view.tabs.find((tab) => tab.id === typed)?.handle;
      yield* running.call(browserService.close, { id: typed });
      expect(
        (yield* running.until(browserService.view, (view) => view.tabs.length === 1)).tabs.map(
          (tab) => tab.id,
        ),
      ).toEqual([blank]);
      expect(core.closed).toEqual([handle]);
    }),
);

it.effect(
  "a page's setup is Browser's own: it still loads when Matter answers it after the window's call that made the page ended",
  () =>
    Effect.gen(function* () {
      const core = fakeCore();
      const callEnded = yield* Deferred.make<void>();
      core.knobs.configuring = Deferred.await(callEnded);
      const running = yield* started(core);
      const { id } = yield* running.call(browserService.open, { text: "example.com" });
      yield* Deferred.succeed(callEnded, undefined);
      yield* running.until(
        browserService.view,
        (view) => view.tabs.find((tab) => tab.id === id)?.state.state === "ready",
      );
    }),
);

it.effect(
  "what Browser asks of Matter on its own goes on after the window's call that set it off ended: a refused directive still falls back to none of the person's permits",
  () =>
    Effect.gen(function* () {
      const core = fakeCore();
      const configures: unknown[] = [];
      const callEnded = yield* Deferred.make<void>();
      const fellBack = yield* Deferred.make<void>();
      let hold = false;
      let fallingBack = false;
      // Matter refuses the directives sent as the person answers, once the
      // call that sent them ended; the next, Browser's fallback, it takes.
      const service = {
        ...core.service,
        configure: (handle, directives) =>
          Effect.gen(function* () {
            configures.push(directives);
            if (hold) {
              hold = false;
              yield* Deferred.await(callEnded);
              fallingBack = true;
              return yield* new WebFailed({
                reason: "WEB_COMMAND_REFUSED",
                description: "Matter refused them.",
              });
            }
            yield* core.service.configure(handle, directives);
            if (fallingBack) yield* Deferred.succeed(fellBack, undefined);
          }),
      } satisfies FakeCore["service"];
      const running = yield* started(core, { service });
      const { id } = yield* running.call(browserService.open, { text: "example.com" });
      const view = yield* running.until(
        browserService.view,
        (view) => view.tabs.find((tab) => tab.id === id)?.state.state === "ready",
      );
      const before = configures.length;
      hold = true;
      yield* running.call(browserService.answer, {
        profile: view.profiles[0]?.id ?? "",
        site: "https://example.com:443",
        kind: "camera",
        answer: "allowed",
      });
      yield* Deferred.succeed(callEnded, undefined);
      yield* Deferred.await(fellBack);
      expect(configures.length - before).toBe(2);
      expect(configures.at(-1)).toMatchObject({ permissions: [] });
    }),
);

it.effect("a note's area has to be one: none flat or empty reaches Browser", () =>
  Effect.gen(function* () {
    const running = yield* built();
    const { id } = yield* running.call(browserService.open, {});
    for (const area of [
      { x: 10, y: 10, width: 0, height: 40 },
      { x: 10, y: 10, width: 40, height: 0.5 },
    ])
      expect(
        yield* Effect.flip(
          running.call(browserService.addNote, {
            id,
            comment: "Here",
            area,
            at: { pageX: 0, pageY: 0 },
            visit: 0,
          }),
        ),
      ).toMatchObject({ code: "INVALID_INPUT" });
  }),
);

it.effect(
  "an agent's open or navigate whose page goes on to a site the directives stop fails at once, naming that site, and asks nothing for it",
  () =>
    Effect.gen(function* () {
      const running = yield* started(fakeCore(), { permissions: { see: true, use: true } });
      const stopped = {
        ok: false,
        code: "WEB_SITE_NEEDS_CONSENT",
        message: expect.stringContaining("b.test"),
      };
      expect(yield* through(query(running, "open", { url: "https://a.test/moved" }))).toMatchObject(
        stopped,
      );
      expect(yield* through(query(running, "open", { url: "https://a.test/later" }))).toMatchObject(
        stopped,
      );
      const { id } = yield* running.call(browserService.open, {});
      expect(
        yield* through(query(running, "navigate", { tab: id, to: "https://a.test/moved" })),
      ).toMatchObject(stopped);
      expect(running.asked.map((each) => each.input.title).join(" ")).not.toContain("b.test");
    }),
);

it.effect("without Matter's pages, a typed tab says why it has none", () =>
  Effect.gen(function* () {
    const core = fakeCore();
    const service = {
      ...core.service,
      create: () =>
        Effect.fail(
          new WebFailed({ reason: "WEB_UNREACHABLE", description: "Pages are unavailable." }),
        ),
    } satisfies FakeCore["service"];
    const running = yield* started(core, { service });
    const { id } = yield* running.call(browserService.open, { text: "example.com" });
    const view = yield* running.until(
      browserService.view,
      (view) => view.tabs.find((tab) => tab.id === id)?.state.state === "failed",
    );
    expect(view.tabs.find((tab) => tab.id === id)?.state).toMatchObject({
      problem: { code: "WEB_UNREACHABLE" },
    });
  }),
);

it.effect(
  "profiles: added, renamed, named once, Default kept, and a removed one cleared by Matter",
  () =>
    Effect.gen(function* () {
      const core = fakeCore();
      const running = yield* started(core);
      const { id } = yield* running.call(browserService.addProfile, { name: "Work" });
      yield* running.call(browserService.renameProfile, { id, name: "Project X" });
      yield* running.until(browserService.view, (view) =>
        view.profiles.some((each) => each.name === "Project X"),
      );
      expect(
        yield* Effect.flip(running.call(browserService.addProfile, { name: "project x" })),
      ).toMatchObject({ code: "PROFILE_NAME_TAKEN" });
      const fallback = (yield* running.read(browserService.view)).profiles[0]?.id ?? "";
      expect(
        yield* Effect.flip(running.call(browserService.removeProfile, { id: fallback })),
      ).toMatchObject({ code: "PROFILE_IS_DEFAULT" });
      yield* running.call(browserService.removeProfile, { id });
      const left = yield* running.until(browserService.view, (view) => view.profiles.length === 1);
      expect(left.profiles.map((each) => each.name)).toEqual(["Default"]);
      expect(core.cleared).toEqual([{ id, kind: "persistent" }]);
    }),
);

it.effect("another quark opens a page in the person's own tab, in the profile it names", () =>
  Effect.gen(function* () {
    // The contract is routed by the built host; this case needs no page commands.
    const running = yield* built();
    const { profiles } = yield* running.until(
      browserService.view,
      (view) => view.profiles.length > 0,
    );
    const { tab } = yield* running.call(contract.v1.open, {
      url: "http://localhost:5173/",
      profile: profiles[0]?.id ?? "",
    });
    const view = yield* running.until(browserService.view, (view) =>
      view.tabs.some((each) => each.id === tab),
    );
    expect(view.tabs.find((each) => each.id === tab)?.owner).toEqual({ kind: "person" });
    expect(running.opened).toEqual([{ view: "browse", props: { tab } }]);
    expect(
      yield* Effect.flip(running.call(contract.v1.open, { url: "file:///etc/hosts" })),
    ).toMatchObject({ code: "ADDRESS_REFUSED" });
  }),
);

it.effect(
  "another quark's open with show off makes the person's tab and leaves Browser's window where it was",
  () =>
    Effect.gen(function* () {
      const running = yield* built();
      const { tab } = yield* running.call(contract.v1.open, {
        url: "https://a.test/",
        show: false,
      });
      const view = yield* running.until(browserService.view, (view) =>
        view.tabs.some((each) => each.id === tab),
      );
      expect(view.tabs.find((each) => each.id === tab)?.owner).toEqual({ kind: "person" });
      expect(running.opened).toEqual([]);
    }),
);

it.effect(
  "another quark's open with show off answers the person's tab already at that address in that profile, and makes one only when there is none",
  () =>
    Effect.gen(function* () {
      const running = yield* built();
      const open = (url: string, profile?: string) =>
        running
          .call(contract.v1.open, { url, show: false, ...(profile ? { profile } : {}) })
          .pipe(Effect.map(({ tab }) => tab));
      const first = yield* open("http://localhost:4100/");
      expect(yield* open("http://localhost:4100/")).toBe(first);
      expect(yield* open("http://localhost:4100/")).toBe(first);
      // Another address, or another profile, is another tab.
      const other = yield* open("http://localhost:4100/about");
      expect(other).not.toBe(first);
      const { id: work } = yield* running.call(browserService.addProfile, { name: "Work" });
      expect(yield* open("http://localhost:4100/", work)).not.toBe(first);
      const view = yield* running.until(browserService.view, (view) => view.tabs.length === 3);
      expect(view.tabs).toHaveLength(3);
    }),
);

it.effect(
  "a tab is a gluon: found by its title or address, described as it is, and gone once closed or its profile cleared",
  () =>
    Effect.gen(function* () {
      const running = yield* built();
      const open = (url: string, profile?: string) =>
        running
          .call(contract.v1.open, { url, show: false, ...(profile ? { profile } : {}) })
          .pipe(Effect.map(({ tab }) => tab));
      const shop = yield* open("https://shop.test/cart");
      const docs = yield* open("https://docs.test/start");
      const found = yield* running.searchGluons("browser", { query: "docs.test", limit: 10 });
      expect(found.items).toMatchObject([{ id: docs, kind: "tab", title: "docs.test/start" }]);
      expect(yield* running.call(TabGluon.describe, { id: shop })).toMatchObject({
        title: "shop.test/cart",
      });
      // Whoever holds the tab hears it gone as it closes.
      const [held] = (yield* running.searchGluons("browser", { query: "shop", limit: 1 })).items;
      if (!held) throw new Error("No gluon for the shop's tab");
      const gone = yield* Deferred.make<void>();
      yield* running.watchGluon(held, (state) => {
        if (state?.type === "gone") Deferred.doneUnsafe(gone, Effect.void);
      });
      yield* running.call(browserService.close, { id: shop });
      yield* Deferred.await(gone);
      expect(yield* running.call(TabGluon.describe, { id: shop })).toEqual({ gone: true });
      // Clearing a profile closes its tabs: each is gone for whoever holds it.
      const { id: work } = yield* running.call(browserService.addProfile, { name: "Work" });
      const mail = yield* open("https://mail.test/", work);
      yield* running.call(browserService.clearProfile, { id: work });
      expect(yield* running.call(TabGluon.describe, { id: mail })).toEqual({ gone: true });
      expect(yield* running.call(TabGluon.describe, { id: docs })).toMatchObject({
        title: "docs.test/start",
      });
    }),
);

/** The opener fixture: a quark of its own that opens a page through
 * Browser's contract from a tool. Its build finds the contract where `npm ci`
 * puts it, a link in its `node_modules`, made here if it isn't there. */
const OPENER = resolve(import.meta.dirname, "fixtures/opener");
const openerReady = Effect.sync(() => {
  const at = join(OPENER, "node_modules", "@matter", "browser");
  if (existsSync(at)) return;
  mkdirSync(dirname(at), { recursive: true });
  symlinkSync(join("..", "..", "..", "..", "..", "public"), at);
});

it.effect(
  "another quark's open with an agent behind it makes that agent's tab, asked as its mode says, never the person's",
  () =>
    Effect.gen(function* () {
      const asked: string[] = [];
      yield* openerReady;
      const running = yield* runQuark({
        folder: OPENER,
        providers: [folder],
        providerPermissions: { browser: { use: true } },
        answer: (card) => {
          asked.push(card.title);
          return "confirmed";
        },
      });
      const opened = yield* running.agent.call(Opener.open, { url: "https://a.test/" });
      const tab = opened.tab ?? "";
      expect(opened.refused).toBeUndefined();
      const view = yield* running.until(browserService.view, (view) =>
        view.tabs.some((each) => each.id === tab),
      );
      expect(view.tabs.find((each) => each.id === tab)?.owner.kind).toBe("agent");
      // The test kit's agent is one outside Matter: no mode card of Matter's
      // stood before its call, so Browser asks.
      expect(asked).toEqual(["Let @matter/testing open a.test?"]);
      expect(running.opened).toEqual([]);
    }),
);

it.effect("the address bar's suggestions lead with what Enter does", () =>
  Effect.gen(function* () {
    const running = yield* built();
    yield* running.call(browserService.open, {});
    const view = yield* running.until(browserService.view, (view) => view.tabs.length === 1);
    expect(
      yield* running.call(browserService.suggest, {
        text: "localhost:3000",
        profile: view.tabs[0]?.profile ?? "",
      }),
    ).toEqual([
      { kind: "go", url: "http://localhost:3000/" },
      {
        kind: "search",
        query: "localhost:3000",
        url: "https://www.google.com/search?q=localhost%3A3000",
      },
    ]);
  }),
);

it.effect("Matter's palette indexes each page once and opens the selected tab", () =>
  Effect.gen(function* () {
    // runQuark observes Matter's accepted index; startQuark has no host index.
    const running = yield* built();
    expect(running.palette.entries).toEqual([]);
    const { id } = yield* running.call(browserService.open, { text: "example.com" });
    yield* running.until(browserService.view, (view) => view.tabs.some((tab) => tab.id === id));
    // A host round trip follows the acknowledged publication.
    yield* running.read(browserService.view);
    expect(running.palette.entries.map((entry) => entry.id)).toEqual([`tab:${id}`]);
    expect(running.palette.entries[0]).toMatchObject({
      target: { kind: "place", view: "browse", params: { tab: id } },
    });
    yield* running.palette.run(`tab:${id}`);
    expect(running.opened.at(-1)).toEqual({ view: "browse", props: { tab: id } });
    // New tab is a declared command, so no duplicate dynamic row is published.
    yield* running.call(browserService.open, {});
    const view = yield* running.read(browserService.view);
    expect(view.tabs).toHaveLength(2);
    expect(view.tabs.filter((tab) => tab.url === "about:blank")).toHaveLength(1);
    yield* running.read(browserService.view);
    expect(running.palette.entries.map((entry) => entry.id)).toEqual([`tab:${id}`]);
    yield* running.call(browserService.close, { id });
    // Its windows drew the tab gone: the index followed, a host round trip ago.
    yield* running.until(browserService.view, (view) => view.tabs.every((tab) => tab.id !== id));
    yield* running.read(browserService.view);
    expect(running.palette.entries).toEqual([]);
  }),
);

it.effect("the host lists every Browser tool with its read or change hints", () =>
  Effect.gen(function* () {
    const running = yield* built();
    const tools = yield* (running as HostedQuarkUnderTest).tools;
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      [
        "act",
        "close",
        "dialog",
        "evaluate",
        "logs",
        "navigate",
        "open",
        "record",
        "resize",
        "snapshot",
        "status",
        "upload",
        "wait_for",
      ]
        .map((name) => `matter_browser_${name}`)
        .sort(),
    );
    for (const tool of tools) {
      const name = tool.name.replace("matter_browser_", "");
      const read = ["logs", "snapshot", "status", "wait_for"].includes(name);
      expect(tool.annotations?.readOnlyHint).toBe(read);
      expect(tool.annotations?.openWorldHint).toBe(
        ["act", "evaluate", "navigate", "open", "snapshot", "upload"].includes(name),
      );
      expect(tool._meta?.["matter/asksThePerson"] === true).toBe(name === "upload");
      if (read) expect(tool.annotations).not.toHaveProperty("destructiveHint");
      else expect(tool.annotations?.destructiveHint).toBe(false);
    }
  }),
);

it.effect(
  "the skill reaches Browser on another computer through matter_quark_call, by an operation the host lists",
  () =>
    Effect.gen(function* () {
      const skill = readFileSync(join(folder, "skills/browser/SKILL.md"), "utf8");
      // The one place an agent learns that its browser tools are this computer's.
      expect(skill).toContain("`matter_quark_call` with quark `browser`, `on` that computer");
      const [, operation, tool] = /\(`(\w+)` for `(matter_browser_\w+)`\)/.exec(skill) ?? [];
      expect(tool).toBe(`matter_browser_${operation}`);
      const tools = yield* ((yield* built()) as HostedQuarkUnderTest).tools;
      expect(tools.map((each) => each.name)).toContain(tool);
    }),
);

it.effect("a first start keeps nothing in settings.json: every row is its default", () =>
  Effect.gen(function* () {
    const running = yield* runQuark({ folder });
    const view = yield* running.until(browserService.view, (each) => each.ready);
    const profile = view.profiles[0]?.id as string;
    const [first] = yield* running.call(browserService.suggest, { text: "cats", profile });
    expect(first?.url).toBe("https://www.google.com/search?q=cats");
    const path = join(running.dataDir, "settings.json");
    expect(
      existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : { version: 1, data: {} },
    ).toEqual({
      version: 1,
      data: {},
    });
  }),
);

it.effect(
  "a holder's open never answers a tab an agent is driving: the person's tab an agent navigated is left to it, and a new one is made",
  () =>
    Effect.gen(function* () {
      const core = fakeCore();
      const running = yield* started(core, { permissions: { see: true, use: true } });
      const open = running
        .call(contract.v1.open, { url: "https://a.test/", show: false })
        .pipe(Effect.map(({ tab }) => tab));
      const theirs = yield* open;
      yield* through(query(running, "navigate", { tab: theirs, to: "https://a.test/" }));
      expect((yield* query(running, "status")).text).toContain(`${theirs} · you drive`);
      const held = yield* open;
      expect(held).not.toBe(theirs);
    }),
);

it.effect.each<{ file: string; text: string; newer?: { saved: number; reads: number } }>([
  { file: "tabs.json", text: storedJson({ tabs: [] }, 2), newer: { saved: 2, reads: 1 } },
  ...[0, 2].map((format) => ({ file: "tabs.json", text: storedJson({ format, tabs: [] }) })),
  {
    file: "tabs.json",
    text: storedJson({
      tabs: [
        {
          id: "babcdef01",
          profile: "1b6f3f62-3a8a-4c39-9a51-6d3c0f9b7e21",
          url: "https://example.invalid/",
          title: "Page",
          owner: { kind: "person" },
          signIn: true,
        },
      ],
    }),
  },
  { file: "profiles.json", text: storedJson({}) },
  { file: "choices.json", text: storedJson({ downloadsFolder: 7 }) },
  { file: "downloads.json", text: storedJson({}) },
  { file: "grants.json", text: storedJson({}) },
])("refuses incompatible $file and preserves its data", ({ file, text, newer }) =>
  Effect.gen(function* () {
    const q = yield* started(fakeCore());
    yield* q.stop;
    const path = join(q.dataDir, file);
    const before = Buffer.from(text);
    writeFileSync(path, before);
    const failure = Cause.squash(yield* Effect.flip(Effect.sandbox(q.restart)));
    expect(failure).toMatchObject({
      _tag: "STATE_UNREADABLE",
      file,
      ...(newer === undefined ? {} : { newer }),
    });
    expect(readFileSync(path)).toEqual(before);
  }),
);
