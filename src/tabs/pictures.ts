// A picture of a tab's page for the person: Matter's own, of the page as it
// is drawn now, saved exactly where they chose in their save dialog.
import { writeFile } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import * as Effect from "effect/Effect";
import { SaveFailed, SavePathRefused } from "../failures.js";
import type { Core } from "./core.js";
import { handleFor } from "./life.js";

/** Reads the same still page for a held preview and the person's saved picture. */
export const picture = Effect.fn(function* (core: Core, id: string) {
  const { png } = yield* core.pages.picture(yield* handleFor(core, id));
  return { png };
});

/** Saves a PNG of the tab's page, as it is drawn now, at `path`, which the
 * person's save dialog chose (and asked before replacing a file there). */
export const savePicture = Effect.fn(function* (core: Core, id: string, path: string) {
  if (!isAbsolute(path) || !basename(path)) return yield* new SavePathRefused();
  const shot = yield* picture(core, id);
  yield* Effect.tryPromise({
    try: () => writeFile(path, Buffer.from(shot.png, "base64")),
    catch: (cause) => new SaveFailed({ cause }),
  });
});
