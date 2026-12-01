// A page's file field given a file through DevTools, as the person's pick in
// the system's picker would give it, with no picker opening: the page hears
// its input and change. Chromium reads the file; Browser never does.
import * as Effect from "effect/Effect";
import { FIELD_TAKES, FILE_FIELD, GIVE_FILES, OWN_FILE_FIELD } from "./functions.js";
import { call, commandFailed, type Link, objectOf } from "./link.js";

/** A file field as the person's card is about it: the DOM node and what it takes. */
export interface FileField {
  readonly node: number;
  readonly multiple: boolean;
  readonly accept: string;
  readonly disabled: boolean;
}

/** The file field `node` names (itself, its label's, the one inside it), or nothing. */
export const fileField = Effect.fn(function* (link: Link, node: number) {
  const { result } = yield* link.send<{ result: { objectId?: string } }>("Runtime.callFunctionOn", {
    objectId: yield* objectOf(link, node),
    functionDeclaration: FILE_FIELD,
    returnByValue: false,
  });
  if (!result.objectId) return undefined;
  const { node: field } = yield* link.send<{ node: { backendNodeId: number } }>(
    "DOM.describeNode",
    { objectId: result.objectId },
  );
  const takes = yield* call<Omit<FileField, "node">>(link, result.objectId, FIELD_TAKES);
  return { node: field.backendNodeId, ...takes } satisfies FileField;
});

/**
 * Gives the field the person was asked about exactly these files, by path,
 * or nothing (false). Chromium reads the paths into a file field of
 * Browser's own, which the page never holds; `check` runs; then one call in
 * the page checks that `ref` still names that field, in the page, enabled
 * and taking what it took, and moves the files there with the input and
 * change a pick fires: the page has no moment between the check and the attach.
 */
export const attach = <E>(
  link: Link,
  ref: number,
  asked: FileField,
  paths: readonly string[],
  check: Effect.Effect<void, E>,
) =>
  Effect.gen(function* () {
    // A node the page let go of names no field.
    const [named, field] = yield* Effect.all([
      objectOf(link, ref),
      objectOf(link, asked.node),
    ]).pipe(Effect.catchIf(commandFailed, () => Effect.succeed([undefined, undefined] as const)));
    if (!named || !field) return false;
    const { result } = yield* link.send<{ result: { objectId: string } }>(
      "Runtime.callFunctionOn",
      { objectId: named, functionDeclaration: OWN_FILE_FIELD, returnByValue: false },
    );
    const own = result.objectId;
    return yield* Effect.gen(function* () {
      yield* link.send("DOM.setFileInputFiles", { files: [...paths], objectId: own });
      yield* check;
      return yield* call<boolean>(link, field, GIVE_FILES, [
        { objectId: named },
        { objectId: own },
        asked.multiple,
        asked.accept,
      ]);
    }).pipe(
      // Its own field is let go however this ended, given or refused: held, it
      // would keep the file in the page's memory until the page went.
      Effect.ensuring(Effect.ignore(link.send("Runtime.releaseObject", { objectId: own }))),
    );
  });
