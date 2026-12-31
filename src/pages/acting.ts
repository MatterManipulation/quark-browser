// Acting on a page: an agent's actions as real input, each aimed and checked
// right before it goes, and what the person does from Browser's own controls.
import type { WebHandle } from "@matter/sdk";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { SCROLL_KEYS } from "../devtools/keys.js";
import type { Link, LinkFailure } from "../devtools/link.js";
import { type Mirror, since } from "../devtools/mirror.js";
import { runScript, type ScriptValue, terminate } from "../devtools/script.js";
import {
  type ActChecks,
  type Aimed,
  aim,
  answerDialog,
  edit as editInPage,
  heldBack,
  insertText,
  exitFullscreen as leaveFullscreen,
  letGo,
  perform,
  pictureInPicture,
  pollQuiet,
  prepare,
  selected,
  selectWord,
  stopPasskey,
  watchQuiet,
  within,
} from "../devtools/steps.js";
import { attach, fileField } from "../devtools/upload.js";
import {
  BadInput,
  EditMoved,
  FieldChanged,
  NoDialog,
  NotFileField,
  PageChanged,
  TargetDisabled,
} from "../failures.js";
import type { PageEdit } from "../model.js";
import { filesNamed, type Reviewed, unchanged } from "../uploads.js";
import type { Change } from "./authority.js";
import { type At, agentChanges, agentReads, found, ownChanges, ownReads } from "./enter.js";
import { change, type Inner, ownLink, readScale } from "./inner.js";
import type {
  AgentActor,
  OwnActor,
  Point,
  Target,
  WebActed,
  WebAction,
  WebDialogAnswer,
  WebPageDialog,
} from "./model.js";
import { stopped } from "./navigating.js";
import { coming, type Happening, type PageRecord, type Surface, until } from "./surface.js";

/** How an action's effect settles:
 * - `fastMs`: initial quiet window for synchronous actions (`select`, `type`
 *   without submit, non-Enter/non-scroll `press`), extended to `quietMs` if
 *   the action triggers DOM/scroll/network activity.
 * - `quietMs`: quiet window for clicks, hovers, submits, scrolls, drags, and
 *   any action that produced async activity.
 * - `pollMs`: backend check interval while waiting on action-triggered XHR/Fetch.
 * - `netCapMs`: ceiling on waiting for new XHR/Fetch headers so a re-issued
 *   long-poll or stream falls back to DOM quiet instead of hitting `capMs`.
 * - `capMs`: hard ceiling on the whole wait. */
const SETTLE = {
  startMs: 100,
  fastMs: 60,
  quietMs: 120,
  pollMs: 40,
  netCapMs: 1_000,
  capMs: 3_000,
};

const initialQuietMs = (action: WebAction | undefined): number => {
  if (!action) return SETTLE.quietMs;
  if (action.kind === "select") return SETTLE.fastMs;
  if (action.kind === "type" && !action.submit) return SETTLE.fastMs;
  if (
    action.kind === "press" &&
    action.key !== "Enter" &&
    action.key !== "Space" &&
    !(action.key in SCROLL_KEYS)
  )
    return SETTLE.fastMs;
  return SETTLE.quietMs;
};

const hasNewFetch = (mirror: Mirror, prior: ReadonlySet<string>) => {
  for (const [id, req] of mirror.requests) {
    if (!prior.has(id) && !req.answered && (req.type === "XHR" || req.type === "Fetch"))
      return true;
  }
  return false;
};

const latestFetchAt = (mirror: Mirror, netCursor: number): number => {
  let latest = -1;
  for (const entry of mirror.network.entries) {
    if (
      entry.seq > netCursor &&
      (entry.type === "XHR" || entry.type === "Fetch") &&
      entry.at > latest
    )
      latest = entry.at;
  }
  return latest;
};

/** What each action does, as a card names it. */
const ACTED: Record<WebAction["kind"], string> = {
  click: "click",
  hover: "point at something",
  type: "type",
  press: "press a key",
  select: "choose an option",
  scroll: "scroll",
  drag: "drag",
};

const now = (surface: Surface) => SubscriptionRef.get(surface.record);

/** The element an action is on, when it is on one. */
export const nodeOf = (action: WebAction): number | undefined => {
  if (action.kind === "drag") return "node" in action.from ? action.from.node : undefined;
  if ("target" in action) return "node" in action.target ? action.target.node : undefined;
  return action.node;
};

/** What `action` needs checked on its target element before input goes. */
const checksFor = (action: WebAction): ActChecks => ({
  ...(action.kind !== "scroll" && action.kind !== "hover" ? { disabled: true } : {}),
  ...(action.kind === "click" || action.kind === "press" ? { picksFile: true } : {}),
  ...(action.kind === "hover"
    ? { judging: "move" as const }
    : action.kind === "click" || action.kind === "type" || action.kind === "drag"
      ? { judging: "press" as const }
      : {}),
});

/** Aims and checks an action's targets right before input goes. */
const aimAll = (link: Link, surface: Surface, action: WebAction) =>
  Effect.gen(function* () {
    const checks = checksFor(action);
    const node = nodeOf(action);
    if (action.kind === "press") {
      const target = node !== undefined ? yield* prepare(link, node, checks) : undefined;
      return { node, at: { x: 0, y: 0 }, ...(target ? { target } : {}) } satisfies Aimed;
    }
    const scale = readScale(link, surface);
    const aimTarget = (target: Target, check: ActChecks, withDescription: boolean) =>
      "node" in target
        ? aim(link, target.node, check, withDescription, scale)
        : within(link, target.at, scale);
    const aimedFrom = (
      primary: Effect.Success<ReturnType<typeof aim>> | Effect.Success<ReturnType<typeof within>>,
      to?: Point,
    ): Aimed => ({
      node,
      at: {
        x: primary.x,
        y: primary.y,
        ...("box" in primary ? { box: primary.box, hit: primary.hit } : {}),
      },
      view: primary.view,
      ...("target" in primary && primary.target ? { target: primary.target } : {}),
      ...("noted" in primary && primary.noted ? { noted: primary.noted } : {}),
      ...("described" in primary && primary.described ? { described: primary.described } : {}),
      ...(to ? { to } : {}),
    });
    if (action.kind === "drag") {
      const from = yield* aimTarget(action.from, checks, true);
      const to = yield* aimTarget(action.to, {}, false);
      return aimedFrom(from, to);
    }
    if ("target" in action) return aimedFrom(yield* aimTarget(action.target, checks, true));
    if (node === undefined) return { node, at: { x: 1, y: 1 } } satisfies Aimed;
    return aimedFrom(yield* aim(link, node, checks, true, scale));
  });

/** Where the agent's pointer goes, for the window to show. */
const pointed = (surface: Surface) => (where: Point) =>
  Clock.currentTimeMillis.pipe(
    Effect.flatMap((at) => change(surface, (record) => ({ ...record, pointer: { ...where, at } }))),
  );

/** Watches DOM mutations, scroll, and action-triggered XHR/Fetch on the
 * backend clock (immune to background-tab timer throttling and holding no
 * long-lived CDP evaluate open across waits). */
const waitQuiet = (
  inner: Inner,
  surface: Surface,
  record: PageRecord,
  priorRequests: ReadonlySet<string>,
  netCursor: number,
  initialMs: number,
  started: (r: PageRecord) => boolean,
  begunAt: number,
) =>
  Effect.gen(function* () {
    if (!record.core) return { kind: "failed" as const };
    const link = ownLink(inner, surface, record.core.revision);
    const watched = yield* watchQuiet(link, (yield* Clock.currentTimeMillis) - begunAt).pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    );
    if (!watched) return { kind: "failed" as const };

    const pause = (ms: number) =>
      Effect.raceFirst(
        Effect.sleep(ms).pipe(Effect.as("slept" as const)),
        until(surface, started).pipe(Effect.as("navigated" as const)),
      );

    const start = yield* Clock.currentTimeMillis;
    const deadline = start + SETTLE.capMs;
    const netDeadline = start + SETTLE.netCapMs;
    let needMs = initialMs;
    let sleepMs = initialMs;
    let lastNetAt = -1;

    while (true) {
      if (sleepMs > 0) {
        const left = deadline - (yield* Clock.currentTimeMillis);
        if (left <= 0) break;
        if ((yield* pause(Math.min(sleepMs, left))) === "navigated")
          return { kind: "navigated" as const };
        sleepMs = 0;
      }

      const t = yield* Clock.currentTimeMillis;

      // Wait for action-triggered XHR/Fetch requests up to `netCapMs`, then fall back to DOM quiet.
      const mirror = yield* Ref.get(surface.mirror);
      if (t < netDeadline && hasNewFetch(mirror, priorRequests)) {
        if (t >= deadline) break;
        lastNetAt = t;
        needMs = SETTLE.quietMs;
        sleepMs = Math.min(SETTLE.pollMs, netDeadline - t);
        continue;
      }

      const finishedAt = latestFetchAt(mirror, netCursor);
      if (finishedAt > lastNetAt) {
        lastNetAt = finishedAt;
        needMs = SETTLE.quietMs;
      }

      // After network clears, allow `needMs` for response handlers to mutate the DOM.
      if (lastNetAt >= 0) {
        const netWait = needMs - (t - lastNetAt);
        if (netWait > 0) {
          if (t >= deadline) break;
          sleepMs = netWait;
          continue;
        }
      }

      const sample = yield* pollQuiet(link, needMs, SETTLE.quietMs).pipe(
        Effect.catch(() => Effect.succeed(undefined)),
      );
      if (!sample) return { kind: "failed" as const };
      // Where the page goes on changing by itself, more may come of the action too.
      if (sample.done) return { kind: "quiet" as const, done: !sample.steady };
      if (t >= deadline) break;
      if (sample.active) needMs = SETTLE.quietMs;
      sleepMs = Math.max(25, Math.ceil(needMs - sample.idle));
    }

    // The watcher stays: what still changes then is known as the page's own by the next action.
    return { kind: "quiet" as const, done: false };
  });

/** Whether a page that just loaded, as `loaded` has it, went quiet. */
const drawn = (inner: Inner, surface: Surface, loaded: PageRecord, begunAt: number) =>
  Effect.gen(function* () {
    const { cursor } = (yield* Ref.get(surface.mirror)).network;
    const after = yield* waitQuiet(
      inner,
      surface,
      loaded,
      new Set(),
      cursor,
      SETTLE.quietMs,
      (record) => record.blocked !== undefined,
      begunAt,
    );
    return after.kind === "quiet" && after.done;
  });

/** Waits as after an action for a page that loaded with next to nothing on it
 * to draw, where what it asked for is still on its way: whether it had to. */
export const drawing = (inner: Inner, handle: WebHandle, actor: AgentActor) =>
  agentReads(inner, handle, actor, ({ surface, record, link }) =>
    Effect.gen(function* () {
      if (!hasNewFetch(yield* Ref.get(surface.mirror), new Set())) return false;
      const begunAt = yield* Clock.currentTimeMillis;
      yield* Effect.raceFirst(drawn(inner, surface, record, begunAt), link.dialogOpened);
      return true;
    }).pipe(Effect.catchTag("DialogOpened", () => Effect.succeed(true))),
  );

/** After an action: watches DOM quiet and action-triggered XHR/Fetch on the
 * backend clock while racing against navigation or directive blocks; if a
 * navigation starts, waits for the load and then a quiet DOM on the new
 * document, within a cap. A page already read as it is while it loads
 * (`usable`) isn't waited for. */
const settle = (
  inner: Inner,
  surface: Surface,
  beforeDoc: string | undefined,
  priorRequests: ReadonlySet<string>,
  netCursor: number,
  initialMs: number,
  begunAt: number,
) =>
  Effect.gen(function* () {
    const started = (record: PageRecord) =>
      coming(record.facts) || record.core?.document !== beforeDoc || record.blocked !== undefined;
    const initial = yield* now(surface);
    if (initial.blocked !== undefined) return true;
    if (!started(initial)) {
      const first = yield* waitQuiet(
        inner,
        surface,
        initial,
        priorRequests,
        netCursor,
        initialMs,
        started,
        begunAt,
      );
      if (first.kind === "quiet") return first.done;
      if (first.kind === "failed") {
        // A context destroyed by navigation can beat Matter's navigation event by a moment.
        const moving = yield* until(surface, started).pipe(Effect.timeoutOption(SETTLE.startMs));
        if (Option.isNone(moving)) return false;
      }
    }
    if ((yield* now(surface)).blocked !== undefined) return true;
    const loaded = yield* until(surface, (record) => !coming(record.facts)).pipe(
      Effect.timeoutOption(SETTLE.capMs),
    );
    if (Option.isNone(loaded) || !loaded.value.core) return false;
    return yield* drawn(inner, surface, loaded.value, begunAt);
  });

/** Errors the page logged after `cursor`, as an action says them. */
const errorsSince = (mirror: Mirror, cursor: number): Pick<WebActed, "errors"> => {
  const errors = since(mirror.console, cursor).filter((entry) => entry.level === "error");
  const first = errors[0];
  return first ? { errors: { first: first.text, count: errors.length } } : {};
};

/** `mirror` without what the page asked or opened before: what an action finds after is its own. */
const withoutAsked = ({ prompted: _prompted, opened: _opened, ...mirror }: Mirror): Mirror =>
  mirror;

/** Whether an action may submit a form, and how: a click, or Enter typed. */
type Submits = "click" | "enter" | undefined;
const submitsBy = (action: WebAction): Submits =>
  action.kind === "click" ? "click" : action.kind === "type" && action.submit ? "enter" : undefined;

/** What an action did, read off the page once it settled. */
const did = (
  inner: Inner,
  at: At,
  submits: Submits,
  node: number | undefined,
  target: string | undefined,
  happened: readonly Happening[],
  logged: number,
) =>
  Effect.gen(function* () {
    const before = at.record.core?.document;
    const [after, mirror] = yield* Effect.all([now(at.surface), Ref.get(at.surface.mirror)]);
    // A submit the browser held back: the page stayed, and the field it named says why.
    const invalid =
      submits && node !== undefined && after.core?.document === before
        ? yield* heldBack(at.link, node, submits === "enter", target).pipe(
            Effect.catch(() => Effect.succeed(undefined)),
          )
        : undefined;
    if (after.blocked) return yield* stopped(inner, at.surface, after.blocked);
    const popup = happened.findLast((each) => each.kind === "popup");
    return {
      url: after.facts.url,
      navigated: after.core?.document !== before,
      ...(after.dialog ? { dialog: after.dialog } : {}),
      // Matter's word decides: a window.open it made a tab is no window of its own.
      ...(popup?.kind === "popup"
        ? { opened: { url: popup.url } }
        : mirror.opened
          ? { window: mirror.opened }
          : {}),
      ...(invalid ? { invalid } : {}),
      ...(mirror.prompted ? { prompted: mirror.prompted } : {}),
      ...errorsSince(mirror, logged),
    };
  });

/** What an action answers once the page's own dialog opened: the dialog
 * holds the page's scripts until it is answered, so Browser asks nothing more
 * of the page, neither whether it settled nor what its form said. */
const heldByDialog = (surface: Surface) =>
  Effect.all([now(surface), Ref.get(surface.mirror)]).pipe(
    Effect.map(
      ([{ facts, dialog }, { prompted }]): WebActed => ({
        url: facts.url,
        navigated: false,
        // One answered already, by the person say, leaves the page going on.
        settled: dialog !== undefined,
        ...(dialog ? { dialog } : {}),
        ...(prompted ? { prompted } : {}),
      }),
    ),
  );

/** `go` done on the page as `at` found it, and what it did once the page
 * settled: what the page logged and opened as it went is its own. */
const witnessed = <E, R>(
  inner: Inner,
  at: At,
  submits: Submits,
  node: number | undefined,
  target: string | undefined,
  initialMs: number,
  go: Effect.Effect<void, E, R>,
) =>
  Effect.gen(function* () {
    const { surface } = at;
    const beforeMirror = yield* Ref.get(surface.mirror);
    const logged = beforeMirror.console.cursor;
    const netCursor = beforeMirror.network.cursor;
    const priorRequests = new Set(beforeMirror.requests.keys());
    // Heard from before it goes: a new tab the page opens as it is acted on.
    const happened = yield* PubSub.subscribe(surface.happened);
    yield* Ref.update(surface.mirror, withoutAsked);
    yield* SubscriptionRef.updateSome(surface.record, (record) => {
      if (record.blocked === undefined) return Option.none();
      const { blocked: _blocked, ...rest } = record;
      return Option.some(rest);
    });
    const begunAt = yield* Clock.currentTimeMillis;
    yield* go;
    const settled = yield* settle(
      inner,
      surface,
      at.record.core?.document,
      priorRequests,
      netCursor,
      initialMs,
      begunAt,
    );
    const after = yield* did(
      inner,
      at,
      submits,
      node,
      target,
      yield* PubSub.takeUpTo(happened, 64),
      logged,
    );
    return { ...after, settled } satisfies WebActed;
  });

/** One action on the page as `at` found it, with no dialog of the page's in its way. */
const acted = (inner: Inner, at: At, action: WebAction) =>
  Effect.gen(function* () {
    const { surface, link } = at;
    const aimed = yield* aimAll(link, surface, action);
    const after = yield* witnessed(
      inner,
      at,
      submitsBy(action),
      aimed.node,
      aimed.target,
      initialQuietMs(action),
      // `aimAll` already updated the page's scale via `readScale` when aiming;
      // un-aimed steps (`press`, un-aimed `scroll`) still refresh scale first.
      (aimed.view ? Effect.void : readScale(link, surface)).pipe(
        Effect.andThen(perform(link, action, aimed, pointed(surface))),
      ),
    );
    return {
      ...after,
      ...(aimed.described && aimed.at.box
        ? { target: { role: aimed.described.role, name: aimed.described.name, box: aimed.at.box } }
        : {}),
    } satisfies WebActed;
  });

/** `work` on the page as `at` found it, then what it held there let go,
 * however it ended. That is sent by itself, once no dialog holds the page
 * and again when the page moved on (the person's own click, taking it), so
 * nothing waits on it and nothing takes it back: Matter takes nothing more
 * from Browser while it waits for a command taken back to end. */
const lettingGo = <A, E, R>(inner: Inner, at: At, work: Effect.Effect<A, E, R>) =>
  Effect.ensuring(
    work,
    until(at.surface, ({ dialog }) => dialog === undefined).pipe(
      Effect.andThen(found(inner, at.surface)),
      Effect.flatMap(({ link }) => letGo(link, at.link.objects)),
      Effect.retry({ while: (failure) => failure instanceof PageChanged }),
      Effect.ignore,
      Effect.forkDetach({ startImmediately: true }),
    ),
  );

/** `work` on the page as `at` found it. The page's own dialog, open already
 * or whenever it opens, is its answer: it holds the page's scripts, so
 * aiming, acting and reading what came of it would all wait on it. */
const unlessDialog = <E, R>(inner: Inner, at: At, work: Effect.Effect<WebActed, E, R>) =>
  lettingGo(inner, at, work).pipe(
    Effect.raceFirst(at.link.dialogOpened),
    Effect.catchTag("DialogOpened", () => heldByDialog(at.surface)),
  );

export const act = (
  inner: Inner,
  handle: WebHandle,
  action: WebAction,
  actor: AgentActor,
  rows: Change["rows"] = [],
) =>
  agentChanges(inner, handle, actor, { what: ACTED[action.kind], rows }, (at) =>
    Effect.scoped(unlessDialog(inner, at, acted(inner, at, action))),
  );

/**
 * An agent gives the file field `node` names these files, on the person's
 * card every time: the field is
 * found before the card, and on their yes it must be the same field, still
 * in the page and enabled, with the same files, on the page as they saw it,
 * or nothing is given.
 */
export const upload = (
  inner: Inner,
  handle: WebHandle,
  node: number,
  files: readonly Reviewed[],
  actor: AgentActor,
  rows: Change["rows"] = [],
) =>
  Effect.gen(function* () {
    const asked = yield* agentReads(inner, handle, actor, (at) =>
      lettingGo(inner, at, fileField(at.link, node)),
    );
    if (!asked) return yield* new NotFileField();
    if (asked.disabled) return yield* new TargetDisabled();
    if (files.length > 1 && !asked.multiple)
      return yield* new BadInput({ problem: "That field takes one file." });
    const intent: Change = { what: `upload ${filesNamed(files)}`, rows, each: true };
    const paths = files.map((file) => file.path);
    return yield* agentChanges(inner, handle, actor, intent, (at) =>
      Effect.scoped(
        unlessDialog(
          inner,
          at,
          witnessed(
            inner,
            at,
            undefined,
            asked.node,
            undefined,
            SETTLE.quietMs,
            attach(at.link, node, asked, paths, unchanged(files)).pipe(
              Effect.flatMap((given) => (given ? Effect.void : Effect.fail(new FieldChanged()))),
            ),
          ),
        ),
      ),
    );
  });

/** How long an agent's script may run before Browser stops waiting for it. */
const SCRIPT_MS = 15_000;

/** How long Browser waits for the page to take its word to end a script. */
const END_MS = 2_000;

/** Ends the agent's script in the document it ran in, as Browser's own work
 * in the page's scope and within `END_MS`: whoever stopped waiting for it
 * goes on at once, and a page moved on to another document took it along. */
const endScript = (inner: Inner, surface: Surface, document: string | undefined) =>
  Effect.gen(function* () {
    const { core } = yield* now(surface);
    if (!core || core.document !== document) return;
    yield* terminate(ownLink(inner, surface, core.revision));
  }).pipe(
    Effect.timeoutOption(END_MS),
    Effect.ignore,
    // Its own, whoever set it off from wherever: a finalizer runs uninterruptibly.
    Effect.interruptible,
    Effect.forkIn(surface.scope),
    Effect.asVoid,
  );

/** What an agent's script answers: its value, or the page's own dialog it opened. */
export type Evaluated = { readonly value: ScriptValue } | { readonly dialog: WebPageDialog };

/** An agent runs its own script on the page, admitted as its other changes
 * are (the site's consent, its mode): the tool runs it only in a tab the
 * agent opened. A dialog the page opens is its answer, as an action's; a
 * script it no longer waits for is ended in the page. */
export const evaluate = (
  inner: Inner,
  handle: WebHandle,
  script: string,
  actor: AgentActor,
  rows: Change["rows"] = [],
) =>
  agentChanges(inner, handle, actor, { what: "run a script", rows }, (at) =>
    lettingGo(
      inner,
      at,
      runScript(at.link, script, SCRIPT_MS, endScript(inner, at.surface, at.record.core?.document)),
    ).pipe(
      Effect.map((value): Evaluated => ({ value })),
      Effect.raceFirst(
        until(at.surface, ({ dialog }) => dialog !== undefined).pipe(
          Effect.flatMap(({ dialog }) =>
            dialog ? Effect.succeed<Evaluated>({ dialog }) : Effect.never,
          ),
        ),
      ),
    ),
  );

const ANSWER: Change = { what: "answer the page's dialog" };
const answer = (to: WebDialogAnswer) => (at: At) =>
  now(at.surface).pipe(
    Effect.flatMap(
      ({ dialog }): Effect.Effect<void, LinkFailure | NoDialog> =>
        dialog
          ? Effect.asVoid(answerDialog(at.link, to.accept, to.text))
          : Effect.fail(new NoDialog()),
    ),
  );

/** An agent answers the page's dialog. */
export const dialog = (inner: Inner, handle: WebHandle, to: WebDialogAnswer, actor: AgentActor) =>
  agentChanges(inner, handle, actor, ANSWER, answer(to));

/** The person answers the page's dialog, on Browser's card. */
export const answerPageDialog = (
  inner: Inner,
  handle: WebHandle,
  to: WebDialogAnswer,
  actor: OwnActor,
) => ownChanges(inner, handle, actor, ANSWER, answer(to));

/** The person's edit from Browser's menu, done as the page's own editing does
 * it. A spelling suggestion replaces the misspelled word the right-click
 * chose, as Chrome's does; where it didn't, the word at the caret is chosen,
 * and a word that isn't the one right-clicked is left alone. */
export const edit = (inner: Inner, handle: WebHandle, edit: PageEdit, actor: OwnActor) =>
  ownChanges(inner, handle, actor, { what: "edit the page's text" }, ({ link }) =>
    Effect.gen(function* () {
      if (typeof edit === "string") return yield* editInPage(link, edit);
      if ((yield* selected(link)) !== edit.replacing)
        if ((yield* selectWord(link)) !== edit.replacing)
          return yield* new EditMoved({ word: edit.replacing });
      yield* insertText(link, edit.word);
    }),
  );

/** The person floats the page's video in picture in picture, or brings it
 * back, from Browser's menu: as the page's own button would, a way of
 * watching that takes nothing from an agent at work there. */
export const floatVideo = (inner: Inner, handle: WebHandle) =>
  ownReads(inner, handle, ({ link }) => pictureInPicture(link));

/** Browser ends the page's full screen, as when the person leaves its tab. */
export const exitFullscreen = (inner: Inner, handle: WebHandle, actor: OwnActor) =>
  ownChanges(inner, handle, actor, { what: "leave full screen" }, ({ link }) =>
    leaveFullscreen(link),
  );

/** The person chooses another way than a passkey: the page's waiting request
 * ends as a refusal, so the site offers its own. */
export const passkeyElsewhere = (inner: Inner, handle: WebHandle, actor: OwnActor) =>
  ownChanges(inner, handle, actor, { what: "choose another way to sign in" }, ({ link }) =>
    stopPasskey(link),
  );
