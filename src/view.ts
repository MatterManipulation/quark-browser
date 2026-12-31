// What Browser's windows draw, and what agents' status reads of a tab: the
// one owner of the view's shape. Its types follow from its schema; who drives
// a page and what a page asks are the pages' own words (`pages/model.ts`),
// which the compiler holds this to wherever the view is made (`viewOf`).
import * as Schema from "effect/Schema";
import { noteSourceSchema } from "./annotations.js";
import { problemSchema } from "./failures.js";
import {
  choicesSchema,
  downloadSchema,
  EDIT_ACTIONS,
  ownerSchema,
  profileSchema,
} from "./model.js";
import { SHORTCUTS } from "./shortcuts.js";
import { pageSizeSchema } from "./sizes.js";

const agentSchema = Schema.Struct({ id: Schema.String, name: Schema.String });

/** Who drives a tab's page, as Browser's pages say; free while it has none. */
const driverSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("free") }),
  Schema.Struct({
    kind: Schema.Literal("agent"),
    agent: agentSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("person"),
    from: Schema.optionalKey(agentSchema),
    by: Schema.optionalKey(
      Schema.Union([
        Schema.Struct({
          kind: Schema.Literal("page"),
          input: Schema.optionalKey(
            Schema.Literals([
              "mouseDown",
              "mouseWheel",
              "keyDown",
              "rawKeyDown",
              "char",
              "touchStart",
            ]),
          ),
          from: Schema.optionalKey(Schema.Union([Schema.Literal("page"), Schema.Literal("cover")])),
        }),
        Schema.Struct({ kind: Schema.Literal("button") }),
        Schema.Struct({ kind: Schema.Literal("press"), what: Schema.String }),
      ]),
    ),
  }),
]);

/** One line of what an agent did in a tab. */
const logLineSchema = Schema.Struct({ at: Schema.Finite, text: Schema.String });
export type LogLine = typeof logLineSchema.Type;

/** A note as its pin and the tray show it. */
const noteSchema = Schema.Struct({
  id: Schema.String,
  n: Schema.Finite,
  comment: Schema.String,
  /** The area it is of, in the page's CSS pixels. */
  area: Schema.Struct({
    x: Schema.Finite,
    y: Schema.Finite,
    width: Schema.Finite,
    height: Schema.Finite,
  }),
  /** The tab's visit it was made on: on another, its pin isn't drawn. */
  visit: Schema.Finite,
  /** Whether it has a picture: Matter couldn't always take one. */
  image: Schema.Boolean,
  /** On a local development page, what its build said the area shows. */
  source: Schema.optionalKey(noteSourceSchema),
});
export type NoteView = typeof noteSchema.Type;

/** What a tab is, as every window and the agents' status read it. */
const tabSchema = Schema.Struct({
  id: Schema.String,
  /** Its profile's id, for the tab's whole life. */
  profile: Schema.String,
  url: Schema.String,
  title: Schema.String,
  /** The address of its page's icon, once read: http or https. */
  icon: Schema.optionalKey(Schema.String),
  owner: ownerSchema,
  driver: driverSchema,
  /** Matter's handle for its page, while it has one. */
  handle: Schema.optionalKey(Schema.String),
  /** Moves each time its page goes to another address: notes pin to one. */
  visit: Schema.Finite,
  state: Schema.Union([
    Schema.Struct({ state: Schema.Literal("loading") }),
    Schema.Struct({ state: Schema.Literal("ready") }),
    Schema.Struct({ state: Schema.Literal("asleep") }),
    Schema.Struct({ state: Schema.Literal("failed"), problem: problemSchema }),
  ]),
  /** It goes on loading, but nothing its content needs is still to come. */
  usable: Schema.optionalKey(Schema.Literal(true)),
  back: Schema.Boolean,
  forward: Schema.Boolean,
  /** Zoom as a factor, 1 at 100%. */
  zoom: Schema.Finite,
  /** The size its page is laid out at in place of the window's. */
  size: Schema.optionalKey(pageSizeSchema),
  /** A change of its page's size failed and the one before couldn't be put back. */
  sizeUnsure: Schema.optionalKey(Schema.Literal(true)),
  dialog: Schema.optionalKey(
    Schema.Struct({
      kind: Schema.Union([
        Schema.Literal("alert"),
        Schema.Literal("confirm"),
        Schema.Literal("prompt"),
        Schema.Literal("beforeunload"),
      ]),
      message: Schema.String,
      defaultText: Schema.optionalKey(Schema.String),
    }),
  ),
  /** A page's question that waits for the person to take over. */
  permission: Schema.optionalKey(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("permission"),
        permissions: Schema.Array(
          Schema.Literals([
            "camera",
            "microphone",
            "location",
            "clipboard-read",
            "clipboard-write",
            "pointer-lock",
          ]),
        ),
        site: Schema.String,
      }),
      Schema.Struct({ kind: Schema.Literal("external-app"), site: Schema.String }),
    ]),
  ),
  /** An agent's open waits on the person's answer to its card: its page isn't made yet. */
  asking: Schema.optionalKey(Schema.Literal(true)),
  /** A passkey request of the page's waits. */
  passkey: Schema.optionalKey(Schema.Literal(true)),
  /** The page is in full screen: the window shows only it. */
  fullscreen: Schema.optionalKey(Schema.Literal(true)),
  /** A load that failed, until another commits: its address and Chromium's error. */
  loadFailed: Schema.optionalKey(Schema.Struct({ url: Schema.String, error: Schema.String })),
  /** It plays sound. */
  /** Find in page's matches, while a find runs. */
  found: Schema.optionalKey(Schema.Struct({ matches: Schema.Finite, active: Schema.Finite })),
  /** What agents did here, newest last. */
  log: Schema.Array(logLineSchema),
  /** Where the agent last acted, in the page's view (`src/drawn.ts`). */
  pointer: Schema.optionalKey(
    Schema.Struct({ x: Schema.Finite, y: Schema.Finite, at: Schema.Finite }),
  ),
  /** Its page's own scale, as Browser last read it (`src/drawn.ts`). */
  pageScale: Schema.optionalKey(Schema.Finite),
  /** The person's notes pinned here, waiting to be sent. */
  notes: Schema.Array(noteSchema),
  /** Its inspector is open. */
  inspector: Schema.optionalKey(Schema.Literal(true)),
  /** A recording of its page under way, since `startedAt`; or one at its
   * limit (`limit`), which Matter no longer records, its file waiting for Save. */
  recording: Schema.optionalKey(
    Schema.Union([
      Schema.Struct({ startedAt: Schema.Finite }),
      Schema.Struct({ limit: Schema.Literal(true) }),
    ]),
  ),
  /** Its recording ended by itself, with nothing kept: its page went, or it failed. */
  recordingEnded: Schema.optionalKey(Schema.Literals(["page-ended", "failed", "quit"])),
  /** An agent's call is under way here, or one ended lately, whoever drives
   * the tab: its page keeps a place out of sight, to go on drawing. */
  worked: Schema.optionalKey(Schema.Literal(true)),
  /** A phone's page shows this tab: its page keeps a place out of sight too. */
  watched: Schema.optionalKey(Schema.Literal(true)),
  /** The agent that drives it at work: acting now (a call under way, or
   * just ended), or working (it acted lately). */
  agentAt: Schema.optionalKey(Schema.Union([Schema.Literal("acting"), Schema.Literal("working")])),
});
export type TabView = typeof tabSchema.Type;

/** A profile as the window shows it. */
const profileViewSchema = Schema.Struct({
  ...profileSchema.fields,
  /** Clear browsing data: running, when no tab opens here until it ends, or
   * failed, said until it is tried again. */
  clear: Schema.optionalKey(
    Schema.Union([
      Schema.Struct({ state: Schema.Literal("running") }),
      Schema.Struct({ state: Schema.Literal("failed"), problem: problemSchema }),
    ]),
  ),
});
export type ProfileView = typeof profileViewSchema.Type;

/** The person's right-click in a page: where, in the page's own box (none
 * for a menu the keyboard opened), and only what was clicked. */
const pageMenuSchema = Schema.Struct({
  at: Schema.optionalKey(Schema.Struct({ x: Schema.Finite, y: Schema.Finite })),
  link: Schema.optionalKey(Schema.Struct({ url: Schema.String, text: Schema.String })),
  media: Schema.optionalKey(
    Schema.Struct({
      kind: Schema.Union([
        Schema.Literal("image"),
        Schema.Literal("video"),
        Schema.Literal("audio"),
      ]),
      url: Schema.String,
    }),
  ),
  selection: Schema.optionalKey(Schema.String),
  editable: Schema.optionalKey(
    Schema.Struct({
      misspelled: Schema.optionalKey(Schema.String),
      suggestions: Schema.Array(Schema.String),
      can: Schema.Array(Schema.Literals(EDIT_ACTIONS)),
    }),
  ),
});
export type PageMenu = typeof pageMenuSchema.Type;

/** Everything Browser's windows draw, replicated to each. */
export const viewSchema = Schema.Struct({
  ready: Schema.Boolean,
  /** This run of Browser's backend: new after a restart, when its windows say
   * again what they draw. */
  started: Schema.String,
  profiles: Schema.Array(profileViewSchema),
  tabs: Schema.Array(tabSchema),
  downloads: Schema.Array(downloadSchema),
  /** The person's choices on Browser's own settings page. */
  choices: choicesSchema,
  /** Moves when the person's answers to sites change, for Sites to read again. */
  grants: Schema.Finite,
  /** How many of Browser's open windows draw pages, as each says: the mini player
   * leaves a page only once one is there to take it. */
  windows: Schema.Finite,
  /** The quarks' agents that used Browser, in the order Browser heard them:
   * where notes can go, beside Matter's own agent. */
  agents: Schema.Array(agentSchema),
  /** A tab the person's page opened in front, for the window showing that
   * page to go to; `n` tells them apart. */
  opened: Schema.optionalKey(
    Schema.Struct({ tab: Schema.String, to: Schema.String, n: Schema.Finite }),
  ),
  /** One of Browser's shortcuts, pressed in a tab's page, for the window
   * showing that tab to act on; `n` tells presses apart. */
  pressed: Schema.optionalKey(
    Schema.Struct({ tab: Schema.String, shortcut: Schema.Literals(SHORTCUTS), n: Schema.Finite }),
  ),
  /** The person's right-click in a tab's page, for the window showing that
   * tab to draw Browser's menu; `n` tells right-clicks apart. */
  menu: Schema.optionalKey(
    Schema.Struct({ ...pageMenuSchema.fields, tab: Schema.String, n: Schema.Finite }),
  ),
});
export type BrowserView = typeof viewSchema.Type;

/** Where a tab's notes can go: a conversation, by its agent's id; none for
 * Matter's own agent, which is always there to take them. */
export interface NoteDestination {
  to?: string;
  title: string;
}

/** Where a tab's notes can go, first choice first: the agent that worked in
 * the tab (driving it, taken over from, or its owner), then Matter's agent,
 * then every other agent that used Browser. */
export function noteDestinations(
  tab: Pick<TabView, "driver" | "owner">,
  agents: BrowserView["agents"],
): NoteDestination[] {
  const { driver, owner } = tab;
  const worked =
    (driver.kind === "agent"
      ? driver.agent.id
      : driver.kind === "person"
        ? driver.from?.id
        : undefined) ?? (owner.kind === "agent" ? owner.agent.id : undefined);
  const first = agents.find((agent) => agent.id === worked);
  const to = (agent: BrowserView["agents"][number]): NoteDestination => ({
    to: agent.id,
    title: agent.name,
  });
  return [
    ...(first ? [to(first)] : []),
    { title: "Matter's agent" },
    ...agents.filter((agent) => agent !== first).map(to),
  ];
}
