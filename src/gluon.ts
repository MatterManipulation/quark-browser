// Each tab as a gluon of kind `tab`, held in another quark and drawn there
// by Browser (`ui/TabGluon.tsx`): how Matter's picker finds one, how it is
// described as it is now, and which held tabs Matter is told changed.
// Holding grants nothing: an agent reads a tab through Browser's tools.
import { Gluons } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { titleOf } from "./addresses.js";
import { describedTab } from "./described.js";
import type { TabView } from "./view.js";

export const TAB_KIND = "tab";
export const TabGluon = Gluons.of(TAB_KIND);

/** The tabs a search finds, by title or address, in the person's order. */
export function foundTabs(tabs: readonly TabView[], query: string | undefined, limit: number) {
  const words = query?.trim().toLowerCase();
  const found = words
    ? tabs.filter(
        (tab) =>
          titleOf(tab.title, tab.url).toLowerCase().includes(words) ||
          tab.url.toLowerCase().includes(words),
      )
    : tabs;
  return {
    items: found.slice(0, limit).map((tab) => ({ id: tab.id, title: describedTab(tab).title })),
    more: found.length > limit,
  };
}

const describedKey = (tab: TabView) => JSON.stringify(describedTab(tab));

/** Tabs that appeared, closed or changed what a holder reads. */
export function changedTabs(before: readonly TabView[], after: readonly TabView[]): string[] {
  const was = new Map(before.map((tab) => [tab.id, describedKey(tab)]));
  const now = new Map(after.map((tab) => [tab.id, describedKey(tab)]));
  return [...new Set([...was.keys(), ...now.keys()])].filter((id) => was.get(id) !== now.get(id));
}

/** Tells Matter of each tab that changed for whoever holds it, as the tabs change. */
export const followTabs = (tabs: Stream.Stream<readonly TabView[]>) =>
  Effect.gen(function* () {
    const last = yield* Ref.make<readonly TabView[]>([]);
    yield* Stream.runForEach(tabs, (now) =>
      Ref.getAndSet(last, now).pipe(
        Effect.flatMap((before) =>
          Effect.forEach(changedTabs(before, now), (id) => Gluons.changed(TAB_KIND, id), {
            discard: true,
          }),
        ),
      ),
    );
  });
