// How the window says things: pure, so its tests read the words as the
// person does.
import { siteName, siteOf, tabSite, titleOf } from "../src/addresses.js";
import { pageFileName } from "../src/files.js";
import { type Download, type Profile, sentence, usesOf } from "../src/model.js";
import type { TabView } from "../src/view.js";

/** What an error page says: a failed load by Chromium's error, in words,
 * or a crashed page; Chromium's own code stays in what agents and logs read.
 * `offline` pages try again once the network is back. */
export function errorPage(failure: { url: string; error: string } | { crashed: true }): {
  title: string;
  detail?: string;
  offline: boolean;
} {
  if ("crashed" in failure)
    return {
      title: "This page crashed",
      offline: false,
    };
  const code = failure.error.replace(/^net::/, "");
  const host = tabSite(failure.url) || failure.url;
  const said = (title: string, detail?: string, offline = false) => ({ title, detail, offline });
  if (code === "ERR_INTERNET_DISCONNECTED" || code === "ERR_NETWORK_CHANGED")
    return said(
      "You're offline",
      "Check your connection. Browser tries again once it's back.",
      true,
    );
  if (code === "ERR_NAME_NOT_RESOLVED") return said(`${host} could not be found`);
  if (code === "ERR_CONNECTION_REFUSED")
    return said("This site can't be reached", `${host} refused to connect.`);
  if (code === "ERR_CONNECTION_TIMED_OUT" || code === "ERR_TIMED_OUT")
    return said("This site can't be reached", `${host} took too long to answer.`);
  if (
    code === "ERR_CONNECTION_RESET" ||
    code === "ERR_CONNECTION_CLOSED" ||
    code === "ERR_EMPTY_RESPONSE"
  )
    return said("This site can't be reached", `The connection to ${host} was cut.`);
  if (code.startsWith("ERR_CERT_") || code.startsWith("ERR_SSL_"))
    return said(
      "This connection isn't private",
      `${host} couldn't prove it's ${host}, so Browser didn't open it.`,
    );
  return said(`${host} could not be opened`);
}

/** The window's name for its tab in front: its site and page, as the
 * title bar shows them. */
export function windowName(tab: TabView): string {
  const site = tabSite(tab.url);
  const page = titleOf(tab.title, tab.url);
  return site && page !== site ? `${site} · ${page}` : page;
}

/** A profile's colour among Matter's six category hues: Default has none. */
export function profileTone(
  profiles: readonly Profile[],
  id: string,
): { kind: "default" } | { kind: "named"; hue: number } {
  const at = profiles.findIndex((profile) => profile.id === id);
  const profile = profiles[at];
  if (!profile || profile.default) return { kind: "default" };
  return { kind: "named", hue: ((at - 1 + 6) % 6) + 1 };
}

const UNITS = ["bytes", "KB", "MB", "GB", "TB"];
/** A size as people read one: "820 KB", "1.4 GB". */
export function bytes(count: number): string {
  let value = count;
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  return unit === 0
    ? `${count} ${count === 1 ? "byte" : "bytes"}`
    : `${value < 10 ? value.toFixed(1) : Math.round(value)} ${UNITS[unit]}`;
}

/** What a download's row says under its name. */
/** A download's name as its row says it: the file it landed as, once it has. */
export function downloadName(download: Download): string {
  if (download.state !== "done" || !download.path) return download.name;
  return download.path.split(/[\\/]/).at(-1) || download.name;
}

export function downloadLine(download: Download): string {
  switch (download.state) {
    case "held":
      return "Waiting for your answer";
    case "going":
      return download.total
        ? `${bytes(download.received)} of ${bytes(download.total)}`
        : bytes(download.received);
    case "choose":
      return "Choose where to save it";
    case "done":
      return download.total ? bytes(download.total) : bytes(download.received);
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    case "unknown":
      return "Browser closed before it ended";
  }
}

/** The working banner follows call activity, with its two-second tail.
 * A takeover keeps Resume visible for as long as the agent waits. */
export function drivingLine(
  tab: Pick<TabView, "driver" | "agentAt">,
  /** The computer its tab is on, where what is drawn is the person's own view of it. */
  apart?: string,
): { text: string; tone: "agent" | "waiting" } | undefined {
  const driver = tab.driver;
  if (driver.kind === "agent" && tab.agentAt === "acting")
    return {
      text: `${sentence(driver.agent.name)} is working ${apart ? `in its own tab on ${apart}` : "here"}`,
      tone: "agent",
    };
  if (driver.kind === "person" && driver.from)
    return { text: `You took over from ${driver.from.name}`, tone: "waiting" };
  return undefined;
}

/** A page's question that waits for the person to take over from an agent. */
export const asksFor = (waiting: NonNullable<TabView["permission"]>): string =>
  `${siteName(waiting.site)} wants to ${
    waiting.kind === "external-app" ? "open another app" : `use ${usesOf(waiting.permissions)}`
  }`;

/** What a tab waits on the person for, on its computer, said beside their own
 * view of its page. A dialog on a tab an agent drives is the agent's to answer. */
export function waitsThere(
  tab: Pick<TabView, "url" | "driver" | "permission" | "dialog" | "passkey">,
  view: { readonly on: string; readonly agents: boolean },
): string | undefined {
  const where = `in the ${view.agents ? "agent's " : ""}tab on ${view.on}`;
  const site = siteOf(tab.url);
  const who = site ? siteName(site) : "Its page";
  if (tab.permission) return `${asksFor(tab.permission)} ${where}. Take over to answer.`;
  if (tab.dialog && tab.driver.kind !== "agent") return `${who} has a message open ${where}.`;
  if (tab.passkey) return `${who} asks for a passkey ${where}.`;
  return undefined;
}

/** Agents at work in tabs other than the one in front, as the line over the
 * stage says it, and the tab its Go to tab goes to: the one acted in last. It
 * shows while one of them acted lately, and counts every tab they drive
 * there, as many as the tab list marks theirs. */
export function agentsElsewhere(
  tabs: readonly TabView[],
  front: string | undefined,
): { text: string; who: string; last?: string; tab: string } | undefined {
  const away = tabs.filter((tab) => tab.id !== front && tab.driver.kind === "agent");
  const latest = away
    .filter((tab) => tab.agentAt !== undefined)
    .reduce<TabView | undefined>(
      (best, tab) => (!best || (tab.log.at(-1)?.at ?? 0) > (best.log.at(-1)?.at ?? 0) ? tab : best),
      undefined,
    );
  if (latest?.driver.kind !== "agent") return undefined;
  const names = [
    ...new Set(away.flatMap((tab) => (tab.driver.kind === "agent" ? [tab.driver.agent.name] : []))),
  ];
  const who = names.length === 1 ? sentence(names[0] as string) : "Agents";
  const where = away.length === 1 ? titleOf(latest.title, latest.url) : `${away.length} tabs`;
  const last = latest.log.at(-1)?.text;
  return {
    text: `${who} ${names.length === 1 ? "is" : "are"} working in ${where}`,
    who,
    ...(last && away.length === 1 ? { last } : {}),
    tab: latest.id,
  };
}

/** The window's name, with who is at work in it: "… · Claude working". */
export function workingName(name: string, tabs: readonly TabView[]): string {
  const names = [
    ...new Set(
      tabs.flatMap((tab) =>
        tab.driver.kind === "agent" && tab.agentAt !== undefined ? [tab.driver.agent.name] : [],
      ),
    ),
  ];
  if (!names.length) return name;
  return `${name} · ${names.length === 1 ? sentence(names[0] as string) : "Agents"} working`;
}

/** Find's count: "3 of 12", or "No matches". */
export const foundLine = (found: { matches: number; active: number } | undefined) =>
  !found ? "" : found.matches === 0 ? "No matches" : `${found.active} of ${found.matches}`;

/** The zoom a step in or out lands on, from the steps browsers offer. */
export function zoomStep(steps: readonly number[], now: number, direction: 1 | -1): number {
  if (direction > 0) return steps.find((step) => step > now + 0.001) ?? now;
  return [...steps].reverse().find((step) => step < now - 0.001) ?? now;
}

/** Notes' pins on the page: only those made on the page as it is now. */
export const pinsOf = (tab: TabView) => tab.notes.filter((note) => note.visit === tab.visit);

type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };

/** How far a press spans, each way, before it picks the box it drew. */
const DRAG_PX = 6;
/** What a click picks: an area this size around where it was. */
const CLICK_AREA = { width: 240, height: 160 };

const inside = (value: number, most: number) => Math.min(Math.max(value, 0), Math.max(most, 0));

/** The box a drag from `from` to `to` spans inside the page's view (`view`,
 * its size), when it spans one: more than DRAG_PX each way. */
export function draggedBox(
  from: Point,
  to: Point,
  view: { width: number; height: number },
): Box | undefined {
  const xs = [inside(from.x, view.width), inside(to.x, view.width)];
  const ys = [inside(from.y, view.height), inside(to.y, view.height)];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const box = { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  return box.width > DRAG_PX && box.height > DRAG_PX ? box : undefined;
}

/** The area of the page's view a press from `from` to `to` picks: the box it
 * dragged, or CLICK_AREA around where it ended (a click, or a drag along a
 * line or out past the view's edge), kept inside the view. */
export function pickedArea(from: Point, to: Point, view: { width: number; height: number }): Box {
  const dragged = draggedBox(from, to, view);
  if (dragged) return dragged;
  const width = Math.min(CLICK_AREA.width, view.width);
  const height = Math.min(CLICK_AREA.height, view.height);
  return {
    x: inside(to.x - width / 2, view.width - width),
    y: inside(to.y - height / 2, view.height - height),
    width,
    height,
  };
}

/** What a local development page's build said a note shows, as the tray
 * says it: "Cart · src/Cart.tsx:12", the file by its last two parts. */
export function sourceWords(source: { component?: string; file?: string; line?: number }): string {
  const file = source.file?.split(/[\\/]/).filter(Boolean).slice(-2).join("/");
  const at = file ? `${file}${source.line ? `:${source.line}` : ""}` : undefined;
  return [source.component, at].filter(Boolean).join(" · ");
}

/** The name a picture of a page is first offered under (`pageFileName`). */
export function pictureName(tab: { url: string }, at: Date): string {
  return pageFileName(tab.url, at, "png");
}
