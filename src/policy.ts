// Browser's rules for who may do what on a page: when an agent must ask, who
// drives, whose a download is, and safe file names. Pure, so each is tested
// on its own; Browser's pages apply them.
import type { AgentAccess, WebInputKind } from "@matter/sdk";
import { exactSite, siteName } from "./addresses.js";
import { SiteDenied, SiteNeedsConsent } from "./failures.js";

/** How the person lets an agent work, as its mode says (Matter's): on its
 * own, deciding when to ask, or asking before each change. An agent Browser
 * never heard of asks each time. */
export type Access = AgentAccess;

/** How the person took a page over, for the agent to be told: their own
 * input in the page (Matter's word), Take over, or one of Browser's controls
 * they pressed, by what it does. Nothing else takes a page. */
export type TakeBy =
  /** The person's input in the page, or on its cover: Matter says which, and where. */
  | { kind: "page"; input?: WebInputKind; from?: "page" | "cover" }
  | { kind: "button" }
  | { kind: "press"; what: string };

/** Who drives a page. */
export type Driving<A extends { id: string }> =
  | { kind: "free" }
  | { kind: "agent"; agent: A }
  | { kind: "person"; from?: A; by?: TakeBy };

/** Who drives a page after a change the person makes in its window: a take
 * (by `TakeBy`) holds it from the agent until Resume gives it back. */
export function driverAfter<A extends { id: string }>(
  driver: Driving<A>,
  change: { take: TakeBy } | "resume",
): Driving<A> {
  if (typeof change === "object")
    return driver.kind === "agent"
      ? { kind: "person", from: driver.agent, by: change.take }
      : driver.kind === "person"
        ? driver
        : { kind: "person" };
  return driver.kind === "person" && driver.from
    ? { kind: "agent", agent: driver.from }
    : { kind: "free" };
}

/** Whether `agent` may act on a page `driver` drives, and how: it drives
 * already, it takes a free one, or it is refused because the person drives
 * or another agent does. */
export function agentMay<A extends { id: string }>(
  driver: Driving<A>,
  agent: string,
): "drives" | "takes" | "person-drives" | "another-drives" {
  if (driver.kind === "free") return "takes";
  if (driver.kind === "person") return "person-drives";
  return driver.agent.id === agent ? "drives" : "another-drives";
}

/**
 * When an agent must ask before it changes a page, by its mode and what the
 * person answered about the site (`answer`: always allowed, denied, or never
 * asked) or for this agent's task (`forTask`). A site the person denied is
 * never changed. One that works on its own acts on any other unasked, as the
 * person watches; one that decides when to ask acts where they allowed it,
 * always or for its task, and asks once anywhere else (Allow for this task,
 * Always allow, Block). One that asks before each change asks for every
 * change, once: where Matter already asked (`asked`), Browser adds no card.
 * An agent Browser never heard of asks for every change.
 */
/** Where a change comes from: an agent's tool call, or the page itself. */
export type ConsentEntry = "tool" | "page";
export type Consent = "go" | "ask-each" | "ask-site" | "denied";
export function consentFor(
  access: Access | undefined,
  site: { answer: boolean | undefined; forTask: boolean },
  /** Matter's own card stood before this change: a tool call, in Asks before
   * each change, of an agent Matter runs (including a linked helper stamped
   * with `matterAsks`).
   * Never a page's own act, nor an external MCP client. */
  asked: boolean,
): Consent {
  if (site.answer === false) return "denied";
  if (access === "own" || (access === "asks" && asked)) return "go";
  if (access === "decides") return site.answer === true || site.forTask ? "go" : "ask-site";
  return "ask-each";
}

/** Whose a download is, by whether input started it (Chromium's user
 * gesture) and whom the document that started it was held to: an agent's
 * when the agent acted on it, the person's when they did, and nobody's for
 * certain otherwise (the page started it alone, or Browser acted), which
 * Browser asks the person about. */
export type DownloadBy =
  | { kind: "person" }
  | { kind: "agent"; agent: string }
  | { kind: "unknown" };
export function downloadBy(
  gesture: boolean,
  by: { kind: "person" } | { kind: "quark" } | { kind: "agent"; agent: string },
): DownloadBy {
  if (!gesture || by.kind === "quark") return { kind: "unknown" };
  return by;
}

/** Names a download may not take on any system, as Windows reserves them. */
const RESERVED_NAMES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
/** A download's file name, made one safe name on every system: no folders,
 * control characters, characters Windows refuses, leading dots or trailing
 * dots and spaces, reserved names, or more than 120 characters (its
 * extension kept). */
export function safeFileName(name: string): string {
  const cleaned = Array.from(name.normalize("NFC"))
    .map((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code < 32 || code === 127 || '<>:"/\\|?*'.includes(character) ? "_" : character;
    })
    .join("")
    .replace(/^[.\s]+/, "")
    .replace(/[.\s]+$/, "");
  const named =
    cleaned && !RESERVED_NAMES.test(cleaned) ? cleaned : `download${cleaned ? `-${cleaned}` : ""}`;
  if (named.length <= 120) return named;
  const dot = named.lastIndexOf(".");
  const extension = dot > 0 && named.length - dot <= 16 ? named.slice(dot) : "";
  return `${named.slice(0, 120 - extension.length)}${extension}`;
}

/** `name`, or the first of `name (2)`, `name (3)`… that `taken` doesn't hold. */
export function freeName(
  name: string,
  taken: (candidate: string) => boolean,
  limit = 10_000,
): string {
  if (!taken(name)) return name;
  const dot = name.lastIndexOf(".");
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let count = 2; count < limit; count += 1) {
    const candidate = `${stem} (${count})${extension}`;
    if (!taken(candidate)) return candidate;
  }
  throw new Error(`No free name for ${name}`);
}

/** A navigation of the page's own that Matter stopped on its way to a site
 * the directives don't let it go: a redirect, or a window it opened, which
 * Matter tells alike. Browser follows neither: the agent opens that address
 * itself, which asks the person as its mode says. `tab` names the tab when the
 * agent doesn't know it yet (an open). */
export function stoppedAt(
  blocked: { url: string; denied: boolean },
  tab?: string,
): SiteDenied | SiteNeedsConsent {
  const exact = exactSite(blocked.url);
  const site = exact ? siteName(exact) : blocked.url;
  return blocked.denied
    ? new SiteDenied({ site, stopped: true, ...(tab ? { tab } : {}) })
    : new SiteNeedsConsent({ url: blocked.url, site, ...(tab ? { tab } : {}) });
}
