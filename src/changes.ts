// One value brought to the next by touching only what differs, so a state's
// `change` sends windows that alone, where its `set` sends the value whole.
import { isDeepStrictEqual } from "node:util";

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Makes `draft`, which holds `was`, hold `now`; both are only read. */
export function merge<T extends object>(draft: T, was: T, now: T): void {
  mergeFields(draft as Fields, was as Fields, now as Fields);
}

function mergeFields(draft: Fields, was: Fields, now: Fields) {
  for (const key of Object.keys(was)) if (!Object.hasOwn(now, key)) delete draft[key];
  for (const key of Object.keys(now)) {
    const [before, after] = [was[key], now[key]];
    if (isDeepStrictEqual(before, after)) continue;
    if (isFields(before) && isFields(after)) mergeFields(draft[key] as Fields, before, after);
    else if (Array.isArray(before) && Array.isArray(after))
      mergeList(draft[key] as unknown[], before, after);
    else draft[key] = after;
  }
}

/** What tells a list's item from the others: its id, or all it says (a log's line). */
const keyOf = (item: unknown) => (isFields(item) && "id" in item ? item.id : JSON.stringify(item));
const byKey = (list: readonly unknown[]) => new Map(list.map((item) => [keyOf(item), item]));

/** What went leaves the list and what came goes in its place. A list in a new
 * order, or with two items alike, which nothing tells apart, is put whole. */
function mergeList(draft: unknown[], was: readonly unknown[], now: readonly unknown[]) {
  const [before, after] = [byKey(was), byKey(now)];
  const stayed = [...before.keys()].filter((key) => after.has(key));
  const stays = [...after.keys()].filter((key) => before.has(key));
  const alike = before.size < was.length || after.size < now.length;
  if (alike || !isDeepStrictEqual(stayed, stays)) {
    draft.splice(0, draft.length, ...now);
    return;
  }
  for (let at = was.length - 1; at >= 0; at--) if (!after.has(keyOf(was[at]))) draft.splice(at, 1);
  for (const [at, item] of now.entries()) {
    const held = before.get(keyOf(item));
    if (held === undefined) draft.splice(at, 0, item);
    else if (isFields(held) && isFields(item)) mergeFields(draft[at] as Fields, held, item);
  }
}
