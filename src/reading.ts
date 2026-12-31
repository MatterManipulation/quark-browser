// How an agent reads a page in few tokens: a page's outline (outline.ts) in
// short refs, a small first view of what can be acted on, a subtree, the
// page's text or the whole tree in pages, and what changed between two reads.
// Pure, so it is tested on outlines as Browser makes them.
import { HEADERS, type Line, runTogether } from "./outline.js";

/** Characters each kind of answer holds: a first view, a glance after
 * opening or moving, the changes an action made, a page of a longer read,
 * and any answer whole, its heading and notes with it. */
export const BUDGET = {
  view: 4_000,
  glance: 1_500,
  changes: 2_000,
  page: 6_000,
  answer: 8_000,
} as const;

/** Short refs an agent writes (`e12`), from one counter for every tab and
 * page, so a name is never given twice: an element of another page, or of a
 * document that replaced it, gets a new number, and an old ref names nothing.
 * Bounded: the oldest go first, and an unknown ref asks for a fresh read. */
export interface Naming {
  /** The last number given. */
  readonly last: number;
  /** Each short name, by the page and DOM node it names, oldest first. */
  readonly names: ReadonlyMap<string, string>;
}
export const NAMES_KEPT = 20_000;
export const noNames: Naming = { last: 0, names: new Map() };

const nameKey = (page: string, node: number) => `${page}\n${node}`;

/** The DOM node `short` names on `page`, when it names one there. */
export function nodeNamed(naming: Naming, page: string, short: string): number | undefined {
  for (const [key, name] of naming.names)
    if (name === short) {
      const [of, node] = key.split("\n");
      return of === page ? Number(node) : undefined;
    }
  return undefined;
}

/**
 * Runs `read` with `page`'s refs: `page` says which tab and document makes
 * them. Elements it names for the first time get the next numbers, and the
 * names after it are answered with what it read.
 */
export function naming<A>(
  before: Naming,
  page: string,
  read: (refs: PageRefs) => A,
  kept = NAMES_KEPT,
): [A, Naming] {
  // Within one read only: what it names goes into the names it answers.
  const added = new Map<string, string>();
  let last = before.last;
  const refs: PageRefs = {
    short: (node) => {
      const key = nameKey(page, node);
      const known = before.names.get(key) ?? added.get(key);
      if (known) return known;
      last += 1;
      added.set(key, `e${last}`);
      return `e${last}`;
    },
  };
  const answer = read(refs);
  // Only names the answer shows are given: a huge page names more elements
  // than are kept, and those shown first would be the first to go.
  const said = new Set(JSON.stringify(answer)?.match(/\be\d+\b/g));
  const given = [...added].filter(([, name]) => said.has(name));
  const newest = given.at(-1)?.[1];
  if (!newest) return [answer, before];
  return [
    answer,
    {
      last: Number(newest.slice(1)),
      names: new Map([...before.names, ...given].slice(-kept)),
    },
  ];
}

/** One page's refs, as a read writes them: an element's short name. */
export interface PageRefs {
  short(node: number): string;
}

/** A line of words as an agent reads it: a link inside as `[its words](e12)`,
 * or, with no refs, only its words; each run of words cut to `max`. */
function wordsOf(line: Line, refs?: PageRefs, max = Number.MAX_SAFE_INTEGER): string {
  if (!line.parts) return clip(unquote(line.label), max);
  return runTogether(
    line.parts.map((part) => (typeof part === "string" ? clip(part, max) : part)),
    (link) => (refs ? linkOf(link.name, refs.short(link.node)) : link.name),
  );
}

/** A line read as its words alone; only the whole tree says which are a table's headers. */
const isWords = (line: Line) => line.role === "text" || HEADERS.has(line.role);

/** A link as every read writes it, in a line of words or on its own. */
const linkOf = (name: string, ref: string) => `[${name}](${ref})`;

/** A line as an agent reads it, its ref short: `e12 button "Sign in"`, a
 * link `[Docs](e12)`. */
function shown(line: Line, refs: PageRefs, indent = ""): string {
  if (line.role === "heading")
    return `${indent}${"#".repeat(line.level ?? 2)} ${unquote(line.label)}`;
  if (line.role === "text") return `${indent}${wordsOf(line, refs)}`;
  // A link with nothing more to say than its words reads as in a line of them.
  if (line.role === "link" && line.node !== undefined && /^"(?:[^"\\]|\\.)*"$/.test(line.label))
    return `${indent}${linkOf(unquote(line.label), refs.short(line.node))}`;
  const head = line.node !== undefined ? `${refs.short(line.node)} ` : "";
  return `${indent}${head}${line.role}${line.label ? ` ${line.label}` : ""}`;
}

const unquote = (label: string) => {
  const match = /^"((?:[^"\\]|\\.)*)"(.*)$/.exec(label);
  if (!match) return label;
  try {
    return `${JSON.parse(`"${match[1]}"`)}${match[2] ?? ""}`;
  } catch {
    return label;
  }
};

/** Text cut to `max` characters, an ellipsis marking the cut. */
export const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** A ref as a read shows it: leading its line (`e12 button …`) or a link's (`[words](e12)`). */
const REF_SHOWN = /(?:^|\]\()(e\d+)(?=[ )])/g;

/** What a read gives, and what it left out. */
export interface Read {
  lines: string[];
  /** Where the next page starts, when there is more. */
  next?: number;
  /** What was left out, said as the agent gets it. */
  left?: string;
}

/** The longest line an answer holds: a longer one goes on in the next. */
export const LINE_CHARS = 500;
/** More than a link's `[words](e12)` ever takes: an outline cuts its words to 200. */
const LINK_CHARS = 300;

/** Lines no longer than LINE_CHARS, a longer one cut into several, so a
 * page of `budget` characters always holds whole lines. A cut falls at the
 * end of a sentence, or between words where a sentence is longer than a
 * line, never inside a word or a link's `[words](e12)`; only a single word
 * longer than a line is cut where the line ends. */
const pieces = (lines: readonly string[]) =>
  lines.flatMap((line) => {
    const parts: string[] = [];
    let rest = line;
    while (rest.length > LINE_CHARS) {
      const at = cutAt(rest);
      parts.push(rest.slice(0, at).trimEnd());
      rest = rest.slice(at).trimStart();
    }
    return [...parts, rest];
  });

/** Where to cut a line longer than LINE_CHARS: the last sentence's end
 * within it (a stop, its closing quotes, brackets and footnote markers, then
 * a space), else its last space; never inside a link's `[words](e12)`. */
function cutAt(line: string): number {
  // Only as far as a link begun within it may end: to look through all the
  // rest at every cut takes seconds on a long line, and holds all of Browser.
  const near = line.slice(0, LINE_CHARS + LINK_CHARS);
  const links = [...near.matchAll(/\[[^\]]*\]\(e\d+\)/g)].map((match) => [
    match.index,
    match.index + match[0].length,
  ]);
  const free = (at: number) =>
    line[at] === " " && !links.some(([from, to]) => at > (from as number) && at < (to as number));
  const last = Math.min(LINE_CHARS, line.length - 1);
  for (let at = last; at > 0; at--)
    if (free(at) && SENTENCE_END.test(line.slice(Math.max(0, at - 40), at))) return at;
  for (let at = last; at > 0; at--) if (free(at)) return at;
  return LINE_CHARS;
}

/** The end of a sentence, before the space after it: "word.", "word?”",
 * "concrete.[7][8]", "(1950)." */
const SENTENCE_END = /[.!?]["'”’)]*(?:\[[^\]\s]{1,12}\](?:\(e\d+\))?)*$/;

/** Lines within `budget` characters, from `start`; each is at most LINE_CHARS. */
function fit(all: string[], start: number, budget: number): { lines: string[]; next?: number } {
  const lines: string[] = [];
  let used = 0;
  for (let at = start; at < all.length; at++) {
    const line = all[at] as string;
    if (used + line.length + 1 > budget && lines.length) return { lines, next: at };
    lines.push(line);
    used += line.length + 1;
  }
  return { lines };
}

/** Said before what a read holds outside the viewport: only what can be
 * reached there, so an agent knows its words are a read away. */
export const OUT_OF_VIEW =
  'Out of view, its headings and links and what can be acted on; `of: "text"` reads all its words:';

/** The most options of a closed dropdown the first view lists. */
const OPTIONS_LISTED = 10;

/** The lines, each closed dropdown of many options in one that counts them:
 * a page's countries would push all after them out of the first view. One
 * that holds anything else (a search field, a button) stays as it is. */
const folded = (lines: readonly Line[]) => {
  const kept: Line[] = [];
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at] as Line;
    let end = at + 1;
    if (line.role === "combobox" && !line.label.includes("[expanded]"))
      while ((lines[end]?.depth ?? 0) > line.depth) end++;
    const inside = lines.slice(at + 1, end);
    if (inside.length > OPTIONS_LISTED && inside.every((each) => each.role === "option")) {
      const count = `[${inside.length} options: \`of\` it reads them]`;
      kept.push({ ...line, label: line.label ? `${line.label} ${count}` : count });
      at = end - 1;
    } else kept.push(line);
  }
  return kept;
};

/** The first view of a page: what is in view, in document order (its
 * headings, what can be acted on, and its words, each line short), then
 * what is out of view (headings and what can be acted on), within `budget`. */
export function firstView(all: Line[], refs: PageRefs, budget: number): Read {
  const lines = folded(all);
  const pick = (part: Line[], withWords: boolean) =>
    part.flatMap((line) =>
      line.role === "heading" || line.node !== undefined
        ? [shown(line, refs)]
        : !isWords(line)
          ? []
          : withWords
            ? // Words in view, whole: a long line goes on in the next.
              [wordsOf(line, refs)]
            : // Out of view, only the links among them.
              (line.parts ?? []).flatMap((part) =>
                typeof part === "string" ? [] : [linkOf(part.name, refs.short(part.node))],
              ),
    );
  const inView = pick(
    lines.filter((line) => !line.offscreen),
    true,
  );
  const outOfView = pick(
    lines.filter((line) => line.offscreen),
    false,
  );
  const chosen = pieces(outOfView.length ? [...inView, OUT_OF_VIEW, ...outOfView] : inView);
  const { lines: kept, next } = fit(chosen, 0, budget);
  if (next === undefined) return { lines: kept };
  // Every element with a ref: a line's own, or a link among words.
  const total = lines.reduce(
    (sum, line) =>
      sum +
      (line.node !== undefined
        ? 1
        : (line.parts ?? []).filter((part) => typeof part !== "string").length),
    0,
  );
  const shownRefs = new Set(kept.flatMap((line) => [...line.matchAll(REF_SHOWN)].map((m) => m[1])))
    .size;
  return {
    lines: kept,
    left: `Showing ${shownRefs} of ${total} elements: \`cursor: ${next}\` reads on, \`find\` searches the page, \`of: "full"\` reads the whole tree.`,
    next,
  };
}

/** The view an earlier first view continued from `cursor`. */
export function viewFrom(lines: Line[], refs: PageRefs, cursor: number, budget: number): Read {
  const all = firstView(lines, refs, Number.MAX_SAFE_INTEGER).lines;
  return paged(all, cursor, budget);
}

/** An element and everything inside it, by its DOM node, paged. */
export function subtree(
  lines: Line[],
  refs: PageRefs,
  node: number,
  cursor: number,
  budget: number,
): Read | undefined {
  const at = lines.findIndex((line) => line.node === node);
  const root = lines[at];
  if (!root) return undefined;
  const inside: string[] = [shown(root, refs)];
  for (let index = at + 1; index < lines.length; index++) {
    const line = lines[index] as Line;
    if (line.depth <= root.depth) break;
    inside.push(shown(line, refs, " ".repeat(line.depth - root.depth)));
  }
  return paged(inside, cursor, budget);
}

/** Every line of the page that says `words` (any case), with its ref, paged:
 * how a long page's far parts are reached. */
export function found(
  lines: Line[],
  refs: PageRefs,
  words: string,
  cursor: number,
  budget: number,
): Read {
  const wanted = words.toLowerCase();
  return paged(
    lines
      .filter((line) => `${line.role} ${line.label}`.toLowerCase().includes(wanted))
      .map((line) =>
        line.at !== undefined ? `${refs.short(line.at)} ${wordsOf(line, refs)}` : shown(line, refs),
      ),
    cursor,
    budget,
  );
}

/** The page's readable text: headings and text, paged. */
export function pageText(lines: Line[], refs: PageRefs, cursor: number, budget: number): Read {
  const all = lines
    .filter((line) => isWords(line) || line.role === "heading")
    .map((line) => (isWords(line) ? wordsOf(line) : shown(line, refs)));
  return paged(all, cursor, budget);
}

/** The whole tree, indented a space a level, paged. */
export function wholeTree(lines: Line[], refs: PageRefs, cursor: number, budget: number): Read {
  return paged(
    lines.map((line) => shown(line, refs, " ".repeat(line.depth))),
    cursor,
    budget,
  );
}

/** A page of `all` from `cursor`, within `budget`, saying how to read on. */
export function paged(whole: readonly string[], cursor: number, budget: number): Read {
  const all = pieces(whole);
  const { lines, next } = fit(all, cursor, budget);
  return next === undefined
    ? { lines }
    : { lines, next, left: `${all.length - next} more lines: \`cursor: ${next}\` reads on.` };
}

/** What changed between two reads of a page: elements that came and went or
 * changed, by their refs, and text that came or went. Within `budget`; the
 * rest is counted. */
export function changes(before: Line[], after: Line[], refs: PageRefs, budget: number): Read {
  const byNode = (lines: Line[]) =>
    new Map(lines.flatMap((line) => (line.node === undefined ? [] : [[line.node, line] as const])));
  const was = byNode(before);
  const now = byNode(after);
  const out: string[] = [];
  for (const [node, line] of now) {
    const old = was.get(node);
    if (!old) out.push(`+ ${shown(line, refs)}`);
    else if (old.label !== line.label || old.role !== line.role) out.push(`~ ${shown(line, refs)}`);
  }
  for (const [node, line] of was) if (!now.has(node)) out.push(`- ${shown(line, refs)}`);
  const wordsIn = (lines: Line[]) => {
    const counted = new Map<string, number>();
    for (const line of lines)
      if (line.role === "heading" || (isWords(line) && line.node === undefined)) {
        const key = isWords(line) ? wordsOf(line, refs) : shown(line, refs);
        counted.set(key, (counted.get(key) ?? 0) + 1);
      }
    return counted;
  };
  const oldWords = wordsIn(before);
  const newWords = wordsIn(after);
  for (const [key, count] of newWords)
    if (count > (oldWords.get(key) ?? 0)) out.push(`+ ${clip(key, 200)}`);
  for (const [key, count] of oldWords)
    if (count > (newWords.get(key) ?? 0)) out.push(`- ${clip(key, 200)}`);
  const all = pieces(out);
  const { lines, next } = fit(all, 0, budget);
  return next === undefined
    ? { lines }
    : { lines, left: `${all.length - next} more changes left out.` };
}
