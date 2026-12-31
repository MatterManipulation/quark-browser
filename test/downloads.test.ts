// Downloads over Browser's real pages, placed in real folders under the
// run's data folder: whose each is, as the page that started it was held,
// where it goes, what the person and the agent are asked and told, and that
// its end is final.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, it } from "@effect/vitest";
import type { WebDownload } from "@matter/sdk";
import * as Effect from "effect/Effect";
import type { Download } from "../src/model.js";
import type { AgentActor } from "../src/pages/model.js";
import { settings } from "../src/service.js";
import { handleOf } from "../src/tabs/state.js";
import { type BrowserRig, browserRig, browserRigWith } from "./browser-rig.js";
import { DEFAULT_ID } from "./identities.js";
import { agent, codeOf, through } from "./rig.js";

/** A file Matter staged for a download, under a name of its own, in a folder of its own. */
const staged = (r: BrowserRig, download: string, content: string, name = "7c1e") =>
  Effect.promise(async () => {
    const path = join(r.dataDir, "web-downloads", download, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
    return path;
  });
const read = (path: string) => Effect.promise(() => readFile(path, "utf8"));
/** The download once `holds` is true of it in the list windows draw. */
const listed = (r: BrowserRig, id: string, holds: (download: Download) => boolean = () => true) =>
  r
    .view((view) => view.downloads.some((each) => each.id === id && holds(each)))
    .pipe(Effect.map((view) => view?.downloads.find((each) => each.id === id) as Download));
/** A tab, the agent's or the person's, and its page. */
const agentTab = (r: BrowserRig, actor: AgentActor) =>
  Effect.gen(function* () {
    const said = yield* through(r.calling(actor, r.tools.open({ url: "https://a.test/" })));
    const tab = /Opened tab (\S+):/.exec(said)?.[1] as string;
    return { tab, handle: handleOf(yield* r.browser.need(tab)) as string };
  });
const personTab = (r: BrowserRig) =>
  Effect.gen(function* () {
    const tab = yield* r.tab("https://a.test/");
    return { tab, handle: handleOf(yield* r.browser.need(tab)) as string };
  });
/** A download as Matter says it, started by input in the page unless it says otherwise. */
const word = (download: Partial<WebDownload> & Pick<WebDownload, "id" | "handle" | "state">) =>
  ({ gesture: true, ...download }) as const;
/** The person chooses their own folder for downloads, under the run's data folder. */
const theirFolder = (r: BrowserRig, more: { askWhereToSave?: boolean } = {}) =>
  Effect.gen(function* () {
    const folder = join(r.dataDir, "Downloads");
    yield* Effect.promise(() => mkdir(folder, { recursive: true }));
    yield* r.browser.configure({ downloadsFolder: folder });
    if (more.askWhereToSave) yield* r.setRow(settings.askWhereToSave, true);
    return folder;
  });

it.effect(
  "a download that finished after an agent acted in a tab is in what windows draw, with the Downloads button",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const own = agent("own");
      const { tab, handle } = yield* agentTab(r, own);
      yield* through(
        r.calling(own, r.tools.act({ tab, action: "click", ref: "e1", element: "Sign in" })),
      );
      r.hooks.allowed.add("download");
      r.core.download(word({ id: "d1", handle, state: "progressing", name: "wave-2-qa.txt" }));
      yield* listed(r, "d1", (each) => each.state === "going");
      r.core.download(
        word({
          id: "d1",
          handle,
          state: "completed",
          name: "wave-2-qa.txt",
          path: yield* staged(r, "d1", "a text download"),
          received: 15,
          total: 15,
        }),
      );
      yield* r.telling;
      const drawn = yield* r.view((view) =>
        view.downloads.some((each) => each.id === "d1" && each.state === "done"),
      );
      expect(drawn?.downloads.map((each) => [each.name, each.state])).toEqual([
        ["wave-2-qa.txt", "done"],
      ]);
    }),
);

it.effect(
  "an agent's download is refused while Download files is off; on, it is kept in Browser's folder, asked first as its mode says",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const own = agent("own");
      const { handle } = yield* agentTab(r, own);
      // Off means it can't: nothing is asked, and the agent hears why.
      r.core.download(word({ id: "d1", handle, state: "progressing", name: "setup.exe" }));
      expect(yield* r.telling).toEqual({
        to: "agent-one",
        text: "Your download setup.exe was refused: “Download files” isn't allowed for Browser. Only the person can allow it, in Settings → Allowed actions. Don't retry; tell them what you wanted to do.",
      });
      yield* listed(r, "d1", (each) => each.state === "cancelled");
      expect(r.core.cancelled).toEqual(["d1"]);
      expect(r.asked).toEqual([]);
      // On, an agent that works on its own downloads with no card.
      r.hooks.allowed.add("download");
      r.core.download(word({ id: "d2", handle, state: "progressing", name: "data.csv" }));
      yield* listed(r, "d2", (each) => each.state === "going");
      r.core.download(
        word({
          id: "d2",
          handle,
          state: "completed",
          name: "data.csv",
          path: yield* staged(r, "d2", "data"),
          received: 10,
          total: 10,
        }),
      );
      const kept = join(r.dataDir, "downloads", "data.csv");
      expect(yield* r.telling).toEqual({
        to: "agent-one",
        text: `Your download data.csv finished: ${kept}. Read it as a file; nothing opened it.`,
      });
      expect(yield* read(kept)).toBe("data");
      expect(r.asked).toEqual([]);
      const status = yield* r.calling(own, r.tools.status({ downloads: true }));
      expect(status.split("\n").slice(-2)).toEqual([
        `Download data.csv: done at ${kept}`,
        "Download setup.exe: cancelled (a program or archive: never run it)",
      ]);
      expect(yield* r.calling(agent("own", "agent-two"), r.tools.status({}))).not.toContain(
        "Your downloads",
      );
      // An agent whose mode asks before each change is asked, and its no keeps nothing.
      const asks = agent("asks", "agent-three");
      const asking = yield* agentTab(r, asks);
      r.core.download(
        word({ id: "d3", handle: asking.handle, state: "progressing", name: "notes.txt" }),
      );
      const card = yield* r.card;
      expect(card.input.title).toBe("Let Matter's agent download notes.txt?");
      yield* r.answer(card, "cancelled");
      expect(yield* r.telling).toEqual({
        to: "agent-three",
        text: "The person didn't let you download notes.txt.",
      });
      yield* listed(r, "d3", (each) => each.state === "cancelled");
    }),
);

it.effect(
  "a download's events are taken in order: one heard all at once or late never moves it back from done, which status says with its path",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const own = agent("own");
      const { handle } = yield* agentTab(r, own);
      r.hooks.allowed.add("download");
      const path = yield* staged(r, "d3", "rows", "9a2b");
      const event = { id: "d3", handle, name: "report.csv" };
      r.core.download(word({ ...event, state: "progressing", received: 2, total: 4 }));
      r.core.download(word({ ...event, state: "completed", path, received: 4, total: 4 }));
      const kept = join(r.dataDir, "downloads", "report.csv");
      const status = r.calling(own, r.tools.status({ downloads: true }));
      yield* listed(r, "d3", (each) => each.state === "done");
      expect((yield* status).split("\n").at(-1)).toBe(`Download report.csv: done at ${kept}`);
      // Late: heard after its end, and taken before the next word of the page's.
      r.core.download(word({ ...event, state: "progressing", received: 4, total: 4 }));
      r.core.emit({ type: "closed", handle, reason: "closed" });
      yield* r.view((view) => view.tabs.every((tab) => tab.state.state === "asleep"));
      expect((yield* status).split("\n").at(-1)).toBe(`Download report.csv: done at ${kept}`);
      expect(yield* read(kept)).toBe("rows");
    }),
);

it.effect("a download going on shows how far it has come, without writing its file again", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const folder = yield* theirFolder(r);
    const { handle } = yield* personTab(r);
    const event = { id: "d1", handle, name: "film.mp4" };
    const going = (received: number) =>
      word({ ...event, state: "progressing", received, total: 1_000 });
    r.core.download(going(0));
    yield* listed(r, "d1", (each) => each.state === "going");
    const file = yield* r.keptNow("downloads.json");
    for (const received of [300, 900]) {
      r.core.download(going(received));
      yield* listed(r, "d1", (each) => each.received === received);
    }
    expect(yield* r.keptNow("downloads.json")).toBe(file);
    const path = yield* staged(r, "d1", "film");
    r.core.download(word({ ...event, state: "completed", path, received: 1_000, total: 1_000 }));
    expect(yield* listed(r, "d1", (each) => each.state === "done")).toMatchObject({
      received: 1_000,
      path: join(folder, "film.mp4"),
    });
  }),
);

it.effect(
  "the person's downloads go to their folder under a free name, or wait for them to choose where; one a page started alone is theirs to keep",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const folder = yield* theirFolder(r);
      const { tab, handle } = yield* personTab(r);
      r.core.download(
        word({
          id: "d1",
          handle,
          state: "progressing",
          name: "report.pdf",
          received: 5,
          total: 10,
        }),
      );
      expect(yield* listed(r, "d1", (each) => each.state === "going")).toMatchObject({
        tab,
        name: "report.pdf",
        total: 10,
        by: { kind: "person" },
      });
      r.core.download(
        word({
          id: "d1",
          handle,
          state: "completed",
          name: "report.pdf",
          path: yield* staged(r, "d1", "d1"),
        }),
      );
      // Placing writes to disk: it is done once the file is there.
      expect(yield* listed(r, "d1", (each) => each.state === "done")).toMatchObject({
        path: join(folder, "report.pdf"),
      });
      expect(yield* read(join(folder, "report.pdf"))).toBe("d1");
      expect(r.asked).toEqual([]);
      // One the page started by itself is the person's only if they keep it.
      r.core.download(
        word({ id: "d2", handle, state: "progressing", name: "report.pdf", gesture: false }),
      );
      const card = yield* r.card;
      expect(card.input.title).toBe("Keep report.pdf?");
      yield* r.answer(card, "confirmed");
      yield* listed(r, "d2", (each) => each.state === "going");
      r.core.download(
        word({
          id: "d2",
          handle,
          state: "completed",
          name: "report.pdf",
          gesture: false,
          path: yield* staged(r, "d2", "d2"),
        }),
      );
      yield* listed(r, "d2", (each) => each.state === "done");
      expect(yield* read(join(folder, "report (2).pdf"))).toBe("d2");
      // Asked where to save: it waits, then goes where they chose.
      yield* r.setRow(settings.askWhereToSave, true);
      r.core.download(
        word({
          id: "d3",
          handle,
          state: "completed",
          name: "notes.txt",
          path: yield* staged(r, "d3", "d3"),
        }),
      );
      yield* listed(r, "d3", (each) => each.state === "choose");
      yield* r.browser.downloads.save("d3", join(folder, "mine.txt"));
      expect(yield* read(join(folder, "mine.txt"))).toBe("d3");
    }),
);

it.effect(
  "a download saved where the person chose goes there under exactly that name, and Stop on one waiting drops it",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const folder = yield* theirFolder(r, { askWhereToSave: true });
      const { handle } = yield* personTab(r);
      const waiting = (download: string, name: string) =>
        Effect.gen(function* () {
          const path = yield* staged(r, download, download, "staged");
          r.core.download(word({ id: download, handle, state: "completed", name, path }));
          yield* listed(r, download, (each) => each.state === "choose");
          return path;
        });
      yield* waiting("d1", "settings");
      yield* r.browser.downloads.save("d1", join(folder, ".env"));
      expect(yield* read(join(folder, ".env"))).toBe("d1");
      // Only a full path is a place to save to.
      yield* waiting("d2", "report.pdf");
      expect(yield* codeOf(r.browser.downloads.save("d2", "report.pdf"))).toBe("SAVE_PATH_REFUSED");
      // Stop: nothing left staged, and Matter isn't asked about a download it finished.
      const path = yield* waiting("d3", "notes.txt");
      yield* r.browser.downloads.cancel("d3");
      expect(existsSync(dirname(path))).toBe(false);
      expect(r.core.cancelled).not.toContain("d3");
      expect((yield* listed(r, "d3", (each) => each.state === "cancelled")).path).toBeUndefined();
    }),
);

it.effect(
  "a download's name is Browser's to make safe, wherever it goes, whatever the page called it",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const folder = yield* theirFolder(r);
      const { handle } = yield* personTab(r);
      r.core.download(
        word({
          id: "d1",
          handle,
          state: "completed",
          name: "../report?.pdf",
          path: yield* staged(r, "d1", "mine", "0f3a"),
        }),
      );
      expect(yield* listed(r, "d1", (each) => each.state === "done")).toMatchObject({
        name: "_report_.pdf",
        path: join(folder, "_report_.pdf"),
      });
      expect(yield* read(join(folder, "_report_.pdf"))).toBe("mine");
    }),
);

it.effect(
  "a download that was going when Browser stopped says its ending isn't known, neither in progress for good nor failed",
  () =>
    Effect.gen(function* () {
      const going = {
        id: "d1",
        url: "https://a.test/big.zip",
        name: "big.zip",
        by: { kind: "person" as const },
        state: "going" as const,
        received: 10,
        total: 100,
        risky: false,
        at: 1,
      };
      const r = yield* browserRigWith({
        "profiles.json": { profiles: [{ id: DEFAULT_ID, name: "Default", default: true }] },
        "downloads.json": {
          downloads: [
            going,
            { ...going, id: "d2", state: "held" as const },
            { ...going, id: "d3", state: "done" as const },
          ],
        },
      });
      const view = yield* r.view((each) => each.downloads.length === 3);
      expect(view?.downloads.map((each) => [each.id, each.state])).toEqual([
        ["d1", "unknown"],
        ["d2", "unknown"],
        ["d3", "done"],
      ]);
    }),
);

it.effect(
  "a download whose card waits while Download files is turned off is refused at the yes, and the agent told why",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      r.hooks.allowed.add("download");
      const asks = agent("asks");
      const { handle } = yield* agentTab(r, asks);
      r.core.download(word({ id: "d1", handle, state: "progressing", name: "notes.txt" }));
      const card = yield* r.card;
      // The person turns it off while the card waits, then says yes.
      r.hooks.allowed.delete("download");
      yield* r.answer(card, "confirmed");
      expect(yield* r.telling).toEqual({
        to: "agent-one",
        text: "Your download notes.txt was refused: “Download files” isn't allowed for Browser. Only the person can allow it, in Settings → Allowed actions. Don't retry; tell them what you wanted to do.",
      });
      yield* listed(r, "d1", (each) => each.state === "cancelled");
      expect(r.core.cancelled).toEqual(["d1"]);
    }),
);
