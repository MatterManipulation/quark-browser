// Browser's agent tools changing a page: actions answered by what changed,
// navigations by where they ended, dialogs, the agent shown at work, and
// what the person's taking a tab tells it. An agent never brings a tab
// forward, and acts only in what it may.
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { PROMPT_ASKED } from "../src/devtools/guards.js";
import { pageOf } from "../src/tabs/state.js";
import { viewSchema } from "../src/view.js";
import { browserRig } from "./browser-rig.js";
import { BUTTON, FIELD } from "./core.js";
import { agent, codeOf, through } from "./rig.js";
import { handleIn, open } from "./tools-rig.js";

const own = agent("own");
const other = agent("own", "agent-two");
const _AGENT = { id: "agent-one", name: "Matter's agent" };

/** Runs `then` as the page takes the agent's click. */
const onClick = (then: () => void) => (sent: { method: string; params: Record<string, unknown> }) =>
  Effect.sync(() => {
    if (sent.method === "Input.dispatchMouseEvent" && sent.params.type === "mouseReleased") then();
  });

it.effect(
  "an action answers what it changed, by short refs, and its pages get the DOM nodes they name",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const handle = yield* handleIn(r, tab);
      const act = (input: Omit<Parameters<typeof r.tools.act>[0], "tab">) =>
        through(r.calling(own, r.tools.act({ tab, ...input })));
      const changed = yield* act({ action: "click", ref: "e1", element: "Sign in" });
      expect(changed.split("\n").slice(0, 2)).toEqual([
        "Changed since s1 (now snapshot s2):",
        '~ e1 button "Sign out"',
      ]);
      expect(changed).toContain("Signed in.");
      expect(r.core.page(handle).clicked).toEqual([BUTTON]);
      expect(
        yield* act({ action: "type", ref: "e3", text: "sam@example.com", element: "Email" }),
      ).toBe("Nothing on the page changed (snapshot s3).");
      expect(r.core.page(handle).typed).toEqual([{ node: FIELD, text: "sam@example.com" }]);
      const before = r.core.inputs().length;
      yield* act({ action: "press", key: "Control+Enter" });
      yield* act({ action: "scroll", direction: "up" });
      const sent = r.core
        .inputs()
        .slice(before)
        .map((each) => each.params);
      // Control is 2 among DevTools' modifiers.
      expect(sent).toContainEqual(expect.objectContaining({ key: "Enter", modifiers: 2 }));
      expect(sent).toContainEqual(expect.objectContaining({ type: "mouseWheel", deltaY: -600 }));
      yield* act({ action: "hover", ref: "e3", element: "Email" });
      expect((yield* r.browser.tab(tab)).log.map((line) => line.text)).toEqual([
        "Opened a.test",
        "Clicked “Sign in”",
        "Typed into “Email”",
        "Pressed Control+Enter",
        "Scrolled up",
        "Moved the pointer over “Email”",
      ]);
    }),
);

it.effect(
  "where an agent last acted reaches the windows as the view says it, with nothing Matter would refuse",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      yield* through(
        r.calling(own, r.tools.act({ tab, action: "click", ref: "e1", element: "Sign in" })),
      );
      const shown = yield* r.browser.tab(tab);
      expect(shown.pointer).toBeDefined();
      // Matter's host holds a state strictly: a key its schema doesn't name is refused.
      const read = Schema.decodeUnknownExit(viewSchema.fields.tabs, { onExcessProperty: "error" });
      expect(Exit.isSuccess(read([shown]))).toBe(true);
    }),
);

it.effect("a ref from an earlier page names nothing in the next, and its refs are new", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, own);
    const moved = yield* through(
      r.calling(own, r.tools.navigate({ tab, to: "https://a.test/next" })),
    );
    // e1 named the old page's button: the same DOM node of the next page is e4.
    expect(moved).toContain('e4 button "Sign in"');
    for (const ref of ["e1", "e99"])
      expect(yield* codeOf(r.calling(own, r.tools.act({ tab, action: "click", ref })))).toBe(
        "REF_UNKNOWN",
      );
    expect(r.core.inputs()).toEqual([]);
  }),
);

it.effect("Matter's refusal reaches the agent as it is: another agent's tab, or the person's", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, own);
    yield* r.calling(other, r.tools.snapshot({ tab }));
    expect(yield* codeOf(r.calling(other, r.tools.act({ tab, action: "click", ref: "e1" })))).toBe(
      "WEB_NOT_YOURS",
    );
    r.core.personInput(yield* handleIn(r, tab));
    yield* r.settled(tab);
    expect(yield* codeOf(r.calling(own, r.tools.act({ tab, action: "click", ref: "e1" })))).toBe(
      "WEB_PERSON_DRIVING",
    );
    expect(r.core.inputs()).toEqual([]);
  }),
);

it.effect("act and navigate say what's missing before Matter is asked; only web addresses go", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, own);
    for (const input of [
      { tab, action: "type" as const, ref: "e1" },
      { tab, action: "type" as const, text: "x" },
      { tab, action: "click" as const },
      { tab, action: "press" as const, key: "Hyper+A" },
    ])
      expect(yield* codeOf(r.calling(own, r.tools.act(input)))).toBe("INVALID_INPUT");
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "chrome://settings"])
      expect(yield* codeOf(r.calling(own, r.tools.open({ url })))).toBe("ADDRESS_REFUSED");
    expect(yield* codeOf(r.calling(own, r.tools.navigate({ tab, to: "data:text/html,x" })))).toBe(
      "ADDRESS_REFUSED",
    );
    expect(yield* r.browser.tabs).toHaveLength(1);
    expect(r.core.inputs()).toEqual([]);
  }),
);

it.effect(
  "an agent works a new, empty tab by going somewhere; reading it first says it's empty",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const profile = (yield* r.browser.defaultProfile).id;
      const id = yield* r.browser.open({ url: "about:blank", profile, owner: { kind: "person" } });
      expect(yield* codeOf(r.calling(own, r.tools.snapshot({ tab: id })))).toBe("TAB_EMPTY");
      expect(r.core.pages.size).toBe(0);
      const now = yield* through(
        r.calling(own, r.tools.navigate({ tab: id, to: "https://a.test/" })),
      );
      expect(now).toContain('button "Sign in"');
      const page = r.core.page(yield* handleIn(r, id));
      expect([page.state.profile, page.url]).toEqual([
        { id: profile, kind: "persistent" },
        "https://a.test/",
      ]);
      expect(r.core.pages.size).toBe(1);
    }),
);

it.effect(
  "an agent closes a tab it opened, hearing nothing of it; another agent's or the person's stays open",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab: mine } = yield* open(r, own);
      const person = yield* r.tab("https://b.test/");
      expect(yield* codeOf(r.calling(other, r.tools.close({ tab: mine })))).toBe("TAB_NOT_YOURS");
      expect(yield* codeOf(r.calling(own, r.tools.close({ tab: person })))).toBe("TAB_NOT_YOURS");
      // One of its own the person took over is theirs to close.
      const { tab: taken } = yield* open(r, own);
      yield* r.pages.control(yield* handleIn(r, taken), "take");
      yield* r.until(taken, (tab) => pageOf(tab)?.driver.kind === "person");
      expect(yield* codeOf(r.calling(own, r.tools.close({ tab: taken })))).toBe("TAB_IN_USE");
      const told = r.told.length;
      expect(yield* r.calling(own, r.tools.close({ tab: mine }))).toBe(`Closed tab ${mine}.`);
      expect((yield* r.browser.tabs).map((tab) => tab.id)).toEqual([person, taken]);
      yield* r.settled(person);
      expect(r.told).toHaveLength(told);
    }),
);

it.effect(
  "an action logs the page's own name for what it acted on, and says when the page was still busy",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      // A page that never finishes loading.
      const { tab } = yield* open(r, own, "https://a.test/slow");
      const said = yield* through(
        r.calling(
          own,
          r.tools.act({ tab, action: "click", ref: "e1", element: "the blue button" }),
        ),
      );
      expect(said).toContain("The page is still loading: more may come.");
      expect((yield* r.browser.tab(tab)).log.at(-1)?.text).toBe("Clicked “Sign in”");
    }),
);

it.effect(
  "an agent whose action opened a window of the page's is told to ask the person, who alone can use it",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const handle = yield* handleIn(r, tab);
      r.core.knobs.after = onClick(() =>
        r.core.emit({
          type: "cdp",
          handle,
          method: "Page.windowOpen",
          params: { url: "https://accounts.test/signin?client=x", windowFeatures: ["popup"] },
        }),
      );
      const said = yield* through(
        r.calling(
          own,
          r.tools.act({ tab, action: "click", ref: "e1", element: "Continue with Provider" }),
        ),
      );
      expect(said).toContain(
        "The page opened a window of its own on accounts.test, which only the person can use: ask them to finish there (signing in, say), then take a snapshot.",
      );
    }),
);

it.effect(
  "an agent is told what a navigation reached, and what an action did beyond the page",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const handle = yield* handleIn(r, tab);
      const go = (to: string) => through(r.calling(own, r.tools.navigate({ tab, to })));
      expect(yield* go("https://a.test/report.csv")).toMatch(
        /^It became a download, report\.csv: the page stayed at a\.test/,
      );
      expect(yield* go("https://a.test/never")).toMatch(
        /^It stayed at a\.test · https:\/\/a\.test\/: nothing came in the page's place within 15 s\./,
      );
      const failing = yield* go("https://a.test/500");
      expect(failing).toContain("The server answered 500.");
      const ref = failing.match(/(e\d+) button "Sign in"/)?.[1] as string;
      r.core.page(handle).invalid = { field: "Date", message: "Please fill in this field." };
      r.core.knobs.after = onClick(() =>
        r.core.emit({ type: "popup", handle, url: "https://a.test/new", background: false }),
      );
      const acted = yield* through(r.calling(own, r.tools.act({ tab, action: "click", ref })));
      expect(acted).toContain("The page opened a new tab on https://a.test/new: status lists it.");
      expect(acted).toContain('The form didn\'t submit: "Date" says "Please fill in this field."');
    }),
);

it.effect(
  "an agent answers a dialog its action opened, in the action or next, and is told what it answered",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const handle = yield* handleIn(r, tab);
      const said = (method: string, params: Record<string, unknown>) =>
        r.core.emit({ type: "cdp", handle, method, params });
      // The page's next click opens what `next` says; an answer closes its dialog.
      let next: () => void = () => undefined;
      r.core.knobs.after = (sent) =>
        Effect.sync(() => {
          if (sent.method === "Page.handleJavaScriptDialog")
            said("Page.javascriptDialogClosed", { result: !!sent.params.accept });
          if (sent.method === "Input.dispatchMouseEvent" && sent.params.type === "mouseReleased")
            next();
        });
      const click = (dialog?: { accept: boolean }) =>
        through(
          r.calling(
            own,
            r.tools.act({ tab, action: "click", ref: "e1", ...(dialog ? { dialog } : {}) }),
          ),
        );
      const opens = (type: string, message: string) => () =>
        said("Page.javascriptDialogOpening", { type, message });
      // Answered in the same call as the click that opened it.
      next = opens("confirm", "Proceed?");
      expect(yield* click({ accept: true })).toContain(
        'A confirm opened: "Proceed?". Accepted it.',
      );
      next = opens("alert", "Saved");
      expect(yield* click()).toBe('An alert dialog opened: "Saved". Answer it with dialog.');
      // Nor does a look: the page answers nothing, its size even, until then.
      const before = r.core.knobs.instead;
      r.core.knobs.instead = ({ method }) =>
        method === "Page.handleJavaScriptDialog" ? undefined : Effect.never;
      expect(yield* r.calling(own, r.tools.snapshot({ tab }))).toContain(
        'alert dialog waits: "Saved". Answer it with dialog.',
      );
      r.core.knobs.instead = before;
      // A picture waits for nothing: the dialog holds the page, said at once.
      const refused = yield* Effect.flip(r.calling(own, r.tools.snapshot({ tab, image: true })));
      expect(refused).toMatchObject({
        code: "WEB_DIALOG_OPEN",
        message:
          'An alert dialog holds the page: "Saved". It draws no picture until the dialog is answered.',
      });
      // Status says what waits, in its words; it is answered next, and told what it was.
      expect(yield* r.calling(own, r.tools.status({}))).toContain(`· alert dialog waits: "Saved"`);
      expect(yield* r.calling(own, r.tools.dialog({ tab, accept: true }))).toBe(
        'Accepted the alert "Saved".',
      );
      yield* r.until(tab, (each) => each.page.state === "open" && !each.page.now?.dialog);
      expect(yield* codeOf(r.calling(own, r.tools.dialog({ tab, accept: true })))).toBe(
        "NO_DIALOG",
      );
      // A handler that throws says so, by the page's own words.
      next = () => {
        for (let n = 0; n < 2; n++)
          said("Runtime.consoleAPICalled", {
            type: "error",
            args: [{ value: "Uncaught TypeError: boom is not a function" }],
          });
      };
      expect(yield* click()).toContain(
        'The page logged 2 errors as it was acted on: "Uncaught TypeError: boom is not a function". logs (console) says more.',
      );
      // A prompt is no one's to answer: the page got nothing.
      next = () =>
        said("Runtime.consoleAPICalled", {
          type: "log",
          args: [
            { value: PROMPT_ASKED },
            { value: JSON.stringify({ message: "Your name?", defaultText: "x" }) },
          ],
        });
      expect(yield* click()).toContain(
        'The page asked "Your name?" in a prompt, which Browser can\'t answer: the page got no answer.',
      );
    }),
);

it.effect(
  "an action that scrolls the page says where it is now, though nothing on it changed",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      let scrollY = 0;
      r.core.knobs.after = (sent) =>
        Effect.sync(() => {
          if (sent.method === "Input.dispatchKeyEvent" && sent.params.key === "End")
            scrollY = 4_200;
        });
      r.core.knobs.instead = ({ method }) =>
        method === "Page.getLayoutMetrics"
          ? Effect.succeed({
              cssVisualViewport: { clientWidth: 1000, clientHeight: 700, pageX: 0, pageY: scrollY },
              cssLayoutViewport: { pageX: 0, pageY: scrollY, clientWidth: 1000 },
              layoutViewport: { clientWidth: 1000 },
            })
          : undefined;
      expect(
        yield* through(r.calling(own, r.tools.act({ tab, action: "press", key: "End" }))),
      ).toMatch(/^Scrolled to 4200 px from the page's top \(snapshot s\d+\)\.$/);
    }),
);

it.effect(
  "an answer that didn't wait for the page's own changes says the page was still busy; a quiet page's doesn't",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const busy = "The page was still busy: more may change.";
      const hover = through(r.calling(own, r.tools.act({ tab, action: "hover", ref: "e1" })));
      expect(yield* hover).not.toContain(busy);
      r.core.knobs.instead = ({ method, params }) =>
        method === "Runtime.evaluate" && /function \(needMs/.test(String(params.expression))
          ? Effect.succeed({
              result: { value: { done: true, idle: 120, active: false, steady: true } },
            })
          : undefined;
      expect(yield* hover).toContain(busy);
    }),
);
