// Acting on a page: an agent's actions as real input, each aimed and checked
// right before it goes, and what the person does from Browser's own controls.
import type { WebHandle } from "@matter/sdk";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Link, LinkFailure } from "../devtools/link.js";
import { type Mirror, since } from "../devtools/mirror.js";
import { describe } from "../devtools/reads.js";
import { runScript, type ScriptValue, terminate } from "../devtools/script.js";
import {
  aim,
  answerDialog,
  disabled,
  edit as editInPage,
  heldBack,
  insertText,
  exitFullscreen as leaveFullscreen,
  perform,
  picksFile,
  pictureInPicture,
  quiet,
  selected,
  selectWord,
  stopPasskey,
  within,
} from "../devtools/steps.js";
import { attach, fileField } from "../devtools/upload.js";
import {
  BadInput,
  EditMoved,
  FieldChanged,
  FilePicker,
  NoDialog,
  NotFileField,
  TargetDisabled,
} from "../failures.js";
import type { PageEdit } from "../model.js";
import { filesNamed, type Reviewed, unchanged } from "../uploads.js";
import type { Change } from "./authority.js";
import { type At, agentChanges, agentReads, ownChanges, ownReads } from "./enter.js";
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
  WebRect,
} from "./model.js";
import { stopped } from "./navigating.js";
import { type Happening, type Surface, until } from "./surface.js";

/** How an action's effect settles: a moment for a navigation to start, how
 * long the page must stay quiet, and the cap on the whole wait. */
const SETTLE = { startMs: 100, quietMs: 300, capMs: 3_000 };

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

/** Aims an action's targets right before it goes. */
const aimAll = (link: Link, action: WebAction) =>
  Effect.gen(function* () {
    const aimAt = (target: Target) =>
      "node" in target ? aim(link, target.node) : within(link, target.at);
    const node = nodeOf(action);
    const at: Point & { box?: WebRect; hit?: number } =
      action.kind === "press"
        ? { x: 0, y: 0 }
        : action.kind === "drag"
          ? yield* aimAt(action.from)
          : "target" in action
            ? yield* aimAt(action.target)
            : node === undefined
              ? { x: 1, y: 1 }
              : yield* aim(link, node);
    const to = action.kind === "drag" ? yield* aimAt(action.to) : undefined;
    return { node, at, ...(to ? { to } : {}) };
  });

/** What an agent can't act on: an element the page disabled, and a file
 * field, whose picker opens on the person's screen, for them to choose in. */
const actable = (link: Link, action: WebAction, node: number | undefined) =>
  Effect.gen(function* () {
    if (node === undefined) return;
    if (action.kind !== "scroll" && action.kind !== "hover")
      if (yield* disabled(link, node)) return yield* new TargetDisabled();
    if (action.kind === "click" || action.kind === "press")
      if (yield* picksFile(link, node)) return yield* new FilePicker();
  });

/** Where the agent's pointer goes, for the window to show. */
const pointed = (surface: Surface) => (where: Point) =>
  Clock.currentTimeMillis.pipe(
    Effect.flatMap((at) => change(surface, (record) => ({ ...record, pointer: { ...where, at } }))),
  );

/** After an action: a moment for a navigation to start, then the load and a
 * quiet DOM, within a cap. False when the page was still busy. */
const settle = (inner: Inner, surface: Surface) =>
  Effect.gen(function* () {
    yield* Effect.sleep(SETTLE.startMs);
    const loaded = yield* until(surface, (record) => !record.facts.loading).pipe(
      Effect.timeoutOption(SETTLE.capMs - SETTLE.startMs),
    );
    if (Option.isNone(loaded) || !loaded.value.core) return false;
    const link = ownLink(inner, surface, loaded.value.core.revision);
    return yield* quiet(link, SETTLE.quietMs, SETTLE.capMs).pipe(
      Effect.catch(() => Effect.succeed(false)),
    );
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
  happened: readonly Happening[],
  logged: number,
) =>
  Effect.gen(function* () {
    const before = at.record.core?.document;
    const after = yield* now(at.surface);
    // A submit the browser held back: the page stayed, and the field it named says why.
    const invalid =
      submits && node !== undefined && after.core?.document === before
        ? yield* heldBack(at.link, node, submits === "enter").pipe(
            Effect.catch(() => Effect.succeed(undefined)),
          )
        : undefined;
    if (after.blocked) return yield* stopped(inner, at.surface, after.blocked);
    const popup = happened.findLast((each) => each.kind === "popup");
    return {
      url: after.facts.url,
      navigated: after.core?.document !== before,
      ...(after.mirror.dialog ? { dialog: after.mirror.dialog } : {}),
      // Matter's word decides: a window.open it made a tab is no window of its own.
      ...(popup?.kind === "popup"
        ? { opened: { url: popup.url } }
        : after.mirror.opened
          ? { window: after.mirror.opened }
          : {}),
      ...(invalid ? { invalid } : {}),
      ...(after.mirror.prompted ? { prompted: after.mirror.prompted } : {}),
      ...errorsSince(after.mirror, logged),
    };
  });

/** What an action answers once the page's own dialog opened: the dialog
 * holds the page's scripts until it is answered, so Browser asks nothing more
 * of the page, neither whether it settled nor what its form said. */
const heldByDialog = (surface: Surface) =>
  now(surface).pipe(
    Effect.map(
      ({ facts, mirror }): WebActed => ({
        url: facts.url,
        navigated: false,
        // One answered already, by the person say, leaves the page going on.
        settled: mirror.dialog !== undefined,
        ...(mirror.dialog ? { dialog: mirror.dialog } : {}),
        ...(mirror.prompted ? { prompted: mirror.prompted } : {}),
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
  go: Effect.Effect<void, E, R>,
) =>
  Effect.gen(function* () {
    const { surface } = at;
    const logged = (yield* now(surface)).mirror.console.cursor;
    // Heard from before it goes: a new tab the page opens as it is acted on.
    const happened = yield* PubSub.subscribe(surface.happened);
    yield* change(surface, ({ blocked: _blocked, ...record }) => ({
      ...record,
      mirror: withoutAsked(record.mirror),
    }));
    yield* go;
    const settled = yield* settle(inner, surface);
    const after = yield* did(
      inner,
      at,
      submits,
      node,
      yield* PubSub.takeUpTo(happened, 64),
      logged,
    );
    return { ...after, settled } satisfies WebActed;
  });

/** One action on the page as `at` found it, with no dialog of the page's in its way. */
const acted = (inner: Inner, at: At, action: WebAction) =>
  Effect.gen(function* () {
    const { surface, link } = at;
    const aimed = yield* aimAll(link, action);
    yield* actable(link, action, aimed.node);
    const described = aimed.node === undefined ? undefined : yield* describe(link, aimed.node);
    const after = yield* witnessed(
      inner,
      at,
      submitsBy(action),
      aimed.node,
      // The window draws the agent's pointer at the page's scale as it acts.
      readScale(link, surface).pipe(Effect.andThen(perform(link, action, aimed, pointed(surface)))),
    );
    return {
      ...after,
      ...(described && aimed.at.box
        ? { target: { role: described.role, name: described.name, box: aimed.at.box } }
        : {}),
    } satisfies WebActed;
  });

/** `work` on the page as `at` found it. The page's own dialog, open already
 * or whenever it opens, is its answer: it holds the page's scripts, so
 * aiming, acting and reading what came of it would all wait on it. */
const unlessDialog = <E, R>(at: At, work: Effect.Effect<WebActed, E, R>) =>
  work.pipe(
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
    Effect.scoped(unlessDialog(at, acted(inner, at, action))),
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
    const asked = yield* agentReads(inner, handle, actor, ({ link }) => fileField(link, node));
    if (!asked) return yield* new NotFileField();
    if (asked.disabled) return yield* new TargetDisabled();
    if (files.length > 1 && !asked.multiple)
      return yield* new BadInput({ problem: "That field takes one file." });
    const intent: Change = { what: `upload ${filesNamed(files)}`, rows, each: true };
    const paths = files.map((file) => file.path);
    return yield* agentChanges(inner, handle, actor, intent, (at) =>
      Effect.scoped(
        unlessDialog(
          at,
          witnessed(
            inner,
            at,
            undefined,
            asked.node,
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
  agentChanges(inner, handle, actor, { what: "run a script", rows }, ({ link, surface, record }) =>
    runScript(link, script, SCRIPT_MS, endScript(inner, surface, record.core?.document)).pipe(
      Effect.map((value): Evaluated => ({ value })),
      Effect.raceFirst(
        until(surface, ({ mirror }) => mirror.dialog !== undefined).pipe(
          Effect.flatMap(({ mirror }) =>
            mirror.dialog ? Effect.succeed<Evaluated>({ dialog: mirror.dialog }) : Effect.never,
          ),
        ),
      ),
    ),
  );

const ANSWER: Change = { what: "answer the page's dialog" };
const answer = (to: WebDialogAnswer) => (at: At) =>
  now(at.surface).pipe(
    Effect.flatMap(
      ({ mirror }): Effect.Effect<void, LinkFailure | NoDialog> =>
        mirror.dialog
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
