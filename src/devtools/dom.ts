// What one DOM snapshot says of a page's laid-out nodes, read purely: which
// are gone, which are blocks, which keep their line breaks, and each node's
// facts for the outline.
import type { NodeFacts } from "../outline.js";

/** A box (DOMSnapshot's x, y, width, height) wholly before the page's
 * start, where no scrolling reaches (an off-left skip link), as the main
 * document lays it out: gone, with what it holds. Only a box with a size: one
 * with none (a wrapper whose content is fixed or overflows, as a privacy
 * dialog's shadow host at the top of Britannica is) says nothing of where
 * what it holds is drawn. */
export function beforeTheStart(bounds: readonly number[] | undefined): boolean {
  if (!bounds) return false;
  const [x = 0, y = 0, width = 0, height = 0] = bounds;
  return width > 0 && height > 0 && (x + width <= 0 || y + height <= 0);
}

/** The file an address ends in, as a person reads it (`File:Elephant.jpg`),
 * for a link or an image that names itself nothing. */
export function fileOf(address: string | undefined): string | undefined {
  if (!address || address.startsWith("data:") || address.startsWith("javascript:"))
    return undefined;
  const path = address.split(/[?#]/)[0] ?? "";
  const last = path.split("/").filter(Boolean).at(-1);
  if (!last) return undefined;
  try {
    return decodeURIComponent(last).replace(/_/g, " ").slice(0, 120);
  } catch {
    return last.slice(0, 120);
  }
}

/** Frames a read grafts in at most. */
export const FRAMES_READ = 20;
/** Autocomplete tokens that mark a field's value as a secret. */
const SECRET_AUTOCOMPLETE = /\b(cc-|one-time-code|current-password|new-password)/i;

/** The elements a DOM snapshot lays out as blocks of their own (a div, a
 * paragraph, a flex or grid box), by node index: their words never run on
 * into the next one's. Only an element's own display counts: a text node's
 * row carries its parent's, so a paragraph's words between its links would
 * each read as a block, and every sentence broke at its links. */
export function blocksOf(
  document: {
    nodes: { nodeType?: number[] };
    layout: { nodeIndex: number[]; styles?: number[][] };
  },
  strings: readonly string[] | undefined,
): Set<number> {
  const blocks = new Set<number>();
  const types = document.nodes.nodeType ?? [];
  document.layout.nodeIndex.forEach((index, row) => {
    if (types[index] !== ELEMENT_NODE) return;
    const display = strings?.[document.layout.styles?.[row]?.[1] ?? -1] ?? "";
    if (display && !/^(inline|contents|none)/.test(display)) blocks.add(index);
  });
  return blocks;
}
const ELEMENT_NODE = 1;

/** The nodes a DOM snapshot lays out keeping their text's line breaks
 * (white-space pre, pre-wrap, pre-line, break-spaces), by node index: code,
 * whose words read exactly as written. A text node's row carries its
 * parent's white-space, which is its own. */
export function preformattedOf(
  document: { layout: { nodeIndex: number[]; styles?: number[][] } },
  strings: readonly string[] | undefined,
): Set<number> {
  const kept = new Set<number>();
  document.layout.nodeIndex.forEach((index, row) => {
    const space = strings?.[document.layout.styles?.[row]?.[2] ?? -1] ?? "";
    if (/^(pre|break-spaces)/.test(space)) kept.add(index);
  });
  return kept;
}

/** DevTools' answer to `DOMSnapshot.captureSnapshot`, as far as Browser reads it. */
export interface DomSnapshot {
  documents: {
    nodes: {
      nodeType?: number[];
      parentIndex?: number[];
      backendNodeId?: number[];
      attributes?: number[][];
      isClickable?: { index: number[] };
      inputValue?: { index: number[]; value: number[] };
    };
    layout: { nodeIndex: number[]; bounds: number[][]; styles?: number[][] };
  }[];
  strings?: string[];
}
/** The computed styles a snapshot is asked for, in the order `layoutOf` reads them. */
export const SNAPSHOT_STYLES = ["opacity", "display", "white-space"] as const;

/** Fields a page hides at opacity 0 to draw its own in their place. */
const DRAWN_OVER = /^(checkbox|radio|file)$/i;

/** Reads a node's attributes by name. */
const attributeOf =
  (attributes: readonly number[], strings: DomSnapshot["strings"]) => (name: string) => {
    for (let pair = 0; pair + 1 < attributes.length; pair += 2)
      if (strings?.[attributes[pair] as number]?.toLowerCase() === name)
        return strings?.[attributes[pair + 1] as number] ?? "";
    return undefined;
  };

/** What a node's attributes say of it: whether it holds a secret, its value
 * (a secret's never), and the name its alt text or file gives it. */
function attributeFacts(
  attribute: ReturnType<typeof attributeOf>,
  value: string | undefined,
): NodeFacts {
  const found: NodeFacts = {};
  if (
    attribute("type")?.toLowerCase() === "password" ||
    SECRET_AUTOCOMPLETE.test(attribute("autocomplete") ?? "")
  )
    found.secret = true;
  // A secret's value is never kept, even unread.
  if (value && !found.secret) found.value = value;
  const named = attribute("alt")?.trim() || fileOf(attribute("href") ?? attribute("src"));
  if (named) found.named = named;
  return found;
}

/** Reads one document of a snapshot (`at` 0 is the main one) into `boxes`
 * and `facts`. */
function readDocument(
  document: DomSnapshot["documents"][number],
  at: number,
  strings: DomSnapshot["strings"],
  boxes: Map<number, number[]>,
  facts: Map<number, NodeFacts>,
) {
  const { nodes, layout } = document;
  const ids = nodes.backendNodeId ?? [];
  const parents = nodes.parentIndex ?? [];
  const opacity = new Map<number, number>();
  const blocks = blocksOf(document, strings);
  const preformatted = preformattedOf(document, strings);
  layout.nodeIndex.forEach((index, row) => {
    const own = Number(strings?.[layout.styles?.[row]?.[0] ?? -1]);
    if (Number.isFinite(own)) opacity.set(index, own);
    const node = ids[index];
    const bounds = layout.bounds[row];
    if (at === 0 && node !== undefined && bounds && !boxes.has(node)) boxes.set(node, bounds);
  });
  const clickable = new Set(nodes.isClickable?.index ?? []);
  const values = new Map(
    (nodes.inputValue?.index ?? []).map((index, at) => [
      index,
      strings?.[nodes.inputValue?.value[at] ?? -1] ?? "",
    ]),
  );
  const fact = (index: number): NodeFacts => {
    const found: NodeFacts = {};
    const attribute = attributeOf(nodes.attributes?.[index] ?? [], strings);
    // Invisible: its own opacity (but for a field drawn over) or an ancestor's is 0.
    const from = DRAWN_OVER.test(attribute("type") ?? "") ? (parents[index] ?? -1) : index;
    for (let up = from, steps = 0; up >= 0 && steps < 200; up = parents[up] ?? -1, steps++)
      if (opacity.get(up) === 0) {
        found.hidden = true;
        break;
      }
    if (at === 0 && beforeTheStart(boxes.get(ids[index] ?? -1))) found.hidden = true;
    if (clickable.has(index)) found.clickable = true;
    if (blocks.has(index)) found.block = true;
    if (preformatted.has(index)) found.pre = true;
    return {
      ...found,
      ...attributeFacts(attribute, values.get(index)),
    };
  };
  ids.forEach((node, index) => {
    if (!facts.has(node)) facts.set(node, fact(index));
  });
}

/** What a snapshot says of every document in the page's process (its own
 * frames') at once: the main document's boxes, in device pixels, and each
 * node's facts, by its DOM node. */
export function layoutOf({ documents, strings }: DomSnapshot) {
  const boxes = new Map<number, number[]>();
  const facts = new Map<number, NodeFacts>();
  documents.forEach((document, at) => {
    readDocument(document, at, strings, boxes, facts);
  });
  return { boxes, facts };
}
