// What a tab is now, in one line: whoever holds it reads it beside its box,
// and a phone's list under its name.
import { titleOf } from "./addresses.js";
import { sentence } from "./model.js";
import type { TabView } from "./view.js";

/** A title or status Matter takes: one line of 200 characters at most, a
 * character a code point, never cut inside one. */
const LINE = 200;
const line = (text: string) => {
  const points = [...text.replace(/\s+/g, " ").trim()];
  return points.length > LINE ? `${points.slice(0, LINE - 1).join("")}…` : points.join("");
};

export interface TabDescribed {
  readonly title: string;
  readonly status?: string;
  readonly needsYou?: true;
}

/** What the tab is now, as whoever holds it reads it beside its box. */
export function describedTab(tab: TabView): TabDescribed {
  const title = line(titleOf(tab.title, tab.url));
  if (tab.dialog) return { title, status: "The page asks you something", needsYou: true };
  if (tab.permission) return { title, status: "The page asks for permission", needsYou: true };
  if (tab.driver.kind === "agent")
    return { title, status: line(`${sentence(tab.driver.agent.name)} is working here`) };
  if (tab.state.state === "loading") return { title, status: "Loading" };
  if (tab.state.state === "failed")
    return { title, status: line(`Didn't load: ${tab.state.problem.message}`) };
  return { title };
}
