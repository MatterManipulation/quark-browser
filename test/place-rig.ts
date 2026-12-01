// A computer running Browser, as a window test across computers reaches it.
import { type TestWindowPort, testWindowPort } from "@matter/testing";
import type { Download, Profile } from "../src/model.js";
import { browserService, settings } from "../src/service.js";
import type { BrowserView, TabView } from "../src/view.js";
import { DEFAULT_ID } from "./identities.js";

export const tabOf = (over: Partial<TabView> = {}): TabView => ({
  id: "babcdef01",
  profile: DEFAULT_ID,
  url: "https://shop.test/cart",
  title: "Cart",
  owner: { kind: "person" },
  driver: { kind: "free" },
  visit: 1,
  state: { state: "ready" },
  back: false,
  forward: false,
  zoom: 1,
  log: [],
  notes: [],
  ...over,
});

/** A computer running Browser with `tabs`, `windows` of its windows drawing
 * pages, and `downloads`. */
export const computer = (
  name: string,
  tabs: readonly TabView[],
  windows = 0,
  downloads: readonly Download[] = [],
  setup?: (run: TestWindowPort) => void,
  profiles: readonly Profile[] = [{ id: DEFAULT_ID, name: "Default", default: true }],
) => {
  const run = testWindowPort();
  setup?.(run);
  const view = {
    ready: true,
    started: "run-1",
    tabs,
    profiles,
    downloads,
    windows,
    grants: 0,
    agents: [],
  } as unknown as BrowserView;
  run.set(browserService.view, view);
  run.set(settings.search, "google");
  return { name, port: run, run, view };
};
