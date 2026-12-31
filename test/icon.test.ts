// A site's icon as data for a phone: loaded by the tab's own page, read once
// for each address in a profile, and never in the log an agent reads.
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { agent, type Rig, rig, through } from "./rig.js";

const own = agent("own");
const ICON = "https://cdn.test/icon.png";
const PNG = Buffer.from("a png").toString("base64");
const WORK = { id: "7a2d3b5f-2c8e-4d4b-8f30-1b2c3d4e5f60", kind: "persistent" as const };

/** A policy's report, as Chromium says it is sent. */
const REPORT = {
  method: "POST",
  url: "https://a.test/csp",
  headers: { "Content-Type": "application/csp-report" },
  hasPostData: true,
};

/** Has pages name `icon` as theirs, which loads or doesn't (`loads`) and
 * holds `content`; each load is heard as Chromium says it, after a report
 * that a policy refused it when it did. Answers the addresses loaded. */
const named = (
  r: Rig,
  site: { icon: string; loads: boolean; content: string; refused?: boolean },
) => {
  const loaded: string[] = [];
  const sends = (handle: string, requestId: string, type: string, request: object) => {
    const said = { requestId, type, initiator: { type: "other" } };
    r.core.emit({
      type: "cdp",
      handle,
      method: "Network.requestWillBeSent",
      params: { ...said, request },
    });
    r.core.emit({
      type: "cdp",
      handle,
      method: "Network.responseReceived",
      params: { ...said, response: { status: 200 } },
    });
  };
  r.core.knobs.instead = ({ handle, method, params }) => {
    const expression = String(params.expression);
    if (expression.includes('rel~="icon"')) return Effect.succeed({ result: { value: site.icon } });
    if (method === "Page.getResourceContent")
      return Effect.succeed({ content: site.content, base64Encoded: true });
    const [, url, mark] = /icon\.src = "([^"#]*)(#[^"]*)"/.exec(expression) ?? [];
    if (!url) return undefined;
    loaded.push(url);
    if (site.refused ?? !site.loads) sends(handle, "report", "Other", REPORT);
    sends(handle, "icon", "Image", { method: "GET", url, urlFragment: mark });
    return Effect.succeed({ result: { value: site.loads } });
  };
  return loaded;
};

it.effect(
  "a page's icon is read once for each address in a profile, and an agent's log never says so",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const loaded = named(r, { icon: ICON, loads: true, content: PNG });
      const [one, two] = [yield* r.opened(own), yield* r.opened(own)];
      const data = `data:image/png;base64,${PNG}`;
      // Both asked at once, as a list does; then once more.
      const both = Effect.all([r.pages.icon(one, ICON), r.pages.icon(two, ICON)], {
        concurrency: 2,
      });
      expect(yield* through(both)).toEqual([data, data]);
      expect(yield* r.pages.icon(one, ICON)).toBe(data);
      expect(loaded).toEqual([ICON]);
      const work = yield* r.pages.create({ profile: WORK, url: "https://a.test/" });
      yield* r.until(work, (state) => !state.loading && state.url !== "");
      yield* through(r.pages.icon(work, ICON));
      expect(loaded).toEqual([ICON, ICON]);
      yield* r.heard(one);
      expect((yield* r.calling(own, r.pages.logs(one, own, 0))).network).toEqual([]);
      // Only an address the page names is ever loaded.
      expect(yield* r.pages.icon(one, "http://192.168.1.1/")).toBeUndefined();
      expect(loaded).toHaveLength(2);
    }),
);

it.effect("an icon the page can't load, or one too big, is none, and is not asked for again", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const refused = named(r, { icon: ICON, loads: false, content: PNG });
    const handle = yield* r.opened(own);
    for (const _ of [1, 2]) expect(yield* through(r.pages.icon(handle, ICON))).toBeUndefined();
    expect(refused).toEqual([ICON]);
    yield* r.heard(handle);
    expect((yield* r.calling(own, r.pages.logs(handle, own, 0))).network).toEqual([]);
    const big = "https://cdn.test/big.png";
    const loaded = named(r, {
      icon: big,
      loads: true,
      content: Buffer.alloc(32_769).toString("base64"),
    });
    const other = yield* r.opened(own);
    for (const _ of [1, 2]) expect(yield* through(r.pages.icon(other, big))).toBeUndefined();
    expect(loaded).toEqual([big]);
  }),
);

it.effect.each([
  { why: "refused", refused: true },
  { why: "missing", refused: false },
])("a policy's report of anything but a $why icon of Browser's stays in an agent's log", (icon) =>
  Effect.gen(function* () {
    const r = yield* rig;
    named(r, { icon: ICON, loads: false, content: PNG, ...icon });
    const handle = yield* r.opened(own);
    expect(yield* through(r.pages.icon(handle, ICON))).toBeUndefined();
    // One the page brought about later, as its icon's own came.
    r.core.emit({
      type: "cdp",
      handle,
      method: "Network.requestWillBeSent",
      params: { requestId: "later", type: "Other", initiator: { type: "other" }, request: REPORT },
    });
    r.core.emit({
      type: "cdp",
      handle,
      method: "Network.responseReceived",
      params: { requestId: "later", type: "Other", response: { status: 200 } },
    });
    yield* r.heard(handle);
    expect((yield* r.calling(own, r.pages.logs(handle, own, 0))).network).toMatchObject([
      { method: "POST", url: REPORT.url },
    ]);
  }),
);

it.effect("an SVG icon says it is one, and a read the page never answers is asked for anew", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64");
    named(r, { icon: "https://a.test/i.svg#dark", loads: true, content: svg });
    const handle = yield* r.opened(own);
    const answers = r.core.knobs.instead;
    r.core.knobs.instead = (sent) =>
      String(sent.params.expression).includes("icon.src") ? Effect.never : answers(sent);
    expect(yield* through(r.pages.icon(handle, "https://a.test/i.svg#dark"))).toBeUndefined();
    r.core.knobs.instead = answers;
    expect(yield* through(r.pages.icon(handle, "https://a.test/i.svg#dark"))).toBe(
      `data:image/svg+xml;base64,${svg}`,
    );
  }),
);

it.effect("clearing a profile's browsing data drops its icons, and no other profile's", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const loaded = named(r, { icon: ICON, loads: true, content: PNG });
    const handle = yield* r.opened(own);
    const work = yield* r.pages.create({ profile: WORK, url: "https://a.test/" });
    yield* r.until(work, (state) => !state.loading && state.url !== "");
    const both = Effect.all([r.pages.icon(handle, ICON), r.pages.icon(work, ICON)]);
    yield* through(both);
    expect(loaded).toHaveLength(2);
    yield* r.pages.clearProfile(WORK);
    yield* through(both);
    expect(loaded).toHaveLength(3);
  }),
);
