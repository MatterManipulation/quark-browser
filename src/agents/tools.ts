// What agents do in Browser, in as few tokens as the work allows: a tiny
// status, a first view of a page that says what it left out and how to get
// it, what changed after each action rather than the page again, and logs as
// summaries. Every page operation acts for the agent Matter stamped on the
// call (`Call.agent`), passed down as the actor: Browser's pages check who
// drives the tab and, as the agent's mode says, the site, and ask the person.
import type { CallAgent } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import type { Browser } from "../browser.js";
import type {
  ActInput,
  CloseInput,
  DialogInput,
  EvaluateInput,
  LogsInput,
  NavigateInput,
  OpenInput,
  RecordInput,
  ResizeInput,
  SnapshotInput,
  StatusInput,
  UploadInput,
  WaitInput,
} from "../inputs.js";
import {
  act,
  close,
  dialog,
  evaluate,
  navigate,
  open,
  openTab,
  record,
  resize,
  upload,
  waitFor,
} from "./acting.js";
import { describeCalls } from "./describing.js";
import { goesOnIn, type Inner } from "./inner.js";
import { snapshot } from "./reading.js";
import { noReads } from "./reads.js";
import { logs, status } from "./status.js";

export const makeAgentTools = (browser: typeof Browser.Service) =>
  Effect.gen(function* () {
    const inner: Inner = { browser, reads: yield* Ref.make(noReads) };
    /** Changes the page, or waits for it to change: its words read on after
     * that are of the page as it is then. */
    const changing = <A, E, R>(tab: string, work: Effect.Effect<A, E, R>) =>
      work.pipe(Effect.ensuring(goesOnIn(inner, tab, { paging: undefined })));
    return {
      describe: describeCalls(inner),
      openTab: (agent: CallAgent, url: string, profile?: string) =>
        openTab(inner, agent, url, profile),
      status: (input: StatusInput) => status(inner, input),
      open: (input: OpenInput) => open(inner, input),
      snapshot: (input: SnapshotInput) => browser.during(input.tab, snapshot(inner, input)),
      act: (input: ActInput) => changing(input.tab, browser.during(input.tab, act(inner, input))),
      upload: (input: UploadInput) =>
        changing(input.tab, browser.during(input.tab, upload(inner, input))),
      navigate: (input: NavigateInput) =>
        changing(input.tab, browser.during(input.tab, navigate(inner, input))),
      waitFor: (input: WaitInput) => changing(input.tab, waitFor(inner, input)),
      dialog: (input: DialogInput) => changing(input.tab, dialog(inner, input)),
      resize: (input: ResizeInput) => resize(inner, input),
      record: (input: RecordInput) => record(inner, input),
      close: (input: CloseInput) => close(inner, input),
      evaluate: (input: EvaluateInput) => changing(input.tab, evaluate(inner, input)),
      logs: (input: LogsInput) => logs(inner, input),
    };
  });
