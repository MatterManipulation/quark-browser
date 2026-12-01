// A finished download placed in a folder, never over a file already there.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import { afterEach, expect, test } from "vitest";
import { place } from "../src/placing.js";

const made: string[] = [];
afterEach(() => {
  for (const each of made.splice(0)) rmSync(each, { recursive: true, force: true });
});
const folder = () => {
  const path = mkdtempSync(join(tmpdir(), "browser-placing-"));
  made.push(path);
  return path;
};

test("a download goes in under its name, or the next free one, and leaves the staging", async () => {
  const staging = folder();
  const downloads = folder();
  writeFileSync(join(downloads, "report.csv"), "the person's own");
  const staged = join(staging, "d1");
  writeFileSync(staged, "plan,price");
  const placed = await Effect.runPromise(place(staged, downloads, "report.csv"));
  expect(placed).toBe(join(downloads, "report (2).csv"));
  expect(readFileSync(placed, "utf8")).toBe("plan,price");
  expect(readFileSync(join(downloads, "report.csv"), "utf8")).toBe("the person's own");
  expect(existsSync(staged)).toBe(false);
  // A name no system takes is made safe first.
  const other = join(staging, "d2");
  writeFileSync(other, "x");
  expect(await Effect.runPromise(place(other, downloads, "../../etc/passwd"))).toBe(
    join(downloads, "_.._etc_passwd"),
  );
});
