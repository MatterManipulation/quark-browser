// What agents give Browser's tools: the one owner of each input's shape,
// which tools.ts declares and agents.ts takes, typed from the same schemas.

import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import { profileIdSchema, tabIdSchema, urlSchema } from "./model.js";
import { PAGE_LIMITS } from "./pages/model.js";
import { pageSizeSchema, SIZE_NAMES } from "./sizes.js";

/** A short ref from a snapshot. */
export const refSchema = Schema.String.check(Schema.isPattern(/^e\d{1,7}$/));
/** A snapshot's id. */
export const snapshotIdSchema = Schema.String.check(Schema.isPattern(/^s\d{1,7}$/));
/** Where a page opens: a profile's id from status. */
export const whereSchema = profileIdSchema;

/** `schema`, saying to an agent what its field means. */
const said = <S extends Schema.Top>(schema: S, description: string) =>
  schema.annotate({ description }) as S;

export const ACTIONS = [
  "click",
  "double-click",
  "right-click",
  "type",
  "select",
  "hover",
  "press",
  "scroll",
  "drag",
] as const;

export const statusInput = Schema.Struct({
  downloads: Schema.mutableKey(
    Schema.optionalKey(said(Schema.Boolean, "Also list your downloads and where each was saved.")),
  ),
  cursor: Schema.mutableKey(
    Schema.optionalKey(
      said(
        Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).check(
          Schema.isLessThanOrEqualTo(1_000_000),
        ),
        "Reads on from where an answer left off, as it says.",
      ),
    ),
  ),
});
export type StatusInput = typeof statusInput.Type;

export const openInput = Schema.Struct({
  url: Schema.mutableKey(urlSchema),
  profile: Schema.mutableKey(
    Schema.optionalKey(said(whereSchema, "A profile's id from status; Default when left out.")),
  ),
});

export const snapshotInput = Schema.Struct({
  tab: Schema.mutableKey(tabIdSchema),
  of: Schema.mutableKey(
    Schema.optionalKey(
      said(
        Schema.Union([refSchema, snapshotIdSchema, Schema.Literal("text"), Schema.Literal("full")]),
        'An element\'s ref (it and what\'s inside it), a snapshot id (only what changed since), "text" (the page\'s words) or "full" (the whole tree). A link reads [its words](e12).',
      ),
    ),
  ),
  cursor: Schema.mutableKey(
    Schema.optionalKey(
      said(
        Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).check(
          Schema.isLessThanOrEqualTo(1_000_000),
        ),
        "Reads on from where a read left off, as it says.",
      ),
    ),
  ),
  image: Schema.mutableKey(
    Schema.optionalKey(
      said(
        Schema.Boolean,
        "Adds a picture of the view, or of `of`'s element, taken only while Matter's window is on screen; the answer says how many of its pixels make one of the page's, which x and y take.",
      ),
    ),
  ),
  find: Schema.mutableKey(
    Schema.optionalKey(
      said(
        Schema.String,
        "Reads every line that says these words, anywhere on the page, each with the ref of the element holding them, to hover or click.",
      )
        .pipe(
          Schema.decodeTo(Schema.String, {
            decode: SchemaGetter.transform((s) => s.trim()),
            encode: SchemaGetter.transform((s) => s),
          }),
        )
        .check(Schema.isMinCodePoints(1))
        .check(Schema.isMaxCodePoints(200)),
    ),
  ),
});

export const actInput = Schema.Struct({
  tab: Schema.mutableKey(tabIdSchema),
  action: Schema.mutableKey(
    said(
      Schema.Literals(ACTIONS),
      "type takes `text`, select `values`, press `key` (Enter, Control+A), scroll `direction` (600 px a step), drag `to`.",
    ),
  ),
  ref: Schema.mutableKey(
    Schema.optionalKey(
      said(
        refSchema,
        "The element, by its ref from a snapshot; refs hold until the page goes elsewhere.",
      ),
    ),
  ),
  x: Schema.mutableKey(
    Schema.optionalKey(
      said(
        Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(
          Schema.isLessThanOrEqualTo(100_000),
        ),
        "A point in the page's pixels, in place of a ref.",
      ),
    ),
  ),
  y: Schema.mutableKey(
    Schema.optionalKey(
      said(
        Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(
          Schema.isLessThanOrEqualTo(100_000),
        ),
        "A point in the page's pixels, in place of a ref.",
      ),
    ),
  ),
  element: Schema.mutableKey(
    Schema.optionalKey(
      said(Schema.String, "A few words for what you act on, for the person's log.")
        .pipe(
          Schema.decodeTo(Schema.String, {
            decode: SchemaGetter.transform((s) => s.trim()),
            encode: SchemaGetter.transform((s) => s),
          }),
        )
        .check(Schema.isMinCodePoints(1))
        .check(Schema.isMaxCodePoints(200)),
    ),
  ),
  text: Schema.mutableKey(
    Schema.optionalKey(Schema.String.check(Schema.isMaxCodePoints(PAGE_LIMITS.typeChars))),
  ),
  replace: Schema.mutableKey(
    Schema.optionalKey(said(Schema.Boolean, "Replace what the field holds.")),
  ),
  submit: Schema.mutableKey(Schema.optionalKey(said(Schema.Boolean, "Press Enter after typing."))),
  values: Schema.mutableKey(
    Schema.optionalKey(
      Schema.mutable(Schema.Array(Schema.String.check(Schema.isMaxCodePoints(1_000))))
        .check(Schema.isMinLength(1))
        .check(Schema.isMaxLength(100)),
    ),
  ),
  key: Schema.mutableKey(
    Schema.optionalKey(
      Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(64)),
    ),
  ),
  direction: Schema.mutableKey(
    Schema.optionalKey(Schema.Literals(["up", "down", "left", "right"])),
  ),
  to: Schema.mutableKey(Schema.optionalKey(said(refSchema, "For drag: the ref to drop onto."))),
  dialog: Schema.mutableKey(
    Schema.optionalKey(
      said(
        Schema.Struct({ accept: Schema.mutableKey(Schema.Boolean) }),
        "Answers an alert or confirm the action opens.",
      ),
    ),
  ),
});

/** Files given to one page field, always on the person's card. */
export const uploadInput = Schema.Struct({
  tab: Schema.mutableKey(tabIdSchema),
  ref: Schema.mutableKey(refSchema),
  files: Schema.mutableKey(
    said(
      Schema.mutable(
        Schema.Array(
          Schema.String.check(Schema.isMinLength(1)).check(Schema.isMaxCodePoints(4_096)),
        ),
      )
        .check(Schema.isMinLength(1))
        .check(Schema.isMaxLength(10)),
      "Absolute paths of files for the file field `ref` names, its label or the button beside it. The person is asked each time.",
    ),
  ),
});

export const navigateInput = Schema.Struct({
  tab: Schema.mutableKey(tabIdSchema),
  to: Schema.mutableKey(Schema.Union([Schema.Literals(["back", "forward", "reload"]), urlSchema])),
});

export const waitInput = Schema.Struct({
  tab: Schema.mutableKey(tabIdSchema),
  text: Schema.mutableKey(
    Schema.optionalKey(
      Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(1_000)),
    ),
  ),
  gone: Schema.mutableKey(
    Schema.optionalKey(
      Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(1_000)),
    ),
  ),
  ms: Schema.mutableKey(
    Schema.optionalKey(
      said(
        Schema.Int.check(Schema.isGreaterThanOrEqualTo(100)).check(
          Schema.isLessThanOrEqualTo(PAGE_LIMITS.waitMs),
        ),
        `How long to wait at most: 10 s by default, ${PAGE_LIMITS.waitMs / 1_000} s at most; then it fails.`,
      ),
    ),
  ),
});

export const dialogInput = Schema.Struct({
  tab: Schema.mutableKey(tabIdSchema),
  accept: Schema.mutableKey(Schema.Boolean),
});

export const closeInput = Schema.Struct({ tab: Schema.mutableKey(tabIdSchema) });

/** Starts recording a tab's page, or stops it and takes its file. */
export const recordInput = Schema.Struct({
  tab: Schema.mutableKey(tabIdSchema),
  action: Schema.mutableKey(
    said(
      Schema.Literals(["start", "stop"]),
      "start records, and the person sees it; stop ends it and answers where its WebM file is (at most 50 MB).",
    ),
  ),
});

/** A size by its name, the window's (`window`), or its own: CSS pixels each
 * side, laid out as a phone or tablet when `mobile`. */
export const resizeInput = Schema.Struct({
  tab: Schema.mutableKey(tabIdSchema),
  size: Schema.mutableKey(
    said(
      Schema.Union([
        Schema.Literals([...SIZE_NAMES, "window"]),
        Schema.Struct({
          width: pageSizeSchema.fields.width,
          height: pageSizeSchema.fields.height,
          mobile: Schema.mutableKey(Schema.optionalKey(Schema.Boolean)),
        }),
      ]),
      "phone 390×844, tablet 820×1180, laptop 1280×800, desktop 1920×1080, window (the window's own again), or { width, height, mobile? } in CSS pixels, 240 to 3840 each side.",
    ),
  ),
});

/** An agent's own script, run in a tab it opened. */
export const evaluateInput = Schema.Struct({
  tab: Schema.mutableKey(tabIdSchema),
  script: Schema.mutableKey(
    said(
      Schema.String.check(Schema.isMinLength(1)).check(Schema.isMaxCodePoints(64_000)),
      "JavaScript; its last expression is the value. A promise is awaited, and await works at the top.",
    ),
  ),
});

export const logsInput = Schema.Struct({
  tab: Schema.mutableKey(tabIdSchema),
  kind: Schema.mutableKey(Schema.Literals(["console", "network"])),
  after: Schema.mutableKey(
    Schema.optionalKey(
      said(
        Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
        "The cursor an answer gave: reads only what came next.",
      ),
    ),
  ),
});

export type OpenInput = typeof openInput.Type;
export type SnapshotInput = typeof snapshotInput.Type;
export type ActInput = typeof actInput.Type;
export type UploadInput = typeof uploadInput.Type;
export type NavigateInput = typeof navigateInput.Type;
export type WaitInput = typeof waitInput.Type;
export type DialogInput = typeof dialogInput.Type;
export type LogsInput = typeof logsInput.Type;
export type CloseInput = typeof closeInput.Type;
export type RecordInput = typeof recordInput.Type;
export type ResizeInput = typeof resizeInput.Type;
export type EvaluateInput = typeof evaluateInput.Type;
