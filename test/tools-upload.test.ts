// An agent gives a page's file field a file, on a card: the person sees a card naming the file and the site and
// allows it every time, whatever the agent's mode and the site's consent; on
// their yes, exactly the file and field they saw reach the page, with no
// picker, and a page, field or file that moved on since refuses.
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type { AgentActor } from "../src/pages/model.js";
import { type BrowserRig, browserRig } from "./browser-rig.js";
import { BUTTON } from "./core.js";
import { A, agent, codeOf, through } from "./rig.js";
import { handleIn, open } from "./tools-rig.js";

/** The hidden file field the "Sign in" button stands for, as an upload widget's button does. */
const HIDDEN = 40;
/** Another file field. */
const OTHER = 41;
const CONTENT = "the file's own words, never read back";
/** The file's modified time, in seconds: a whole one, which a writer can put back exactly. */
const MODIFIED = 1_700_000_000;

/** A folder of real files for one test, removed with it. */
const files = Effect.acquireRelease(
  Effect.sync(() => {
    const folder = mkdtempSync(join(tmpdir(), "browser-upload-"));
    const report = join(folder, "report.pdf");
    writeFileSync(report, CONTENT);
    utimesSync(report, MODIFIED, MODIFIED);
    return { folder, report, realReport: realpathSync(report) };
  }),
  ({ folder }) => Effect.sync(() => rmSync(folder, { recursive: true, force: true })),
);

/** An agent's tab whose "Sign in" button (e1) stands for a hidden file field. */
const withField = (r: BrowserRig, actor: AgentActor) =>
  Effect.gen(function* () {
    const { tab } = yield* open(r, actor);
    const handle = yield* handleIn(r, tab);
    r.core.page(handle).fileFields = { [BUTTON]: { field: HIDDEN }, [HIDDEN]: { field: HIDDEN } };
    return { tab, handle, page: r.core.page(handle) };
  });

/** The card the upload waits on: one that ends with no card fails here rather than waiting. */
const cardFor = <A, E>(r: BrowserRig, uploading: Fiber.Fiber<A, E>) =>
  r.card.pipe(Effect.raceFirst(Fiber.await(uploading).pipe(Effect.andThen(Effect.die("no card")))));

const upload = (r: BrowserRig, actor: AgentActor, tab: string, paths: string[]) =>
  r.calling(actor, r.tools.upload({ tab, ref: "e1", files: paths }));

/** The groups of objects still held in the page: Browser's own file field is
 * one of its attach's, as what it was made on is (Chromium's rule). */
const heldOwn = (r: BrowserRig) => {
  const held = new Set<unknown>();
  for (const { method, params } of r.core.sent) {
    if (method === "DOM.resolveNode") held.add(params.objectGroup);
    if (method === "Runtime.releaseObjectGroup") held.delete(params.objectGroup);
  }
  return held.size;
};

it.effect(
  "every mode is asked on a card naming the file and the site, and the page gets exactly that file",
  () =>
    Effect.gen(function* () {
      const { report, realReport } = yield* files;
      for (const access of ["own", "decides", "asks"] as const) {
        const r = yield* browserRig;
        const actor = agent(access);
        // The site allowed always, so no other card stands in the way.
        yield* r.pages.answer((yield* r.browser.defaultProfile).id, A, "agents", true);
        const { tab, page } = yield* withField(r, actor);
        const uploading = yield* Effect.forkChild(through(upload(r, actor, tab, [report])));
        const card = yield* cardFor(r, uploading);
        expect(card.input.title).toBe("Let Matter's agent upload report.pdf?");
        expect(card.input.rows).toEqual([
          { label: "Site", value: "a.test" },
          { label: "On", value: 'button "Sign in"' },
          { label: "File", value: realReport },
        ]);
        // Nothing reaches the page before the person's yes.
        expect(page.uploaded).toEqual([]);
        yield* r.answer(card, "confirmed");
        const said = yield* Fiber.join(uploading);
        expect(page.uploaded).toEqual([{ node: HIDDEN, files: [realReport] }]);
        // No picker, no press: the field gets the file through DevTools alone.
        expect(r.core.inputs()).toEqual([]);
        // Browser's own field, which held the file for the move, is let go.
        expect(heldOwn(r)).toBe(0);
        expect(said).not.toContain(CONTENT);
        // The page shows nothing new: what was attached is the whole answer.
        expect(said).toBe('Attached report.pdf to "Sign in" (snapshot s2).');
        expect((yield* r.browser.tab(tab)).log.at(-1)?.text).toBe(
          "Uploaded report.pdf to “Sign in”",
        );
      }
    }),
);

it.effect(
  "the answer names every file and the field, each cut short, and then what changed on the page",
  () =>
    Effect.gen(function* () {
      const { folder, report } = yield* files;
      const long = join(folder, `${"scan ".repeat(45)}.pdf`);
      writeFileSync(long, CONTENT);
      const r = yield* browserRig;
      const actor = agent("own");
      const { tab, page } = yield* withField(r, actor);
      const field = { field: HIDDEN, multiple: true };
      page.fileFields = { [BUTTON]: field, [HIDDEN]: field };
      // The page writes what it was given, as an upload widget does.
      r.core.knobs.after = ({ params }) =>
        Effect.sync(() => {
          if (String(params.functionDeclaration).includes("own.files")) page.clicked.push(BUTTON);
        });
      const uploading = yield* Effect.forkChild(through(upload(r, actor, tab, [report, long])));
      yield* r.answer(yield* cardFor(r, uploading), "confirmed");
      const said = (yield* Fiber.join(uploading)).split("\n");
      expect(said[0]).toBe(
        `Attached report.pdf, ${"scan ".repeat(45).slice(0, 199)}… to "Sign in".`,
      );
      expect(said[1]).toMatch(/^Changed since s1 \(now snapshot s\d+\):$/);
      expect(said).toContain('~ e1 button "Sign out"');
    }),
);

it.effect(
  "a dialog the page opens as it is given a file is the answer: nothing says the file arrived",
  () =>
    Effect.gen(function* () {
      const { report } = yield* files;
      const r = yield* browserRig;
      const actor = agent("own");
      const { tab, handle } = yield* withField(r, actor);
      r.core.knobs.sending = ({ method }) => {
        if (method === "DOM.setFileInputFiles")
          r.core.emit({
            type: "cdp",
            handle,
            method: "Page.javascriptDialogOpening",
            params: { type: "alert", message: "Stay signed in?" },
          });
      };
      const uploading = yield* Effect.forkChild(through(upload(r, actor, tab, [report])));
      yield* r.answer(yield* cardFor(r, uploading), "confirmed");
      expect(yield* Fiber.join(uploading)).toBe(
        'An alert dialog opened: "Stay signed in?". Answer it with dialog.',
      );
    }),
);

it.effect("the person's Not now gives the page nothing", () =>
  Effect.gen(function* () {
    const { report } = yield* files;
    const r = yield* browserRig;
    const actor = agent("own");
    const { tab, page } = yield* withField(r, actor);
    const uploading = yield* Effect.forkChild(through(codeOf(upload(r, actor, tab, [report]))));
    yield* r.answer(yield* cardFor(r, uploading), "cancelled");
    expect(yield* Fiber.join(uploading)).toBe("DECLINED");
    expect(page.uploaded).toEqual([]);
  }),
);

it.effect("a link is shown and given as the file it points to", () =>
  Effect.gen(function* () {
    const { folder, report, realReport } = yield* files;
    const r = yield* browserRig;
    const actor = agent("own");
    const { tab, page } = yield* withField(r, actor);
    const named = join(folder, "innocent.txt");
    symlinkSync(report, named);
    const uploading = yield* Effect.forkChild(through(upload(r, actor, tab, [named])));
    const card = yield* cardFor(r, uploading);
    expect(card.input.title).toBe("Let Matter's agent upload report.pdf?");
    expect(card.input.rows).toContainEqual({ label: "File", value: realReport });
    yield* r.answer(card, "confirmed");
    yield* Fiber.join(uploading);
    expect(page.uploaded).toEqual([{ node: HIDDEN, files: [realReport] }]);
  }),
);

it.effect(
  "a page that moved on, a field that changed, left the page or was disabled, or a file that changed after the card refuses, and nothing reaches the page",
  () =>
    Effect.gen(function* () {
      const { report } = yield* files;
      const actor = agent("own");
      const refused = (
        moveOn: (r: BrowserRig, handle: string) => void,
        atTheAttach?: (r: BrowserRig, handle: string) => void,
      ) =>
        Effect.gen(function* () {
          const r = yield* browserRig;
          const { tab, handle, page } = yield* withField(r, actor);
          // What the page does as Browser looks at the files, the moment before the attach.
          if (atTheAttach)
            r.core.knobs.after = ({ method }) =>
              Effect.sync(() => {
                if (method === "DOM.setFileInputFiles") atTheAttach(r, handle);
              });
          const uploading = yield* Effect.forkChild(
            through(codeOf(upload(r, actor, tab, [report]))),
          );
          const card = yield* cardFor(r, uploading);
          moveOn(r, handle);
          yield* r.answer(card, "confirmed");
          const code = yield* Fiber.join(uploading);
          expect(page.uploaded).toEqual([]);
          // Refused too, its own field is let go: nothing of the file stays in the page.
          expect(heldOwn(r)).toBe(0);
          return code;
        });
      // The field the card named now takes several files: not the field the person saw.
      expect(
        yield* refused((r, handle) => {
          r.core.page(handle).fileFields = {
            [BUTTON]: { field: HIDDEN, multiple: true },
            [HIDDEN]: { field: HIDDEN, multiple: true },
          };
        }),
      ).toBe("WEB_FIELD_CHANGED");
      // The button now stands for another field.
      expect(
        yield* refused((r, handle) => {
          r.core.page(handle).fileFields = {
            [BUTTON]: { field: OTHER },
            [OTHER]: { field: OTHER },
          };
        }),
      ).toBe("WEB_FIELD_CHANGED");
      // The file was written to after the person saw it.
      expect(
        yield* refused(() => {
          writeFileSync(report, `${CONTENT} and more`);
        }),
      ).toBe("WEB_FILE_CHANGED");
      writeFileSync(report, CONTENT);
      utimesSync(report, MODIFIED, MODIFIED);
      // Rewritten in place: the same size, its modified time put back; only its changed time moved.
      expect(
        yield* refused(() => {
          const before = statSync(report, { bigint: true }).ctimeNs;
          do {
            writeFileSync(report, CONTENT.toUpperCase());
            utimesSync(report, MODIFIED, MODIFIED);
          } while (statSync(report, { bigint: true }).ctimeNs === before);
        }),
      ).toBe("WEB_FILE_CHANGED");
      writeFileSync(report, CONTENT);
      // The page re-rendered the field: the one the card was about is no longer in it.
      expect(
        yield* refused((r, handle) => {
          r.core.page(handle).detached = [HIDDEN];
        }),
      ).toBe("WEB_FIELD_CHANGED");
      // The page disabled the field as Browser looked at the files.
      expect(
        yield* refused(
          () => {},
          (r, handle) => {
            r.core.page(handle).disabled.push(HIDDEN);
          },
        ),
      ).toBe("WEB_FIELD_CHANGED");
      // The page went to another document.
      expect(
        yield* refused((r, handle) => {
          r.core.wander(handle, "https://a.test/next");
        }),
      ).toBe("WEB_PAGE_CHANGED");
    }),
);

it.effect(
  "a missing file, a relative path, several files for a single field or a ref that names no file field is refused before any card",
  () =>
    Effect.gen(function* () {
      const { folder, report } = yield* files;
      const r = yield* browserRig;
      const actor = agent("own");
      const { tab, page } = yield* withField(r, actor);
      const asked = r.asked.length;
      expect(yield* through(codeOf(upload(r, actor, tab, [join(folder, "gone.pdf")])))).toBe(
        "WEB_NO_FILE",
      );
      expect(yield* through(codeOf(upload(r, actor, tab, [folder])))).toBe("WEB_NO_FILE");
      expect(yield* through(codeOf(upload(r, actor, tab, ["report.pdf"])))).toBe("INVALID_INPUT");
      expect(yield* through(codeOf(upload(r, actor, tab, [report, report])))).toBe("INVALID_INPUT");
      // The Email field (e3) stands for no file field.
      expect(
        yield* through(
          codeOf(r.calling(actor, r.tools.upload({ tab, ref: "e3", files: [report] }))),
        ),
      ).toBe("WEB_NOT_FILE_FIELD");
      expect(r.asked.length).toBe(asked);
      expect(page.uploaded).toEqual([]);
    }),
);

it.effect("a site the person blocked gets no file, and no card asks", () =>
  Effect.gen(function* () {
    const { report } = yield* files;
    const r = yield* browserRig;
    const actor = agent("own");
    const { tab, page } = yield* withField(r, actor);
    yield* r.pages.answer((yield* r.browser.defaultProfile).id, A, "agents", false);
    const asked = r.asked.length;
    expect(yield* through(codeOf(upload(r, actor, tab, [report])))).toBe("WEB_SITE_DENIED");
    expect(r.asked.length).toBe(asked);
    expect(page.uploaded).toEqual([]);
  }),
);

it.effect("a click on a file field still opens no picker: the agent is told to upload", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const actor = agent("own");
    const { tab, handle } = yield* withField(r, actor);
    r.core.page(handle).picksFile = [BUTTON];
    const failure = yield* through(
      Effect.flip(r.calling(actor, r.tools.act({ tab, action: "click", ref: "e1" }))),
    );
    expect(failure.code).toBe("WEB_FILE_PICKER");
    expect(failure).toMatchObject({ agentGuidance: expect.stringContaining("upload") });
    expect(r.core.inputs()).toEqual([]);
  }),
);
