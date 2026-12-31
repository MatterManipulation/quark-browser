// What an agent does in a tab: acts on its page, takes it elsewhere, opens a
// tab of its own, waits on its page, answers its dialog, and closes it.
import { basename } from "node:path";
import type { CallAgent, WebHandle } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { destinationOf, siteName, siteOf } from "../addresses.js";
import type { ScriptValue } from "../devtools/script.js";
import {
  AddressRefused,
  NoDialog,
  NotRecording,
  NotYourRecording,
  PersonUsesTab,
  RefUnknown,
  TabNotYours,
} from "../failures.js";
import type {
  ActInput,
  CloseInput,
  DialogInput,
  EvaluateInput,
  NavigateInput,
  OpenInput,
  RecordInput,
  ResizeInput,
  UploadInput,
  WaitInput,
} from "../inputs.js";
import { agentOwnerId, ownsTab } from "../model.js";
import { isUnread, type Line, TOO_LARGE } from "../outline.js";
import { nodeOf } from "../pages/acting.js";
import type { AgentActor, WebActed, WebNavigated } from "../pages/model.js";
import { PAGE_LIMITS } from "../pages/model.js";
import { COMMIT_MS } from "../pages/navigating.js";
import { BUDGET, changes, clip, nodeNamed } from "../reading.js";
import { type PageSize, SIZES, sizeWords } from "../sizes.js";
import { filesNamed, review } from "../uploads.js";
import {
  actorOf,
  current,
  handleOf,
  type Inner,
  loaded,
  read,
  stoppedIn,
  who,
  written,
} from "./inner.js";
import { glance } from "./reading.js";
import { pageKey, type Reading } from "./reads.js";
import { actionOf, an, PAST, waiting, where } from "./words.js";

/** What an action did beyond the page it was on, a line each. */
const beyond = (acted: WebActed) => [
  ...(acted.prompted
    ? [
        `The page asked "${clip(acted.prompted.message, 300)}" in a prompt, which Browser can't answer: the page got no answer.`,
      ]
    : []),
  ...(acted.opened
    ? [`The page opened a new tab on ${clip(acted.opened.url, 300)}: status lists it.`]
    : []),
  ...(acted.invalid
    ? [
        `The form didn't submit: "${clip(acted.invalid.field, 80)}" says "${clip(acted.invalid.message, 200)}"`,
      ]
    : []),
  ...(acted.errors
    ? [
        `The page logged ${acted.errors.count === 1 ? "an error" : `${acted.errors.count} errors`} as it was acted on: "${clip(acted.errors.first, 200)}". logs (console) says more.`,
      ]
    : []),
];

/** The line of the tab's log an action leaves. */
const logged = (inner: Inner, input: ActInput, acted: WebActed) => {
  // The page's own name for what was acted on, else the agent's.
  const named = acted.target?.name || input.element?.trim();
  const what = named ? `“${named.slice(0, 60)}”` : "the page";
  return inner.browser.logLine(
    input.tab,
    input.action === "press"
      ? `Pressed ${input.key}`
      : input.action === "scroll"
        ? `Scrolled ${input.direction ?? "down"}`
        : `${PAST[input.action]} ${what}`,
    input.x !== undefined && input.y !== undefined
      ? { x: input.x, y: input.y, width: 0, height: 0 }
      : undefined,
  );
};

/** What changed on the page since `before`, as an action answers, after what
 * it `did` where it says so, which stands in for a page that shows nothing new. */
const changedSince = Effect.fn(function* (
  inner: Inner,
  input: Pick<ActInput, "tab" | "dialog">,
  actor: AgentActor,
  before: NonNullable<Reading["latest"]>,
  acted: WebActed,
  dialogLines: readonly string[],
  did: string | undefined,
) {
  const after = yield* read(inner, input.tab, actor);
  const diff = yield* written(inner, input.tab, after.reading, (refs) =>
    isUnread(after.lines)
      ? { lines: [] }
      : changes(isUnread(before.lines) ? [] : before.lines, after.lines, refs, BUDGET.changes),
  );
  const scrollY = Math.round(after.page.viewport.scrollY);
  const scrolled = before.scrollY !== scrollY;
  return [
    ...(did && (diff.lines.length || scrolled || isUnread(after.lines)) ? [`${did}.`] : []),
    diff.lines.length
      ? `Changed since ${before.id} (now snapshot ${after.id}):`
      : scrolled
        ? `Scrolled to ${scrollY} px from the page's top (snapshot ${after.id}).`
        : isUnread(after.lines)
          ? `What changed can't be told. ${TOO_LARGE}`
          : `${did ?? "Nothing on the page changed"} (snapshot ${after.id}).`,
    ...(diff.lines.length && scrolled ? [`Scrolled to ${scrollY} px from the page's top.`] : []),
    ...diff.lines,
    ...(diff.left ? [`${diff.left} A snapshot of "full" reads the whole page.`] : []),
    ...(acted.settled ? [] : ["The page was still busy: more may change."]),
    ...beyond(acted),
    ...(acted.window
      ? [
          `The page opened a window of its own on ${siteName(siteOf(acted.window.url) ?? acted.window.url)}, which only the person can use: ask them to finish there (signing in, say), then take a snapshot.`,
        ]
      : []),
    ...dialogLines,
  ].join("\n");
});

/** The longest a row of a card says, in characters. */
const CARD_ROW = 120;

/** What the person's card for one action shows beside its site: what it
 * acts on, as Browser's outline of the page names it (the agent's own words
 * only where the outline has none), and the text it types. */
const cardRows = (
  node: number | undefined,
  read: { readonly lines: readonly Line[] } | undefined,
  input: Pick<ActInput, "element" | "text">,
) => {
  const line = node === undefined ? undefined : read?.lines.find((each) => each.node === node);
  const on = line ? `${line.role} ${line.label}` : input.element?.trim();
  return [
    ...(on ? [{ label: "On", value: clip(on, CARD_ROW) }] : []),
    ...(input.text !== undefined ? [{ label: "Text", value: clip(input.text, CARD_ROW) }] : []),
  ];
};

/** What an action answers: the dialog it opened, the page it led to, or what
 * changed, with what it `did`. A dialog left unanswered is said alone: it may
 * have opened before the action was done. */
const answered = Effect.fn(function* (
  inner: Inner,
  input: Pick<ActInput, "tab" | "dialog">,
  actor: AgentActor,
  before: Reading["latest"],
  acted: WebActed,
  did?: string,
) {
  const { browser } = inner;
  const handle = yield* handleOf(inner, input.tab);
  // A dialog the action opened, answered with it when the agent said how.
  const opened = acted.dialog;
  const answer = opened && input.dialog;
  if (opened && answer) {
    yield* browser.pages.dialog(handle, { accept: answer.accept }, actor);
    yield* browser.logLine(
      input.tab,
      `${answer.accept ? "Accepted" : "Dismissed"} a ${opened.kind}`,
    );
  }
  // Unanswered, the dialog is all there is: the page waits on it.
  if (opened && !answer)
    return `${an(opened.kind)} dialog opened: "${clip(opened.message, 300)}". Answer it with dialog.`;
  if (acted.navigated) {
    yield* loaded(inner, input.tab);
    return yield* glance(inner, input.tab, "It led to another page", actor, [
      ...(did ? [`${did}.`] : []),
      ...beyond(acted),
    ]);
  }
  const dialogLines = opened
    ? [
        `${an(opened.kind)} opened: "${clip(opened.message, 300)}". ${answer?.accept ? "Accepted" : "Dismissed"} it.`,
      ]
    : waiting(yield* browser.tab(input.tab));
  if (!before) return dialogLines.join("\n");
  return yield* changedSince(inner, input, actor, before, acted, dialogLines, did);
});

/** The name a snapshot gave the element at `node`, for the tab's log: its
 * label starts with it, written as JSON (`outline.ts`). */
const nameAt = (read: { readonly lines: readonly Line[] } | undefined, node: number) => {
  const label = read?.lines.find((each) => each.node === node)?.label;
  const quoted = label && /^"(?:[^"\\]|\\.)*"/.exec(label)?.[0];
  return quoted ? (JSON.parse(quoted) as string) : undefined;
};

export const act = Effect.fn(function* (inner: Inner, input: ActInput) {
  const { browser } = inner;
  const actor = yield* who(inner);
  const handle = yield* handleOf(inner, input.tab);
  const known = yield* current(inner, input.tab);
  const names = (yield* Ref.get(inner.reads)).naming;
  const nodeOfRef = (ref: string) => known && nodeNamed(names, pageKey(input.tab, known), ref);
  const action = yield* Effect.fromResult(actionOf(input, nodeOfRef));
  const before = known?.latest ?? (yield* read(inner, input.tab, actor)).reading.latest;
  const acted = yield* browser.pages.act(
    handle,
    action,
    actor,
    cardRows(nodeOf(action), before, input.action === "type" ? input : { element: input.element }),
  );
  yield* logged(inner, input, acted);
  return yield* answered(inner, input, actor, before, acted);
});

/** Gives exactly the reviewed files to the field the person's card named. */
export const upload = Effect.fn(function* (inner: Inner, input: UploadInput) {
  const { browser } = inner;
  const actor = yield* who(inner);
  const handle = yield* handleOf(inner, input.tab);
  const known = yield* current(inner, input.tab);
  const names = (yield* Ref.get(inner.reads)).naming;
  const node = known && nodeNamed(names, pageKey(input.tab, known), input.ref);
  if (node === undefined) return yield* new RefUnknown({ ref: input.ref });
  const files = yield* review(input.files);
  const before = known?.latest ?? (yield* read(inner, input.tab, actor)).reading.latest;
  // The exact files reviewed: never clipped, as they are what leaves the computer.
  const rows = [
    ...cardRows(node, before, {}),
    ...files.map((file) => ({ label: "File", value: file.path })),
  ];
  const acted = yield* browser.pages.upload(handle, node, files, actor, rows);
  const name = acted.target?.name || nameAt(before, node);
  yield* browser.logLine(
    input.tab,
    `Uploaded ${filesNamed(files)} to ${name ? `“${name.slice(0, 60)}”` : "the page"}`,
  );
  const given = files.map((file) => clip(basename(file.path), 200)).join(", ");
  return yield* answered(
    inner,
    input,
    actor,
    before,
    acted,
    `Attached ${given} to ${name ? `"${clip(name, 80)}"` : "the file field"}`,
  );
});

/** A page read with fewer lines than this may be an app that has yet to draw. */
const BARE_LINES = 10;

/** A glance at the page the tab arrived at: one with next to nothing on it
 * is waited for while what it asked for is on its way, and arrives again, as
 * it may have gone on to another page meanwhile, or to a site the directives
 * stopped. One its dialog holds by then answers nothing more: what was read
 * of it stands. */
const arrivedAt = Effect.fn(function* (
  inner: Inner,
  tab: string,
  handle: WebHandle,
  said: string,
  actor: AgentActor,
  notes: readonly string[] = [],
) {
  const { browser } = inner;
  if ((yield* browser.tab(tab)).state.state === "failed")
    return yield* glance(inner, tab, said, actor, notes);
  const came = yield* read(inner, tab, actor);
  if (
    came.lines.length >= BARE_LINES ||
    isUnread(came.lines) ||
    !(yield* browser.pages.drawing(handle, actor))
  )
    return yield* glance(inner, tab, said, actor, notes, came);
  yield* loaded(inner, tab);
  yield* stoppedIn(inner, tab);
  const held = (yield* browser.tab(tab)).dialog !== undefined;
  return yield* glance(inner, tab, said, actor, notes, held ? came : undefined);
});

/** Where a navigation ended, as the agent reads it. */
const navigated = Effect.fn(function* (
  inner: Inner,
  tab: string,
  actor: AgentActor,
  reached: WebNavigated | undefined,
) {
  const here = where(yield* inner.browser.tab(tab));
  if (reached?.outcome === "stayed")
    return `It stayed at ${here}: nothing came in the page's place within ${COMMIT_MS / 1_000} s. A page that warns before you leave it holds it.`;
  if (reached?.outcome === "download")
    return `It became a download, ${clip(reached.name, 200)}: the page stayed at ${here}. Status with downloads says where it is.`;
  // A page made here: once it has come and loaded, unless it went on to
  // a site the directives stopped, as an open's does.
  const handle = yield* handleOf(inner, tab);
  yield* loaded(inner, tab);
  if (!reached) yield* stoppedIn(inner, tab);
  const status = reached?.outcome === "page" ? reached.status : undefined;
  return yield* arrivedAt(
    inner,
    tab,
    handle,
    "Now at",
    actor,
    status ? [`The server answered ${status}.`] : [],
  );
});

export const navigate = Effect.fn(function* (inner: Inner, input: NavigateInput) {
  const { browser } = inner;
  const actor = yield* who(inner);
  const to = input.to;
  if (to === "back" || to === "forward" || to === "reload") {
    const reached = yield* browser.pages.navigate(
      yield* handleOf(inner, input.tab),
      { kind: to },
      actor,
    );
    yield* browser.logLine(input.tab, to === "reload" ? "Reloaded" : `Went ${to}`);
    return yield* navigated(inner, input.tab, actor, reached);
  }
  const destination = destinationOf(to);
  if (destination.kind !== "web") return yield* new AddressRefused();
  // A new, empty tab gets its page there; another goes there.
  const reached = yield* browser.navigate(input.tab, destination.url, actor);
  const site = siteOf(destination.url);
  yield* browser.logLine(input.tab, `Went to ${site ? siteName(site) : destination.url}`);
  return yield* navigated(inner, input.tab, actor, reached);
});

/** Opens a tab of `agent`'s own at `url`, in `profile` or Default, as
 * its consent allows: a page the person said no to leaves no tab behind. */
export const openTab = Effect.fn(function* (
  inner: Inner,
  agent: CallAgent,
  url: string,
  profile?: string,
) {
  const { browser } = inner;
  yield* browser.remember(agent);
  const actor = actorOf(agent);
  const destination = destinationOf(url);
  if (destination.kind !== "web") return yield* new AddressRefused();
  const id = yield* browser.openFor(
    {
      url: destination.url,
      profile: profile
        ? (yield* browser.profileOf(profile)).id
        : (yield* browser.defaultProfile).id,
      owner: { kind: "agent", agent: { id: agentOwnerId(agent), name: actor.name } },
    },
    actor,
  );
  const made = (yield* browser.need(id)).page;
  if (made.state !== "failed" && made.state !== "broken") return id;
  yield* browser.close(id, { remember: false, agent: agent.id });
  return yield* made.state === "failed" ? Effect.fail(made.failure) : Effect.die(made.defect);
});

/** Opens a tab of the agent's own, and answers a glance at its page. */
export const open = Effect.fn(function* (inner: Inner, input: OpenInput) {
  const actor = yield* who(inner);
  const id = yield* openTab(inner, actor.agent, input.url, input.profile);
  return yield* inner.browser.during(
    id,
    Effect.gen(function* () {
      const site = siteOf(input.url);
      yield* inner.browser.logLine(id, `Opened ${site ? siteName(site) : input.url}`);
      const handle = yield* handleOf(inner, id);
      yield* loaded(inner, id);
      yield* stoppedIn(inner, id);
      return yield* arrivedAt(inner, id, handle, `Opened tab ${id}`, actor);
    }),
  );
});

/** The most a script's value says, in characters: within an answer's
 * budget, with room for saying it was cut. */
export const VALUE_CHARS = BUDGET.answer - 200;

/** A script's value as the agent reads it: JSON, else Chromium's words for it. */
const valueWords = (result: ScriptValue) =>
  "value" in result
    ? (JSON.stringify(result.value) ?? "undefined")
    : (result.unserializableValue ??
      (result.type === "undefined" ? "undefined" : (result.description ?? String(result.type))));

/** Runs the agent's script in a tab it opened, as the page's own, and
 * answers its value; the person's tabs and other agents' are read, not run in. */
export const evaluate = Effect.fn(function* (inner: Inner, input: EvaluateInput) {
  const actor = yield* who(inner);
  const tab = yield* inner.browser.tab(input.tab);
  if (!ownsTab(tab.owner, actor.agent)) return yield* new TabNotYours();
  return yield* inner.browser.during(
    input.tab,
    Effect.gen(function* () {
      const result = yield* inner.browser.pages.evaluate(
        yield* handleOf(inner, input.tab),
        input.script,
        actor,
        [{ label: "Script", value: clip(input.script, CARD_ROW) }],
      );
      yield* inner.browser.logLine(input.tab, "Ran a script");
      // The dialog holds the page's scripts: Browser no longer waits for this one.
      if ("dialog" in result)
        return `${an(result.dialog.kind)} dialog opened: "${clip(result.dialog.message, 300)}", so the script's value didn't come back. Answer it with dialog.`;
      const words = valueWords(result.value);
      return words.length > VALUE_CHARS
        ? `${words.slice(0, VALUE_CHARS)}\nCut at ${VALUE_CHARS.toLocaleString("en")} of ${words.length.toLocaleString("en")} characters: return less, or a part at a time.`
        : words;
    }),
  );
});

export const waitFor = (inner: Inner, input: WaitInput) =>
  inner.browser.during(
    input.tab,
    Effect.gen(function* () {
      const actor = yield* who(inner);
      const { url } = yield* inner.browser.pages.waitFor(
        yield* handleOf(inner, input.tab),
        {
          ...(input.text ? { text: input.text } : {}),
          ...(input.gone ? { gone: input.gone } : {}),
          ...(!input.text && !input.gone ? { load: true as const } : {}),
          timeoutMs: Math.min(input.ms ?? 10_000, PAGE_LIMITS.waitMs),
        },
        actor,
      );
      return `Done: ${url}`;
    }),
  );

export const dialog = (inner: Inner, input: DialogInput) =>
  inner.browser.during(
    input.tab,
    Effect.gen(function* () {
      const actor = yield* who(inner);
      const tab = yield* inner.browser.tab(input.tab);
      if (!tab.dialog || !tab.handle) return yield* new NoDialog();
      const { kind, message } = tab.dialog;
      yield* inner.browser.pages.dialog(tab.handle, { accept: input.accept }, actor);
      const how = input.accept ? "Accepted" : "Dismissed";
      yield* inner.browser.logLine(input.tab, `${how} a ${kind}`);
      return `${how} the ${kind} "${clip(message, 300)}".`;
    }),
  );

/** Lays a tab's page out at a size, by its name or its own, or at its
 * window's again, and answers a glance at it as it is laid out now. */
export const resize = (inner: Inner, input: ResizeInput) =>
  inner.browser.during(
    input.tab,
    Effect.gen(function* () {
      const actor = yield* who(inner);
      const size: PageSize | undefined =
        input.size === "window"
          ? undefined
          : typeof input.size === "string"
            ? SIZES[input.size]
            : { width: input.size.width, height: input.size.height, mobile: !!input.size.mobile };
      yield* inner.browser.pages.agentResize(yield* handleOf(inner, input.tab), size, actor);
      const said = size ? `Laid out at ${sizeWords(size)}` : "Laid out at its window's size";
      yield* inner.browser.logLine(input.tab, said);
      return yield* glance(inner, input.tab, said, actor);
    }),
  );

/** Closes a tab the agent opened; another's, or one the person holds, stays. */
export const close = Effect.fn(function* (inner: Inner, input: CloseInput) {
  const actor = yield* who(inner);
  const me = actor.agent.id;
  const tab = yield* inner.browser.tab(input.tab);
  if (!ownsTab(tab.owner, actor.agent)) return yield* new TabNotYours();
  if (tab.driver.kind === "person") return yield* new PersonUsesTab();
  yield* inner.browser.close(input.tab, { agent: me });
  return `Closed tab ${input.tab}.`;
});

/** Starts recording a tab of the agent's, asked as its mode says, or stops
 * its recording and answers where its file was kept. The person's tabs
 * aren't its to record, nor a recording the person started its to stop. */
export const record = Effect.fn(function* (inner: Inner, input: RecordInput) {
  const actor = yield* who(inner);
  const tab = yield* inner.browser.tab(input.tab);
  if (!ownsTab(tab.owner, actor.agent)) return yield* new TabNotYours();
  if (input.action === "stop") {
    const by = yield* inner.browser.recordings.by(input.tab);
    if (!by) return yield* new NotRecording();
    if (by.kind !== "agent") return yield* new NotYourRecording();
    const kept = yield* inner.browser.recordings.stop(input.tab, by);
    yield* inner.browser.logLine(input.tab, "Stopped recording");
    return `Saved the recording of tab ${input.tab}: ${kept.path}. A WebM video with no sound; read it as a file, nothing opened it.`;
  }
  yield* inner.browser.recordings.startFor(input.tab, actor);
  yield* inner.browser.logLine(input.tab, "Started recording");
  return `Recording tab ${input.tab}, no sound, for at most 60 s; the person sees it. Stop it with record and "stop" to get its file.`;
});
