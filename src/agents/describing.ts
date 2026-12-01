import { basename } from "node:path";
import { callLine, type Describers } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { siteOf } from "../addresses.js";
import { nodeNamed } from "../reading.js";
import type { browserTools } from "../tools.js";
import type { TabView } from "../view.js";
import { current, type Inner } from "./inner.js";
import { pageKey } from "./reads.js";

/** Addresses in approval lines carry only the host, never credentials, paths or queries. */
const hostOf = (url: string) => {
  const site = siteOf(url);
  return site ? new URL(site).host : undefined;
};

// outline.ts's quoted/labelOf and preformatted rows write names with JSON.stringify.
// The regexp below selects that complete JSON string before any states or value.
const readName = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.String));

const acts = {
  click: "Click",
  "double-click": "Double-click",
  "right-click": "Right-click",
  hover: "Hover over",
};

export const describeCalls = (inner: Inner) => {
  const onTab = (id: string, say: (host: string, tab: TabView) => string | undefined) =>
    inner.browser.tab(id).pipe(
      Effect.map((tab) => {
        const host = hostOf(tab.url);
        return host ? say(host, tab) : undefined;
      }),
      Effect.catchTag("TAB_NOT_FOUND", () => Effect.succeed(undefined)),
    );
  /** Use the same document and ref lookup as acting does. A label's value
   * suffix is omitted: it can hold text previously typed into the field. */
  const element = (tab: string, ref: string | undefined) =>
    Effect.gen(function* () {
      if (!ref) return undefined;
      const reading = yield* current(inner, tab);
      if (!reading) return undefined;
      const node = nodeNamed((yield* Ref.get(inner.reads)).naming, pageKey(tab, reading), ref);
      if (node === undefined) return undefined;
      for (const line of reading.latest?.lines ?? []) {
        if (line.node === node || line.at === node) {
          const name = /^"(?:[^"\\]|\\.)*"/.exec(line.label)?.[0];
          return name ? `${line.role} "${readName(name)}"` : line.role;
        }
        const link = line.parts?.find((part) => typeof part !== "string" && part.node === node);
        if (link && typeof link !== "string") return `link “${link.name}”`;
      }
      return undefined;
    });
  return {
    open: ({ url }) => {
      const host = hostOf(url);
      return Effect.succeed(host ? callLine`Open ${host}` : undefined);
    },
    act: (input) =>
      Effect.gen(function* () {
        const target = yield* element(input.tab, input.ref);
        const to = input.action === "drag" ? yield* element(input.tab, input.to) : undefined;
        const at =
          target ??
          (input.x !== undefined && input.y !== undefined
            ? `point ${input.x}, ${input.y}`
            : undefined);
        const on = at ?? "the page";
        return yield* onTab(input.tab, (host) => {
          switch (input.action) {
            case "type": {
              const text = input.text ?? "";
              if (input.replace)
                return input.submit
                  ? callLine`Replace ${on} with "${text}" on ${host} and submit`
                  : callLine`Replace ${on} with "${text}" on ${host}`;
              return input.submit
                ? callLine`Type "${text}" into ${on} on ${host} and submit`
                : callLine`Type "${text}" into ${on} on ${host}`;
            }
            case "select": {
              const values = input.values?.map((value) => `"${value}"`).join(", ") ?? "an option";
              return callLine`Choose ${values} in ${on} on ${host}`;
            }
            case "press": {
              const key = input.key ?? "a key";
              return target
                ? callLine`Press ${key} in ${target} on ${host}`
                : callLine`Press ${key} on ${host}`;
            }
            case "scroll": {
              const direction = input.direction ?? "down";
              return target
                ? callLine`Scroll ${direction} in ${target} on ${host}`
                : callLine`Scroll ${direction} on ${host}`;
            }
            case "drag":
              return callLine`Drag ${on} to ${to ?? "the page"} on ${host}`;
            default:
              return at
                ? callLine`${acts[input.action]} ${at} on ${host}`
                : callLine`${acts[input.action]} on ${host}`;
          }
        });
      }).pipe(Effect.catchTag("TAB_NOT_FOUND", () => Effect.succeed(undefined))),
    upload: (input) =>
      Effect.gen(function* () {
        const target = yield* element(input.tab, input.ref);
        const files = input.files.map((file) => basename(file)).join(", ");
        return yield* onTab(
          input.tab,
          (host) => callLine`Upload ${files} to ${target ?? "the file field"} on ${host}`,
        );
      }).pipe(Effect.catchTag("TAB_NOT_FOUND", () => Effect.succeed(undefined))),
    navigate: ({ tab, to }) =>
      onTab(tab, (host) => {
        if (to === "reload") return callLine`Reload ${host}`;
        if (to === "back" || to === "forward") return callLine`Go ${to} in ${host}`;
        const destination = hostOf(to);
        return destination ? callLine`Go to ${destination} from ${host}` : undefined;
      }),
    dialog: ({ tab, accept }) =>
      onTab(tab, (host, page) =>
        page.dialog
          ? callLine`${accept ? "Accept" : "Dismiss"} "${page.dialog.message}" on ${host}`
          : callLine`${accept ? "Accept" : "Dismiss"} the dialog on ${host}`,
      ),
    resize: ({ tab, size }) =>
      onTab(tab, (host) => {
        const sizing =
          typeof size === "string"
            ? size === "window"
              ? "the window's size"
              : `${size} size`
            : `${size.width} × ${size.height}${size.mobile ? " with touch" : ""}`;
        return callLine`Resize ${host} to ${sizing}`;
      }),
    record: ({ tab, action }) =>
      onTab(tab, (host) => callLine`${action === "start" ? "Start" : "Stop"} recording ${host}`),
    close: ({ tab }) => onTab(tab, (host) => callLine`Close ${host}`),
    evaluate: ({ tab, script }) =>
      onTab(tab, (host) => callLine`Run a script on ${host}: ${script}`),
  } satisfies Describers<typeof browserTools>;
};
