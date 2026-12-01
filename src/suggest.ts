// What the address bar offers as the person types: first what Enter does
// (go to the address, or search), then their open tabs, then pages they
// visited in this profile, then a search when the first was an address.
import { addressOf, searchUrl } from "./addresses.js";
import type { Visited } from "./history.js";
import type { SearchEngine } from "./model.js";
import type { Suggestion } from "./service.js";
import type { TabView } from "./view.js";

export const SUGGESTIONS = 8;
const TABS_SHOWN = 3;

const matches = (words: string[], ...fields: string[]) => {
  const haystack = fields.join(" ").toLowerCase();
  return words.every((word) => haystack.includes(word));
};

export function suggestions(
  typed: string,
  engine: SearchEngine,
  tabs: readonly TabView[],
  pages: (limit: number) => Visited[],
): Suggestion[] {
  const text = typed.trim();
  if (!text) return [];
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const first = addressOf(text, engine);
  const search: Suggestion = { kind: "search", query: text, url: searchUrl(engine, text) };
  const isSearch = first.kind === "web" && first.url === search.url;
  const lead: Suggestion =
    first.kind === "web" && !isSearch ? { kind: "go", url: first.url } : search;
  const open = tabs
    .filter((tab) => tab.url !== "about:blank" && matches(words, tab.title, tab.url))
    .slice(0, TABS_SHOWN)
    .map((tab): Suggestion => ({ kind: "tab", id: tab.id, title: tab.title, url: tab.url }));
  const openUrls = new Set(open.map((each) => (each.kind === "tab" ? each.url : "")));
  const room = SUGGESTIONS - 1 - open.length - (lead.kind === "go" ? 1 : 0);
  const visited = pages(room + open.length)
    .filter((page) => !openUrls.has(page.url) && !(lead.kind === "go" && page.url === lead.url))
    .slice(0, room)
    .map((page): Suggestion => ({ kind: "page", title: page.title, url: page.url }));
  return [lead, ...open, ...visited, ...(lead.kind === "go" ? [search] : [])];
}
