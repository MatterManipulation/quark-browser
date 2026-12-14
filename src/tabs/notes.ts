// The person's notes on a tab's page: an area of the page and its picture,
// kept with the tab until they are handed to a conversation.
import { randomUUID } from "node:crypto";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { siteOf } from "../addresses.js";
import { type HandedNote, handoffOf, NOTES_MAX, type Note } from "../annotations.js";
import { NotePageChanged, TooManyNotes } from "../failures.js";
import { TITLE_MAX } from "../model.js";
import type { MarkedAt } from "../pages/marking.js";
import type { WebRect } from "../pages/model.js";
import { type Core, need, update } from "./core.js";
import { handleFor } from "./life.js";
import { pageOf, type TabsState, tabOf, withTab } from "./state.js";

/** Where the person marked a note on the tab's page (`shown`, the place's
 * pixels), in the page's view as the page is drawn right then, and where
 * that view was. A page that can't be read says it changed. */
const mark = (core: Core, id: string, shown: WebRect) =>
  handleFor(core, id).pipe(
    Effect.flatMap((handle) =>
      core.pages.mark(handle, shown).pipe(Effect.catch(() => Effect.fail(new NotePageChanged()))),
    ),
  );

/** Pins a note on the area the person marked, in the page's CSS pixels, on
 * the page as they saw it (`visit`), carried to where the page's view is now
 * (`at`: where it was when marked), with Matter's picture of it: a picture
 * Matter can't take leaves the note without one, which the tray and the
 * agent are told. */
const add = Effect.fn(function* (
  core: Core,
  id: string,
  input: { comment: string; area: WebRect; at: MarkedAt; visit: number },
) {
  const handle = yield* handleFor(core, id);
  const tab = yield* need(core, id);
  if (tab.notes.length >= NOTES_MAX) return yield* new TooManyNotes({ most: NOTES_MAX });
  if (input.visit !== tab.visit) return yield* new NotePageChanged();
  const area = yield* core.pages
    .carry(handle, input.area, input.at)
    .pipe(Effect.catch(() => Effect.fail(new NotePageChanged())));
  const [picture, source] = yield* Effect.all(
    [
      core.pages
        .picture(handle, area, tab.document)
        .pipe(Effect.catch(() => Effect.succeed(undefined))),
      // A local development page's build may say what the area shows; any other page says nothing.
      core.pages
        .sourceAt(handle, area, tab.document)
        .pipe(Effect.catch(() => Effect.succeed(undefined))),
    ],
    { concurrency: 2 },
  );
  const page = pageOf(tab);
  const url = page?.url ?? tab.url;
  const at = yield* Clock.currentTimeMillis;
  // Decided on the tab as it is now: the page may have moved on, or another
  // note been added, while this one was pictured.
  return yield* SubscriptionRef.modify(
    core.state,
    (all): readonly [Result.Result<Note, TooManyNotes | NotePageChanged>, TabsState] => {
      const now = tabOf(all, id);
      if (!now || now.visit !== input.visit) return [Result.fail(new NotePageChanged()), all];
      if (now.notes.length >= NOTES_MAX)
        return [Result.fail(new TooManyNotes({ most: NOTES_MAX })), all];
      const note: Note = {
        version: 1,
        id: randomUUID(),
        n: (now.notes.at(-1)?.n ?? 0) + 1,
        comment: input.comment.trim(),
        revision: 1,
        page: {
          url,
          origin: siteOf(url) ?? "",
          title: (page?.title ?? tab.title).slice(0, TITLE_MAX),
        },
        tab: id,
        visit: input.visit,
        area,
        ...(picture ? { image: picture.png } : {}),
        ...(source ? { source } : {}),
        at,
      };
      return [
        Result.succeed(note),
        withTab(all, id, (each) => ({ ...each, notes: [...each.notes, note] })),
      ];
    },
  ).pipe(Effect.flatMap(Effect.fromResult));
});

const edit = (core: Core, id: string, note: string, comment: string) =>
  Effect.andThen(
    need(core, id),
    update(core, id, (tab) => ({
      ...tab,
      notes: tab.notes.map((each) =>
        each.id === note && each.comment !== comment.trim()
          ? { ...each, comment: comment.trim(), revision: each.revision + 1 }
          : each,
      ),
    })),
  );

const remove = (core: Core, id: string, note: string) =>
  Effect.andThen(
    need(core, id),
    update(core, id, (tab) => ({
      ...tab,
      notes: tab.notes.filter((each) => each.id !== note),
    })),
  );

/** A note's picture, for its tray. */

/** What the tab's notes hand a conversation's draft, which the window
 * gives Matter; `notes` names the ones it holds, to take off once Matter
 * has them. */
const handoff = (core: Core, id: string) =>
  need(core, id).pipe(
    Effect.map(({ notes }) => ({
      ...handoffOf(notes),
      notes: notes.map((note) => ({ id: note.id, revision: note.revision })),
    })),
  );

/** Takes off the notes Matter has in a conversation's draft, each only as
 * it was handed over: one edited since stays, with its new words. */
const sent = (core: Core, id: string, notes: readonly HandedNote[]) => {
  const handed = new Set(notes.map((note) => `${note.id} ${note.revision}`));
  return Effect.andThen(
    need(core, id),
    update(core, id, (tab) => ({
      ...tab,
      notes: tab.notes.filter((note) => !handed.has(`${note.id} ${note.revision}`)),
    })),
  );
};

export const makeNotes = (core: Core) => ({
  mark: (id: string, shown: WebRect) => mark(core, id, shown),
  add: (id: string, input: { comment: string; area: WebRect; at: MarkedAt; visit: number }) =>
    add(core, id, input),
  edit: (id: string, note: string, comment: string) => edit(core, id, note, comment),
  remove: (id: string, note: string) => remove(core, id, note),
  handoff: (id: string) => handoff(core, id),
  sent: (id: string, notes: readonly HandedNote[]) => sent(core, id, notes),
});
