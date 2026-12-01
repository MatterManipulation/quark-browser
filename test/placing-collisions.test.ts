import { existsSync } from "node:fs";
import * as disk from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { afterEach, vi } from "vitest";
import { place } from "../src/placing.js";
import * as policy from "../src/policy.js";

vi.mock("node:fs/promises", { spy: true });
vi.mock("../src/policy.js", { spy: true });
afterEach(() => vi.restoreAllMocks());
const native = await vi.importActual<typeof disk>("node:fs/promises");
const names = await vi.importActual<typeof policy>("../src/policy.js");

const fixture = Effect.gen(function* () {
  const folder = yield* Effect.acquireRelease(
    Effect.promise(() => disk.mkdtemp(join(tmpdir(), "browser-collisions-"))),
    (path) => Effect.promise(() => disk.rm(path, { recursive: true, force: true })),
  );
  const from = join(folder, "staged");
  yield* Effect.promise(() => disk.writeFile(from, "download"));
  return { folder, from };
});

it.effect("a trailing separator still advances a collision to name (2)", () =>
  Effect.gen(function* () {
    const { folder, from } = yield* fixture;
    yield* Effect.promise(() => disk.writeFile(join(folder, "report.csv"), "the person's file"));
    let attempts = 0;
    vi.spyOn(disk, "link").mockImplementation((source, to) => {
      // A broken masked loop must fail this test rather than hang its runner.
      if (++attempts > 3) return Promise.reject(new Error("collision search did not advance"));
      return native.link(source, to);
    });
    const to = yield* place(from, folder + sep, "report.csv");
    expect(to).toBe(join(folder, "report (2).csv"));
    expect(yield* Effect.promise(() => disk.readFile(to, "utf8"))).toBe("download");
    expect(yield* Effect.promise(() => disk.readFile(join(folder, "report.csv"), "utf8"))).toBe(
      "the person's file",
    );
    expect(existsSync(from)).toBe(false);
  }),
);

it.effect("all candidates taken fails at the name bound and leaves the source whole", () =>
  Effect.gen(function* () {
    const { folder, from } = yield* fixture;
    // Inject a small name bound, exercising the real search without thousands of files.
    vi.spyOn(policy, "freeName").mockImplementation((name, taken) =>
      names.freeName(name, taken, 4),
    );
    const attempts: string[] = [];
    vi.spyOn(disk, "link").mockImplementation((_source, to) => {
      attempts.push(String(to));
      const code = attempts.length <= 3 ? "EEXIST" : "EIO";
      return Promise.reject(Object.assign(new Error("candidate already taken"), { code }));
    });
    const failed = yield* Effect.flip(place(from, folder + sep, "report.csv"));
    expect(attempts).toEqual(
      ["report.csv", "report (2).csv", "report (3).csv"].map((name) => join(folder, name)),
    );
    expect(failed).toMatchObject({
      code: "SAVE_FAILED",
      cause: { message: "No free name for report.csv" },
    });
    expect(yield* Effect.promise(() => disk.readFile(from, "utf8"))).toBe("download");
  }),
);
