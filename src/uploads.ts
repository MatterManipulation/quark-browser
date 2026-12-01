// The files an agent gives a page's file field, as the person's card names
// them: each by its real path (a link shown as the file it points to), and
// what it was as they were asked, so a file that changed after is refused
// rather than given. Browser only looks at a file here; Chromium reads it.
import { realpath, stat } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import * as Effect from "effect/Effect";
import { BadInput, FileChanged, NoFile } from "./failures.js";

/** A file as the person was asked about it. */
export interface Reviewed {
  /** Its real path, which the card shows and the page gets. */
  readonly path: string;
  /** What the system says of it that any write moves: where it is, its
   * size, and its modified and changed times to the nanosecond. A write in
   * place that keeps the size and puts the modified time back still moves
   * the changed time. */
  readonly stamp: string;
}

const looked = (path: string) =>
  Effect.tryPromise({
    try: async () => {
      const real = await realpath(path);
      const facts = await stat(real, { bigint: true });
      return facts.isFile()
        ? ({
            path: real,
            stamp: [facts.dev, facts.ino, facts.size, facts.mtimeNs, facts.ctimeNs].join(" "),
          } satisfies Reviewed)
        : undefined;
    },
    catch: () => new NoFile({ path }),
  }).pipe(
    Effect.flatMap((file) => (file ? Effect.succeed(file) : Effect.fail(new NoFile({ path })))),
  );

/** Each file an agent names, as the card will show it. */
export const review = (paths: readonly string[]) =>
  Effect.forEach(paths, (path) =>
    Effect.gen(function* () {
      if (!isAbsolute(path))
        return yield* new BadInput({ problem: `${path} isn't an absolute path.` });
      return yield* looked(path);
    }),
  );

/** Fails unless every file is still as the person was asked about it. */
export const unchanged = (files: readonly Reviewed[]) =>
  Effect.forEach(
    files,
    (asked) =>
      looked(asked.path).pipe(
        Effect.mapError(() => new FileChanged({ path: asked.path })),
        Effect.flatMap((now) =>
          now.path === asked.path && now.stamp === asked.stamp
            ? Effect.void
            : Effect.fail(new FileChanged({ path: asked.path })),
        ),
      ),
    { discard: true },
  );

/** The files as a card's title and the tab's log name them. */
export const filesNamed = (files: readonly Reviewed[]) =>
  files.length === 1 ? basename(files[0]?.path ?? "") : `${files.length} files`;
