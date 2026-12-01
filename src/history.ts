// The pages each saved profile has visited, for the address bar's suggestions
// and the History place. One SQLite file, bounded:
// the oldest pages go past HISTORY_KEPT a profile.
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { Quark } from "@matter/sdk/backend";
import Database from "better-sqlite3";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HistoryFailed, HistoryFormat } from "./failures.js";
import { TITLE_MAX } from "./model.js";

/** The database's format: another refuses to open. */
const FORMAT = 1;

/** A clean header decides the format; a nonempty WAL may hold a newer one.
 * Format 0 needs SQLite's schema check, which may create side files. Reading
 * a WAL may rebuild its SHM index, leaving database and WAL data untouched. */
function readFormat(file: string): number | "new" | undefined {
  if (!statSync(file, { throwIfNoEntry: false })?.size) return "new";
  if (statSync(`${file}-wal`, { throwIfNoEntry: false })?.size) return undefined;
  const fd = openSync(file, "r");
  try {
    const header = Buffer.alloc(100);
    if (
      readSync(fd, header, 0, header.length, 0) !== header.length ||
      header.toString("utf8", 0, 16) !== "SQLite format 3\0"
    )
      throw new Database.SqliteError("file is not a database", "SQLITE_NOTADB");
    return header.readInt32BE(60);
  } finally {
    closeSync(fd);
  }
}

const SCHEMA = `
CREATE TABLE pages (
  profile TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  visits INTEGER NOT NULL,
  -- Visits the person made by typing the address or picking it in the bar.
  typed INTEGER NOT NULL DEFAULT 0,
  last INTEGER NOT NULL,
  PRIMARY KEY (profile, url)
) STRICT;
CREATE INDEX pages_last ON pages (profile, last DESC);
`;

/** Pages kept a profile; past it the least recent go. */
export const HISTORY_KEPT = 20_000;
/** Rows one page of the History place holds. */
export const HISTORY_PAGE = 100;

export interface Visited {
  url: string;
  title: string;
  visits: number;
  last: number;
}

/** What the database is asked, its refusal (a locked or full disk, a file
 * that is no database) history's own failure. */
const asked = <A>(work: () => A) =>
  Effect.try({ try: work, catch: (cause) => new HistoryFailed({ cause }) });

/** Another format number leaves its data as it is. An empty file or an
 * unnumbered database with no schema objects at all starts as new. */
const opened = Effect.fn(function* (dataDir: string) {
  const file = join(dataDir, "history.sqlite");
  // Refuse before write access, including a change of journal mode.
  const initialize = yield* Effect.try({
    try: () => {
      const header = readFormat(file);
      if (header === "new") return true;
      if (header !== undefined && header !== 0) {
        if (header === FORMAT) return false;
        throw new HistoryFormat();
      }
      const check = new Database(file, { readonly: true, fileMustExist: true });
      try {
        const version = check.pragma("user_version", { simple: true }) as number;
        if (version === FORMAT) return false;
        if (version === 0 && !check.prepare("SELECT name FROM sqlite_schema LIMIT 1").get())
          return true;
        throw new HistoryFormat();
      } finally {
        check.close();
      }
    },
    catch: (cause) => (cause instanceof HistoryFormat ? cause : new HistoryFailed({ cause })),
  });
  const db = yield* Effect.acquireRelease(
    asked(() => new Database(file)),
    (db) => Effect.sync(() => db.close()),
  );
  yield* asked(() => {
    db.pragma("journal_mode = WAL");
    if (initialize)
      db.transaction(() => {
        db.exec(SCHEMA);
        db.pragma(`user_version = ${FORMAT}`);
      })();
  });
  return db;
});

/** A visit to `url` in a profile; `typed` when the person typed or picked it. */
const visit = (
  db: Database.Database,
  profile: string,
  url: string,
  title: string,
  at: number,
  typed = false,
) => {
  db.prepare(
    `INSERT INTO pages (profile, url, title, visits, typed, last) VALUES (?, ?, ?, 1, ?, ?)
         ON CONFLICT (profile, url) DO UPDATE SET visits = visits + 1, typed = typed + excluded.typed,
           last = excluded.last, title = CASE WHEN excluded.title = '' THEN title ELSE excluded.title END`,
  ).run(profile, url, title.slice(0, TITLE_MAX), typed ? 1 : 0, at);
  trim(db, profile);
};

/** A page's title, once the page names itself after its visit. */
const retitle = (db: Database.Database, profile: string, url: string, title: string) => {
  db.prepare("UPDATE pages SET title = ? WHERE profile = ? AND url = ?").run(
    title.slice(0, TITLE_MAX),
    profile,
    url,
  );
};

const trim = (db: Database.Database, profile: string) => {
  db.prepare(
    `DELETE FROM pages WHERE profile = ? AND rowid IN (
           SELECT rowid FROM pages WHERE profile = ? ORDER BY last DESC LIMIT -1 OFFSET ?)`,
  ).run(profile, profile, HISTORY_KEPT);
};

/** The pages that match every word typed, most likely first: visited often
 * and lately, typed before, and matching the start of the host. */
const suggest = (
  db: Database.Database,
  profile: string,
  typed: string,
  limit: number,
  now: number,
): Visited[] => {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return [];
  const where = words.map(() => "(instr(lower(url), ?) > 0 OR instr(lower(title), ?) > 0)");
  const rows = db
    .prepare(
      `SELECT url, title, visits, typed, last FROM pages WHERE profile = ? AND ${where.join(" AND ")}
         ORDER BY last DESC LIMIT 400`,
    )
    .all(profile, ...words.flatMap((word) => [word, word])) as (Visited & { typed: number })[];
  const first = words[0] ?? "";
  return rows
    .map((row) => ({ row, score: score(row, first, now) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ row }) => ({ url: row.url, title: row.title, visits: row.visits, last: row.last }));
};

/** A page of a profile's history, newest first, matching `query` when given. */
const list = (
  db: Database.Database,
  profile: string,
  query: string,
  before?: number,
): { pages: Visited[]; more: boolean } => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  const where = words.map(() => "AND (instr(lower(url), ?) > 0 OR instr(lower(title), ?) > 0)");
  const rows = db
    .prepare(
      `SELECT url, title, visits, last FROM pages WHERE profile = ? ${before === undefined ? "" : "AND last < ?"}
         ${where.join(" ")} ORDER BY last DESC LIMIT ?`,
    )
    .all(
      profile,
      ...(before === undefined ? [] : [before]),
      ...words.flatMap((word) => [word, word]),
      HISTORY_PAGE + 1,
    ) as Visited[];
  return { pages: rows.slice(0, HISTORY_PAGE), more: rows.length > HISTORY_PAGE };
};

const forget = (db: Database.Database, profile: string, url: string) => {
  db.prepare("DELETE FROM pages WHERE profile = ? AND url = ?").run(profile, url);
};

const clear = (db: Database.Database, profile: string) => {
  db.prepare("DELETE FROM pages WHERE profile = ?").run(profile);
};

/** What Browser asks of the database, each one statement. */
function queries(db: Database.Database) {
  return {
    visit: (profile: string, url: string, title: string, at: number, typed?: boolean) =>
      visit(db, profile, url, title, at, typed),
    retitle: (profile: string, url: string, title: string) => retitle(db, profile, url, title),
    suggest: (profile: string, typed: string, limit: number, now: number) =>
      suggest(db, profile, typed, limit, now),
    list: (profile: string, query: string, before?: number) => list(db, profile, query, before),
    forget: (profile: string, url: string) => forget(db, profile, url),
    clear: (profile: string) => clear(db, profile),
  };
}

type Queries = ReturnType<typeof queries>;

export class History extends Context.Service<
  History,
  {
    readonly [K in keyof Queries]: (
      ...args: Parameters<Queries[K]>
    ) => Effect.Effect<ReturnType<Queries[K]>, HistoryFailed>;
  }
>()("@browser/History") {
  static readonly layer = Layer.effect(
    History,
    Effect.gen(function* () {
      const run = queries(yield* opened((yield* Quark).dataDir));
      const ask =
        <A extends unknown[], R>(query: (...args: A) => R) =>
        (...args: A) =>
          asked(() => query(...args));
      return History.of({
        visit: ask(run.visit),
        retitle: ask(run.retitle),
        suggest: ask(run.suggest),
        list: ask(run.list),
        forget: ask(run.forget),
        clear: ask(run.clear),
      });
    }),
  );
}

const DAY = 86_400_000;

/** How likely a page is what the person means: visits, fading over weeks,
 * typed ones more, and the host starting with what they typed most of all. */
function score(row: Visited & { typed: number }, first: string, now: number): number {
  const age = Math.max(0, now - row.last) / DAY;
  const recency = age < 1 ? 1 : age < 4 ? 0.7 : age < 14 ? 0.5 : age < 31 ? 0.3 : 0.1;
  let host = "";
  try {
    host = new URL(row.url).host.replace(/^www\./, "");
  } catch {
    // Kept as written: no host to match.
  }
  const prefix = host.startsWith(first) ? 4 : 0;
  return (Math.log2(1 + row.visits) + 2 * Math.log2(1 + row.typed)) * recency + prefix;
}
