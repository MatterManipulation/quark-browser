// What an agent hears of Browser as a whole and of a page's logs: its tabs,
// profiles and downloads, and a summary of a page's console or network.
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import type { LogsInput, StatusInput } from "../inputs.js";
import { agentOwnerId } from "../model.js";
import { BUDGET, clip, paged } from "../reading.js";
import { handleOf, type Inner, who } from "./inner.js";
import { withReading } from "./reads.js";
import { countBy, logSummary, tabLine } from "./words.js";

export const status = Effect.fn(function* (inner: Inner, input: StatusInput) {
  const { browser } = inner;
  const actor = yield* who(inner);
  const me = actor.agent.id;
  const ownerId = agentOwnerId(actor.agent);
  const lines = (yield* browser.tabs).map((tab) => tabLine(tab, me, ownerId));
  const profiles = yield* browser.profiles;
  const mine = yield* browser.downloads.of(me);
  if (!lines.length) lines.push("No tabs open.");
  if (profiles.length > 1)
    lines.push(
      `Profiles: ${profiles.map((profile) => `${profile.name} ${profile.id}`).join(", ")}.`,
    );
  const held = mine.filter((each) => each.state === "held").length;
  if (input.downloads)
    for (const each of mine)
      lines.push(
        `Download ${clip(each.name, 200)}: ${each.state === "unknown" ? "not known (Browser stopped before it ended)" : each.state}${each.path ? ` at ${clip(each.path, 400)}` : ""}${each.risky ? " (a program or archive: never run it)" : ""}`,
      );
  else if (mine.length)
    lines.push(
      `Your downloads: ${mine.length}${held ? `, ${held} waiting for the person` : ""} (status with downloads: true lists them).`,
    );
  // Room kept for the line saying how to read on.
  const page = paged(lines, input.cursor ?? 0, BUDGET.page - 80);
  return [...page.lines, ...(page.left ? [page.left] : [])].join("\n");
});

/** The page's console or network, as a summary: counts, errors first,
 * the latest after that; `after` reads on from an earlier answer's
 * cursor. It takes no snapshot, so `of` ids and an action's base stay
 * as they were. */
export const logs = Effect.fn(function* (inner: Inner, input: LogsInput) {
  const actor = yield* who(inner);
  const page = yield* inner.browser.pages.logs(
    yield* handleOf(inner, input.tab, { going: true }),
    actor,
    input.after ?? 0,
  );
  const kind = input.kind;
  const cursor = kind === "console" ? page.consoleCursor : page.networkCursor;
  yield* Ref.update(inner.reads, (all) =>
    withReading(all, input.tab, (each) => ({
      ...each,
      seen: { ...each.seen, [kind]: Math.max(each.seen[kind], cursor) },
    })),
  );
  if (kind === "console")
    return logSummary(
      page.console,
      cursor,
      (each) => each.level === "error",
      (each) =>
        `[${each.level}] ${clip(each.text, 300)}${each.source ? ` (${clip(each.source, 120)})` : ""}`,
      countBy(page.console, (each) => each.level),
    );
  return logSummary(
    page.network,
    cursor,
    (each) => !!each.failed || (each.status ?? 0) >= 400,
    (each) =>
      `${each.method} ${clip(each.url, 120)} ${each.failed ? `failed: ${each.failed}` : (each.status ?? "")} (${each.type})`,
    countBy(page.network, (each) =>
      each.failed ? "failed" : each.status ? `${Math.floor(each.status / 100)}xx` : "pending",
    ),
  );
});
