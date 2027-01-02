// What is done on a page, as the rest of Browser calls it: each operation
// enters the page as an agent or as the person (`enter.ts`).
import type { WebHandle } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { driverAfter } from "../policy.js";
import {
  act,
  answerPageDialog,
  dialog,
  drawing,
  edit,
  evaluate,
  exitFullscreen,
  floatVideo,
  passkeyElsewhere,
  upload,
} from "./acting.js";
import { icon } from "./icon.js";
import { apply, change, type Inner, need } from "./inner.js";
import { carry, mark } from "./marking.js";
import type { WebControl } from "./model.js";
import { go, navigate } from "./navigating.js";
import { capture, find, framed, logs, ownPicture, snapshot, waitFor, zoom } from "./reading.js";
import { agentRecord, inspect, record, stopped } from "./recording.js";
import { syncCards } from "./requests.js";
import { agentResize, fit, resize } from "./sizing.js";
import { sourceAt } from "./source.js";
import { endDrive } from "./surface.js";

/** The person hands the page over: they drive it themselves (`take`), give
 * it back to the agent it was taken from (`resume`), or let any agent take it
 * (`release`). The person holds the page from here until an agent acts on it
 * again, and Matter applies what follows before this answers. */
const control = (inner: Inner, handle: WebHandle, control: WebControl) =>
  Effect.gen(function* () {
    const surface = yield* need(inner, handle);
    yield* change(surface, (record) => ({
      ...record,
      holder: { kind: "person" },
      driver: driverAfter(
        record.driver,
        control === "take" ? { take: { kind: "button" } } : control,
      ),
    }));
    yield* endDrive(surface);
    yield* syncCards(inner, surface);
    yield* apply(inner, surface);
  });

/** Matter's window colour, which pictures of a page with no background of
 * its own are taken over. */
const setTheme = (inner: Inner, backdrop?: string) =>
  Ref.update(inner.theme, (theme) => (backdrop ? { backdrop } : theme));

/** `operation` over one run's pages. */
const bound =
  <A extends unknown[], R>(inner: Inner, operation: (inner: Inner, ...rest: A) => R) =>
  (...rest: A): R =>
    operation(inner, ...rest);

export const makeOperations = (inner: Inner) => ({
  navigate: bound(inner, navigate),
  go: bound(inner, go),
  act: bound(inner, act),
  drawing: bound(inner, drawing),
  upload: bound(inner, upload),
  evaluate: bound(inner, evaluate),
  dialog: bound(inner, dialog),
  answerDialog: bound(inner, answerPageDialog),
  edit: bound(inner, edit),
  exitFullscreen: bound(inner, exitFullscreen),
  floatVideo: bound(inner, floatVideo),
  passkeyElsewhere: bound(inner, passkeyElsewhere),
  snapshot: bound(inner, snapshot),
  capture: bound(inner, capture),
  picture: bound(inner, ownPicture),
  icon: bound(inner, icon),
  framed: bound(inner, framed),
  waitFor: bound(inner, waitFor),
  logs: bound(inner, logs),
  find: bound(inner, find),
  zoom: bound(inner, zoom),
  resize: bound(inner, resize),
  agentResize: bound(inner, agentResize),
  fit: bound(inner, fit),
  sourceAt: bound(inner, sourceAt),
  mark: bound(inner, mark),
  carry: bound(inner, carry),
  control: bound(inner, control),
  inspect: bound(inner, inspect),
  record: bound(inner, record),
  agentRecord: bound(inner, agentRecord),
  stopped,
  setTheme: bound(inner, setTheme),
});
