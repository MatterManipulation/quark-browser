// Browser's pages as the rest of Browser reaches them: what a page is, who
// acts on it, what an agent does there and reads of it.
import type { CallAgent, WebHandle, WebPermission, WebProfile } from "@matter/sdk";
import type { PageSize } from "../sizes.js";

/** Browser's own limits on what pages give and take. */
export const PAGE_LIMITS = {
  /** A URL Browser takes or shows. */
  urlChars: 8_192,
  /** Text one action types. */
  typeChars: 20_000,
  /** An outline at most, and at least when asked for less. */
  outlineChars: 1_000_000,
  outlineMinChars: 1_000,
  /** How long a wait waits at most. */
  waitMs: 30_000,
  /** Console and network entries kept per page. */
  consoleEntries: 200,
  networkEntries: 200,
  /** One entry's text at most. */
  entryChars: 2_000,
} as const;

/** Who acts on a page. The person acts only by a press of theirs in
 * Browser's window, which may take a page an agent drives; Browser's window
 * acting on its own (waking a tab, reading it, tidying up) never takes one:
 * it reads an agent's page, and its changes there are refused. */
export type Actor =
  | { kind: "person"; press: true }
  | { kind: "window" }
  | { kind: "quark" }
  | { kind: "agent"; agent: CallAgent; name: string };

export type AgentActor = Extract<Actor, { kind: "agent" }>;
/** The person, Browser's window or Browser for another quark: an actor nobody is asked about. */
export type OwnActor = Exclude<Actor, AgentActor>;

/** An agent as pages know it: `id` is Matter's absolute id of it, and
 * `name` how the person knows it, as a sentence reads it. */
export interface WebAgent {
  id: string;
  name: string;
}

/** Who drives a page: nobody, an agent, or the person, who took it from an
 * agent (`from`) that waits for Resume. */
export type WebDriver =
  | { kind: "free" }
  | { kind: "agent"; agent: WebAgent }
  | { kind: "person"; from?: WebAgent; by?: import("../policy.js").TakeBy };

/** A point in the page's viewport, in its CSS pixels. */
export interface Point {
  x: number;
  y: number;
}
/** A rectangle in the page's viewport, in its CSS pixels. */
export interface WebRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What an action aims at: an element, by its DOM node, or a point. */
export type Target = { node: number } | { at: Point };
export type Modifier = "Alt" | "Control" | "Meta" | "Shift";

/** What an agent does on a page. Anything aimed at an element is checked to
 * be that element, shown and on top, right before it is done. */
export type WebAction =
  | {
      kind: "click";
      target: Target;
      button?: "left" | "right" | "middle";
      count?: 1 | 2 | 3;
      modifiers?: Modifier[];
    }
  | { kind: "hover"; target: Target }
  | { kind: "type"; node: number; text: string; replace?: boolean; submit?: boolean }
  /** A key, to the element given, which takes the keyboard first, or to wherever it is. */
  | { kind: "press"; key: string; modifiers?: Modifier[]; node?: number }
  | { kind: "select"; node: number; values: string[] }
  | { kind: "scroll"; node?: number; dx?: number; dy: number }
  | { kind: "drag"; from: Target; to: Target };

export type WebNavigation =
  | { kind: "url"; url: string }
  | { kind: "back" }
  | { kind: "forward" }
  | { kind: "reload" }
  | { kind: "stop" };

/** A picture of a page that Matter took: a PNG, its size, and `scale`, its
 * pixels to one of the page's (the ones x and y take). */
export interface WebPicture {
  png: string;
  width: number;
  height: number;
  scale: number;
}

export interface WebSnapshotOptions {
  /** Only this element and what it holds. */
  scope?: number;
  /** Only elements an agent acts on, and headings. */
  interactive?: boolean;
  /** Only what is in the viewport now. */
  viewport?: boolean;
  /** Each actionable line's box. */
  boxes?: boolean;
  /** A PNG of the viewport. */
  screenshot?: boolean;
  /** Console and network entries after these cursors. */
  consoleSince?: number;
  networkSince?: number;
  /** An earlier read to go on in: while the page still shows its document
   * and no dialog waits, its lines are answered and the page isn't read again. */
  goOn?: WebRead & { readonly document: string };
}

/** What a read keeps of a page: its address, lines, and what it says of the rest. */
export type WebRead = Pick<WebSnapshot, "url" | "lines" | "leftOut" | "frames">;

export interface WebWait {
  text?: string;
  gone?: string;
  load?: true;
  timeoutMs?: number;
}

export type WebFind =
  | { kind: "find"; text: string; forward?: boolean; next?: boolean }
  | { kind: "stop"; keep?: boolean };

export interface WebDialogAnswer {
  accept: boolean;
  text?: string;
}

/** The person handing a page over: `take` drives it themselves, `resume`
 * gives it back to the agent it was taken from. */
export type WebControl = "take" | "resume";

/** A page's own dialog, waiting for an answer. */
export interface WebPageDialog {
  kind: "alert" | "confirm" | "prompt" | "beforeunload";
  message: string;
  defaultText?: string;
}

/** A page's request that waits for the person to take over from an agent
 * before it is put to them. */
export type WebPermissionWaiting =
  | { kind: "permission"; permissions: readonly WebPermission[]; site: string }
  | { kind: "external-app"; site: string };

/** A page as Browser's tabs read it, sent whole each time it changes. */
/** Matter's word for a crashed page it couldn't reach and let go: a reload
 * can't bring it back, only a page made again. */
export const UNREACHABLE = "unreachable";

export interface PageState {
  handle: WebHandle;
  profile: WebProfile;
  /** The document it shows, opaquely, as Matter names it. */
  document?: string;
  url: string;
  title: string;
  favicon?: string;
  loading: boolean;
  /** It still loads, but agents read and act on it as it is. */
  usable?: true;
  canGoBack: boolean;
  canGoForward: boolean;
  zoom: number;
  /** A place asks for it, seen or out of sight (Matter's word): with none its
   * page rests, running but drawing nothing, which can't be pictured. */
  shown: boolean;
  driver: WebDriver;
  failed?: { code: number; description: string; url: string };
  /** Where the page last tried to go by itself and Matter stopped it (the
   * directives Browser set), and whether the person denied agents that site,
   * until it next commits a document. */
  blocked?: { url: string; denied: boolean };
  /** A passkey request of the page's waits: Browser can offer another way. */
  passkey?: true;
  /** The page is in full screen, in Browser's window: Browser's own parts step aside. */
  fullscreen?: true;
  /** Why its page's process stopped, as Matter says, until it loads again. */
  crashed?: string;
  dialog?: WebPageDialog;
  permission?: WebPermissionWaiting;
  find?: { text: string; active: number; matches: number };
  audible: boolean;
  /** Where an agent last acted, for the window to show. */
  pointer?: { x: number; y: number; at: number };
  /** The page's own scale, as Browser last read it (`src/drawn.ts`). */
  pageScale?: number;
  /** The size it is laid out at in place of its window's. */
  size?: PageSize;
  /** A change of its size failed and the one before couldn't be put back. */
  sizeUnsure?: true;
  /** Its inspector is open (Matter's word). */
  inspector?: true;
  /** A recording of it under way, since `startedAt` (Matter's word). */
  recording?: { startedAt: number };
}

/** A download, from its start to its end, and whose it is. */
export interface WebDownload {
  id: string;
  handle: WebHandle;
  by: { kind: "person" } | { kind: "agent"; agent: WebAgent } | { kind: "unknown" };
  name: string;
  url: string;
  mime: string;
  received: number;
  total: number;
  state: "progressing" | "completed" | "cancelled" | "interrupted";
  /** Where Matter staged it, once completed. */
  staged?: string;
}

/** Whom a page's own navigations, popups and downloads are held to: the
 * actor that last acted on it, or on the document it came from. */
export type WebHolder = { kind: "person" } | { kind: "quark" } | { kind: "agent"; agent: WebAgent };

/** A page that asked for a new tab, as it was when it asked: the new tab is
 * made from this, never from its opener as it is by then. */
export interface WebOpening {
  readonly holder: WebHolder;
  /** The agent driving it then, when its document was held to that agent. */
  readonly drives?: WebAgent;
}

/** What a page asks of Browser's tabs. */
export type PageEvent =
  /** The page asked for a new tab: Browser makes it `from` what the page was then. */
  | { type: "open"; handle: WebHandle; url: string; background: boolean; from: WebOpening }
  | { type: "download"; download: WebDownload }
  /** One of Browser's shortcuts, pressed in the page. */
  | { type: "shortcut"; handle: WebHandle; shortcut: import("../shortcuts.js").Shortcut }
  /** The person's right-click in the page, for Browser's menu. */
  | { type: "context-menu"; handle: WebHandle; menu: import("../view.js").PageMenu }
  | { type: "closed"; handle: WebHandle; reason: "closed" | "profile-cleared" | "stopping" }
  /** A recording of the page ended by itself: at its limit (it waits for
   * Stop), its page went (its file is gone), or it failed. */
  | { type: "recording-ended"; handle: WebHandle; reason: "limit" | "page-ended" | "failed" };

export interface WebConsoleEntry {
  seq: number;
  at: number;
  level: "debug" | "info" | "warning" | "error";
  text: string;
  source?: string;
}
export interface WebNetworkEntry {
  seq: number;
  at: number;
  method: string;
  /** Without its query and fragment, which can hold tokens. */
  url: string;
  type: string;
  status?: number;
  failed?: string;
}

/** A read of a page, for an agent. While the page's own dialog waits, the
 * dialog is what there is: no lines. */
export interface WebSnapshot {
  url: string;
  title: string;
  /** The document it read. */
  document: string;
  lines: import("../outline.js").Line[];
  leftOut: { lines: number; offscreen: number };
  viewport: { width: number; height: number; scrollX: number; scrollY: number };
  frames: { site: string }[];
  dialog?: WebPageDialog;
  console?: WebConsoleEntry[];
  consoleCursor: number;
  network?: WebNetworkEntry[];
  networkCursor: number;
  screenshot?: WebPicture;
}

/** Where a navigation ended, for the document it reached: a page (its own
 * title, and the server's status when it failed), or a download, the page
 * staying where it was. */
export type WebNavigated =
  | { outcome: "page"; url: string; title: string; status?: number }
  | { outcome: "download"; name: string; url: string }
  /** Nothing came in the page's place: the page held it, or nothing answered. */
  | { outcome: "stayed"; url: string };

/** What an action did: where the page is after it. */
export interface WebActed {
  url: string;
  navigated: boolean;
  settled: boolean;
  /** A window of its own the page opened as it was acted on (a sign-in, say), which only the person can use. */
  window?: { url: string };
  /** A prompt the page asked as it was acted on, which got no answer. */
  prompted?: { message: string; defaultText?: string };
  /** A new tab the page opened as it was acted on. */
  opened?: { url: string };
  /** A form the browser held back from submitting: the first field it named, and why. */
  invalid?: { field: string; message: string };
  /** Errors the page logged as it was acted on: the first's words, and how many. */
  errors?: { first: string; count: number };
  target?: { role: string; name: string; box: WebRect };
  dialog?: WebPageDialog;
}
