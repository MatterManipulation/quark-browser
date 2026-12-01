// What Matter's palette finds of Browser: every tab with a page. New tab is a
// declared command.
import { Palette } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { views } from "../ui/views.js";
import { shownAddress, titleOf } from "./addresses.js";
import { logged } from "./failures.js";
import { byProfile } from "./model.js";
import type { BrowserView, TabView } from "./view.js";

export type PaletteEntry = Parameters<typeof Palette.publish>[0][number];

/** Tabs in sidebar order; blank tabs have no page to find. */
export function paletteOf(view: BrowserView): PaletteEntry[] {
  const entries: PaletteEntry[] = [];
  // A profile tells rows apart only where the person keeps more than one.
  const named = view.profiles.length > 1;
  for (const group of byProfile(view.tabs, view.profiles))
    for (const tab of group.tabs)
      if (tab.url !== "about:blank") entries.push(entryOf(tab, named ? group.name : undefined));
  return entries;
}

function entryOf(tab: TabView, profile: string | undefined): PaletteEntry {
  const { host, rest } = shownAddress(tab.url);
  return {
    id: `tab:${tab.id}`,
    title: titleOf(tab.title, tab.url),
    kind: "Tab",
    detail: [profile, `${host}${rest}`].filter(Boolean).join(" · "),
    target: Palette.open(views.browse, { tab: tab.id }),
  };
}

/** Publishes what the palette finds as the view changes: Matter refusing
 * one index is logged, and the next is published all the same. */
export const indexTabs = (views: Stream.Stream<BrowserView>) =>
  Stream.runForEach(views, (view) =>
    view.ready
      ? Palette.publish(paletteOf(view)).pipe(
          Effect.catch((failure) =>
            Effect.logWarning("Browser's tabs weren't indexed").pipe(
              Effect.annotateLogs({ problem: logged(failure) }),
            ),
          ),
        )
      : Effect.void,
  );
