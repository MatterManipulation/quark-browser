// What Browser keeps of agents' reads of a tab (`afterRead`): snapshot ids
// from one counter, the reads kept for `of` a snapshot id, a document's
// reading of its own, and how far `logs` read, through a page's documents.
import { expect, test } from "vitest";
import { afterRead, noReads, type Reads, withReading } from "../src/agents/reads.js";
import type { Line } from "../src/outline.js";

const OPEN = new Set(["t1", "t2"]);
const line = (label: string): Line[] => [{ depth: 0, role: "button", label }];
/** `reads` after reading tab `tab`'s page `handle` showing `document`. */
const read = (reads: Reads, tab: string, document: string, handle = "h1", open = OPEN) =>
  afterRead(
    reads,
    tab,
    {
      handle,
      document,
      url: "https://a.test/",
      lines: line(document),
      leftOut: { lines: 0, offscreen: 0 },
      frames: [],
      scrollY: 0,
    },
    open,
  );

test("each read is the tab's latest under a new id; reads of one document are kept together, a few", () => {
  const [first, once] = read(noReads, "t1", "d1");
  expect(first).toMatchObject({ id: "s1", fresh: true, reading: { latest: { id: "s1" } } });
  const [second, twice] = read(once, "t1", "d1");
  expect(second).toMatchObject({ id: "s2", fresh: false });
  expect([...second.reading.reads.keys()]).toEqual(["s1", "s2"]);
  // Another tab's read takes the next id: one counter for every tab.
  const [other] = read(twice, "t2", "d9");
  expect(other.id).toBe("s3");
  let reads = twice;
  for (let n = 0; n < 6; n++) reads = read(reads, "t1", "d1")[1];
  expect([...(reads.readings.get("t1")?.reads.keys() ?? [])]).toEqual([
    "s4",
    "s5",
    "s6",
    "s7",
    "s8",
  ]);
});

test("the tab's next document starts a reading of its own; what logs read goes on while its page does", () => {
  const [, once] = read(noReads, "t1", "d1");
  const seen = withReading(once, "t1", (each) => ({
    ...each,
    viewed: "s1",
    seen: { console: 4, network: 2 },
  }));
  const [same] = read(seen, "t1", "d1");
  expect(same.reading).toMatchObject({ viewed: "s1", seen: { console: 4, network: 2 } });
  const [next] = read(seen, "t1", "d2");
  expect(next.fresh).toBe(true);
  expect([...next.reading.reads.keys()]).toEqual(["s2"]);
  expect(next.reading.viewed).toBeUndefined();
  expect(next.reading.seen).toEqual({ console: 4, network: 2 });
  // A page made anew is another page: its logs are read from their start.
  const [anew] = read(seen, "t1", "d1", "h2");
  expect(anew).toMatchObject({ fresh: true, reading: { seen: { console: 0, network: 0 } } });
  // A tab no longer open has its reading let go.
  const [, both] = read(once, "t2", "d5");
  const [, closed] = read(both, "t2", "d5", "h1", new Set(["t2"]));
  expect([...closed.readings.keys()]).toEqual(["t2"]);
  // Nothing changes a tab never read.
  expect(withReading(noReads, "t9", (each) => each)).toBe(noReads);
});
