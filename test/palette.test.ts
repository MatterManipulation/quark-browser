// What Matter's palette finds of Browser: the tabs as the window's sidebar
// lists them.

import { it } from "@effect/vitest";
import { UnexpectedFailure } from "@matter/sdk";
import { Palette } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Stream from "effect/Stream";
import { expect, test } from "vitest";

import { indexTabs, paletteOf } from "../src/palette.js";
import { browserCommands } from "../src/service.js";
import type { BrowserView, TabView } from "../src/view.js";
import { DEFAULT_ID, WORK_ID } from "./identities.js";

type PaletteEntry = ReturnType<typeof paletteOf>[number];

const tab = (id: string, more: Partial<TabView> = {}): TabView =>
  ({
    id,
    profile: DEFAULT_ID,
    url: `https://${id}.test/page`,
    title: `Page ${id}`,
    owner: { kind: "person" },
    driver: { kind: "free" },
    visit: 0,
    state: { state: "ready" },
    back: false,
    forward: false,
    zoom: 1,
    log: [],
    notes: [],
    ...more,
  }) as TabView;

const view = (tabs: TabView[], profiles = 2): BrowserView => ({
  ready: true,
  started: "run",
  profiles: (
    [
      { id: DEFAULT_ID, name: "Default", default: true },
      { id: WORK_ID, name: "Work" },
    ] satisfies BrowserView["profiles"]
  ).slice(0, profiles),
  tabs,
  downloads: [],
  choices: {},
  grants: 0,
  windows: 1,
  agents: [],
});

const ids = (entries: readonly PaletteEntry[]) => entries.map((each) => each.id);

test("lists the tabs as the sidebar does, by profile, each opening exactly that tab", () => {
  const entries = paletteOf(view([tab("b1", { profile: WORK_ID }), tab("b2"), tab("b4")]));
  expect(ids(entries)).toEqual(["tab:b2", "tab:b4", "tab:b1"]);
  expect(entries[0]).toEqual({
    id: "tab:b2",
    title: "Page b2",
    kind: "Tab",
    detail: "Default · b2.test/page",
    target: { kind: "place", view: "browse", params: { tab: "b2" } },
  });
});

test("a tab with no page is left out: New tab is the one way to a blank one", () => {
  const entries = paletteOf(view([tab("b1", { url: "about:blank", title: "" }), tab("b2")]));
  expect(ids(entries)).toEqual(["tab:b2"]);
});

test("with one profile a row says only where its page is", () => {
  const entries = paletteOf(view([tab("b1")], 1));
  expect(entries.map((each) => [each.title, each.detail])).toEqual([["Page b1", "b1.test/page"]]);
});

test("New tab opens the typed Browser place in the current window", () => {
  expect(browserCommands.newTab.spec).toMatchObject({
    title: "New tab",
    keys: ["Mod+T"],
    open: { view: expect.objectContaining({ name: "browse" }), params: { new: true } },
  });
  expect(browserCommands.newTab.spec).not.toHaveProperty("run");
});

test("palette titles and addresses retain the old sanitizing and detail without new truncation", () => {
  const address = `http://www.example.com/${"a".repeat(400)}?q=hello%20world#part`;
  const entries = paletteOf(
    view([tab("b1", { url: address, title: "  Account user@example.com | Home  " })], 1),
  );
  expect(entries[0]?.title).toBe("Account | Home");
  expect(entries[0]?.detail).toBe(`http://example.com/${"a".repeat(400)}?q=hello world#part`);
  expect(
    paletteOf(view([tab("b2", { url: "https://www.example.com/path", title: "" })], 1))[0]?.title,
  ).toBe("example.com/path");
});

it.effect("one index Matter refuses is logged, and the next is published all the same", () =>
  Effect.gen(function* () {
    const published: string[][] = [];
    const palette = Palette.of({
      publish: (entries) =>
        published.length === 0 && entries.length === 1
          ? Effect.sync(() => void published.push([])).pipe(
              Effect.andThen(Effect.fail(new UnexpectedFailure({ mayHaveRun: true }))),
            )
          : Effect.sync(() => void published.push(ids(entries))),
    });
    const logged: unknown[] = [];
    const log = Logger.make((options) => {
      logged.push([options.message, Logger.formatStructured.log(options).annotations]);
    });
    yield* indexTabs(Stream.make(view([tab("b1")]), view([tab("b1"), tab("b2")]))).pipe(
      Effect.provideService(Palette, palette),
      Effect.provide(Logger.layer([log])),
    );
    expect(published).toEqual([[], ["tab:b1", "tab:b2"]]);
    expect(logged).toEqual([[["Browser's tabs weren't indexed"], { problem: "UNEXPECTED" }]]);
  }),
);
