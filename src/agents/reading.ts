// What an agent reads of a tab's page: a glance where it went, a snapshot as
// it asks, and pictures of what the page draws.
import { WebFailed } from "@matter/sdk";
import { Call } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import { DialogOpen, MatterCovered, RefUnknown, SnapshotGone } from "../failures.js";
import type { SnapshotInput } from "../inputs.js";
import { sentence } from "../model.js";
import { isUnread, type Line, TOO_LARGE } from "../outline.js";
import type { AgentActor, WebSnapshot } from "../pages/model.js";
import {
  BUDGET,
  changes,
  clip,
  firstView,
  found,
  pageText,
  type Read,
  subtree,
  viewFrom,
  wholeTree,
} from "../reading.js";
import {
  current,
  goesOnIn,
  handleOf,
  type Inner,
  loaded,
  nodeOf,
  read,
  who,
  written,
} from "./inner.js";
import type { Reading } from "./reads.js";
import { framesLine, logCounts, waiting, where } from "./words.js";

/** Where the tab is, and the first of its page, for `open`, `navigate`
 * and an action that led elsewhere. */
export const glance = Effect.fn(function* (
  inner: Inner,
  tab: string,
  said: string,
  actor: AgentActor,
  notes: readonly string[] = [],
  /** What was just read of it, where it was. */
  came?: Effect.Success<ReturnType<typeof read>>,
) {
  const view = yield* inner.browser.tab(tab);
  const head = `${said}: ${where(came?.page ?? view)}`;
  if (view.state.state === "failed")
    return `${head}\nIt didn't load: ${view.state.problem.message}`;
  const { lines, id, reading } = came ?? (yield* read(inner, tab, actor));
  const first = yield* written(inner, tab, reading, (refs) =>
    firstView(lines, refs, BUDGET.glance),
  );
  if (first.next !== undefined) yield* goesOnIn(inner, tab, { viewed: id });
  return [
    `${head} (snapshot ${id})`,
    ...notes,
    ...first.lines,
    ...(first.next !== undefined ? [`More: snapshot with cursor: ${first.next}.`] : []),
    ...waiting(view),
  ].join("\n");
});

/** Matter's capture times out when its window is off screen (hidden,
 * minimized or covered): the agent hears that Matter's window is covered. */
const pictured = <A, E, R>(tab: string, work: Effect.Effect<A, E, R>) =>
  work.pipe(
    Effect.catchIf(
      (failure) => failure instanceof WebFailed && failure.reason === "WEB_CAPTURE_TIMEOUT",
      () =>
        Effect.logInfo("A picture timed out").pipe(
          Effect.annotateLogs({ tab }),
          Effect.andThen(Effect.fail(new MatterCovered())),
        ),
    ),
  );

/** A picture can be taken: no dialog holds the page, and a window draws a place for it. */
const picturable = Effect.fn(function* (inner: Inner, tab: string) {
  // A page whose dialog waits draws nothing new until it is answered.
  const holding = (yield* inner.browser.tab(tab)).dialog;
  if (holding)
    return yield* new DialogOpen({ kind: holding.kind, words: clip(holding.message, 300) });
  const undrawn = yield* inner.browser.undrawn(tab);
  if (undrawn) {
    yield* Effect.logInfo("A picture was refused").pipe(
      Effect.annotateLogs({ tab, why: undrawn.code }),
    );
    return yield* undrawn;
  }
});

/** It reads the page's words, its whole tree or a `find`, in pages. */
const inPages = ({ of, find }: SnapshotInput) => (of ? /^(text|full)$/.test(of) : !!find);

/** The kept read `input`'s cursor goes on in: the one whose first view gave
 * it, though the page was acted on since; for `inPages` only one that is
 * still the tab's latest. None: the page is read. */
const keptFor = (input: SnapshotInput, known: Reading | undefined) => {
  if (!known || !input.cursor) return undefined;
  const { latest, viewed, paging } = known;
  const words = paging === latest?.id ? paging : undefined;
  const id = inPages(input) ? words : input.of ? undefined : viewed;
  return id ? { id, reading: known } : undefined;
};

/** What a snapshot reads, as `input` asks, of the page just read. */
const reading = Effect.fn(function* (
  inner: Inner,
  input: SnapshotInput,
  taken: { lines: Line[]; id: string; reading: Reading; reused: boolean },
  base: Line[] | undefined,
  node: number | undefined,
) {
  const { lines, id, reused } = taken;
  const cursor = input.cursor ?? 0;
  const viewed = taken.reading.viewed
    ? taken.reading.reads.get(taken.reading.viewed)?.lines
    : undefined;
  const of = input.of;
  const answer = yield* written(inner, input.tab, taken.reading, (refs): Read | undefined => {
    // Neither what it holds nor what changed there can be said.
    if (isUnread(lines)) return { lines: [TOO_LARGE] };
    if (base) return changes(isUnread(base) ? [] : base, lines, refs, BUDGET.view);
    if (input.find) {
      const hits = found(lines, refs, input.find, cursor, BUDGET.page);
      return hits.lines.length || cursor
        ? hits
        : { lines: [`Nothing on the page says “${clip(input.find, 200)}”.`] };
    }
    if (of === "text") return pageText(lines, refs, cursor, BUDGET.page);
    if (of === "full") return wholeTree(lines, refs, cursor, BUDGET.page);
    if (of) return node === undefined ? undefined : subtree(lines, refs, node, cursor, BUDGET.page);
    if (cursor) return viewFrom(viewed ?? lines, refs, cursor, BUDGET.view);
    return firstView(lines, refs, BUDGET.view);
  });
  if (!answer) return yield* new RefUnknown({ ref: of ?? "" });
  if (!reused && answer.next !== undefined) {
    if (inPages(input)) yield* goesOnIn(inner, input.tab, { paging: id }, id);
    else if (!of && !(cursor && viewed)) yield* goesOnIn(inner, input.tab, { viewed: id }, id);
  }
  return answer;
});

/** A picture of one element, cropped to the box the read gave it: boxes
 * are the viewport's CSS pixels, as a capture's area is; only of the document read. */
const pictureOf = (
  inner: Inner,
  taken: Reading,
  lines: Line[],
  node: number,
  actor: AgentActor,
) => {
  const box = lines.find((line) => line.node === node)?.box;
  return box && box.width >= 1 && box.height >= 1
    ? inner.browser.pages.capture(taken.handle, actor, box, taken.document)
    : Effect.succeed(undefined);
};

/** A snapshot's words: where the page is, who drives it, what was read, and what else waits. */
const snapshotText = Effect.fn(function* (
  inner: Inner,
  input: SnapshotInput,
  me: string,
  page: WebSnapshot,
  id: string,
  answer: Read,
  changed: boolean,
) {
  const view = yield* inner.browser.tab(input.tab);
  const driver = view.driver;
  const logs = logCounts(page);
  return [
    `${where(page)} (snapshot ${id}${changed ? `, changes since ${input.of}` : ""})`,
    ...(driver.kind === "agent" && driver.agent.id !== me
      ? [`${sentence(driver.agent.name)} drives this tab: read it, act in a tab of your own.`]
      : driver.kind === "person"
        ? ["The person drives this tab."]
        : []),
    ...(changed && !answer.lines.length ? ["Nothing changed."] : answer.lines),
    ...(answer.left ? [answer.left] : []),
    ...(page.frames.length ? [framesLine(page.frames)] : []),
    ...(page.leftOut.lines
      ? [`Matter cut the page's tree at its limit: ${page.leftOut.lines} lines left out.`]
      : []),
    ...waiting(view),
    ...(logs ? [`${logs}: read them with logs.`] : []),
  ].join("\n");
});

/**
 * A read of the tab's page, taken fresh from Matter. `cursor` goes on in the
 * read that gave it (`keptFor`) while the page shows the same document,
 * without reading the page's tree again; Matter still says whether it may be
 * read, and where it is, its dialog, driver, logs and picture are of now.
 */
export const snapshot = Effect.fn(function* (inner: Inner, input: SnapshotInput) {
  const actor = yield* who(inner);
  const of = input.of;
  yield* handleOf(inner, input.tab);
  yield* loaded(inner, input.tab);
  // An element or an earlier read names one document: the one shown now.
  const known = yield* current(inner, input.tab);
  const base = of?.startsWith("s") ? known?.reads.get(of)?.lines : undefined;
  if (of?.startsWith("s") && !base) return yield* new SnapshotGone({ snapshot: of });
  // A picture is of what the page draws, and a tab behind another draws
  // nothing; what the person sees is never the agent's to change.
  if (input.image) yield* picturable(inner, input.tab);
  // A picture of one element is cropped to it: its box comes with the read.
  const crop = !!input.image && !!of && /^e\d+$/.test(of);
  const node = of?.startsWith("e") ? yield* nodeOf(inner, input.tab, known)(of) : undefined;
  const taken = yield* pictured(
    input.tab,
    read(inner, input.tab, actor, {
      logs: true,
      image: !!input.image && !crop,
      boxes: crop,
      goOn: keptFor(input, known),
    }),
  );
  if (taken.fresh && (base || node !== undefined)) return yield* new RefUnknown({ ref: of ?? "" });
  const answer = yield* reading(inner, input, taken, base, node);
  const text = yield* snapshotText(
    inner,
    input,
    actor.agent.id,
    taken.page,
    taken.id,
    answer,
    !!base,
  );
  const picture =
    crop && node !== undefined
      ? yield* pictured(input.tab, pictureOf(inner, taken.reading, taken.lines, node, actor))
      : taken.page.screenshot;
  if (!picture) return text;
  yield* Call.attach({ image: Buffer.from(picture.png, "base64"), mimeType: "image/png" });
  // Matter's picture is in the screen's pixels: x and y take the page's.
  return picture.scale === 1
    ? text
    : `${text}\nThe picture has ${picture.scale} of its pixels to one of the page's, which x and y take.`;
});
