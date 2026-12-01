// Where a finished download goes: from Matter's staging into a folder, under
// a name nothing there has, without ever replacing a file. Pure file work,
// tested on a temporary folder.
import { constants } from "node:fs";
import { copyFile, link, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import { SaveFailed } from "./failures.js";
import { freeName, safeFileName } from "./policy.js";

export const filed = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (cause) => new SaveFailed({ cause }) });

/** Moves `from` into `folder` as `name`, or the first free `name (2)`…; a
 * file already there is never replaced. Answers where it went. Once begun,
 * placement and removal of the staged source finish together. */
export const place = Effect.fn(function* (from: string, folder: string, name: string) {
  const taken = new Set<string>();
  // freeName bounds this masked search; interruption could orphan a stopped recording.
  for (;;) {
    const candidate = yield* Effect.try({
      try: () => freeName(safeFileName(name), (each) => taken.has(each)),
      catch: (cause) => new SaveFailed({ cause }),
    });
    const to = join(folder, candidate);
    const placed = yield* filed(() => link(from, to)).pipe(
      Effect.catch((error) => {
        const code = (error.cause as NodeJS.ErrnoException).code;
        // Another volume takes no link: a copy that fails on a file already there.
        return code === "EXDEV" || code === "EPERM"
          ? filed(() => copyFile(from, to, constants.COPYFILE_EXCL))
          : Effect.fail(error);
      }),
      Effect.as(true),
      Effect.catch((error) =>
        (error.cause as NodeJS.ErrnoException).code === "EEXIST"
          ? Effect.succeed(false)
          : Effect.fail(error),
      ),
    );
    if (placed) {
      yield* filed(() => unlink(from)).pipe(Effect.ignore);
      return to;
    }
    taken.add(candidate);
  }
}, Effect.uninterruptible);

/** Moves `from` to exactly `to`, as the person chose it in a save dialog,
 * which asked them before replacing a file there. Answers `to`. A caller
 * leaving never separates a completed copy from its source cleanup. */
export const placeAt = Effect.fn(function* (from: string, to: string) {
  yield* filed(() => rename(from, to)).pipe(
    Effect.catch((error) => {
      // Another volume: a copy, then the staged file goes.
      if ((error.cause as NodeJS.ErrnoException).code !== "EXDEV") return Effect.fail(error);
      return Effect.andThen(
        filed(() => copyFile(from, to)),
        filed(() => unlink(from)).pipe(Effect.ignore),
      );
    }),
  );
  return to;
}, Effect.uninterruptible);
