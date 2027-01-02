// What a page's own DevTools events have said, kept as one immutable value
// that each event folds into (`heard`): its dialog, console and network, the
// passkey and full-screen words Browser's guards send, and what Browser set
// up in the document it shows. Pure: the page's record holds it.
import {
  PAGE_LIMITS,
  type WebConsoleEntry,
  type WebNetworkEntry,
  type WebPageDialog,
} from "../pages/model.js";
import {
  FULLSCREEN_OFF,
  FULLSCREEN_ON,
  PASSKEY_ASKED,
  PASSKEY_ENDED,
  PROMPT_ASKED,
} from "./guards.js";

/** Documents whose status a page keeps, the latest. */
const STATUSES_KEPT = 20;
/** Requests going out kept at once: one that never ends (a stream, a long
 * poll) is forgotten once this many came after it, and its end says nothing. */
const REQUESTS_KEPT = 500;

/** The newest entries of many, each numbered in order, so a reader asks only
 * for what came after the last it read. */
export interface Log<T extends { seq: number }> {
  readonly entries: readonly T[];
  /** The last number given: what a reader asks after next time. */
  readonly cursor: number;
}
const emptyLog = { entries: [], cursor: 0 } as const;

const logged = <T extends { seq: number }>(
  log: Log<T>,
  entry: Omit<T, "seq">,
  kept: number,
): Log<T> => {
  const next = { ...entry, seq: log.cursor + 1 } as T;
  const entries =
    log.entries.length >= kept
      ? [...log.entries.slice(log.entries.length - kept + 1), next]
      : [...log.entries, next];
  return { entries, cursor: log.cursor + 1 };
};

/** The entries after `seq`. */
export const since = <T extends { seq: number }>(log: Log<T>, seq: number): readonly T[] =>
  log.entries.filter((entry) => entry.seq > seq);

export interface Mirror {
  readonly console: Log<WebConsoleEntry>;
  readonly network: Log<WebNetworkEntry>;
  /** Requests going out since `at`, until all of their answer is in (`answered`:
   * it has begun), and web sockets while open: what the network log says of them. */
  readonly requests: ReadonlyMap<
    string,
    { method: string; url: string; type: string; at: number; answered?: true }
  >;
  /** The server's status for each document the page loaded lately, by its address. */
  readonly statuses: ReadonlyMap<string, number>;
  /** The page's own dialog, while it waits for an answer. */
  readonly dialog?: WebPageDialog;
  /** A passkey request of the page's waits (PASSKEY_GUARD says so). */
  readonly passkey: boolean;
  /** The page is in full screen (FULLSCREEN says so). */
  readonly fullscreen: boolean;
  /** The prompt the page asked last, which got no answer. */
  readonly prompted?: { message: string; defaultText?: string };
  /** The window of its own the page opened last (a sign-in, say). */
  readonly opened?: { url: string };
  /** The main frame's DevTools id, once heard or read: its guest's, whatever document it shows. */
  readonly mainFrame?: string;
  /** The document shown said it loaded. */
  readonly loaded?: true;
  /** Browser's isolated world in the document shown, once made. */
  readonly world?: number;
  /** The icon Browser itself loads in the document shown, by the mark on its
   * address (`pages/icon.ts`): `settled` once no report that the page's policy
   * refused it is still to come. */
  readonly icon?: { readonly mark: string; readonly settled?: true };
  /** The accessibility domain is on for the document shown. */
  readonly accessibility: boolean;
  /** Browser's script painting a plain page white in new documents, by its id. */
  readonly white?: { id: string };
  /** Browser is about to have the document let go of what it logged (`letGo`):
   * which time, as the last document's may still be under way. */
  readonly lettingGo?: symbol;
  /** Browser's combined guard script is registered on this guest's new documents. */
  readonly guards?: true;
}

export const emptyMirror: Mirror = {
  console: emptyLog,
  network: emptyLog,
  requests: new Map(),
  statuses: new Map(),
  passkey: false,
  fullscreen: false,
  accessibility: false,
};

/** A new document forgets what was the last one's: its dialog, its world,
 * what it asked. Its logs, statuses, and per-guest DevTools state go on. */
export const newDocument = (mirror: Mirror): Mirror => ({
  console: mirror.console,
  network: mirror.network,
  requests: new Map(),
  statuses: mirror.statuses,
  passkey: false,
  fullscreen: false,
  accessibility: mirror.accessibility,
  ...(mirror.mainFrame ? { mainFrame: mirror.mainFrame } : {}),
  ...(mirror.white ? { white: mirror.white } : {}),
  ...(mirror.guards ? { guards: true as const } : {}),
});

/** A new guest keeps nothing Browser set up in the last: its white script,
 * guards, and Accessibility domain are gone too. */
export const newGuest = (mirror: Mirror): Mirror => {
  const { white: _white, guards: _guards, mainFrame: _mainFrame, ...rest } = newDocument(mirror);
  return { ...rest, accessibility: false };
};

const cut = (text: string) =>
  text.length > PAGE_LIMITS.entryChars ? `${text.slice(0, PAGE_LIMITS.entryChars)}…` : text;

/** A URL as logs show it: without its query or fragment, which can hold tokens. */
export function withoutQuery(url: string): string {
  try {
    const parsed = new URL(url);
    // An address with no origin of its own (data:, blob:) is its scheme and a start.
    if (parsed.origin === "null") return `${parsed.protocol}${parsed.pathname}`.slice(0, 80);
    return `${parsed.origin}${parsed.pathname}`.slice(0, 500);
  } catch {
    return url.slice(0, 500);
  }
}

/** What a page asks for that its content doesn't need, as DevTools types it. */
const NEEDLESS = /^(Image|Media|TextTrack|Font|Ping|Prefetch|CSPViolationReport|Manifest)$/;

/** Whether all the page still waits for is what its content doesn't need, and
 * some of that since `since` or before. */
export const needsNothing = ({ requests }: Mirror, since: number) => {
  const left = [...requests.values()];
  return left.every(({ type }) => NEEDLESS.test(type)) && left.some(({ at }) => at <= since);
};

type Params = Readonly<Record<string, unknown>>;

/** Whether a DevTools event names an object of the page's (one it logged, an
 * error nobody caught), which Chromium then holds until told to let go. */
export function holdsObjects(method: string, params: Params | undefined): boolean {
  const named =
    method === "Runtime.consoleAPICalled"
      ? params?.args
      : method === "Runtime.exceptionThrown"
        ? [(params?.exceptionDetails as { exception?: unknown } | undefined)?.exception]
        : undefined;
  return (
    Array.isArray(named) &&
    named.some((each: { objectId?: unknown } | undefined) => each?.objectId !== undefined)
  );
}

const DIALOG_KINDS = ["alert", "confirm", "prompt", "beforeunload"] as const;

/** What Browser's guards say through the console: Browser's own word, never a log. */
function guardSaid(mirror: Mirror, args: readonly { value?: unknown }[]): Mirror | undefined {
  const said = args[0]?.value;
  if (said === PASSKEY_ASKED || said === PASSKEY_ENDED)
    return { ...mirror, passkey: said === PASSKEY_ASKED };
  if (said === FULLSCREEN_ON || said === FULLSCREEN_OFF)
    return { ...mirror, fullscreen: said === FULLSCREEN_ON };
  if (said !== PROMPT_ASKED) return undefined;
  let asked: { message?: unknown; defaultText?: unknown } = {};
  try {
    const parsed: unknown = JSON.parse(String(args[1]?.value));
    if (typeof parsed === "object" && parsed !== null) asked = parsed;
  } catch {
    // Its words didn't parse: a prompt was asked all the same.
  }
  return {
    ...mirror,
    prompted: {
      message: cut(String(asked.message ?? "")),
      ...(asked.defaultText ? { defaultText: cut(String(asked.defaultText)) } : {}),
    },
  };
}

function consoleCalled(mirror: Mirror, p: Params, at: number): Mirror {
  const args = Array.isArray(p.args) ? (p.args as { value?: unknown; description?: string }[]) : [];
  const guard = guardSaid(mirror, args);
  if (guard) return guard;
  const type = String(p.type);
  const text = args
    .map((arg) =>
      typeof arg.value === "string" ? arg.value : (arg.description ?? String(arg.value ?? "")),
    )
    .join(" ");
  const frame = (p.stackTrace as { callFrames?: { url?: string; lineNumber?: number }[] })
    ?.callFrames?.[0];
  const level =
    type === "error" || type === "assert"
      ? "error"
      : type === "warning"
        ? "warning"
        : type === "debug"
          ? "debug"
          : "info";
  return {
    ...mirror,
    console: logged(
      mirror.console,
      {
        at,
        level,
        text: cut(text),
        ...(frame?.url
          ? { source: `${withoutQuery(frame.url)}:${(frame.lineNumber ?? 0) + 1}` }
          : {}),
      },
      PAGE_LIMITS.consoleEntries,
    ),
  };
}

function exceptionThrown(mirror: Mirror, p: Params, at: number): Mirror {
  const details = p.exceptionDetails as
    | { text?: string; exception?: { description?: string }; url?: string; lineNumber?: number }
    | undefined;
  return {
    ...mirror,
    console: logged(
      mirror.console,
      {
        at,
        level: "error",
        text: cut(details?.exception?.description ?? details?.text ?? "An error"),
        ...(details?.url
          ? { source: `${withoutQuery(details.url)}:${(details.lineNumber ?? 0) + 1}` }
          : {}),
      },
      PAGE_LIMITS.consoleEntries,
    ),
  };
}

/** The server's answer for a document, for what a navigation reached. */
function documentStatus(mirror: Mirror, p: Params): Mirror {
  const response = p.response as { url?: unknown; status?: unknown } | undefined;
  if (p.type !== "Document" || typeof response?.url !== "string") return mirror;
  if (typeof response.status !== "number") return mirror;
  const statuses = new Map(mirror.statuses);
  statuses.delete(response.url);
  statuses.set(response.url, response.status);
  while (statuses.size > STATUSES_KEPT) {
    const oldest = statuses.keys().next().value;
    if (oldest === undefined) break;
    statuses.delete(oldest);
  }
  return { ...mirror, statuses };
}

/** A request's end, as the network log keeps it. */
function requestEnded(
  mirror: Mirror,
  p: Params,
  at: number,
  how: { status: number } | { failed: string },
): Mirror {
  const id = typeof p.requestId === "string" ? p.requestId : undefined;
  const sent = id === undefined ? undefined : mirror.requests.get(id);
  if (id === undefined || !sent) return mirror;
  const requests = new Map(mirror.requests);
  if ("status" in how) requests.set(id, { ...sent, answered: true });
  else requests.delete(id);
  // Logged once: a body that broke off says nothing more.
  if (sent.answered) return { ...mirror, requests };
  return {
    ...mirror,
    requests,
    network: logged(mirror.network, { ...sent, at, ...how }, PAGE_LIMITS.networkEntries),
  };
}

/** `mirror` once all of a request's answer is in, or a web socket closed. */
function requestDone(mirror: Mirror, id: unknown): Mirror {
  const requests = new Map(mirror.requests);
  return typeof id === "string" && requests.delete(id) ? { ...mirror, requests } : mirror;
}

/** `mirror` once the page's own dialog opened. */
function dialogOpening(mirror: Mirror, p: Params): Mirror {
  const type = String(p.type);
  const kind = DIALOG_KINDS.find((each) => each === type) ?? "alert";
  return {
    ...mirror,
    dialog: {
      kind,
      message: cut(String(p.message ?? "")),
      ...(typeof p.defaultPrompt === "string" && p.defaultPrompt
        ? { defaultText: cut(p.defaultPrompt) }
        : {}),
    },
  };
}

/** `mirror` once the page sent a request, kept until it ends. */
function requestSent(mirror: Mirror, p: Params, at: number): Mirror {
  const request = p.request as
    | { method?: string; url?: string; urlFragment?: string; headers?: Record<string, string> }
    | undefined;
  if (typeof p.requestId !== "string" || !request?.url) return mirror;
  // Browser's own load of an icon, and the one report that the page's policy
  // refused it, which comes before it and none of the page's scripts or tags made.
  const { icon } = mirror;
  const reports =
    request.headers?.["Content-Type"] === "application/csp-report" &&
    (p.initiator as { type?: unknown } | undefined)?.type === "other";
  if (icon && (request.urlFragment === `#${icon.mark}` || (reports && !icon.settled)))
    return { ...mirror, icon: { mark: icon.mark, settled: true } };
  const requests = new Map(mirror.requests);
  requests.set(p.requestId, {
    method: String(request.method ?? "GET"),
    url: withoutQuery(request.url),
    type: String(p.type ?? "Other"),
    at,
  });
  while (requests.size > REQUESTS_KEPT) {
    const oldest = requests.keys().next().value;
    if (oldest === undefined) break;
    requests.delete(oldest);
  }
  return { ...mirror, requests };
}

/** `mirror` after a DevTools event of the page's own, heard at `at`: the
 * same value when the event says nothing new, so the page's record stays. */
export function heard(
  mirror: Mirror,
  method: string,
  params: Params | undefined,
  at: number,
): Mirror {
  const p = params ?? {};
  switch (method) {
    case "Page.javascriptDialogOpening":
      return dialogOpening(mirror, p);
    case "Page.javascriptDialogClosed": {
      if (!mirror.dialog) return mirror;
      const { dialog: _dialog, ...rest } = mirror;
      return rest;
    }
    case "Page.frameNavigated": {
      const frame = p.frame as { id?: unknown; parentId?: unknown } | undefined;
      return typeof frame?.id === "string" && !frame.parentId && frame.id !== mirror.mainFrame
        ? { ...mirror, mainFrame: frame.id }
        : mirror;
    }
    case "Page.loadEventFired":
      return { ...mirror, loaded: true };
    case "Page.windowOpen": {
      // A window with features of its own is a popup the page keeps (a
      // sign-in, say); a link's new tab comes to Browser as a tab of its own.
      const features = Array.isArray(p.windowFeatures) ? p.windowFeatures : [];
      return typeof p.url === "string" && features.length
        ? { ...mirror, opened: { url: p.url } }
        : mirror;
    }
    case "Runtime.executionContextsCleared": {
      if (mirror.world === undefined) return mirror;
      const { world: _world, ...rest } = mirror;
      return rest;
    }
    case "Runtime.consoleAPICalled":
      return consoleCalled(mirror, p, at);
    case "Runtime.exceptionThrown":
      return exceptionThrown(mirror, p, at);
    case "Network.requestWillBeSent":
      return requestSent(mirror, p, at);
    case "Network.webSocketCreated":
      return requestSent(mirror, { ...p, type: "WebSocket", request: p }, at);
    case "Network.loadingFinished":
    case "Network.webSocketClosed":
      return requestDone(mirror, p.requestId);
    case "Network.responseReceived": {
      const response = p.response as { status?: number } | undefined;
      return requestEnded(documentStatus(mirror, p), p, at, {
        status: Number(response?.status ?? 0),
      });
    }
    case "Network.loadingFailed":
      return requestEnded(mirror, p, at, { failed: cut(String(p.errorText ?? "failed")) });
    default:
      return mirror;
  }
}
