// The list of downloads, and each one decided once: the person's go to their
// downloads folder, or where they choose when they asked to be asked; an
// agent's stay in Browser's own folder for it to read, when the person lets
// agents download or says yes; one nobody can be shown to have started is
// the person's to keep or not. Browser never opens one.
//
// Each download is one fiber fed its latest word: what it decides, it
// decides once, and nothing heard after its end moves it back.
import { randomBytes } from "node:crypto";
import { mkdir, rmdir, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { WebRecording } from "@matter/sdk";
import type { Quark } from "@matter/sdk/backend";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { siteName, siteOf } from "../addresses.js";
import { DownloadGone, logged, SavePathRefused } from "../failures.js";
import { flagOf, pageFileName } from "../files.js";
import { DOWNLOADS_KEPT, type Download } from "../model.js";
import type { OwnCards } from "../own-cards.js";
import type { WebDownload } from "../pages/model.js";
import { filed, place, placeAt } from "../placing.js";
import { safeFileName } from "../policy.js";
import { type Core, tabs, tell } from "./core.js";
import { handleOf } from "./state.js";

/** A download's states past which Matter's events say nothing more: ended,
 * or finished and waiting for the person to choose where it goes. */
const ENDED: ReadonlySet<Download["state"]> = new Set([
  "done",
  "failed",
  "cancelled",
  "unknown",
  "choose",
]);

type Decision = "person" | "agent" | "drop";

interface Inner {
  readonly core: Core;
  readonly quark: typeof Quark.Service;
  readonly ownCards: typeof OwnCards.Service;
  /** Browser's own folder, where agents' downloads are kept for them to read. */
  readonly agentFolder: string;
  readonly going: FiberMap.FiberMap<string>;
  /** Each download going on, by its id: where its next word goes. */
  readonly words: Ref.Ref<ReadonlyMap<string, Queue.Queue<WebDownload>>>;
  /** Finished downloads waiting for the person to choose where they go. */
  readonly staged: Ref.Ref<ReadonlyMap<string, string>>;
}

const list = (inner: Inner) => inner.core.downloads.get.pipe(Effect.map((file) => file.downloads));

const keep = (inner: Inner, each: Download) =>
  inner.core.downloads
    .change((file) => {
      file.downloads = [each, ...file.downloads.filter((one) => one.id !== each.id)].slice(
        0,
        DOWNLOADS_KEPT,
      );
    })
    .pipe(
      Effect.catch((failure) =>
        Effect.logWarning("A download wasn't listed").pipe(
          Effect.annotateLogs({ problem: logged(failure) }),
        ),
      ),
    );

const change = (inner: Inner, id: string, to: (each: Download) => Download) =>
  inner.core.downloads.change((file) => {
    file.downloads = file.downloads.map((each) => (each.id === id ? to(each) : each));
  });

/** Asks the person about a download, in its turn among Browser's own cards:
 * their yes, their no (or a card closed unanswered), or, for a card bound to
 * an allowed action, Matter's refusal of a yes once it went off. */
const ask = (
  inner: Inner,
  card: { title: string; summary: string; confirmLabel: string; permission?: "download" },
  download: WebDownload,
) => {
  const flag = flagOf(download.name);
  const site = siteOf(download.url);
  return inner.ownCards
    .inTurn(
      inner.quark.confirm({
        ...card,
        rows: [
          ...(site ? [{ label: "From", value: siteName(site) }] : []),
          ...(flag
            ? [
                {
                  label: "Kind",
                  value: flag === "archive" ? "An archive" : "A program",
                  warn: true,
                },
              ]
            : []),
        ],
      }),
    )
    .pipe(
      Effect.as("yes" as const),
      Effect.catchTag("PERMISSION_OFF", () => Effect.succeed("off" as const)),
      // Their no, or a card that closed unanswered: nothing is kept.
      Effect.catch(() => Effect.succeed("no" as const)),
    );
};

/** Whose a download is to keep: the person's, the agent's in Browser's
 * own folder, or nobody's (dropped). */
const decide = Effect.fn(function* (inner: Inner, download: WebDownload) {
  const by = download.by;
  if (by.kind === "person") return "person" satisfies Decision;
  if (by.kind === "unknown")
    return (yield* ask(
      inner,
      {
        title: `Keep ${download.name}?`,
        summary: "The page started this download by itself.",
        confirmLabel: "Keep",
      },
      download,
    )) === "yes"
      ? ("person" satisfies Decision)
      : ("drop" satisfies Decision);
  // Off means the agent can't, as every allowed action means.
  const refused = tell(
    inner.core,
    by.agent.id,
    `Your download ${download.name} was refused: “Download files” isn't allowed for Browser. Only the person can allow it, in Settings → Allowed actions. Don't retry; tell them what you wanted to do.`,
  ).pipe(Effect.as<Decision>("drop"));
  if (!(yield* inner.quark.allowed("download"))) return yield* refused;
  // On, its mode decides whether the person is asked, as for any change.
  const tab = (yield* tabs(inner.core)).find((each) => handleOf(each) === download.handle);
  if (tab && (yield* inner.core.pages.actsUnasked(tab.profile, download.url, by.agent)))
    return "agent" satisfies Decision;
  const yes = yield* ask(
    inner,
    {
      title: `Let ${by.agent.name} download ${download.name}?`,
      summary: "Saved in Browser's folder for the agent to read, without opening it.",
      confirmLabel: "Download",
      // Matter refuses a yes given once the person turned it off meanwhile.
      permission: "download",
    },
    download,
  );
  if (yes === "off") return yield* refused;
  if (yes === "no")
    yield* tell(inner.core, by.agent.id, `The person didn't let you download ${download.name}.`);
  return yes === "yes" ? ("agent" satisfies Decision) : ("drop" satisfies Decision);
});

/** Moves a staged download into `folder` under a free `name`, and lets
 * its staging folder go once empty. */
const placed = Effect.fn(function* (from: string, folder: string, name: string) {
  yield* filed(() => mkdir(folder, { recursive: true }));
  const path = yield* place(from, folder, name);
  yield* filed(() => rmdir(dirname(from))).pipe(Effect.ignore);
  return path;
}, Effect.uninterruptible);

/** A finished download goes where its decision says. */
const finished = Effect.fn(function* (
  inner: Inner,
  decision: Exclude<Decision, "drop">,
  download: WebDownload,
  from: string,
  record: (state: Download["state"], path?: string) => Download,
) {
  if (decision === "agent") {
    const path = yield* placed(from, inner.agentFolder, download.name);
    yield* keep(inner, record("done", path));
    if (download.by.kind === "agent")
      yield* tell(
        inner.core,
        download.by.agent.id,
        `Your download ${download.name} finished: ${path}. Read it as a file; nothing opened it.`,
      );
    return;
  }
  const { downloadsFolder } = yield* inner.core.choices.get;
  if (yield* inner.core.rows.askWhereToSave) {
    yield* Ref.update(inner.staged, (all) => new Map(all).set(download.id, from));
    return yield* keep(inner, record("choose"));
  }
  const folder = downloadsFolder ?? join(homedir(), "Downloads");
  yield* keep(inner, record("done", yield* placed(from, folder, download.name)));
});

/** How far a download has come, for the windows: never written to its file. */
const came = (inner: Inner, { id, received, total }: WebDownload) =>
  SubscriptionRef.update(inner.core.state, (state) => ({
    ...state,
    progress: new Map(state.progress).set(id, { received, ...(total ? { total } : {}) }),
  }));

/** One download, from its first word to its end. */
const follow = (inner: Inner, first: WebDownload, next: Effect.Effect<WebDownload>) =>
  Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis;
    const tab = (yield* tabs(inner.core)).find((each) => handleOf(each) === first.handle)?.id;
    const record =
      (latest: WebDownload) =>
      (state: Download["state"], path?: string): Download => ({
        id: latest.id,
        ...(tab ? { tab } : {}),
        url: latest.url,
        name: latest.name,
        ...(path ? { path } : {}),
        by: latest.by.kind === "agent" ? latest.by : { kind: "person" },
        state,
        received: latest.received,
        ...(latest.total ? { total: latest.total } : {}),
        risky: flagOf(latest.name) !== undefined,
        at,
      });
    yield* keep(inner, record(first)("held"));
    const decision = yield* decide(inner, first);
    if (decision === "drop") {
      yield* Effect.ignore(inner.core.pages.cancelDownload(first.id));
      return yield* keep(inner, record(first)("cancelled"));
    }
    yield* keep(inner, record(first)("going"));
    while (true) {
      const latest = yield* next;
      if (latest.state === "progressing") {
        yield* came(inner, latest);
        continue;
      }
      if (latest.state === "completed" && latest.staged)
        return yield* finished(inner, decision, latest, latest.staged, record(latest)).pipe(
          Effect.catch((failure) =>
            Effect.logWarning("A download wasn't kept").pipe(
              Effect.annotateLogs({ problem: logged(failure) }),
              Effect.andThen(keep(inner, record(latest)("failed"))),
            ),
          ),
        );
      yield* keep(inner, record(latest)(latest.state === "cancelled" ? "cancelled" : "failed"));
      if (latest.by.kind === "agent" && latest.state === "interrupted")
        yield* tell(inner.core, latest.by.agent.id, `Your download ${latest.name} failed.`);
      return;
    }
  });

const without = <A>(all: ReadonlyMap<string, A>, id: string): ReadonlyMap<string, A> => {
  const left = new Map(all);
  left.delete(id);
  return left;
};

/** Its end is in the list by now, with all it received. */
const forget = (inner: Inner, id: string) =>
  Ref.update(inner.words, (all) => without(all, id)).pipe(
    Effect.andThen(
      SubscriptionRef.update(inner.core.state, (state) =>
        state.progress.has(id) ? { ...state, progress: without(state.progress, id) } : state,
      ),
    ),
  );

/** A download's word from Browser's pages: its first starts it, each
 * later one is its latest. An ending is final. */
const heard = Effect.fn(function* (inner: Inner, event: WebDownload) {
  // Its name is Browser's to make, whatever the page called it.
  const download = { ...event, name: safeFileName(event.name) };
  const known = (yield* Ref.get(inner.words)).get(download.id);
  if (known) return yield* Queue.offer(known, download);
  const listed = (yield* list(inner)).find((each) => each.id === download.id);
  if (listed && ENDED.has(listed.state)) return;
  const queue = yield* Queue.sliding<WebDownload>(1);
  yield* Ref.update(inner.words, (all) => new Map(all).set(download.id, queue));
  yield* Queue.offer(queue, download);
  yield* FiberMap.run(
    inner.going,
    download.id,
    follow(inner, download, Queue.take(queue)).pipe(Effect.ensuring(forget(inner, download.id))),
  );
});

/** A download going as Browser stopped won't be heard of again: how it
 * ended isn't known, which is all its record can say. Skips writing when none
 * were interrupted, avoiding an unnecessary startup disk write. */
const interrupted = (inner: Inner) =>
  list(inner).pipe(
    Effect.flatMap((all) =>
      all.some((each) => each.state === "going" || each.state === "held")
        ? inner.core.downloads.change((file) => {
            file.downloads = file.downloads.map((each) =>
              each.state === "going" || each.state === "held"
                ? { ...each, state: "unknown" as const }
                : each,
            );
          })
        : Effect.void,
    ),
  );

/** Puts a finished download exactly where the person chose to save it,
 * under the name they gave, as their save dialog confirmed. */
const save = Effect.fn(function* (inner: Inner, id: string, path: string) {
  const from = (yield* Ref.get(inner.staged)).get(id);
  const known = (yield* list(inner)).find((each) => each.id === id);
  if (!from || known?.state !== "choose") return yield* new DownloadGone();
  if (!isAbsolute(path) || !basename(path)) return yield* new SavePathRefused();
  const to = yield* Effect.gen(function* () {
    const placed = yield* placeAt(from, path);
    yield* filed(() => rmdir(dirname(from))).pipe(Effect.ignore);
    return placed;
  }).pipe(Effect.uninterruptible);
  yield* Ref.update(inner.staged, (all) => {
    const left = new Map(all);
    left.delete(id);
    return left;
  });
  yield* change(inner, id, (each) => ({ ...each, state: "done", path: to }));
});

/** A recording stopped: kept as a finished download, the person's in their
 * downloads folder, an agent's in Browser's own for it to read (told so). */
const recorded = Effect.fn(function* (
  inner: Inner,
  file: WebRecording,
  tab: { readonly id: string; readonly url: string },
  by: Download["by"],
) {
  const at = yield* Clock.currentTimeMillis;
  const folder =
    by.kind === "agent"
      ? inner.agentFolder
      : ((yield* inner.core.choices.get).downloadsFolder ?? join(homedir(), "Downloads"));
  const name = pageFileName(tab.url, new Date(at), "webm");
  const path = yield* placed(file.path, folder, name);
  const download: Download = {
    id: `recording-${randomBytes(6).toString("hex")}`,
    tab: tab.id,
    url: tab.url,
    name: basename(path),
    path,
    by,
    state: "done",
    received: file.bytes,
    total: file.bytes,
    risky: false,
    at,
  };
  yield* keep(inner, download);
  return download;
});

/** Takes a finished download off the list; the file stays. */
const remove = (inner: Inner, id: string) =>
  inner.core.downloads.change((file) => {
    file.downloads = file.downloads.filter(
      (each) => each.id !== id || each.state === "going" || each.state === "held",
    );
  });

/** Stops a download: Matter's while it goes, or Browser's own copy of
 * one finished and waiting for the person to choose where it goes. */
const cancel = Effect.fn(function* (inner: Inner, id: string) {
  const from = (yield* Ref.get(inner.staged)).get(id);
  if (!from) return yield* inner.core.pages.cancelDownload(id);
  yield* Ref.update(inner.staged, (all) => {
    const left = new Map(all);
    left.delete(id);
    return left;
  });
  yield* Effect.gen(function* () {
    yield* filed(() => unlink(from)).pipe(Effect.ignore);
    yield* filed(() => rmdir(dirname(from))).pipe(Effect.ignore);
  }).pipe(Effect.uninterruptible);
  yield* change(inner, id, (each) => ({ ...each, state: "cancelled" }));
});

/** The agent's downloads, as its status lists them. */
const of = (inner: Inner, agent: string) =>
  list(inner).pipe(
    Effect.map((all) =>
      all.filter((each) => each.by.kind === "agent" && each.by.agent.id === agent),
    ),
  );

export const makeDownloads = (
  core: Core,
  deps: {
    readonly quark: typeof Quark.Service;
    readonly ownCards: typeof OwnCards.Service;
  },
) =>
  Effect.gen(function* () {
    const inner: Inner = {
      core,
      quark: deps.quark,
      ownCards: deps.ownCards,
      agentFolder: join(deps.quark.dataDir, "downloads"),
      going: yield* FiberMap.make<string>(),
      words: yield* Ref.make<ReadonlyMap<string, Queue.Queue<WebDownload>>>(new Map()),
      staged: yield* Ref.make<ReadonlyMap<string, string>>(new Map()),
    };
    return {
      list: list(inner),
      heard: (event: WebDownload) => heard(inner, event),
      interrupted: interrupted(inner),
      save: (id: string, path: string) => save(inner, id, path),
      remove: (id: string) => remove(inner, id),
      cancel: (id: string) => cancel(inner, id),
      of: (agent: string) => of(inner, agent),
      recorded: (
        file: WebRecording,
        tab: { readonly id: string; readonly url: string },
        by: Download["by"],
      ) => recorded(inner, file, tab, by),
    };
  });
