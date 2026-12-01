// Browser's records and what its window and agents read of them: profiles,
// tabs, settings and downloads. Each schema is the one owner of its shape;
// stored files read through them. Who drives a page, and the person's
// answers to sites, are Browser's own (`pages/`, `grants.ts`).
import type { CallAgent } from "@matter/sdk";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import { profileIdSchema, tabIdSchema } from "./ids.js";
import { PAGE_LIMITS, type WebAgent } from "./pages/model.js";

export { profileIdSchema, tabIdSchema };

/** A web address Browser keeps or shows: bounded, as Matter bounds them. */
export const urlSchema = Schema.String.check(Schema.isMinCodePoints(1)).check(
  Schema.isMaxCodePoints(PAGE_LIMITS.urlChars),
);
/** A page's title as Browser keeps it, cut to fit. */
export const TITLE_MAX = 300;

/** The longest a profile's name is. */
export const PROFILE_NAME_MAX = 40;

/** A profile the person keeps: Default, or one they named. */
export const profileSchema = Schema.Struct({
  id: Schema.mutableKey(profileIdSchema),
  name: Schema.mutableKey(
    Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((s) => s.trim()),
        encode: SchemaGetter.transform((s) => s),
      }),
    )
      .check(Schema.isMinCodePoints(1))
      .check(Schema.isMaxCodePoints(PROFILE_NAME_MAX)),
  ),
  default: Schema.mutableKey(Schema.optionalKey(Schema.Literal(true))),
});
export type Profile = typeof profileSchema.Type;

/** A name at a sentence's start: Matter names an agent outside it "an agent
 * outside Matter". */
export const sentence = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/** What the person reads for an agent, exactly as Matter stamped it. */
export function agentName(agent: CallAgent): string {
  return agent.kind === "outside" ? (agent.name ?? "an agent outside Matter") : agent.name;
}

/** Stable ownership ID for an agent's tabs: for a linked helper whose run ID
 * rotates across close and reopen, this keeps its conversation's identity so
 * reopened runs still own the tabs they opened. */
export function agentOwnerId(agent: CallAgent): string {
  return agent.kind === "outside" ? (agent.conversation ?? agent.id) : agent.id;
}

/** Whether `owner` belongs to `agent`: matches its stable conversation ID, or
 * its exact current-life ID (for tabs saved by an older Browser before upgrade). */
export function ownsTab(owner: Owner, agent: CallAgent): boolean {
  return (
    owner.kind === "agent" &&
    (owner.agent.id === agentOwnerId(agent) || owner.agent.id === agent.id)
  );
}

const webAgentSchema = Schema.Struct({
  id: Schema.mutableKey(
    Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(1_100)),
  ),
  name: Schema.mutableKey(Schema.String.check(Schema.isMaxCodePoints(256))),
});

/** Who opened a tab: the person, or an agent as Matter knows it. */
export type Owner = { kind: "person" } | { kind: "agent"; agent: WebAgent };
export const ownerSchema = Schema.Union([
  Schema.Struct({ kind: Schema.mutableKey(Schema.Literal("person")) }),
  Schema.Struct({
    kind: Schema.mutableKey(Schema.Literal("agent")),
    agent: Schema.mutableKey(webAgentSchema),
  }),
]);

/** A tab as kept across restarts. */
export const savedTabSchema = Schema.Struct({
  id: Schema.mutableKey(tabIdSchema),
  profile: Schema.mutableKey(profileIdSchema),
  url: Schema.mutableKey(urlSchema),
  title: Schema.mutableKey(Schema.String.check(Schema.isMaxCodePoints(TITLE_MAX))),
  owner: Schema.mutableKey(ownerSchema),
  /** Its page was recording when this was written: after a restart its tab
   * says the recording ended when Matter quit, with nothing kept. */
  recording: Schema.mutableKey(Schema.optionalKey(Schema.Literal(true))),
});
export type SavedTab = typeof savedTabSchema.Type;

/** Zoom steps, as browsers offer them. */
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;

export const SEARCH_ENGINES = {
  google: { title: "Google", url: "https://www.google.com/search?q=%s" },
  duckduckgo: { title: "DuckDuckGo", url: "https://duckduckgo.com/?q=%s" },
  bing: { title: "Bing", url: "https://www.bing.com/search?q=%s" },
  kagi: { title: "Kagi", url: "https://kagi.com/search?q=%s" },
  ecosia: { title: "Ecosia", url: "https://www.ecosia.org/search?q=%s" },
} as const;
export type SearchEngine = keyof typeof SEARCH_ENGINES;

/** `choices.json`: what the person sets in Browser's own settings page, as
 * its choices are known only as Browser runs (their profiles, a folder they
 * pick). Every other setting is one of Matter's rows (`settings` in
 * `service.ts`). */
export const choicesSchema = Schema.Struct({
  downloadsFolder: Schema.mutableKey(
    Schema.optionalKey(
      Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(4_096)),
    ),
  ),
  newTabProfile: Schema.mutableKey(Schema.optionalKey(profileIdSchema)),
});
export type Choices = typeof choicesSchema.Type;

/** What an answer about a site is about: agents acting on it, or what its pages use. */
export const GRANT_KINDS = [
  "agents",
  "camera",
  "microphone",
  "location",
  "clipboard-read",
  "clipboard-write",
  "pointer-lock",
] as const;
export type GrantKind = (typeof GRANT_KINDS)[number];

/** A site as answers name it: exactly `scheme://host:port`. */
export const grantSiteSchema = Schema.String.check(
  Schema.isPattern(/^https?:\/\/[^/\s]{1,300}:[0-9]{1,5}$/),
);

const answersSchema = Schema.Struct(
  Object.fromEntries(
    GRANT_KINDS.map((kind) => [kind, Schema.optionalKey(Schema.mutableKey(Schema.Boolean))]),
  ) as { [K in GrantKind]: Schema.optionalKey<Schema.mutableKey<Schema.Boolean>> },
);
export const grantsFileSchema = Schema.Struct({
  profiles: Schema.mutableKey(
    Schema.Record(
      Schema.String.check(Schema.isUUID()),
      Schema.Record(grantSiteSchema, answersSchema),
    ),
  ),
});
export type GrantsFile = typeof grantsFileSchema.Type;

/** One of the person's answers, as Sites lists it. */
export interface Grant {
  profile: string;
  site: string;
  kind: GrantKind;
  allowed: boolean;
}

/** What a page asks to use, as a sentence reads it: "your camera and your microphone". */
export function usesOf(kinds: readonly Exclude<GrantKind, "agents">[]): string {
  const said = kinds.map((kind) => USES[kind]);
  return said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : (said[0] ?? "");
}

const USES: Record<Exclude<GrantKind, "agents">, string> = {
  camera: "your camera",
  microphone: "your microphone",
  location: "your location",
  "clipboard-read": "seeing what you copy",
  "clipboard-write": "copying to your clipboard",
  "pointer-lock": "locking your pointer",
};

/** Each permission a site can be given, by its plain name in Sites. */
export const GRANT_TITLES: Record<GrantKind, string> = {
  agents: "Agents can work here",
  camera: "Camera",
  microphone: "Microphone",
  location: "Location",
  "clipboard-read": "Paste from clipboard",
  "clipboard-write": "Copy to clipboard",
  "pointer-lock": "Lock the pointer",
};

/** What the person can answer a site in Sites: allow it, block it, or
 * forget the answer so the site is asked again. */
export const SITE_ANSWERS = {
  allowed: "Allowed",
  refused: "Blocked",
  default: "Ask again",
} as const;
export type SiteAnswer = keyof typeof SITE_ANSWERS;

/** A file a page sent, as the downloads list keeps it. The person's go to
 * their Downloads folder; an agent's to Browser's staging, for it to read. */
export const downloadSchema = Schema.Struct({
  id: Schema.mutableKey(
    Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(64)),
  ),
  tab: Schema.mutableKey(Schema.optionalKey(tabIdSchema)),
  url: Schema.mutableKey(urlSchema),
  name: Schema.mutableKey(
    Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(255)),
  ),
  path: Schema.mutableKey(Schema.optionalKey(Schema.String.check(Schema.isMaxCodePoints(4_096)))),
  by: Schema.mutableKey(ownerSchema),
  state: Schema.mutableKey(
    Schema.Literals(["held", "going", "choose", "done", "failed", "cancelled", "unknown"]),
  ),
  received: Schema.mutableKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  total: Schema.mutableKey(Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)))),
  risky: Schema.mutableKey(Schema.Boolean),
  at: Schema.mutableKey(Schema.Int),
});
export type Download = typeof downloadSchema.Type;
export const DOWNLOADS_KEPT = 100;

/** Tabs open at once, across profiles. */
export const TABS_MAX = 100;

/** The page's own edits Browser's menu offers. No Paste: a page's script
 * may never paste, and ⌘V in the page does. */
export const EDIT_ACTIONS = ["undo", "redo", "cut", "copy", "selectAll"] as const;
export type EditAction = (typeof EDIT_ACTIONS)[number];

/** An edit from Browser's menu: one of the field's own, or a spelling
 * suggestion in place of the misspelled word right-clicked. */
export type PageEdit = EditAction | { word: string; replacing: string };

/** Tabs as the window's sidebar lists them: each profile's, in the person's
 * order of profiles, each in the tabs' own order; a profile with none is left out. */
export function byProfile<T extends { profile: string }>(
  tabs: readonly T[],
  profiles: readonly { id: string; name: string }[],
): { profile: string; name: string; tabs: T[] }[] {
  return profiles
    .map((profile) => ({
      profile: profile.id,
      name: profile.name,
      tabs: tabs.filter((tab) => tab.profile === profile.id),
    }))
    .filter((group) => group.tabs.length > 0);
}
