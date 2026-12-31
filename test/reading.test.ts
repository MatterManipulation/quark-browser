// How an agent reads a page: Matter's outline into short refs, a small first
// view, a subtree, the text or the whole tree in pages, and what changed.
import { expect, test, vi } from "vitest";
import type { Line } from "../src/outline.js";
import {
  changes,
  firstView,
  found,
  naming,
  nodeNamed,
  noNames,
  OUT_OF_VIEW,
  pageText,
  subtree,
  viewFrom,
  wholeTree,
} from "../src/reading.js";
import { refs as pageRefs, lines as parse } from "./outlines.js";

const OUTLINE = [
  '- heading "Plans for every team" [level=1]',
  '  - text "Start free. Upgrade when your team grows."',
  '  - text "Second paragraph nobody needs at first."',
  '- link "Docs" [ref=4]',
  '- group "Starter"',
  '  - heading "Starter" [level=2]',
  '  - text "$0"',
  '  - button "Choose Starter" [ref=7]',
  '- checkbox "Remember me" [checked] [ref=9]',
].join("\n");

test("what is out of view comes after what is in view, said so, and boxes are read", () => {
  const lines = parse(
    [
      '- heading "Pricing" [level=1]',
      '- button "Below" [offscreen] [ref=2] @10,900,80,30',
      '- button "Here" [ref=1] @10,20,80,30',
    ].join("\n"),
  );
  expect(lines[1]).toMatchObject({
    label: '"Below"',
    offscreen: true,
    box: { x: 10, y: 900, width: 80, height: 30 },
  });
  expect(firstView(lines, pageRefs().page("p"), 4_000).lines).toEqual([
    "# Pricing",
    'e1 button "Here"',
    OUT_OF_VIEW,
    'e2 button "Below"',
  ]);
  // Scrolling moves what is in view; it changes nothing an agent acts on.
  const scrolled = parse(
    '- heading "Pricing" [level=1] [offscreen]\n- button "Below" [ref=2]\n- button "Here" [offscreen] [ref=1]',
  );
  expect(changes(lines, scrolled, pageRefs().page("p"), 4_000).lines).toEqual([]);
});

test("short refs are numbered once each, never again, and name an element only of the page that made them", () => {
  const all = pageRefs();
  const first = all.page("tab1 d1");
  expect([first.short(4), first.short(7), first.short(4)]).toEqual(["e1", "e2", "e1"]);
  expect(first.node("e1")).toBe(4);
  expect(first.node("e9")).toBeUndefined();
  // The same node in the tab's next document, or another tab's, is a new
  // name, and the old names don't reach it.
  const next = all.page("tab1 d2");
  expect(next.short(4)).toBe("e3");
  expect(next.node("e1")).toBeUndefined();
  expect(all.page("tab2 d1").short(4)).toBe("e4");
  const small = pageRefs(2).page("p");
  small.short(1);
  small.short(2);
  small.short(3);
  expect(small.node("e1")).toBeUndefined();
  expect(small.node("e3")).toBe(3);
});

test("what a read shows of a page with more elements than names are kept can be acted on, and other pages' names stay", () => {
  const [, other] = naming(noNames, "other", (refs) => [refs.short(1)]);
  const huge = Array.from({ length: 50 }, (_, at): Line => {
    return { depth: 0, role: "button", label: `"Act ${at}"`, node: 100 + at };
  });
  const [first, names] = naming(other, "p", (refs) => firstView(huge, refs, 60), 20);
  expect(first.lines).toEqual(['e2 button "Act 0"', 'e3 button "Act 1"', 'e4 button "Act 2"']);
  expect(nodeNamed(names, "p", "e2")).toBe(100);
  expect(nodeNamed(names, "other", "e1")).toBe(1);
  // What comes next goes on from the last name shown.
  const [next] = naming(names, "p", (refs) => viewFrom(huge, refs, first.next as number, 60), 20);
  expect(next.lines[0]).toBe('e5 button "Act 3"');
});

test("the first view is what is in view in order: headings, what can be acted on, and its words", () => {
  expect(firstView(parse(OUTLINE), pageRefs().page("p"), 4_000)).toEqual({
    lines: [
      "# Plans for every team",
      "Start free. Upgrade when your team grows.",
      "Second paragraph nobody needs at first.",
      "[Docs](e1)",
      "## Starter",
      "$0",
      'e2 button "Choose Starter"',
      'e3 checkbox "Remember me" [checked]',
    ],
  });
});

test("past its budget the first view says what it left out, and the cursor reads on", () => {
  const lines = parse(OUTLINE);
  const refs = pageRefs().page("p");
  const first = firstView(lines, refs, 70);
  expect(first.lines).toEqual([
    "# Plans for every team",
    "Start free. Upgrade when your team grows.",
  ]);
  expect(first.left).toBe(
    'Showing 0 of 3 elements: `cursor: 2` reads on, `find` searches the page, `of: "full"` reads the whole tree.',
  );
  expect(viewFrom(lines, refs, first.next as number, 4_000).lines[1]).toBe("[Docs](e1)");
});

test("the count of elements shown counts links among words, and the page's every element", () => {
  const link = (node: number): Line => ({
    depth: 0,
    role: "text",
    label: `"See item ${node}."`,
    parts: ["See ", { node, name: `item ${node}` }, "."],
  });
  const lines = [...Array.from({ length: 30 }, (_, at) => link(at + 1))];
  const first = firstView(lines, pageRefs().page("p"), 400);
  expect(first.lines[0]).toBe("See [item 1](e1).");
  expect(first.left).toMatch(new RegExp(`^Showing ${first.lines.length} of 30 elements:`));
});

test("a subtree, the text and the whole tree read in pages", () => {
  const lines = parse(OUTLINE);
  const refs = pageRefs().page("p");
  firstView(lines, refs, 4_000);
  expect(subtree(lines, refs, 7, 0, 4_000)?.lines).toEqual(['e2 button "Choose Starter"']);
  expect(subtree(lines, refs, 999, 0, 4_000)).toBeUndefined();
  const text = pageText(lines, refs, 0, 70);
  expect(text.lines).toEqual([
    "# Plans for every team",
    "Start free. Upgrade when your team grows.",
  ]);
  expect(text.left).toBe("3 more lines: `cursor: 2` reads on.");
  expect(pageText(lines, refs, 2, 4_000).lines[0]).toBe("Second paragraph nobody needs at first.");
  expect(wholeTree(lines, refs, 0, 4_000).lines.slice(0, 2)).toEqual([
    "# Plans for every team",
    " Start free. Upgrade when your team grows.",
  ]);
});

test("changes: elements that came, went or changed by ref, and text that came or went", () => {
  const refs = pageRefs().page("p");
  const before = parse(OUTLINE);
  const after = parse(
    OUTLINE.replace('"Remember me" [checked]', '"Remember me"')
      .replace('- link "Docs" [ref=4]\n', "")
      .concat('\n- text "Starter chosen."\n- button "Undo" [ref=12]'),
  );
  expect(changes(before, after, refs, 4_000).lines).toEqual([
    '~ e1 checkbox "Remember me"',
    '+ e2 button "Undo"',
    "- [Docs](e3)",
    "+ Starter chosen.",
  ]);
  expect(changes(before, before, refs, 4_000).lines).toEqual([]);
  expect(changes(before, after, refs, 30)).toEqual({
    lines: ['~ e1 checkbox "Remember me"'],
    left: "3 more changes left out.",
  });
});

test("a page of a read never passes its budget: a line longer than a page goes on in the next", () => {
  const words = "word ".repeat(4_000).trim();
  const lines = parse(`- heading "Terms" [level=1]\n- text "${words}"`);
  const refs = pageRefs().page("p");
  const read: string[] = [];
  let cursor = 0;
  for (let guard = 0; guard < 100; guard++) {
    const page = pageText(lines, refs, cursor, 1_000);
    expect(page.lines.join("\n").length).toBeLessThanOrEqual(1_000);
    read.push(...page.lines);
    if (page.next === undefined) break;
    cursor = page.next;
  }
  // Cut between words only: every piece is whole words, and together they are the line.
  for (const piece of read.slice(1)) expect(piece).toMatch(/^word( word)*$/);
  expect(read.slice(1).join(" ")).toBe(words);
});

test("words next to what an agent acts on are in the first view: the result a button writes", () => {
  const lines = parse(
    [
      '- button "Alert" [ref=1]',
      '- button "Confirm" [ref=2]',
      '- text "Result:"',
      '- text "confirm=true"',
    ].join("\n"),
  );
  expect(firstView(lines, pageRefs().page("p"), 4_000).lines).toEqual([
    'e1 button "Alert"',
    'e2 button "Confirm"',
    "Result:",
    "confirm=true",
  ]);
});

test("find reads every line of the page that says the words, wherever it is, in pages", () => {
  const rows = Array.from({ length: 3_000 }, (_, at) => `- row "Row ${at + 1}" [ref=${at + 1}]`);
  const lines = parse(rows.join("\n"));
  const refs = pageRefs().page("p");
  expect(found(lines, refs, "row 2999", 0, 4_000).lines).toEqual([`e1 row "Row 2999"`]);
  const many = found(lines, refs, "Row 1", 0, 200);
  expect(many.lines[0]).toBe('e2 row "Row 1"');
  expect(many.left).toMatch(/more lines: `cursor: \d+` reads on/);
  expect(found(lines, refs, "nothing like it", 0, 4_000).lines).toEqual([]);
});

test("find gives every match a ref, words too, so a hover menu's words can be hovered; other reads keep words without refs", () => {
  const lines = [
    { depth: 0, role: "text", label: '"Hover menu"', at: 41 },
    { depth: 0, role: "button", label: '"Act 1"', node: 7 },
  ];
  const refs = pageRefs().page("p");
  expect(found(lines, refs, "hover", 0, 4_000).lines).toEqual(["e1 Hover menu"]);
  expect(refs.node("e1")).toBe(41);
  expect(firstView(lines, refs, 4_000).lines).toEqual(["Hover menu", 'e2 button "Act 1"']);
});

test("a line of words reads its links inline by ref; the text read has only the words; out of view, only its links are listed", () => {
  const paragraph: Line = {
    depth: 0,
    role: "text",
    label: '"Elephants are the largest animals."',
    parts: ["Elephants are the ", { node: 40, name: "largest" }, " animals."],
  };
  const refs = pageRefs().page("p");
  expect(wholeTree([paragraph], refs, 0, 4_000).lines).toEqual([
    "Elephants are the [largest](e1) animals.",
  ]);
  expect(pageText([paragraph], refs, 0, 4_000).lines).toEqual([
    "Elephants are the largest animals.",
  ]);
  expect(firstView([{ ...paragraph, offscreen: true }], refs, 4_000).lines).toEqual([
    OUT_OF_VIEW,
    "[largest](e1)",
  ]);
});

test("a long paragraph goes on in the next line at a sentence's end, its footnote markers with it", () => {
  const sentence = (at: number) =>
    `Sentence ${at} says enough words to make the paragraph long, as an article's do.[${at}]`;
  const words = Array.from({ length: 12 }, (_, at) => sentence(at + 1)).join(" ");
  const read = pageText(
    [{ depth: 0, role: "text", label: JSON.stringify(words) }],
    pageRefs().page("p"),
    0,
    100_000,
  ).lines;
  expect(read.length).toBeGreaterThan(1);
  for (const piece of read) {
    expect(piece.length).toBeLessThanOrEqual(500);
    expect(piece).toMatch(/^Sentence \d+ .*\.\[\d+\]$/);
  }
  expect(read.join(" ")).toBe(words);
});

test("a long line is cut between words, never inside a word or a link, a footnote's brackets among them", () => {
  const words = Array.from({ length: 60 }, (_, at) => `[${at}] word [linked words](e${at})`).join(
    " ",
  );
  const lines = [{ depth: 0, role: "text", label: JSON.stringify(words) }];
  const refs = pageRefs().page("p");
  const read = pageText(lines, refs, 0, 100_000).lines;
  expect(read.length).toBeGreaterThan(1);
  for (const piece of read) {
    expect(piece.length).toBeLessThanOrEqual(500);
    // Every link in a piece is whole: its words and its ref together.
    expect(piece.split("[linked").length).toBe(piece.split(/\]\(e\d+\)/).length);
  }
  expect(read.join(" ")).toBe(words);
});

test("a very long line is cut without looking through all the rest of it at each cut", () => {
  const looked: number[] = [];
  const matchAll = vi.spyOn(String.prototype, "matchAll").mockImplementation(function (
    this: string,
    pattern: RegExp,
  ) {
    looked.push(this.length);
    return RegExp.prototype[Symbol.matchAll].call(pattern, this);
  });
  const log = "value [ here ".repeat(500).trim();
  const link = { node: 7, name: "w".repeat(200) };
  const lines: Line[] = [
    { depth: 0, role: "text", label: JSON.stringify(log) },
    { depth: 0, role: "text", label: '"linked"', parts: ["a ".repeat(230), link, " and on"] },
  ];
  const read = firstView(lines, pageRefs().page("p"), 100_000).lines;
  matchAll.mockRestore();
  expect(Math.max(...looked)).toBeLessThanOrEqual(1_000);
  expect(read.join(" ")).toContain(log);
  // A link over the cut stays whole.
  expect(read.at(-1)).toBe(`[${link.name}](e1) and on`);
});

test("a closed dropdown of many options is one line of the first view, which counts them; asked for, they are all read", () => {
  const options = (count: number, indent: string) =>
    Array.from({ length: count }, (_, at) => `${indent}- option "Land ${at}" [ref=${100 + at}]`);
  const page = (state = "", count = 30) =>
    parse(
      [
        `- combobox "Country" = "Land 0"${state} [ref=1]`,
        ...options(count, "  "),
        '- button "Pay now" [ref=2]',
      ].join("\n"),
    );
  const refs = pageRefs().page("p");
  const first = firstView(page(), refs, 4_000);
  expect(first.lines).toEqual([
    'e1 combobox "Country" = "Land 0" [30 options: `of` it reads them]',
    'e2 button "Pay now"',
  ]);
  expect(first.left).toBeUndefined();
  expect(subtree(page(), refs, 1, 0, 4_000)?.lines).toHaveLength(31);
  expect(found(page(), refs, "land 29", 0, 4_000).lines).toHaveLength(1);
  // A few options, or a list that is open, are listed as they are.
  expect(firstView(page("", 10), refs, 4_000).lines).toHaveLength(12);
  expect(firstView(page(" [expanded]"), refs, 4_000).lines).toHaveLength(32);
  // Nor is a search field or a button inside one ever hidden.
  const custom = page();
  custom.splice(1, 0, { depth: 1, role: "textbox", label: '"Search"', node: 3 });
  expect(firstView(custom, refs, 4_000).lines).toHaveLength(33);
});
