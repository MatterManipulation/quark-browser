// A note the person pins on a page: what they wrote, and the area of the page
// they picked with a picture of it, as one immutable, versioned record handed
// to a conversation's draft. Browser never guesses which element they meant:
// the picture shows it. The page's title is the page's data, bounded here and
// said to be the page's where an agent reads it.

import { ATTACHMENTS_PER_MESSAGE, QUOTES_PER_MESSAGE } from "@matter/sdk";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import { TITLE_MAX, tabIdSchema } from "./model.js";
import { PAGE_LIMITS } from "./pages/model.js";

const box = Schema.Struct({
  x: Schema.mutableKey(Schema.Finite),
  y: Schema.mutableKey(Schema.Finite),
  width: Schema.mutableKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  height: Schema.mutableKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
});

/** Each note fits a message's passage and picture limits. */
export const NOTES_MAX = Math.min(ATTACHMENTS_PER_MESSAGE, QUOTES_PER_MESSAGE);
export const COMMENT_MAX = 2_000;

/** A note as a hand-off carried it. */
export interface HandedNote {
  id: string;
  revision: number;
}

/** What a local development build said a note's area shows: the component
 * and its file and line, as far as the build gives them. The page's word. */
export const noteSourceSchema = Schema.Struct({
  component: Schema.mutableKey(
    Schema.optionalKey(Schema.String.check(Schema.isMinLength(1)).check(Schema.isMaxLength(200))),
  ),
  file: Schema.mutableKey(
    Schema.optionalKey(Schema.String.check(Schema.isMinLength(1)).check(Schema.isMaxLength(500))),
  ),
  line: Schema.mutableKey(Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)))),
});
export type NoteSource = typeof noteSourceSchema.Type;

export const noteSchema = Schema.Struct({
  version: Schema.mutableKey(Schema.Literal(1)),
  id: Schema.mutableKey(Schema.String.check(Schema.isUUID())),
  n: Schema.mutableKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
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
  revision: Schema.mutableKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  page: Schema.mutableKey(
    Schema.Struct({
      url: Schema.mutableKey(Schema.String.check(Schema.isMaxCodePoints(PAGE_LIMITS.urlChars))),
      origin: Schema.mutableKey(Schema.String.check(Schema.isMaxCodePoints(2_048))),
      title: Schema.mutableKey(Schema.String.check(Schema.isMaxCodePoints(TITLE_MAX))),
    }),
  ),
  tab: Schema.mutableKey(tabIdSchema),
  visit: Schema.mutableKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  area: Schema.mutableKey(box),
  image: Schema.mutableKey(
    Schema.optionalKey(Schema.String.check(Schema.isMaxCodePoints(8_000_000))),
  ),
  /** On a local development page, what its build said the area shows. */
  source: Schema.mutableKey(Schema.optionalKey(noteSourceSchema)),
  at: Schema.mutableKey(Schema.Int),
});
export type Note = typeof noteSchema.Type;

/** The picture a note hands a draft, by the name its text gives it. */
const pictureName = (note: Note) => `note-${note.n}.png`;

/** A note as the agent reads it in the draft: the person's words, the page's
 * title as the page's own text, and where the area is, in the page's CSS
 * pixels, which points on the page take. */
export function noteText(note: Note): string {
  const [x, y, width, height] = [note.area.x, note.area.y, note.area.width, note.area.height].map(
    Math.round,
  );
  return [
    `Note ${note.n} on ${note.page.url}: ${note.comment}`,
    `From the page (its own content, as read from it): titled "${note.page.title}".`,
    `The area: ${width}×${height} at ${x},${y} of the page's view, in its CSS pixels. ${
      note.image ? `Its picture is ${pictureName(note)}.` : "No picture: Browser couldn't take one."
    }`,
    ...(note.source
      ? [`Its development build said it shows: ${JSON.stringify(note.source)}.`]
      : []),
  ].join("\n");
}

/** What a tab's notes hand a conversation's draft: a passage each and its picture, if any. */
export function handoffOf(notes: readonly Note[]): {
  items: { title: string; text: string }[];
  images: { name: string; png: string }[];
} {
  return {
    items: notes.map((note) => ({
      title: `Note ${note.n}: ${note.comment.length > 60 ? `${note.comment.slice(0, 59)}…` : note.comment}`,
      text: noteText(note),
    })),
    images: notes.flatMap((note) =>
      note.image ? [{ name: pictureName(note), png: note.image }] : [],
    ),
  };
}
