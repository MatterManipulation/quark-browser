// @vitest-environment jsdom
// A page's full screen, as Browser gives it: the script every page runs,
// read in a document as the page sees it.
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  FULLSCREEN,
  FULLSCREEN_EXIT,
  FULLSCREEN_OFF,
  FULLSCREEN_ON,
} from "../src/devtools/guards.js";

type Fullscreen = Document & {
  fullscreenElement: Element | null;
  webkitFullscreenElement: Element | null;
  fullscreenEnabled: boolean;
  exitFullscreen(): Promise<void>;
};
const page = document as Fullscreen;
const said: unknown[] = [];

beforeAll(() => {
  vi.spyOn(console, "debug").mockImplementation((what) => void said.push(what));
  // As Page.addScriptToEvaluateOnNewDocument runs it, before the page's own.
  new Function(FULLSCREEN)();
});
afterEach(async () => {
  if (page.fullscreenElement) await page.exitFullscreen();
  document.body.replaceChildren();
  said.length = 0;
});

const player = () => {
  const element = document.createElement("div");
  document.body.append(element);
  return element;
};

test("a page's element asks for full screen and has it: it fills the page, the page hears it, and Browser is told", async () => {
  const element = player();
  const heard: string[] = [];
  document.addEventListener("fullscreenchange", () => heard.push("fullscreenchange"));
  document.addEventListener("webkitfullscreenchange", () => heard.push("webkit"));
  expect(page.fullscreenEnabled).toBe(true);
  await element.requestFullscreen();
  expect(page.fullscreenElement).toBe(element);
  expect(page.webkitFullscreenElement).toBe(element);
  expect(getComputedStyle(element).position).toBe("fixed");
  expect(heard).toEqual(["fullscreenchange", "webkit"]);
  expect(said).toEqual([FULLSCREEN_ON]);
  // The page's own exit button.
  await page.exitFullscreen();
  expect(page.fullscreenElement).toBeNull();
  expect(getComputedStyle(element).position).not.toBe("fixed");
  expect(heard).toHaveLength(4);
  expect(said).toEqual([FULLSCREEN_ON, FULLSCREEN_OFF]);
});

test("Escape leaves full screen before the page has the key, as Chrome's does", async () => {
  const element = player();
  const pageHeard: string[] = [];
  window.addEventListener("keydown", (event) => pageHeard.push(event.key));
  await element.requestFullscreen();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(page.fullscreenElement).toBeNull();
  expect(pageHeard).toEqual([]);
  // Out of full screen, Escape is the page's.
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(pageHeard).toEqual(["Escape"]);
});

test("Browser ends it, and an element that leaves the page takes full screen with it", async () => {
  const element = player();
  await element.requestFullscreen();
  (window as unknown as Record<symbol, () => void>)[Symbol.for(FULLSCREEN_EXIT)]?.();
  expect(page.fullscreenElement).toBeNull();
  await element.requestFullscreen();
  element.remove();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(page.fullscreenElement).toBeNull();
  expect(said).toEqual([FULLSCREEN_ON, FULLSCREEN_OFF, FULLSCREEN_ON, FULLSCREEN_OFF]);
  // Nothing to leave: refused, as Chrome's is.
  await expect(page.exitFullscreen()).rejects.toBeInstanceOf(TypeError);
});

test("another element asking moves full screen to it, and Browser hears it once", async () => {
  const first = player();
  const second = player();
  await first.requestFullscreen();
  await second.requestFullscreen();
  expect(page.fullscreenElement).toBe(second);
  expect(getComputedStyle(first).position).not.toBe("fixed");
  expect(said).toEqual([FULLSCREEN_ON]);
});
