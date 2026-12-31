// What Browser's windows read and ask: one service, the person's own, which
// no agent tool or other quark reaches.
import { defineCommands, defineService, defineSettings, Setting } from "@matter/sdk";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import { views } from "../ui/views.js";
import { COMMENT_MAX } from "./annotations.js";
import {
  AddressRefused,
  AgentDrives,
  AlreadyRecording,
  ClearFailed,
  DownloadGone,
  EditMoved,
  EditRefused,
  HistoryFailed,
  InspectRefused,
  NoDialog,
  NotePageChanged,
  NothingClosed,
  NotRecording,
  NotShown,
  NoVideo,
  PageChanged,
  ProfileClearing,
  ProfileIsDefault,
  ProfileNameTaken,
  ProfileNotFound,
  RecordRefused,
  SaveFailed,
  SavePathRefused,
  SurfaceGone,
  TabEmpty,
  TabNotFound,
  TooManyNotes,
  TooManyTabs,
} from "./failures.js";
import {
  choicesSchema,
  DOWNLOADS_KEPT,
  downloadSchema,
  EDIT_ACTIONS,
  GRANT_KINDS,
  grantsFileSchema,
  profileIdSchema,
  profileSchema,
  SEARCH_ENGINES,
  type SearchEngine,
  SITE_ANSWERS,
  type SiteAnswer,
  savedTabSchema,
  tabIdSchema,
  urlSchema,
} from "./model.js";
import { pageSizeSchema } from "./sizes.js";
import { viewSchema } from "./view.js";

/** What the address bar offers for what was typed. */
export type Suggestion =
  | { kind: "go"; url: string }
  | { kind: "search"; query: string; url: string }
  | { kind: "tab"; id: string; title: string; url: string }
  | { kind: "page"; title: string; url: string };

const tab = Schema.Struct({ id: Schema.mutableKey(tabIdSchema) });
/** A change to a tab's page, saying whether the person's own press in the
 * window made it: only such a press may take the page from an agent. */
const pressed = Schema.Struct({ ...tab.fields, press: Schema.mutableKey(Schema.Boolean) });
const point = Schema.Struct({
  x: Schema.mutableKey(Schema.Finite),
  y: Schema.mutableKey(Schema.Finite),
});
/** A note's area, in the page's CSS pixels: one, never a line or a point, which nothing pictures. */
const area = Schema.Struct({
  ...point.fields,
  width: Schema.mutableKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1))),
  height: Schema.mutableKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1))),
});
/** Where the page's view was in the page when an area was marked (`src/drawn.ts`). */
const markedAt = Schema.Struct({ pageX: Schema.Finite, pageY: Schema.Finite });
const noteId = Schema.String.check(Schema.isUUID());
/** What the person typed in an address bar, trimmed. */
const typedText = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((s) => s.trim()),
    encode: SchemaGetter.transform((s) => s),
  }),
)
  .check(Schema.isMinCodePoints(1))
  .check(Schema.isMaxCodePoints(8_192));
const name = profileSchema.fields.name;

/** What opening a tab can fail with. */
const OPENING = [
  AddressRefused,
  ClearFailed,
  ProfileClearing,
  ProfileNotFound,
  TabNotFound,
  TooManyTabs,
] as const;
/** What Browser's window reading a tab's page can fail with. */
const READING = [TabNotFound, NotShown, PageChanged, SurfaceGone] as const;
/** What the person changing a tab's page can fail with: an agent's page is
 * the agent's unless their own press took it. */
const CHANGING = [...READING, AgentDrives] as const;

export const browserService = defineService("tabs", {
  view: Schema.toType(viewSchema),
  /** Opens a tab: at what the person typed (an address or a search), else a new, empty one. */
  open: {
    errors: [...OPENING],
    input: Schema.Struct({
      text: Schema.mutableKey(Schema.optionalKey(typedText)),
      url: Schema.mutableKey(Schema.optionalKey(urlSchema)),
      profile: Schema.mutableKey(Schema.optionalKey(profileIdSchema)),
      opener: Schema.mutableKey(Schema.optionalKey(tabIdSchema)),
    }).fields,
    output: Schema.Struct({ id: Schema.String }),
  },
  close: { input: tab.fields },
  arrange: {
    input: Schema.Struct({
      order: Schema.mutableKey(
        Schema.mutable(Schema.Array(tabIdSchema)).check(Schema.isMaxLength(200)),
      ),
    }).fields,
  },
  /** Goes to an address the person picked: a suggestion, a link, a page of their history. */
  go: {
    errors: [...CHANGING, AddressRefused],
    input: Schema.Struct({ ...pressed.fields, url: Schema.mutableKey(urlSchema) }).fields,
  },
  /** Goes to what the person typed in a tab's address bar: an address, or a search. */
  goTyped: {
    errors: [...CHANGING, AddressRefused],
    input: Schema.Struct({ ...pressed.fields, text: Schema.mutableKey(typedText) }).fields,
  },
  history: {
    errors: [...CHANGING],
    input: Schema.Struct({
      ...pressed.fields,
      go: Schema.mutableKey(Schema.Literals(["back", "forward", "reload", "stop"])),
    }).fields,
  },
  /** The size the tab's page is laid out at, or its window's again (`null`). */
  resize: {
    errors: [...READING, TabEmpty],
    input: Schema.Struct({
      ...tab.fields,
      size: Schema.mutableKey(Schema.NullOr(pageSizeSchema)),
    }).fields,
  },
  /** How much smaller than its size the window showing the tab's page draws it. */
  fit: {
    errors: [...READING, TabEmpty],
    input: Schema.Struct({
      ...tab.fields,
      fit: Schema.mutableKey(
        Schema.Finite.check(Schema.isGreaterThan(0)).check(Schema.isLessThanOrEqualTo(1)),
      ),
    }).fields,
  },
  zoom: {
    errors: [...READING, TabEmpty],
    input: Schema.Struct({
      ...tab.fields,
      factor: Schema.mutableKey(
        Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0.25)).check(
          Schema.isLessThanOrEqualTo(5),
        ),
      ),
    }).fields,
  },
  find: {
    errors: [...READING],
    input: {
      id: tabIdSchema,
      text: Schema.String.check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(500)),
      forward: Schema.Boolean,
      /** The next match of the same text, rather than starting over. */
      next: Schema.Boolean,
    },
  },
  stopFind: { errors: [...READING], input: tab.fields },
  /** Makes a restored tab's page as the person brings it into view. */
  wake: { errors: [TabNotFound], input: tab.fields },
  /** The person takes the tab from an agent, or gives it back. */
  control: {
    errors: [TabNotFound, SurfaceGone],
    input: Schema.Struct({
      ...tab.fields,
      change: Schema.mutableKey(Schema.Literals(["take", "resume"])),
    }).fields,
  },
  /** The person answers a page's dialog. */
  answerDialog: {
    errors: [...CHANGING, NoDialog, TabEmpty],
    input: Schema.Struct({
      ...pressed.fields,
      accept: Schema.mutableKey(Schema.Boolean),
      text: Schema.mutableKey(
        Schema.optionalKey(Schema.String.check(Schema.isMaxCodePoints(5_000))),
      ),
    }).fields,
  },
  /** An edit from Browser's menu at the person's right-click. */
  edit: {
    errors: [...CHANGING, TabEmpty, EditMoved, EditRefused],
    input: Schema.Struct({
      ...pressed.fields,
      edit: Schema.mutableKey(
        Schema.Union([
          Schema.Literals(EDIT_ACTIONS),
          Schema.Struct({
            word: Schema.mutableKey(
              Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(300)),
            ),
            replacing: Schema.mutableKey(
              Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(300)),
            ),
          }),
        ]),
      ),
    }).fields,
  },
  exitFullscreen: { errors: [...CHANGING, TabEmpty], input: pressed.fields },
  theme: {
    input: Schema.Struct({
      backdrop: Schema.mutableKey(
        Schema.optionalKey(Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/))),
      ),
    }).fields,
  },
  /** A window of Browser's says it is open, or that it closed, and whether it
   * draws pages: one that shows History draws none. */
  present: {
    input: Schema.Struct({
      window: Schema.mutableKey(Schema.String.check(Schema.isPattern(/^w\d{1,6}$/))),
      open: Schema.mutableKey(Schema.Boolean),
      draws: Schema.mutableKey(Schema.Boolean),
    }).fields,
  },
  /** Ends the tab's waiting passkey request, so its site offers another way. */
  passkeyElsewhere: { errors: [...CHANGING, TabEmpty], input: pressed.fields },
  /** The tab closed last comes back, in front. */
  reopenTab: {
    errors: [...OPENING, NothingClosed],
    input: Schema.Struct({}).fields,
    output: Schema.Struct({ id: Schema.String }),
  },
  suggest: {
    errors: [HistoryFailed],
    input: Schema.Struct({
      text: Schema.mutableKey(Schema.String.check(Schema.isMaxCodePoints(8_192))),
      profile: Schema.mutableKey(profileIdSchema),
    }).fields,
    output: Schema.mutable(
      Schema.Array(
        Schema.Union([
          Schema.Struct({ kind: Schema.Literal("go"), url: Schema.String }),
          Schema.Struct({
            kind: Schema.Literal("search"),
            query: Schema.String,
            url: Schema.String,
          }),
          Schema.Struct({
            kind: Schema.Literal("tab"),
            id: Schema.String,
            title: Schema.String,
            url: Schema.String,
          }),
          Schema.Struct({ kind: Schema.Literal("page"), title: Schema.String, url: Schema.String }),
        ]),
      ),
    ),
  },
  pages: {
    errors: [HistoryFailed],
    input: Schema.Struct({
      profile: Schema.mutableKey(profileIdSchema),
      query: Schema.mutableKey(Schema.String.check(Schema.isMaxCodePoints(500))),
      before: Schema.mutableKey(Schema.optionalKey(Schema.Int)),
    }).fields,
    output: Schema.Struct({
      pages: Schema.mutable(
        Schema.Array(
          Schema.Struct({
            url: Schema.String,
            title: Schema.String,
            visits: Schema.Finite,
            last: Schema.Finite,
          }),
        ),
      ),
      more: Schema.Boolean,
    }),
  },
  forgetPage: {
    errors: [HistoryFailed],
    input: Schema.Struct({
      profile: Schema.mutableKey(profileIdSchema),
      url: Schema.mutableKey(urlSchema),
    }).fields,
  },
  addProfile: {
    errors: [ProfileNameTaken],
    input: Schema.Struct({ name: Schema.mutableKey(name) }).fields,
    output: Schema.Struct({ id: Schema.String }),
  },
  renameProfile: {
    errors: [ProfileNameTaken, ProfileNotFound],
    input: Schema.Struct({ id: Schema.mutableKey(profileIdSchema), name: Schema.mutableKey(name) })
      .fields,
  },
  removeProfile: {
    errors: [ClearFailed, ProfileIsDefault, ProfileNotFound],
    input: Schema.Struct({ id: Schema.mutableKey(profileIdSchema) }).fields,
    timeout: 120_000,
  },
  clearProfile: {
    errors: [ClearFailed, ProfileNotFound],
    input: Schema.Struct({ id: Schema.mutableKey(profileIdSchema) }).fields,
    timeout: 120_000,
  },
  /** The person's answers to sites in a profile, as Matter keeps them. */
  grants: {
    input: Schema.Struct({ profile: Schema.mutableKey(profileIdSchema) }).fields,
    output: Schema.mutable(
      Schema.Array(
        Schema.Struct({
          profile: Schema.String,
          site: Schema.String,
          kind: Schema.Literals(GRANT_KINDS),
          allowed: Schema.Boolean,
        }),
      ),
    ),
  },
  /** Changes one: allowed or refused from now on, or `ask` to forget it, so the site asks again. */
  answer: {
    input: Schema.Struct({
      profile: Schema.mutableKey(profileIdSchema),
      site: Schema.mutableKey(
        Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(512)),
      ),
      kind: Schema.mutableKey(Schema.Literals(GRANT_KINDS)),
      answer: Schema.mutableKey(
        Schema.Literals(Object.keys(SITE_ANSWERS) as [SiteAnswer, ...SiteAnswer[]]),
      ),
    }).fields,
  },
  removeDownload: {
    input: Schema.Struct({
      id: Schema.mutableKey(
        Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(64)),
      ),
    }).fields,
  },
  cancelDownload: {
    errors: [SaveFailed],
    input: Schema.Struct({
      id: Schema.mutableKey(
        Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(64)),
      ),
    }).fields,
  },
  /** Puts a finished download where the person chose to save it. */
  /** The tab's page's video floats in picture in picture, or comes back: whether it floats now. */
  pictureInPicture: {
    errors: [...READING, TabEmpty, NoVideo],
    input: tab.fields,
    output: Schema.Boolean,
  },
  /** Opens or closes the tab's page's inspector: the person's alone, in
   * this call of theirs, which Matter checks. */
  inspect: {
    errors: [...READING, TabEmpty, InspectRefused],
    input: Schema.Struct({ ...tab.fields, open: Schema.mutableKey(Schema.Boolean) }).fields,
  },
  /** The person starts recording the tab's page, with no sound. */
  record: { errors: [...READING, TabEmpty, RecordRefused, AlreadyRecording], input: tab.fields },
  /** Stops the tab's recording: its file is kept as a finished download, in
   * the person's downloads folder. */
  stopRecording: {
    errors: [...READING, NotRecording, RecordRefused, SaveFailed],
    input: tab.fields,
    output: Schema.Struct({ id: Schema.String, name: Schema.String, path: Schema.String }),
  },
  /** Read while a phone's page shows the tab: a window here draws its page
   * out of sight until shortly after, so it loads and can be pictured: true
   * while it can, which it can't with no window open. */
  watch: { errors: [TabNotFound], input: tab.fields, state: Schema.Boolean },
  /** The tab's `icon` as a `data:` address, for a phone; none when it can't be had. */
  icon: {
    errors: [TabNotFound, SurfaceGone],
    input: { ...tab.fields, icon: Schema.String },
    output: Schema.Struct({ data: Schema.optionalKey(Schema.String) }),
  },
  /** A still page for a held preview; it never places the live page. */
  picture: {
    errors: [...READING, TabEmpty],
    input: tab.fields,
    output: Schema.Struct({ png: Schema.String }),
  },
  /** A picture of the tab's page, saved at the path the person's save dialog chose. */
  savePicture: {
    errors: [...READING, TabEmpty, SaveFailed, SavePathRefused],
    input: Schema.Struct({
      ...tab.fields,
      path: Schema.mutableKey(
        Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(4_096)),
      ),
    }).fields,
  },
  saveDownload: {
    errors: [DownloadGone, SaveFailed, SavePathRefused],
    input: Schema.Struct({
      id: Schema.mutableKey(
        Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(64)),
      ),
      path: Schema.mutableKey(
        Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(4_096)),
      ),
    }).fields,
  },
  /** Where the person marked a note: `area` in the place's pixels, in the
   * page's view as the page is drawn right then, and where that view was. */
  markNote: {
    errors: [NotePageChanged, TabEmpty, TabNotFound],
    input: Schema.Struct({ ...tab.fields, area: Schema.mutableKey(area) }).fields,
    output: Schema.Struct({ area, at: markedAt }),
  },
  /** Pins a note on an area of the page the window showed at `visit`, marked
   * where its view was `at`. */
  addNote: {
    errors: [NotePageChanged, TabEmpty, TabNotFound, TooManyNotes],
    input: Schema.Struct({
      ...tab.fields,
      comment: Schema.mutableKey(
        Schema.String.pipe(
          Schema.decodeTo(Schema.String, {
            decode: SchemaGetter.transform((s) => s.trim()),
            encode: SchemaGetter.transform((s) => s),
          }),
        )
          .check(Schema.isMinCodePoints(1))
          .check(Schema.isMaxCodePoints(COMMENT_MAX)),
      ),
      area: Schema.mutableKey(area),
      at: Schema.mutableKey(markedAt),
      visit: Schema.mutableKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    }).fields,
    output: Schema.Struct({ note: Schema.String }),
  },
  editNote: {
    errors: [TabNotFound],
    input: Schema.Struct({
      ...tab.fields,
      note: Schema.mutableKey(noteId),
      comment: Schema.mutableKey(
        Schema.String.pipe(
          Schema.decodeTo(Schema.String, {
            decode: SchemaGetter.transform((s) => s.trim()),
            encode: SchemaGetter.transform((s) => s),
          }),
        )
          .check(Schema.isMinCodePoints(1))
          .check(Schema.isMaxCodePoints(COMMENT_MAX)),
      ),
    }).fields,
  },
  removeNote: {
    errors: [TabNotFound],
    input: Schema.Struct({ ...tab.fields, note: Schema.mutableKey(noteId) }).fields,
  },
  /** What the tab's notes hand a conversation's draft, pictures as base64 PNGs. */
  handoff: {
    errors: [TabNotFound],
    input: tab.fields,
    output: Schema.Struct({
      items: Schema.mutable(
        Schema.Array(Schema.Struct({ title: Schema.String, text: Schema.String })),
      ),
      images: Schema.mutable(
        Schema.Array(Schema.Struct({ name: Schema.String, png: Schema.String })),
      ),
      notes: Schema.mutable(
        Schema.Array(Schema.Struct({ id: Schema.String, revision: Schema.Finite })),
      ),
    }),
  },
  /** Takes off the notes Matter now has in a draft, each as it was handed over. */
  sent: {
    errors: [TabNotFound],
    input: Schema.Struct({
      ...tab.fields,
      notes: Schema.mutableKey(
        Schema.mutable(
          Schema.Array(
            Schema.Struct({
              id: Schema.mutableKey(noteId),
              revision: Schema.mutableKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
            }),
          ),
        ).check(Schema.isMaxLength(100)),
      ),
    }).fields,
  },
  /** The person's choices on Browser's own settings page (`choices.json`). */
  configure: { input: choicesSchema.fields },
});

/** Browser's settings as Matter's rows, on its Settings tab and in Settings
 * search. Each is named as the field of the `settings.json` Browser kept
 * before, so a person's file reads as these rows as it is. What is chosen
 * among things known only as Browser runs stays on its own page
 * (`choices.json`). */
export const settings = defineSettings({
  search: Setting.select({
    title: "Search with",
    help: "Search engine for the address bar.",
    synonyms: ["search engine", "address bar"],
    options: (Object.entries(SEARCH_ENGINES) as [SearchEngine, { title: string }][]).map(
      ([value, engine]) => ({ value, label: engine.title }),
    ) as [{ value: SearchEngine; label: string }, ...{ value: SearchEngine; label: string }[]],
    default: "google",
  }),
  askWhereToSave: Setting.toggle({
    title: "Ask where to save each download",
    help: "Asks when the download finishes.",
    synonyms: ["downloads", "save as"],
    default: false,
  }),
});

export const browserStorage = defineService("storage", {
  profiles: Schema.Struct({
    profiles: Schema.mutable(Schema.Array(profileSchema)).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(50),
    ),
  }),
  tabs: Schema.Struct({
    tabs: Schema.mutable(Schema.Array(savedTabSchema)).check(Schema.isMaxLength(200)),
  }),
  choices: choicesSchema,
  grants: grantsFileSchema,
  downloads: Schema.Struct({
    downloads: Schema.mutable(Schema.Array(downloadSchema)).check(
      Schema.isMaxLength(DOWNLOADS_KEPT),
    ),
  }),
});

export const browserCommands = defineCommands({
  newTab: {
    title: "New tab",
    keys: ["Mod+T"],
    inFields: true,
    open: { view: views.browse, params: { new: true } },
  },
});
