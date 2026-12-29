// Browser's expected failures, one class a code. Each class owns its words
// (the person's `message` and `guidance`, an agent's `agentGuidance`); a call
// site gives only what it knows, as fields the agent reads too. The failures
// an open can end in are `public/errors.ts`'s, as `@matter/browser` declares them.
import { CodedError, type CodedFailure, isCodedFailure, WebFailed } from "@matter/sdk";
import * as Schema from "effect/Schema";

export * from "../public/errors.js";

// ---- Who may act on a page ----

export class PersonDriving extends CodedError<PersonDriving>()("WEB_PERSON_DRIVING", {
  message: "The person is driving this tab.",
  agentGuidance: "Wait for them to press Resume, then take a fresh snapshot.",
}) {}

/** Browser's window, acting on its own, leaves an agent's page to the agent. */
export class AgentDrives extends CodedError<AgentDrives>()("WEB_AGENT_DRIVES", {
  fields: { agent: Schema.String },
  message: ({ agent }) => `${agent} is working in this tab.`,
  guidance: "Take over first, then try again.",
}) {}

export class AnotherAgentDrives extends CodedError<AnotherAgentDrives>()("WEB_NOT_YOURS", {
  message: "Another agent is working on this page.",
  agentGuidance: "Read it, or open a page of your own.",
}) {}

export class SurfaceGone extends CodedError<SurfaceGone>()("WEB_SURFACE_GONE", {
  message: "That page is closed.",
}) {}

export class NotShown extends CodedError<NotShown>()("WEB_NOT_SHOWN", {
  message: "No Browser window draws this page.",
  agentGuidance: "Ask the person to open Browser's window on the tab.",
}) {}

// ---- Navigating and waiting ----

export class TimedOut extends CodedError<TimedOut>()("WEB_TIMED_OUT", {
  message: "What it waited for didn't come in time.",
  agentGuidance: "Take a snapshot to see the page now.",
}) {}

export class LoadFailed extends CodedError<LoadFailed>()("WEB_LOAD_FAILED", {
  fields: { error: Schema.String },
  message: ({ error }) => `The page didn't load: ${error}.`,
}) {}

export class NotCome extends CodedError<NotCome>()("WEB_NOT_COME", {
  message: "The tab's page is still on its way: its server hasn't answered.",
  agentGuidance: "Take a snapshot to wait for it again, or navigate the tab elsewhere.",
}) {}

export class NoHistory extends CodedError<NoHistory>()("WEB_NO_HISTORY", {
  fields: { direction: Schema.Literals(["back", "forward"]) },
  message: ({ direction }) => `There's no page to go ${direction} to.`,
}) {}

// ---- Acting on an element ----

export class TargetHidden extends CodedError<TargetHidden>()("WEB_TARGET_HIDDEN", {
  message: "It isn't shown: it has no size, or is out of view.",
  agentGuidance: "Take a snapshot again; scroll or open what holds it first.",
}) {}

/** `by`: what is drawn over it, as the page names it. */
export class TargetCovered extends CodedError<TargetCovered>()("WEB_TARGET_COVERED", {
  fields: { by: Schema.optionalKey(Schema.String) },
  message: ({ by }) => (by ? `Something else is over it: ${by}.` : "Something else is over it."),
  agentGuidance: "Close or move what covers it (a dialog, a banner), or take a snapshot again.",
}) {}

/** Which press it was, counting from 1, when the action pressed more than once. */
const ORDINALS = ["first", "second", "third"];

/** `on`: what the input reached instead, as the page names it; `press`:
 * which press, when there was more than one. */
export class LandedElsewhere extends CodedError<LandedElsewhere>()("WEB_LANDED_ELSEWHERE", {
  fields: {
    on: Schema.optionalKey(Schema.String),
    press: Schema.optionalKey(Schema.Int),
  },
  message: ({ on, press }) =>
    `${press ? `The ${ORDINALS[press - 1] ?? `${press}th`} press` : "The input"} reached ${on ?? "another element"} instead of it, and the page may have acted on that.`,
  agentGuidance:
    "Take a snapshot to see what it did, then act on the element again or at its point in a picture.",
}) {}

export class TargetDisabled extends CodedError<TargetDisabled>()("WEB_TARGET_DISABLED", {
  message: "That element is disabled, so it does nothing now.",
  agentGuidance: "Do what the page needs first (fill a field, tick a box), then take a snapshot.",
}) {}

export class Unreachable extends CodedError<Unreachable>()("WEB_UNREACHABLE", {
  message: "Browser can't reach that element where the page draws it.",
  agentGuidance:
    "Act on the element around it, or scroll it into view with keys and take a snapshot again.",
}) {}

export class PointOutside extends CodedError<PointOutside>()("WEB_POINT_OUTSIDE", {
  fields: { width: Schema.Int, height: Schema.Int },
  message: ({ width, height }) =>
    `That point is outside the page's viewport, which is ${width}×${height} CSS pixels.`,
}) {}

export class FilePicker extends CodedError<FilePicker>()("WEB_FILE_PICKER", {
  message: "A click there opens the system's file picker on the person's screen.",
  agentGuidance:
    "Give the field its file with upload and the file's absolute path: the person is asked.",
}) {}

/** An upload's ref names no file field, nor a label of one or an element holding one. */
export class NotFileField extends CodedError<NotFileField>()("WEB_NOT_FILE_FIELD", {
  message: "That element isn't a file field.",
  agentGuidance:
    "Name the file field, its label or the button beside it, by its ref from a snapshot.",
}) {}

/** The file field the person's card named changed before the file went. */
export class FieldChanged extends CodedError<FieldChanged>()("WEB_FIELD_CHANGED", {
  message: "The file field changed after the person was asked, so no file was given.",
  agentGuidance: "Take a snapshot and upload again: the person is asked again.",
}) {}

/** An upload names no file Browser can give: none there, or not a plain file. */
export class NoFile extends CodedError<NoFile>()("WEB_NO_FILE", {
  fields: { path: Schema.String },
  message: ({ path }) => `There's no file at ${path}.`,
  agentGuidance: "Name a file by its absolute path; a folder can't be uploaded.",
}) {}

/** The file the person's card named changed, moved or went before it was given. */
export class FileChanged extends CodedError<FileChanged>()("WEB_FILE_CHANGED", {
  fields: { path: Schema.String },
  message: ({ path }) =>
    `${path} changed after the person was asked, so it wasn't given to the page.`,
  agentGuidance: "Upload it again once it is as you mean it: the person is asked again.",
}) {}

/** The agent's script threw, or its promise was rejected: the page's words. */
export class ScriptFailed extends CodedError<ScriptFailed>()("WEB_SCRIPT_FAILED", {
  fields: { thrown: Schema.String },
  message: ({ thrown }) => `The script threw: ${thrown}`,
}) {}

/** The agent's script ran past its time: Browser stopped waiting and ended
 * what ran then, not what the script had set going (a timer, a request). */
export class ScriptTimedOut extends CodedError<ScriptTimedOut>()("WEB_SCRIPT_TIMED_OUT", {
  fields: { seconds: Schema.Int },
  message: ({ seconds }) =>
    `The script didn't finish in ${seconds} seconds. What it already started on the page may still run.`,
  agentGuidance: "Wait for what it waits on with wait_for, and keep the script short.",
}) {}

/** The page moved the keyboard away as Browser typed or pressed a key. */
export class FocusMoved extends CodedError<FocusMoved>()("WEB_FOCUS_MOVED", {
  fields: { doing: Schema.Literals(["type", "press"]) },
  message: ({ doing }) =>
    doing === "type"
      ? "The page moved the keyboard to another element, so nothing was typed. Take a snapshot to see where the keyboard is, then type again."
      : "The page kept the keyboard elsewhere, so the key wasn't pressed. Click the element first, then press the key.",
}) {}

/** `takes`: the form of value the field takes, in words. */
export class BadValue extends CodedError<BadValue>()("WEB_BAD_VALUE", {
  fields: { takes: Schema.String },
  message: ({ takes }) => `The field didn't take that value: it takes ${takes}.`,
}) {}

export class CantTypeHere extends CodedError<CantTypeHere>()("WEB_CANT_TYPE_HERE", {
  message: "That element doesn't take typed text.",
  agentGuidance: "Click it, then press keys one at a time, or type into a text field.",
}) {}

export class NotSelect extends CodedError<NotSelect>()("WEB_NOT_SELECT", {
  message: "That element isn't a list to choose from.",
  agentGuidance: "Click it, then click the option, as a person would.",
}) {}

export class NoOption extends CodedError<NoOption>()("WEB_NO_OPTION", {
  message: "None of its options has those values or labels.",
  agentGuidance: "Take a snapshot to read its options.",
}) {}

/** What an agent gave doesn't make an action: `problem` says what is missing or wrong. */
export class BadInput extends CodedError<BadInput>()("INVALID_INPUT", {
  fields: { problem: Schema.String },
  message: ({ problem }) => problem,
}) {}

// ---- The person's own edits and dialogs ----

export class EditRefused extends CodedError<EditRefused>()("WEB_EDIT_REFUSED", {
  fields: { edit: Schema.String },
  message: ({ edit }) => `The page didn't let Browser ${edit} here.`,
  guidance: "Use the page's own keys for it.",
}) {}

export class EditMoved extends CodedError<EditMoved>()("WEB_EDIT_MOVED", {
  fields: { word: Schema.String },
  message: ({ word }) => `“${word}” isn't where it was any more: right-click it again.`,
}) {}

export class NoDialog extends CodedError<NoDialog>()("NO_DIALOG", {
  message: "No dialog waits in that tab.",
  agentGuidance: "Status says which tabs have one.",
}) {}

// ---- Pictures ----

/** Matter pictures a page only while its window is drawn on screen. */
export class MatterCovered extends CodedError<MatterCovered>()("MATTER_COVERED", {
  message: "Matter's window is covered or hidden, so no picture of the page can be taken.",
  agentGuidance: "Read the page without image, or ask the person to bring Matter forward.",
}) {}

export class TabHidden extends CodedError<TabHidden>()("WEB_TAB_HIDDEN", {
  fields: { windowOpen: Schema.Boolean },
  message: ({ windowOpen }) =>
    `${windowOpen ? "No Browser window holds its page now." : "No Browser window is open to hold its page."} No picture of it can be taken.`,
  agentGuidance: "Read it without image, or ask the person to show the tab.",
}) {}

export class DialogOpen extends CodedError<DialogOpen>()("WEB_DIALOG_OPEN", {
  fields: { kind: Schema.String, words: Schema.String },
  message: ({ kind, words }) =>
    `${/^[aeiou]/.test(kind) ? "An" : "A"} ${kind} dialog holds the page: "${words}". It draws no picture until the dialog is answered.`,
  agentGuidance: "Answer it with dialog, then take the picture.",
}) {}

/** Nothing on the page can float in picture in picture. */
export class NoVideo extends CodedError<NoVideo>()("NO_VIDEO", {
  message: "No video on this page can float in picture in picture.",
}) {}

// ---- Tabs, as agents name them ----

export class TabEmpty extends CodedError<TabEmpty>()("TAB_EMPTY", {
  message: "That tab is a new, empty one.",
  agentGuidance: "Navigate it to an address first.",
}) {}

export class TabNotYours extends CodedError<TabNotYours>()("TAB_NOT_YOURS", {
  message: "That tab isn't one you opened.",
  agentGuidance:
    "Close, record or run scripts only in tabs you opened; read the others with snapshot and logs.",
}) {}

export class PersonUsesTab extends CodedError<PersonUsesTab>()("TAB_IN_USE", {
  message: "The person is using that tab.",
  agentGuidance: "Leave it open; they close it when they're done.",
}) {}

export class RefUnknown extends CodedError<RefUnknown>()("REF_UNKNOWN", {
  fields: { ref: Schema.String },
  message: ({ ref }) => `${ref} isn't an element of this tab's page now.`,
  agentGuidance: "Take a snapshot of the tab and use a ref from it.",
}) {}

export class SnapshotGone extends CodedError<SnapshotGone>()("SNAPSHOT_GONE", {
  fields: { snapshot: Schema.String },
  message: ({ snapshot }) => `Browser no longer keeps snapshot ${snapshot} of that page.`,
  agentGuidance: "Take a snapshot without of.",
}) {}

export class NoCaller extends CodedError<NoCaller>()("NO_CALLER", {
  message: "Browser's tools are for agents.",
}) {}

// ---- The person's own: tabs, profiles, downloads, notes ----

export class NothingClosed extends CodedError<NothingClosed>()("NOTHING_CLOSED", {
  message: "No closed tab to bring back.",
}) {}

export class ProfileNameTaken extends CodedError<ProfileNameTaken>()("PROFILE_NAME_TAKEN", {
  fields: { profile: Schema.String },
  message: ({ profile }) => `There's already a profile named ${profile}.`,
}) {}

export class ProfileIsDefault extends CodedError<ProfileIsDefault>()("PROFILE_IS_DEFAULT", {
  message: "The Default profile can't be removed.",
  guidance: "Clear its browsing data instead.",
}) {}

export class DownloadGone extends CodedError<DownloadGone>()("DOWNLOAD_GONE", {
  message: "That download isn't waiting to be saved.",
}) {}

export class SavePathRefused extends CodedError<SavePathRefused>()("SAVE_PATH_REFUSED", {
  message: "That isn't a place on this computer to save to.",
  guidance: "Choose where to save it again.",
}) {}

/** Matter didn't record the page (it isn't on screen, or as many pages
 * record as it allows), in its own words. */
export class RecordRefused extends CodedError<RecordRefused>()("RECORD_REFUSED", {
  fields: { reason: Schema.String, description: Schema.String },
  message: ({ description }) => `The page couldn't be recorded: ${description}`,
  guidance: "Try again with Matter on screen, or once another recording ends.",
}) {}

/** The page has no recording going: none started, or its page ended it. */
export class NotRecording extends CodedError<NotRecording>()("NOT_RECORDING", {
  message: "This page isn't being recorded.",
}) {}

/** The tab's page already records, or its recording waits at its limit for
 * Save: a second Start would discard that video, so it is refused. */
export class AlreadyRecording extends CodedError<AlreadyRecording>()("ALREADY_RECORDING", {
  fields: { whose: Schema.Literals(["person", "agent"]), waiting: Schema.Boolean },
  message: ({ whose, waiting }) =>
    whose === "person"
      ? waiting
        ? "The person's recording of this page waits at its limit for them to save it."
        : "The person is already recording this page."
      : waiting
        ? "An agent's recording of this page waits at its limit to be saved."
        : "An agent is already recording this page.",
  guidance: ({ whose }) =>
    whose === "person"
      ? "Leave it to the person to stop or save it; record once it has ended."
      : "Stop or save that recording first.",
}) {}

/** The person started the recording of the agent's tab: theirs to stop. */
export class NotYourRecording extends CodedError<NotYourRecording>()("NOT_YOUR_RECORDING", {
  message: "The person started this recording, so only they stop it.",
  agentGuidance: "Leave it to them to stop.",
}) {}

/** Matter didn't open the page's inspector, in its own words. */
export class InspectRefused extends CodedError<InspectRefused>()("INSPECT_REFUSED", {
  fields: { reason: Schema.String, description: Schema.String },
  message: ({ description }) => `The inspector didn't open: ${description}`,
}) {}

/** A finished download couldn't be put where it goes (the folder is gone, the disk full). */
export class SaveFailed extends CodedError<SaveFailed>()("SAVE_FAILED", {
  fields: { cause: Schema.Defect() },
  message: "The file couldn't be saved there.",
  guidance: "Choose another place.",
  agentGuidance: "Nothing was kept; record again if you still need it.",
}) {}

export class TooManyNotes extends CodedError<TooManyNotes>()("TOO_MANY_NOTES", {
  fields: { most: Schema.Int },
  message: ({ most }) => `A tab holds ${most} notes at once.`,
  guidance: "Send these first.",
}) {}

/** The history database didn't take a read or a write (its disk is full, say). */
export class HistoryFailed extends CodedError<HistoryFailed>()("HISTORY_FAILED", {
  fields: { cause: Schema.Defect() },
  message: "Browser's history couldn't be read or kept.",
}) {}

/** The page a note was picked on moved on before the note was made. */
export class NotePageChanged extends CodedError<NotePageChanged>()("PAGE_CHANGED", {
  message: "The page changed while the note was made.",
  guidance: "Pick the spot again.",
}) {}

export class HistoryFormat extends CodedError<HistoryFormat>()("HISTORY_FORMAT", {
  message: "Browser's saved history is from another version and isn't converted.",
  guidance:
    "Remove Browser with “Also delete its data” selected, then install it again to start with empty data.",
}) {}

// ---- As a window reads a failure it keeps ----

export const problemSchema = Schema.Struct({
  code: Schema.optionalKey(Schema.String),
  message: Schema.String,
  guidance: Schema.optionalKey(Schema.String),
});
/** A failure Browser keeps on show (a tab whose page wasn't made, a profile
 * that wasn't cleared), as its window draws it. */
export type Problem = typeof problemSchema.Type;

/** A coded failure as a window shows it; one of Matter's web refusals by
 * Matter's own reason, which says more than `WEB_FAILED`. */
export const problemOf = (failure: CodedFailure): Problem => ({
  code: failure instanceof WebFailed ? failure.reason : failure.code,
  message: failure.message,
  ...(failure.guidance ? { guidance: failure.guidance } : {}),
});

/** How a failure reads in Browser's log: its code, never a native error's words. */
export const logged = (failure: unknown): string =>
  isCodedFailure(failure)
    ? failure instanceof WebFailed
      ? failure.reason
      : failure.code
    : "unexpected";
