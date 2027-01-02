// A picture of a tab's page for the person: Matter's own, of the page as it
// is drawn now, saved exactly where they chose in their save dialog.
import { writeFile } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import * as Effect from "effect/Effect";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { SaveFailed, SavePathRefused } from "../failures.js";
import type { Core } from "./core.js";
import { handleFor } from "./life.js";

/** How long a phone's picture waits for the page to draw: two of its frames,
 * and a page behind another draws about one a second. */
const DRAWN_MS = 2_500;

/** The page as it is drawn now, for a held preview or a phone. A phone that
 * shows the tab asks right after a window gave it a place, when Chromium
 * refuses a picture until it has drawn, and after each step in it, which it may
 * not have drawn yet. */
export const picture = Effect.fn(function* (core: Core, id: string) {
  const handle = yield* handleFor(core, id);
  const phone = (yield* SubscriptionRef.get(core.state)).watched.includes(id);
  if (phone) yield* core.pages.framed(handle).pipe(Effect.timeoutOption(DRAWN_MS), Effect.ignore);
  // Of a page that stayed awake while no window drew it, Chromium refuses the
  // first one after it has a place again, and only that.
  const { png } = yield* core.pages.picture(handle).pipe(Effect.retry({ times: phone ? 1 : 0 }));
  return { png };
});

/** Saves a PNG of the tab's page, as it is drawn now, at `path`, which the
 * person's save dialog chose (and asked before replacing a file there). */
export const savePicture = Effect.fn(function* (core: Core, id: string, path: string) {
  if (!isAbsolute(path) || !basename(path)) return yield* new SavePathRefused();
  const shot = yield* core.pages.picture(yield* handleFor(core, id));
  yield* Effect.tryPromise({
    try: () => writeFile(path, Buffer.from(shot.png, "base64")),
    catch: (cause) => new SaveFailed({ cause }),
  });
});
