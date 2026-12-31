// Browser's rules that need no page: addresses, sites, who may act, names
// for downloads, notes, suggestions and the words the window shows.
import { createHash } from "node:crypto";
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import Database from "better-sqlite3";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import { test } from "vitest";
import {
  addressOf,
  destinationOf,
  isDevPage,
  shownAddress,
  siteName,
  siteOf,
  tabSite,
  titleOf,
} from "../src/addresses.js";
import { actionOf, keyOf } from "../src/agents/words.js";
import { type Note, noteText } from "../src/annotations.js";
import { beforeTheStart } from "../src/devtools/dom.js";
import {
  CHROME_GLOBALS,
  PASSKEY_ASKED,
  PASSKEY_ENDED,
  PASSKEY_GUARD,
  PASSKEY_STOP,
} from "../src/devtools/guards.js";
import { chromeAgent, chromeIdentity } from "../src/devtools/identity.js";
import { withoutQuery } from "../src/devtools/mirror.js";
import { flagOf } from "../src/files.js";
import { HISTORY_KEPT, History } from "../src/history.js";
import { usesOf } from "../src/model.js";
import { suggestions } from "../src/suggest.js";
import type { TabView } from "../src/view.js";
import {
  bytes,
  downloadLine,
  downloadName,
  drivingLine,
  errorPage,
  foundLine,
  pickedArea,
  pictureName,
  profileTone,
  sourceWords,
  zoomStep,
} from "../ui/format.js";
import { views } from "../ui/views.js";
import { CLAUDE, DEFAULT_ID, OTHER, WORK_ID } from "./identities.js";
import { run } from "./rig.js";

test("the address bar reads hosts, local servers and ports as addresses, and the rest as searches", () => {
  const go = (typed: string) => addressOf(typed, "duckduckgo");
  expect(go("example.com")).toEqual({ kind: "web", url: "https://example.com/" });
  expect(go("localhost:3000/app?x=1")).toEqual({
    kind: "web",
    url: "http://localhost:3000/app?x=1",
  });
  expect(go("127.0.0.1:8080")).toEqual({ kind: "web", url: "http://127.0.0.1:8080/" });
  expect(go("192.168.1.20")).toEqual({ kind: "web", url: "http://192.168.1.20/" });
  expect(go("[::1]:5173")).toEqual({ kind: "web", url: "http://[::1]:5173/" });
  expect(go("app.localhost")).toEqual({ kind: "web", url: "http://app.localhost/" });
  expect(go("https://example.com/a b")).toEqual({ kind: "web", url: "https://example.com/a%20b" });
  expect(go("how do tabs work")).toEqual({
    kind: "web",
    url: "https://duckduckgo.com/?q=how%20do%20tabs%20work",
  });
  expect(go("matter")).toEqual({ kind: "web", url: "https://duckduckgo.com/?q=matter" });
  expect(go("mailto:sam@example.com")).toEqual({ kind: "app", url: "mailto:sam@example.com" });
  expect(go("javascript:alert(1)")).toEqual({ kind: "refused", scheme: "javascript" });
  expect(go("file:///etc/hosts")).toEqual({ kind: "refused", scheme: "file" });
  expect(go("   ")).toEqual({ kind: "refused", scheme: "" });
});

test("pages reach the web, other apps once asked, and never Chromium's or the disk's own schemes", () => {
  for (const scheme of [
    "about:blank",
    "data:text/html,x",
    "view-source:https://a.test",
    "chrome://gpu",
    "devtools://x",
    "blob:https://a.test/1",
    "filesystem:https://a.test/x",
  ])
    expect(destinationOf(scheme).kind).toBe("refused");
  expect(destinationOf("zoommtg://zoom.us/join")).toEqual({
    kind: "app",
    url: "zoommtg://zoom.us/join",
  });
  expect(destinationOf("https://a.test/x")).toEqual({ kind: "web", url: "https://a.test/x" });
});

test("a site is its exact scheme, host and port; it reads as its host", () => {
  expect(siteOf("https://a.test/x?y")).toBe("https://a.test");
  expect(siteOf("http://localhost:3000/")).toBe("http://localhost:3000");
  expect(siteOf("http://127.0.0.1:3000/")).toBe("http://127.0.0.1:3000");
  expect(siteOf("https://a.test:443/")).toBe("https://a.test");
  expect(siteOf("about:blank")).toBeUndefined();
  expect(siteName("https://a.test")).toBe("a.test");
  expect(siteName("http://localhost:3000")).toBe("http://localhost:3000");
  expect(shownAddress("https://www.example.com/docs/a%20b?q=1")).toEqual({
    host: "example.com",
    rest: "/docs/a b?q=1",
  });
  expect(shownAddress("http://example.com/")).toEqual({ host: "http://example.com", rest: "" });
  expect(titleOf("  Hello\n world ", "https://a.test")).toBe("Hello world");
  expect(titleOf("", "https://a.test/page")).toBe("a.test/page");
  expect(titleOf("", "about:blank")).toBe("New tab");
});

test("an agent's flat act input becomes one of Browser's page actions, its refs the DOM nodes they name", () => {
  const tab = "babcdef1";
  // e2 names node 20, and so on: what the tab's reading resolves.
  const nodeOf = (ref: string) => Number(ref.slice(1)) * 10;
  // What each answers, or its failure thrown, as the agent reads it.
  const act = (input: Parameters<typeof actionOf>[0]) => Result.getOrThrow(actionOf(input, nodeOf));
  const key = (written: string) => Result.getOrThrow(keyOf(written));
  expect(act({ tab, action: "double-click", ref: "e2" })).toEqual({
    kind: "click",
    target: { node: 20 },
    count: 2,
  });
  expect(act({ tab, action: "right-click", x: 10, y: 20 })).toEqual({
    kind: "click",
    target: { at: { x: 10, y: 20 } },
    button: "right",
  });
  expect(act({ tab, action: "scroll" })).toEqual({ kind: "scroll", dy: 600 });
  expect(act({ tab, action: "scroll", direction: "left", ref: "e3" })).toEqual({
    kind: "scroll",
    node: 30,
    dx: -600,
    dy: 0,
  });
  expect(act({ tab, action: "drag", ref: "e1", to: "e9" })).toEqual({
    kind: "drag",
    from: { node: 10 },
    to: { node: 90 },
  });
  expect(act({ tab, action: "select", ref: "e4", values: ["M"] })).toEqual({
    kind: "select",
    node: 40,
    values: ["M"],
  });
  expect(() => act({ tab, action: "select", ref: "e1" })).toThrow(/needs values/);
  expect(() => act({ tab, action: "press" })).toThrow(/needs key/);
  expect(() => act({ tab, action: "hover", x: 4 })).toThrow(/needs a ref/);
  expect(() => act({ tab, action: "type", x: 1, y: 1, text: "a" })).toThrow(
    /needs a ref from a snapshot/,
  );
  expect(key("Enter")).toEqual({ key: "Enter" });
  expect(key("Meta+Shift+z")).toEqual({ key: "z", modifiers: ["Meta", "Shift"] });
  expect(() => key("Super+a")).toThrow(/isn't a key/);
});

test("a risky download says whether it runs or unpacks", () => {
  expect(flagOf("Setup.EXE")).toBe("program");
  expect(flagOf("installer.dmg")).toBe("program");
  expect(flagOf("data.tar.gz")).toBe("archive");
  expect(flagOf("notes.pdf")).toBeUndefined();
  expect(flagOf(".zip")).toBeUndefined();
});

test("a note reads to an agent as the person's words, the page's title as the page's, and its area in the page's CSS pixels with its picture", () => {
  const note: Note = {
    version: 1,
    id: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed",
    n: 2,
    comment: "Make this green",
    revision: 1,
    page: { url: "http://localhost:3000/", origin: "http://localhost:3000", title: "Shop" },
    tab: "babcdef1",
    visit: 3,
    area: { x: 80, y: 40, width: 200, height: 100 },
    image: "iVBORw0KGgo=",
    at: 1,
  };
  expect(noteText(note).split("\n")).toEqual([
    "Note 2 on http://localhost:3000/: Make this green",
    'From the page (its own content, as read from it): titled "Shop".',
    "The area: 200×100 at 80,40 of the page's view, in its CSS pixels. Its picture is note-2.png.",
  ]);
  const { image: _, ...unpictured } = note;
  expect(noteText(unpictured).split("\n").at(-1)).toBe(
    "The area: 200×100 at 80,40 of the page's view, in its CSS pixels. No picture: Browser couldn't take one.",
  );
});

test("a click picks a modest area around it, inside the page's view; a drag picks the box it drew", () => {
  const view = { width: 1000, height: 700 };
  expect(pickedArea({ x: 500, y: 300 }, { x: 502, y: 301 }, view)).toEqual({
    x: 382,
    y: 221,
    width: 240,
    height: 160,
  });
  // Near an edge, the area stays its size and moves inside.
  expect(pickedArea({ x: 5, y: 690 }, { x: 5, y: 690 }, view)).toEqual({
    x: 0,
    y: 540,
    width: 240,
    height: 160,
  });
  // A view smaller than the area is all of it.
  expect(pickedArea({ x: 50, y: 50 }, { x: 50, y: 50 }, { width: 100, height: 80 })).toEqual({
    x: 0,
    y: 0,
    width: 100,
    height: 80,
  });
  // Dragged up and left, or out of the view, it is the box inside the view.
  expect(pickedArea({ x: 300, y: 400 }, { x: 100, y: 250 }, view)).toEqual({
    x: 100,
    y: 250,
    width: 200,
    height: 150,
  });
  expect(pickedArea({ x: 900, y: 600 }, { x: 1200, y: 900 }, view)).toEqual({
    x: 900,
    y: 600,
    width: 100,
    height: 100,
  });
  // A drag that spans no area, along a line or out past the view's edge, is a click where it ended.
  expect(pickedArea({ x: 100, y: 200 }, { x: 500, y: 200 }, view)).toEqual({
    x: 380,
    y: 120,
    width: 240,
    height: 160,
  });
  expect(pickedArea({ x: 1100, y: 300 }, { x: 1300, y: 500 }, view)).toEqual({
    x: 760,
    y: 420,
    width: 240,
    height: 160,
  });
});

test("suggestions: what Enter does first, then open tabs, then visited pages, then a search", () => {
  const tab = (id: string, title: string, url: string) => ({ id, title, url }) as TabView;
  const tabs = [
    tab("b0000001", "Shop · cart", "http://localhost:3000/cart"),
    tab("b0000002", "Mail", "https://mail.test/"),
  ];
  const pages = (limit: number) =>
    [
      { url: "http://localhost:3000/cart", title: "Shop · cart", visits: 4, last: 1 },
      { url: "http://localhost:3000/", title: "Shop", visits: 9, last: 2 },
    ].slice(0, limit);
  expect(suggestions("localhost:3000", "google", tabs, pages)).toEqual([
    { kind: "go", url: "http://localhost:3000/" },
    { kind: "tab", id: "b0000001", title: "Shop · cart", url: "http://localhost:3000/cart" },
    {
      kind: "search",
      query: "localhost:3000",
      url: "https://www.google.com/search?q=localhost%3A3000",
    },
  ]);
  expect(suggestions("shop", "google", tabs, pages)[0]).toEqual({
    kind: "search",
    query: "shop",
    url: "https://www.google.com/search?q=shop",
  });
  expect(suggestions("  ", "google", tabs, pages)).toEqual([]);
});

it.effect("a history file that isn't a database fails as history's own failure, coded", () =>
  Effect.gen(function* () {
    const stood = yield* run;
    writeFileSync(join(stood.dataDir, "history.sqlite"), "not a database, for sure ".repeat(200));
    const before = readFileSync(join(stood.dataDir, "history.sqlite"));
    const names = readdirSync(stood.dataDir);
    const opened = yield* Effect.flip(Layer.build(History.layer.pipe(Layer.provide(stood.layer))));
    expect(opened).toMatchObject({ code: "HISTORY_FAILED" });
    expect(readdirSync(stood.dataDir)).toEqual(names);
    expect(readFileSync(join(stood.dataDir, "history.sqlite"))).toEqual(before);
  }),
);

it.effect.each(
  [-1, 0, 2].flatMap((format) =>
    ["closed", "empty WAL", "WAL and SHM", "WAL only"].map((files) => ({ format, files })),
  ),
)(
  "history refuses format $format with $files, preserving data and closed numbered stores",
  ({ format, files }) =>
    Effect.gen(function* () {
      const source = yield* run;
      const stood = yield* run;
      const file = join(source.dataDir, "history.sqlite");
      const db = new Database(file);
      try {
        db.pragma("journal_mode = WAL");
        db.exec("CREATE TABLE kept(value TEXT); INSERT INTO kept VALUES ('keep this')");
        db.pragma(`user_version = ${format}`);
        expect(db.pragma("user_version", { simple: true })).toBe(format);
        if (files === "closed" || files === "empty WAL") db.close();
        for (const name of readdirSync(source.dataDir)) {
          if (files !== "WAL only" || !name.endsWith("-shm"))
            copyFileSync(join(source.dataDir, name), join(stood.dataDir, name));
        }
        if (files === "empty WAL") writeFileSync(join(stood.dataDir, "history.sqlite-wal"), "");
        if (files === "closed" || files === "empty WAL")
          expect(readFileSync(join(stood.dataDir, "history.sqlite")).readInt32BE(60)).toBe(format);
        const inventory = () =>
          readdirSync(stood.dataDir)
            .sort()
            .map((name) => ({
              name,
              hash: createHash("sha256")
                .update(readFileSync(join(stood.dataDir, name)))
                .digest("hex"),
            }));
        const before = inventory();
        const failure = yield* Effect.flip(
          Layer.build(History.layer.pipe(Layer.provide(stood.layer))),
        );
        expect(failure).toMatchObject({ code: "HISTORY_FORMAT" });
        if (format !== 0 && (files === "closed" || files === "empty WAL"))
          expect(inventory()).toEqual(before);
        else {
          const after = inventory();
          for (const row of before.filter((row) => !row.name.endsWith("-shm")))
            expect(after.find((each) => each.name === row.name)).toEqual(row);
        }
      } finally {
        if (db.open) db.close();
      }
    }),
);

it.effect.each(["missing", "zero-length", "unnumbered empty"])(
  "history creates today's format from a %s file and opens it again",
  (file) =>
    Effect.gen(function* () {
      const stood = yield* run;
      if (file === "zero-length") writeFileSync(join(stood.dataDir, "history.sqlite"), "");
      if (file === "unnumbered empty") {
        const empty = new Database(join(stood.dataDir, "history.sqlite"));
        empty.pragma("user_version = 0");
        empty.close();
      }
      const layer = History.layer.pipe(Layer.provide(stood.layer));
      yield* Effect.scoped(Layer.build(layer));
      const db = new Database(join(stood.dataDir, "history.sqlite"), { readonly: true });
      try {
        expect(db.pragma("user_version", { simple: true })).toBe(1);
      } finally {
        db.close();
      }
      yield* Effect.scoped(Layer.build(layer));
    }),
);

it.effect(
  "history suggests what was visited often and lately, typed counting most, and keeps a bounded number",
  () =>
    Effect.gen(function* () {
      // In the run's data folder, a temporary one gone with the test.
      const stood = yield* run;
      const history = Context.get(
        yield* Layer.build(History.layer.pipe(Layer.provide(stood.layer))),
        History,
      );
      const now = 100 * 86_400_000;
      yield* history.visit(
        DEFAULT_ID,
        "https://docs.example.com/guide",
        "Guide",
        now - 40 * 86_400_000,
      );
      for (let n = 0; n < 5; n++)
        yield* history.visit(DEFAULT_ID, "https://example.com/blog", "Blog", now - 3_600_000);
      yield* history.visit(DEFAULT_ID, "https://example.com/", "Example", now, true);
      yield* history.visit(WORK_ID, "https://example.com/work", "Work", now);
      expect(
        (yield* history.suggest(DEFAULT_ID, "example", 5, now)).map((page) => page.url),
      ).toEqual([
        "https://example.com/",
        "https://example.com/blog",
        "https://docs.example.com/guide",
      ]);
      expect(
        (yield* history.suggest(DEFAULT_ID, "blog example", 5, now)).map((page) => page.title),
      ).toEqual(["Blog"]);
      yield* history.retitle(DEFAULT_ID, "https://example.com/", "Example home");
      expect((yield* history.list(DEFAULT_ID, "home")).pages.map((page) => page.title)).toEqual([
        "Example home",
      ]);
      yield* history.forget(DEFAULT_ID, "https://example.com/");
      yield* history.clear(WORK_ID);
      expect((yield* history.list(WORK_ID, "")).pages).toEqual([]);
      expect((yield* history.list(DEFAULT_ID, "")).pages.map((page) => page.url)).toEqual([
        "https://example.com/blog",
        "https://docs.example.com/guide",
      ]);
      expect(HISTORY_KEPT).toBeGreaterThan(1_000);
    }),
);

test("the window's words: sizes, downloads, who drives, find, zoom steps and profile colours", () => {
  expect(bytes(1)).toBe("1 byte");
  expect(bytes(820_000)).toBe("820 KB");
  expect(bytes(1_400_000_000)).toBe("1.4 GB");
  const download = {
    id: "d",
    url: "https://a.test/f",
    name: "f",
    by: { kind: "person" as const },
    received: 1_500_000,
    risky: false,
    at: 1,
  };
  expect(downloadLine({ ...download, state: "going", total: 3_000_000 })).toBe("1.5 MB of 3.0 MB");
  expect(downloadLine({ ...download, state: "failed" })).toBe("Failed");
  expect(downloadLine({ ...download, state: "held" })).toBe("Waiting for your answer");
  expect(drivingLine({ driver: { kind: "agent", agent: CLAUDE } })).toEqual({
    who: "Matter's agent",
    text: "Matter's agent is working here",
    tone: "agent",
  });
  expect(drivingLine({ driver: { kind: "person", from: OTHER } })).toEqual({
    who: "Project planner",
    text: "You took over from Project planner",
    tone: "waiting",
  });
  expect(drivingLine({ driver: { kind: "person" } })).toBeUndefined();
  expect(drivingLine({ driver: { kind: "free" } })).toBeUndefined();
  expect(
    drivingLine({
      driver: { kind: "agent", agent: { id: "outside:1", name: "an agent outside Matter" } },
    }),
  ).toEqual({
    who: "An agent outside Matter",
    text: "An agent outside Matter is working here",
    tone: "agent",
  });
  expect(foundLine({ matches: 0, active: 0 })).toBe("No matches");
  expect(foundLine({ matches: 12, active: 3 })).toBe("3 of 12");
  expect(zoomStep([0.5, 1, 1.5], 1, 1)).toBe(1.5);
  expect(zoomStep([0.5, 1, 1.5], 1, -1)).toBe(0.5);
  expect(zoomStep([0.5, 1, 1.5], 1.5, 1)).toBe(1.5);
  const profiles = [
    { id: DEFAULT_ID, name: "Default", default: true as const },
    { id: WORK_ID, name: "Work" },
  ];
  expect(profileTone(profiles, DEFAULT_ID)).toEqual({ kind: "default" });
  expect(profileTone(profiles, WORK_ID)).toEqual({ kind: "named", hue: 1 });
});

test("a page knows Browser as Chrome, without the app's or Electron's names, its version reduced as Chrome's is", () => {
  expect(
    chromeAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) matter/2026.11.3 Chrome/142.0.7444.52 Electron/43.8.4 Safari/537.36",
    ),
  ).toBe(
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
  );
  expect(usesOf(["camera", "microphone"])).toBe("your camera and your microphone");
  expect(usesOf(["clipboard-read"])).toBe("seeing what you copy");
});

test("a page's client hints say Chrome too, as its user agent does, so sign-ins that check them let it in", () => {
  const identity = chromeIdentity({
    agent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) matter/2026.11.4 Chrome/150.0.7871.250 Electron/43.8.4 Safari/537.36",
    brands: [
      { brand: "Chromium", version: "150" },
      { brand: "Not_A Brand", version: "24" },
    ],
    platform: "macOS",
    mobile: false,
    hints: {
      architecture: "arm",
      bitness: "64",
      model: "",
      platformVersion: "26.2.0",
      wow64: false,
      fullVersionList: [
        { brand: "Chromium", version: "150.0.7871.250" },
        { brand: "Not_A Brand", version: "24.0.0.0" },
      ],
    },
  });
  expect(identity).toEqual({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
    userAgentMetadata: {
      brands: [
        { brand: "Not_A Brand", version: "24" },
        { brand: "Chromium", version: "150" },
        { brand: "Google Chrome", version: "150" },
      ],
      fullVersionList: [
        { brand: "Not_A Brand", version: "24.0.0.0" },
        { brand: "Chromium", version: "150.0.7871.250" },
        { brand: "Google Chrome", version: "150.0.7871.250" },
      ],
      platform: "macOS",
      platformVersion: "26.2.0",
      architecture: "arm",
      model: "",
      mobile: false,
      bitness: "64",
      wow64: false,
    },
  });
  // A page that tells nothing of itself: what the user agent says, and a brand of Chrome's.
  const bare = chromeIdentity({
    agent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.7871.250 Electron/43.8.4 Safari/537.36",
    brands: [],
    platform: "",
    mobile: false,
  });
  expect(bare?.userAgentMetadata.platform).toBe("Windows");
  expect(bare?.userAgentMetadata.brands.map((each) => each.brand)).toEqual([
    "Not)A;Brand",
    "Chromium",
    "Google Chrome",
  ]);
});

test("a page finds what Chrome's own window.chrome holds, which Google's sign-in looks for, and nothing is replaced", () => {
  const app = { mine: true };
  const run = (chrome: Record<string, unknown> | undefined) => {
    const window = { chrome } as { chrome?: Record<string, unknown> };
    new Function("window", CHROME_GLOBALS)(window);
    return window.chrome;
  };
  const chrome = run({}) as {
    app: { isInstalled: boolean; getIsInstalled(): boolean; runningState(): string };
    csi(): Record<string, number>;
    loadTimes(): Record<string, unknown>;
  };
  expect(Object.keys(chrome)).toEqual(["app", "csi", "loadTimes"]);
  expect(chrome.app.isInstalled).toBe(false);
  expect(chrome.app.getIsInstalled()).toBe(false);
  expect(chrome.app.runningState()).toBe("cannot_run");
  expect(Object.keys(chrome.csi())).toEqual(["startE", "onloadT", "pageT", "tran"]);
  expect(chrome.loadTimes().navigationType).toBe("Other");
  // What a page already has stays as it was; a page with no window.chrome gets none.
  expect(run({ app })?.app).toBe(app);
  expect(run(undefined)).toBeUndefined();
});

test("a tab's name is the page's own words without what isn't a name: no address, no code, one line, and its site beside it", () => {
  const gmail = "https://mail.google.com/mail/u/0/#inbox/FMfcgz";
  // A site that puts a sign-in code and the person's address in its title.
  expect(
    titleOf("364059 is your X verification code - sam.harlowe@example.com - Gmail", gmail),
  ).toBe("••• is your X verification code - Gmail");
  expect(titleOf("Inbox (3) - sam.harlowe@example.com - Gmail", gmail)).toBe("Inbox (3) - Gmail");
  expect(titleOf("Your code is 123 456 | Bank", "https://bank.test/")).toBe(
    "Your code is ••• | Bank",
  );
  // Numbers that are names stay: an issue, a year, a price.
  expect(
    titleOf("Fix login · Issue #48213 · acme/app", "https://github.com/acme/app/issues/48213"),
  ).toBe("Fix login · Issue #48213 · acme/app");
  expect(titleOf("Annual report 2026 – Docs", "https://docs.test/")).toBe(
    "Annual report 2026 – Docs",
  );
  // Nothing left of a title: the address stands in.
  expect(titleOf("sam@example.com", "https://a.test/page")).toBe("a.test/page");
  expect(tabSite(gmail)).toBe("mail.google.com");
  expect(tabSite("https://www.example.com/a")).toBe("example.com");
  expect(tabSite("about:blank")).toBe("");
  expect(tabSite("http://localhost:4517/mail.html")).toBe("localhost");
});

test("an error page says what happened in words, for the kinds of failure people meet", () => {
  expect(errorPage({ url: "https://nope.invalid/", error: "net::ERR_NAME_NOT_RESOLVED" })).toEqual({
    title: "nope.invalid could not be found",
    offline: false,
  });
  expect(
    errorPage({ url: "https://a.test/", error: "net::ERR_INTERNET_DISCONNECTED" }),
  ).toMatchObject({
    title: "You're offline",
    offline: true,
  });
  expect(
    errorPage({ url: "http://localhost:3000/", error: "net::ERR_CONNECTION_REFUSED" }).detail,
  ).toBe("localhost refused to connect.");
  expect(errorPage({ url: "https://a.test/", error: "net::ERR_CERT_DATE_INVALID" }).title).toBe(
    "This connection isn't private",
  );
  expect(errorPage({ url: "https://a.test/", error: "net::ERR_TIMED_OUT" }).detail).toBe(
    "a.test took too long to answer.",
  );
  expect(errorPage({ url: "https://a.test/", error: "net::ERR_SOMETHING_NEW" })).toMatchObject({
    title: "a.test could not be opened",
  });
  expect(errorPage({ crashed: true })).toMatchObject({
    title: "This page crashed",
  });
});

test("a download is named by the file it landed as, else the name its page gave", () => {
  const download = {
    id: "d1",
    url: "https://a.test/r.txt",
    name: "r.txt",
    by: { kind: "person" as const },
    state: "done" as const,
    received: 1,
    risky: false,
    at: 1,
  };
  expect(downloadName({ ...download, path: "/Users/sam/Downloads/r (2).txt" })).toBe("r (2).txt");
  expect(downloadName({ ...download, path: "C:\\Users\\sam\\Downloads\\r (3).txt" })).toBe(
    "r (3).txt",
  );
  expect(downloadName({ ...download, state: "going" })).toBe("r.txt");
});

test("a passkey request tells Browser at once, ends as a refusal when the person chooses another way, and leaves autofill's own alone", async () => {
  const said: string[] = [];
  let pending: { reject(error: unknown): void } | undefined;
  const credentials: Record<string | symbol, unknown> = {
    get: (options: { signal?: AbortSignal }) =>
      new Promise((resolve, reject) => {
        pending = { reject };
        options.signal?.addEventListener("abort", () => reject(options.signal?.reason));
        void resolve;
      }),
    create: () => Promise.resolve("made"),
  };
  const window = {
    navigator: { credentials },
    console: { debug: (text: string) => said.push(text) },
    AbortController,
    DOMException,
    Symbol,
  };
  new Function("window", PASSKEY_GUARD)(window);
  const asked = (credentials.get as (options: object) => Promise<unknown>)({
    publicKey: { challenge: new Uint8Array(1) },
  });
  expect(said).toEqual([PASSKEY_ASKED]);
  (credentials[Symbol.for(PASSKEY_STOP)] as () => void)();
  await expect(asked).rejects.toMatchObject({ name: "NotAllowedError" });
  expect(said).toEqual([PASSKEY_ASKED, PASSKEY_ENDED]);
  // Autofill's own request waits as it should, unseen.
  void (credentials.get as (options: object) => Promise<unknown>)({
    publicKey: { challenge: new Uint8Array(1) },
    mediation: "conditional",
  }).catch(() => undefined);
  expect(said).toHaveLength(2);
  pending?.reject(new Error("done"));
});

test('an address in the logs is its origin and path, and one with no origin (data:, blob:) its scheme and a start, never "null"', () => {
  expect(withoutQuery("https://a.test/p/q?token=1#x")).toBe("https://a.test/p/q");
  const data = withoutQuery(`data:image/svg+xml;base64,${"A".repeat(500)}`);
  expect(data.startsWith("data:image/svg+xml;base64,")).toBe(true);
  expect(data.length).toBeLessThanOrEqual(80);
});

test("a box is before the page's start only when it has a size and ends before it: a zero-size wrapper at the top, as a dialog's shadow host is, holds what it draws elsewhere", () => {
  // An off-left skip link, and a box wholly above the page.
  expect(beforeTheStart([-9999, 10, 120, 20])).toBe(true);
  expect(beforeTheStart([10, -400, 300, 200])).toBe(true);
  // Britannica's #cmpwrapper: no height of its own, its privacy dialog fixed in its shadow root.
  expect(beforeTheStart([0, 0, 1170, 0])).toBe(false);
  expect(beforeTheStart([0, 0, 0, 0])).toBe(false);
  expect(beforeTheStart([10, 10, 300, 200])).toBe(false);
  expect(beforeTheStart(undefined)).toBe(false);
});

test("only a development server on this computer is a development page: exactly localhost, 127.x or [::1], over http or https", () => {
  for (const url of [
    "http://localhost:5173/",
    "https://localhost/a",
    "http://127.0.0.1:8080/",
    "http://127.4.5.6/",
    "http://[::1]:3000/",
  ])
    expect(isDevPage(url), url).toBe(true);
  for (const url of [
    "http://dev.localhost:3000/",
    "http://my-mac.local/",
    "http://192.168.1.4:3000/",
    "http://0.0.0.0:3000/",
    "file:///Users/sam/index.html",
    "https://localhost.example.com/",
    "not an address",
  ])
    expect(isDevPage(url), url).toBe(false);
});

test("a note's source reads as its component and the last two parts of its file, with its line", () => {
  expect(sourceWords({ component: "CartRow", file: "/app/src/cart/Row.tsx", line: 42 })).toBe(
    "CartRow · cart/Row.tsx:42",
  );
  expect(sourceWords({ component: "App" })).toBe("App");
  expect(sourceWords({ file: "C:\\code\\app\\src\\App.svelte", line: 3 })).toBe("src/App.svelte:3");
});

test("a picture of a page is first offered under its site, the day and the time, a safe file name", () => {
  const at = new Date(2026, 10, 10, 22, 5, 9);
  expect(pictureName({ url: "https://www.example.com/a?b" }, at)).toBe(
    "example.com 2026-11-10 at 22.05.09.png",
  );
  expect(pictureName({ url: "about:blank" }, at)).toBe("Page 2026-11-10 at 22.05.09.png");
});

test("Browser's tabs live in one window: Matter moves it to a tab opened elsewhere rather than opening another", () => {
  expect(views.browse.oneWindow).toBe(true);
  expect("oneWindow" in views.history).toBe(false);
});

it("each agent tool says what it is for and when to use it in at most two sentences and 240 bytes", async () => {
  const { browserTools } = await import("../src/tools.js");
  const described = Object.entries(browserTools).map(([name, member]) => {
    const description =
      (member as { spec?: { tool?: { description: string } } }).spec?.tool?.description ?? "";
    return {
      name,
      bytes: Buffer.byteLength(description),
      sentences: description.split(/\.\s/).length,
    };
  });
  expect(described.filter((each) => each.bytes > 240 || each.sentences > 2)).toEqual([]);
});

it.effect("history opens the current format from WAL when the header holds another one", () =>
  Effect.gen(function* () {
    const source = yield* run;
    const stood = yield* run;
    yield* Effect.scoped(Layer.build(History.layer.pipe(Layer.provide(source.layer))));
    const file = join(source.dataDir, "history.sqlite");
    const closed = new Database(file);
    closed.pragma("user_version = 2");
    closed.close();
    const writer = new Database(file);
    try {
      writer.pragma("journal_mode = WAL");
      writer.pragma("user_version = 1");
      writer.exec(
        "INSERT INTO pages VALUES ('profile', 'https://example.invalid/', 'Kept in WAL', 1, 1, 1)",
      );
      expect(readFileSync(file).readInt32BE(60)).toBe(2);
      expect(writer.pragma("user_version", { simple: true })).toBe(1);
      for (const name of ["history.sqlite", "history.sqlite-wal"])
        copyFileSync(join(source.dataDir, name), join(stood.dataDir, name));
      yield* Effect.scoped(Layer.build(History.layer.pipe(Layer.provide(stood.layer))));
      const check = new Database(join(stood.dataDir, "history.sqlite"), { readonly: true });
      try {
        expect(check.prepare("SELECT title FROM pages").all()).toEqual([{ title: "Kept in WAL" }]);
      } finally {
        check.close();
      }
    } finally {
      writer.close();
    }
  }),
);
