// A site's icon, read by its tab's own page, in the tab's profile, and handed
// on as data: a phone never loads its address (`ui/SiteMark.tsx`).
import { randomUUID } from "node:crypto";
import type { WebHandle } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { evaluate, frames, isolated, type Link } from "../devtools/link.js";
import { type Inner, need, ownLink } from "./inner.js";

const ICON_MAX_BYTES = 32_768;
const ICON_WAIT = "10 seconds";

/** Loads an image in Browser's own world, held there until it is read. */
const load = (url: string) => `new Promise((done) => {
  const icon = (globalThis.browserIcon = new Image());
  icon.onload = () => done(true);
  icon.onerror = () => done(false);
  icon.src = ${JSON.stringify(url)};
})`;

const read = Effect.fn(function* (link: Link, url: string) {
  // Marked as Browser's own, which the page's log leaves out whenever it is heard (`mirror.ts`).
  const mark = randomUUID();
  const contextId = yield* isolated(link);
  yield* link.remember((mirror) => ({ ...mirror, icon: { mark } }));
  const loaded = yield* evaluate(link, load(`${url}#${mark}`), { contextId, awaitPromise: true });
  if (!loaded) return undefined;
  yield* link.remember((mirror) =>
    mirror.icon?.mark === mark ? { ...mirror, icon: { mark, loaded: true } } : mirror,
  );
  const { main } = yield* frames(link);
  const { content } = yield* link.send<{ content: string }>("Page.getResourceContent", {
    frameId: main.id,
    url,
  });
  const bytes = Buffer.from(content, "base64");
  if (bytes.length > ICON_MAX_BYTES) return undefined;
  // A browser knows every other kind of image by its bytes.
  const type = /^\s*</.test(bytes.toString()) ? "svg+xml" : "png";
  return `data:image/${type};base64,${content}`;
});

/** The page's icon at `url`, the one it names itself; none when it can't be
 * had. Read once for each address in a profile while Browser runs, or until
 * the profile is cleared; a read that was cut short, as by its page going on,
 * is no answer. */
export const icon = Effect.fn(function* (inner: Inner, handle: WebHandle, url: string) {
  const surface = yield* need(inner, handle);
  const { core, facts } = yield* SubscriptionRef.get(surface.record);
  if (!core || facts.favicon !== url) return undefined;
  const key = `${surface.profile.id} ${url}`;
  const reading = read(ownLink(inner, surface, core.revision), url.replace(/#.*/, "")).pipe(
    Effect.timeout(ICON_WAIT),
    Effect.onError(() => Effect.sync(() => inner.icons.delete(key))),
    Effect.orElseSucceed(() => undefined),
  );
  const once = inner.icons.get(key) ?? (yield* Effect.cached(reading));
  inner.icons.set(key, once);
  return yield* once;
});

/** Drops the icons read in `profile`: one may show whose account it was. */
export const dropIcons = (inner: Inner, profile: string) =>
  Effect.sync(() => {
    for (const key of inner.icons.keys())
      if (key.startsWith(`${profile} `)) inner.icons.delete(key);
  });
