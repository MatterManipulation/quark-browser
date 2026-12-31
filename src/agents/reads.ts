// What Browser keeps of agents' reads of each tab: the names of its refs,
// the reads kept for `of` a snapshot id, the latest (the base an action's
// changes are told from), and how far `logs` has read. A tab's next document
// starts a reading of its own, whose refs and snapshot ids are new.
import type { Line } from "../outline.js";
import type { WebRead } from "../pages/model.js";
import { type Naming, noNames } from "../reading.js";

/** Snapshots a tab keeps for `of` a snapshot id. */
const READS_KEPT = 5;

export interface Reading {
  readonly handle: string;
  /** The document it read, as Matter names it. */
  readonly document: string;
  readonly latest?: { readonly id: string; readonly lines: Line[]; readonly scrollY: number };
  /** The reads kept, by snapshot id, oldest first. */
  readonly reads: ReadonlyMap<string, WebRead>;
  /** The read whose first view gave the latest cursor: reading on goes on in
   * its order, which a scroll since would change (what is in view first). */
  readonly viewed?: string;
  /** The read whose words, whole tree or `find` gave the latest cursor:
   * reading on goes on in it only while it is the latest, and an action or a
   * wait since lets go of it. */
  readonly paging?: string | undefined;
  /** The cursor after the last log entry each kind's `logs` answered. */
  readonly seen: { readonly console: number; readonly network: number };
}

export interface Reads {
  /** Short refs come from one counter, never reused. */
  readonly naming: Naming;
  /** Snapshot ids come from one counter too. */
  readonly snapshots: number;
  readonly readings: ReadonlyMap<string, Reading>;
}
export const noReads: Reads = { naming: noNames, snapshots: 0, readings: new Map() };

/** What names a reading's refs: its tab, page and document. */
export const pageKey = (tab: string, reading: Pick<Reading, "handle" | "document">) =>
  `${tab} ${reading.handle} ${reading.document}`;

/** `reads` after a read of `tab`'s page, kept as its latest under a new id.
 * Readings of tabs no longer `open` go. */
export function afterRead(
  reads: Reads,
  tab: string,
  read: WebRead & { readonly handle: string; readonly document: string; readonly scrollY: number },
  open: ReadonlySet<string>,
): [{ id: string; reading: Reading; fresh: boolean }, Reads] {
  const known = reads.readings.get(tab);
  const same = known?.document === read.document && known.handle === read.handle;
  const id = `s${reads.snapshots + 1}`;
  const { url, lines, leftOut, frames } = read;
  const reading: Reading = {
    handle: read.handle,
    document: read.document,
    latest: { id, lines, scrollY: read.scrollY },
    reads: new Map(
      [...(same ? known.reads : []), [id, { url, lines, leftOut, frames }] as const].slice(
        -READS_KEPT,
      ),
    ),
    ...(same && known.viewed && known.reads.get(known.viewed)?.url === url
      ? { viewed: known.viewed }
      : {}),
    // What `logs` read goes on through the page's documents.
    seen: known?.handle === read.handle ? known.seen : { console: 0, network: 0 },
  };
  const readings = new Map([...reads.readings].filter(([each]) => open.has(each)));
  return [
    { id, reading, fresh: !same },
    { ...reads, snapshots: reads.snapshots + 1, readings: readings.set(tab, reading) },
  ];
}

/** `reads` with the tab's reading changed, when it has one. */
export const withReading = (
  reads: Reads,
  tab: string,
  to: (reading: Reading) => Reading,
): Reads => {
  const known = reads.readings.get(tab);
  return known ? { ...reads, readings: new Map(reads.readings).set(tab, to(known)) } : reads;
};
