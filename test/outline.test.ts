// The outline an agent reads, made from trees as DevTools gives them.
import { expect, test } from "vitest";
import { blocksOf } from "../src/devtools/dom.js";
import { type AxNode, type Box, type Line, type NodeFacts, outlineOf } from "../src/outline.js";
import { changes, firstView, found, pageText, wholeTree } from "../src/reading.js";
import { refs as pageRefs } from "./outlines.js";

const node = (nodeId: string, role: string, name: string, more: Partial<AxNode> = {}): AxNode => ({
  nodeId,
  role: { value: role },
  name: { value: name },
  ...more,
});

/** A sign-in form as Chromium describes it: wrappers that say nothing, a
 * heading, text, two fields (one filled), a box ticked and a button. */
const page: AxNode[] = [
  node("1", "RootWebArea", "Sign in", { childIds: ["2"] }),
  node("2", "generic", "", { parentId: "1", childIds: ["3", "4", "5", "6", "7", "8", "9"] }),
  node("3", "heading", "Welcome back", {
    parentId: "2",
    properties: [{ name: "level", value: { value: 1 } }],
    childIds: ["31"],
  }),
  node("31", "StaticText", "Welcome back", { parentId: "3" }),
  node("4", "StaticText", "Use your   work account.", { parentId: "2" }),
  node("5", "textbox", "Email", {
    parentId: "2",
    backendDOMNodeId: 50,
    value: { value: "kim@example.com" },
    properties: [{ name: "required", value: { value: true } }],
  }),
  node("6", "textbox", "Password", {
    parentId: "2",
    backendDOMNodeId: 60,
    value: { value: "hunter2" },
    childIds: ["61"],
  }),
  node("61", "StaticText", "•••••••", { parentId: "6" }),
  node("7", "checkbox", "Remember me", {
    parentId: "2",
    backendDOMNodeId: 70,
    properties: [{ name: "checked", value: { value: "true" } }],
  }),
  node("8", "button", "Sign in", { parentId: "2", backendDOMNodeId: 80, childIds: ["81"] }),
  node("81", "StaticText", "Sign in", { parentId: "8" }),
  node("9", "generic", "", { parentId: "2", ignored: true, childIds: ["10"] }),
  node("10", "link", "Forgot?", { parentId: "9", backendDOMNodeId: 100 }),
];

const written = (lines: Line[]) =>
  lines.map(
    (line) =>
      `${"  ".repeat(line.depth)}${line.role} ${line.label}${line.node !== undefined ? ` @${line.node}` : ""}${line.offscreen ? " [offscreen]" : ""}`,
  );

test("an outline says what the page shows, its DOM node on what an agent acts on, and no field's value it can't tell isn't a secret", () => {
  const { lines, leftOut } = outlineOf(page, { maxChars: 10_000 });
  expect(leftOut).toEqual({ lines: 0, offscreen: 0 });
  expect(written(lines)).toEqual([
    'heading "Welcome back"',
    'text "Use your work account."',
    'textbox "Email" [required] [filled] @50',
    'textbox "Password" [filled] @60',
    'checkbox "Remember me" [checked] @70',
    'button "Sign in" @80',
    'link "Forgot?" @100',
  ]);
  expect(lines[0]?.level).toBe(1);
  const all = JSON.stringify(lines);
  expect(all).not.toContain("hunter2");
  expect(all).not.toContain("kim@example.com");
  expect(all).not.toContain("•");
});

test("an outline past its length stops at a whole line and says so", () => {
  const { lines, leftOut } = outlineOf(page, { maxChars: 70 });
  expect(written(lines)).toEqual(['heading "Welcome back"', 'text "Use your work account."']);
  expect(leftOut.lines).toBe(5);
});

/** Where each node of `page` is laid out, by its DOM node: the button below the fold. */
const boxes = new Map([
  [50, { x: 10, y: 100, width: 200, height: 24 }],
  [60, { x: 10, y: 140, width: 200, height: 24 }],
  [70, { x: 10, y: 180, width: 120, height: 20 }],
  [80, { x: 10, y: 900, width: 90, height: 32 }],
  [100, { x: 120, y: 180, width: 60, height: 20 }],
]);
const laidOut = {
  boxOf: (each: number) => boxes.get(each),
  viewport: { width: 800, height: 600 },
};

test("an outline marks what is out of view, or leaves it out of a viewport outline and counts it", () => {
  const marked = outlineOf(page, { maxChars: 10_000, ...laidOut });
  expect(written(marked.lines)).toContain('button "Sign in" @80 [offscreen]');
  expect(written(marked.lines)).toContain('link "Forgot?" @100');
  const seen = outlineOf(page, { maxChars: 10_000, ...laidOut, onlyViewport: true, boxes: true });
  expect(written(seen.lines).some((line) => line.includes("Sign in"))).toBe(false);
  expect(seen.leftOut).toEqual({ lines: 0, offscreen: 1 });
  expect(seen.lines.find((line) => line.node === 100)?.box).toEqual({
    x: 120,
    y: 180,
    width: 60,
    height: 20,
  });
});

test("an outline can hold only what an agent acts on, or only one element's subtree", () => {
  const interactive = outlineOf(page, { maxChars: 10_000, interactive: true });
  expect(written(interactive.lines)).toEqual([
    'heading "Welcome back"',
    'textbox "Email" [required] [filled] @50',
    'textbox "Password" [filled] @60',
    'checkbox "Remember me" [checked] @70',
    'button "Sign in" @80',
    'link "Forgot?" @100',
  ]);
  const scoped = outlineOf(page, { maxChars: 10_000, scope: 100 });
  expect(written(scoped.lines)).toEqual(['link "Forgot?" @100']);
});

test("what the page's DOM says of its nodes: a hidden one is gone, a field's value shows unless it's a secret, a role-less element that takes clicks is one to act on", () => {
  const facts: Record<number, NodeFacts> = {
    50: {},
    60: { secret: true },
    200: { hidden: true },
    300: { clickable: true },
    400: { clickable: true },
  };
  const tree: AxNode[] = [
    node("1", "RootWebArea", "Form", { childIds: ["5", "6", "7", "20", "30", "40"] }),
    node("5", "textbox", "Email", {
      parentId: "1",
      backendDOMNodeId: 50,
      value: { value: "kim@example.com" },
    }),
    node("6", "textbox", "Password", {
      parentId: "1",
      backendDOMNodeId: 60,
      value: { value: "hunter2" },
    }),
    node("7", "slider", "Volume", { parentId: "1", backendDOMNodeId: 70, value: { value: "4" } }),
    // Drawn at opacity 0, with what it holds.
    node("20", "button", "Invisible", { parentId: "1", backendDOMNodeId: 200, childIds: ["21"] }),
    node("21", "StaticText", "Invisible", { parentId: "20" }),
    // A span the page listens to for clicks: one to act on, named by its words.
    node("30", "generic", "", { parentId: "1", backendDOMNodeId: 300, childIds: ["31"] }),
    node("31", "StaticText", "Clickable span", { parentId: "30" }),
    // A wrapper that takes clicks but holds a control of its own: its control is what's acted on.
    node("40", "generic", "", { parentId: "1", backendDOMNodeId: 400, childIds: ["41"] }),
    node("41", "button", "Inner", { parentId: "40", backendDOMNodeId: 410 }),
  ];
  const { lines } = outlineOf(tree, { maxChars: 10_000, factsOf: (id) => facts[id] });
  expect(written(lines)).toEqual([
    'textbox "Email" = "kim@example.com" @50',
    'textbox "Password" [filled] @60',
    // A slider's value is a number on a scale, never a secret.
    'slider "Volume" = "4" @70',
    'clickable "Clickable span" @300',
    'button "Inner" @410',
  ]);
});

test("a board and a card that take clicks are each one to act on, and so is what they hold that takes them too", () => {
  const box = (id: string, parentId: string, dom: number, childIds: string[]) =>
    node(id, "generic", "", { parentId, backendDOMNodeId: dom, childIds });
  const tree: AxNode[] = [
    node("1", "RootWebArea", "Board", { childIds: ["2"] }),
    box("2", "1", 10, ["3", "4"]),
    // A card with a star of its own.
    box("3", "2", 20, ["31", "32"]),
    node("31", "StaticText", "Fix the pump", { parentId: "3" }),
    box("32", "3", 21, ["33"]),
    node("33", "StaticText", "★", { parentId: "32" }),
    // A card wrapped twice, holding a box with no words.
    box("4", "2", 30, ["41"]),
    box("41", "4", 31, ["42", "43"]),
    box("42", "41", 32, []),
    node("43", "StaticText", "Paint the hull", { parentId: "41" }),
  ];
  const { lines } = outlineOf(tree, {
    maxChars: 10_000,
    factsOf: () => ({ clickable: true }),
  });
  expect(written(lines)).toEqual([
    'clickable "Fix the pump ★ Paint the hull" @10',
    '  clickable "Fix the pump ★" @20',
    '    clickable "★" @21',
    '  clickable "Paint the hull" @31',
  ]);
});

test("a picture's card is one to act on beside the button on it", () => {
  const tree: AxNode[] = [
    node("1", "RootWebArea", "Photos", { childIds: ["2"] }),
    node("2", "generic", "", { parentId: "1", backendDOMNodeId: 11, childIds: ["3", "4"] }),
    node("3", "img", "Sunset over the harbour", { parentId: "2", backendDOMNodeId: 12 }),
    node("4", "generic", "", { parentId: "2", backendDOMNodeId: 21, childIds: ["5"] }),
    node("5", "StaticText", "♥", { parentId: "4" }),
  ];
  const { lines } = outlineOf(tree, {
    maxChars: 10_000,
    factsOf: (id) => (id % 10 === 1 ? { clickable: true } : {}),
  });
  expect(written(lines)).toEqual([
    'clickable "♥" @11',
    '  img "Sunset over the harbour"',
    '  clickable "♥" @21',
  ]);
});

test("what takes clicks inside a heading or a region of the same name is one to act on", () => {
  const tree: AxNode[] = [
    node("1", "RootWebArea", "Page", { childIds: ["2", "3"] }),
    node("2", "heading", "Details", { parentId: "1", backendDOMNodeId: 10, childIds: ["21"] }),
    node("21", "generic", "", { parentId: "2", backendDOMNodeId: 11, childIds: ["22"] }),
    node("22", "StaticText", "Details", { parentId: "21" }),
    node("3", "region", "Refresh", { parentId: "1", backendDOMNodeId: 20, childIds: ["31"] }),
    node("31", "generic", "", { parentId: "3", backendDOMNodeId: 21, childIds: ["32"] }),
    node("32", "StaticText", "Refresh", { parentId: "31" }),
  ];
  const { lines } = outlineOf(tree, {
    maxChars: 10_000,
    factsOf: (id) => (id % 10 === 1 ? { clickable: true } : {}),
  });
  expect(written(lines)).toEqual([
    'heading "Details"',
    '  clickable "Details" @11',
    'region "Refresh"',
    '  clickable "Refresh" @21',
  ]);
});

test("a control's value comes from its field when its accessibility has none: a slider's position", () => {
  const tree: AxNode[] = [
    node("1", "RootWebArea", "Form", { childIds: ["7"] }),
    node("7", "slider", "Volume", { parentId: "1", backendDOMNodeId: 70 }),
  ];
  const { lines } = outlineOf(tree, { maxChars: 1_000, factsOf: () => ({ value: "4" }) });
  expect(written(lines)).toEqual(['slider "Volume" = "4" @70']);
});

test("a line of words keeps the element that holds them, for find to name", () => {
  const tree: AxNode[] = [
    node("1", "RootWebArea", "Page", { childIds: ["3"], backendDOMNodeId: 1 }),
    node("3", "generic", "", { parentId: "1", childIds: ["2"], backendDOMNodeId: 41 }),
    node("2", "StaticText", "Hover menu", { parentId: "3", backendDOMNodeId: 42 }),
  ];
  expect(outlineOf(tree, { maxChars: 1_000 }).lines).toEqual([
    { depth: 0, role: "text", label: '"Hover menu"', at: 41 },
  ]);
});

/** An article's paragraph as Chromium describes it: words and links in one
 * paragraph, each run of words with the spaces at its edges, a footnote
 * marker spelled out in pieces, characters that show nothing, an image link
 * named by nothing, and the next paragraph. */
const article: AxNode[] = [
  node("1", "RootWebArea", "Elephant", { childIds: ["2", "20"] }),
  node("2", "paragraph", "", {
    parentId: "1",
    childIds: ["3", "4", "5", "6", "7", "8", "9", "10"],
    backendDOMNodeId: 2,
  }),
  node("3", "StaticText", "Elephants are the ", { parentId: "2" }),
  node("4", "link", "largest", { parentId: "2", backendDOMNodeId: 40, childIds: ["41"] }),
  node("41", "StaticText", "largest", { parentId: "4" }),
  node("5", "StaticText", " living land animals (", { parentId: "2" }),
  node("6", "link", "Loxodonta", { parentId: "2", backendDOMNodeId: 60 }),
  node("7", "StaticText", ").", { parentId: "2" }),
  node("8", "link", "[1]", { parentId: "2", backendDOMNodeId: 80, childIds: ["81", "82", "83"] }),
  node("81", "StaticText", "[", { parentId: "8" }),
  node("82", "StaticText", "1", { parentId: "8" }),
  node("83", "StaticText", "]", { parentId: "8" }),
  node("9", "StaticText", "⁠ ", { parentId: "2" }),
  node("10", "link", "", { parentId: "2", backendDOMNodeId: 100 }),
  node("20", "paragraph", "", { parentId: "1", childIds: ["21"], backendDOMNodeId: 20 }),
  node("21", "StaticText", "Three species live.", { parentId: "20" }),
];

test("words and the links among them read as one line, a paragraph each; a footnote marker reads once as its words, and what shows nothing is gone", () => {
  const { lines } = outlineOf(article, {
    maxChars: 10_000,
    factsOf: (id) => (id === 100 ? { named: "File:Elephant.jpg" } : undefined),
  });
  expect(lines).toEqual([
    {
      depth: 0,
      role: "text",
      label: '"Elephants are the largest living land animals (Loxodonta).[1] File:Elephant.jpg"',
      parts: [
        "Elephants are the ",
        { node: 40, name: "largest" },
        " living land animals (",
        { node: 60, name: "Loxodonta" },
        ").",
        "[1]",
        " ",
        { node: 100, name: "File:Elephant.jpg" },
      ],
      at: 2,
    },
    { depth: 0, role: "text", label: '"Three species live."', at: 20 },
  ]);
  // A read of controls alone, or one wanting each link's box, keeps each link a line.
  expect(written(outlineOf(article, { maxChars: 10_000, interactive: true }).lines)).toEqual([
    'link "largest" @40',
    'link "Loxodonta" @60',
    'link "[1]" @80',
    "link  @100",
  ]);
});

test("a date's field reads as its whole value, not as the boxes inside it", () => {
  const tree: AxNode[] = [
    node("1", "RootWebArea", "Form", { childIds: ["2"] }),
    node("2", "Date", "Date", { parentId: "1", backendDOMNodeId: 20, childIds: ["3"] }),
    node("3", "spinbutton", "Day Day", { parentId: "2", backendDOMNodeId: 30, childIds: ["4"] }),
    node("4", "StaticText", "dd", { parentId: "3" }),
  ];
  const { lines } = outlineOf(tree, {
    maxChars: 1_000,
    factsOf: (id) => (id === 20 ? { value: "2026-11-04" } : undefined),
  });
  expect(written(lines)).toEqual(['Date "Date" = "2026-11-04" @20']);
});

test("a gallery's caption cell says its words whole, not a cut name; a reference's number alone doesn't put it in view", () => {
  const caption = "Top row: Park Hill flats in Sheffield, England; ".repeat(8).trim();
  const tree: AxNode[] = [
    node("1", "RootWebArea", "Article", { childIds: ["2", "5"] }),
    node("2", "cell", caption, { parentId: "1", childIds: ["3"], backendDOMNodeId: 20 }),
    node("3", "StaticText", caption, { parentId: "2", backendDOMNodeId: 30 }),
    node("5", "listitem", "", { parentId: "1", childIds: ["6", "7"], backendDOMNodeId: 50 }),
    node("6", "ListMarker", "4.", { parentId: "5" }),
    node("7", "StaticText", "Bull, Alun (2013).", { parentId: "5", backendDOMNodeId: 70 }),
  ];
  const boxes: Record<number, Box> = {
    30: { x: 0, y: 10, width: 300, height: 20 },
    70: { x: 0, y: 5_000, width: 300, height: 20 },
  };
  const { lines } = outlineOf(tree, {
    maxChars: 10_000,
    boxOf: (id) => boxes[id],
    viewport: { width: 800, height: 600 },
  });
  expect(written(lines)).toEqual([
    `text ${JSON.stringify(caption)}`,
    'text "4. Bull, Alun (2013)." [offscreen]',
  ]);
});

test("words in elements laid out as blocks of their own read as lines of their own, though their roles say nothing", () => {
  const tree: AxNode[] = [
    node("1", "RootWebArea", "Page", { childIds: ["2", "6", "4"] }),
    node("2", "generic", "", { parentId: "1", childIds: ["3"], backendDOMNodeId: 20 }),
    node("3", "StaticText", "Hover menu", { parentId: "2", backendDOMNodeId: 30 }),
    // The space the page's source has between the two, as Chromium keeps it.
    node("6", "StaticText", " ", { parentId: "1", backendDOMNodeId: 60 }),
    node("4", "generic", "", { parentId: "1", childIds: ["5"], backendDOMNodeId: 40 }),
    node("5", "StaticText", "Drag me", { parentId: "4", backendDOMNodeId: 50 }),
  ];
  const blocks = (id: number) => (id === 20 || id === 40 ? { block: true as const } : undefined);
  expect(written(outlineOf(tree, { maxChars: 1_000, factsOf: blocks }).lines)).toEqual([
    'text "Hover menu"',
    'text "Drag me"',
  ]);
  // Inline, they run on as one line.
  expect(written(outlineOf(tree, { maxChars: 1_000 }).lines)).toEqual([
    'text "Hover menu Drag me"',
  ]);
});

test("a paragraph's words and the inline links among them read as one line, as a caption's do: a text node's row in the DOM snapshot carries its parent's display, which makes no block of the words", () => {
  // As DOMSnapshot gives any text-heavy page (docs, an article, a README):
  // each text node's layout row has its parent's display ("block" in a
  // paragraph, "table-caption" in a caption), a link its own ("inline").
  const ELEMENT = 1;
  const TEXT = 3;
  const rows: [type: number, display: string][] = [
    [ELEMENT, "block"], // 0 p
    [TEXT, "block"], // 1 "Install the CLI with"
    [ELEMENT, "inline"], // 2 a
    [TEXT, "inline"], // 3 "npm"
    [TEXT, "block"], // 4 "or"
    [ELEMENT, "inline"], // 5 a
    [TEXT, "inline"], // 6 "Homebrew"
    [TEXT, "block"], // 7 ", then run it once."
    [ELEMENT, "table-caption"], // 8 caption
    [TEXT, "table-caption"], // 9 "Options, as"
    [ELEMENT, "inline"], // 10 a
    [TEXT, "inline"], // 11 "the reference"
    [TEXT, "table-caption"], // 12 "lists them."
  ];
  const strings = ["1", ...new Set(rows.map(([, display]) => display))];
  const blocks = blocksOf(
    {
      nodes: { nodeType: rows.map(([type]) => type) },
      layout: {
        nodeIndex: rows.map((_, index) => index),
        styles: rows.map(([, display]) => [0, strings.indexOf(display)]),
      },
    },
    strings,
  );
  expect([...blocks]).toEqual([0, 8]);
  // DOM node ids are the snapshot's indexes plus 100.
  const tree: AxNode[] = [
    node("1", "RootWebArea", "Getting started", { childIds: ["p", "c"] }),
    node("p", "paragraph", "", {
      parentId: "1",
      childIds: ["t1", "a1", "t4", "a2", "t7"],
      backendDOMNodeId: 100,
    }),
    node("t1", "StaticText", "Install the CLI with ", { parentId: "p", backendDOMNodeId: 101 }),
    node("a1", "link", "npm", { parentId: "p", childIds: ["t3"], backendDOMNodeId: 102 }),
    node("t3", "StaticText", "npm", { parentId: "a1", backendDOMNodeId: 103 }),
    node("t4", "StaticText", " or ", { parentId: "p", backendDOMNodeId: 104 }),
    node("a2", "link", "Homebrew", { parentId: "p", childIds: ["t6"], backendDOMNodeId: 105 }),
    node("t6", "StaticText", "Homebrew", { parentId: "a2", backendDOMNodeId: 106 }),
    node("t7", "StaticText", ", then run it once.", { parentId: "p", backendDOMNodeId: 107 }),
    node("c", "caption", "", {
      parentId: "1",
      childIds: ["t9", "a3", "t12"],
      backendDOMNodeId: 108,
    }),
    node("t9", "StaticText", "Options, as ", { parentId: "c", backendDOMNodeId: 109 }),
    node("a3", "link", "the reference", {
      parentId: "c",
      childIds: ["t11"],
      backendDOMNodeId: 110,
    }),
    node("t11", "StaticText", "the reference", { parentId: "a3", backendDOMNodeId: 111 }),
    node("t12", "StaticText", " lists them.", { parentId: "c", backendDOMNodeId: 112 }),
  ];
  const factsOf = (id: number) => (blocks.has(id - 100) ? { block: true as const } : undefined);
  expect(written(outlineOf(tree, { maxChars: 1_000, factsOf }).lines)).toEqual([
    'text "Install the CLI with npm or Homebrew, then run it once."',
    'text "Options, as the reference lists them."',
  ]);
});

test("a docs page reads as written: a code block line by line with its indents, a signature and a link glued to its words with no space the page hasn't", () => {
  let id = 200;
  const piece = (parent: string, words: string, code = false) => {
    const nodeId = `w${++id}`;
    return node(nodeId, "StaticText", words, {
      parentId: parent,
      backendDOMNodeId: code ? 1_000 + id : id,
    });
  };
  // Pieces as Chromium names them: highlighted code splits at each token,
  // its spaces and line breaks pieces of their own.
  const signature = ["@", "functools.", "cache", "(", "user_function", ")"].map((words) =>
    piece("dt", words),
  );
  const prose = [
    piece("p", "Inspired by "),
    node("a", "link", "Mies van der Rohe", { parentId: "p", backendDOMNodeId: 150 }),
    piece("p", "'s hall, it caches."),
  ];
  const code = [
    "@cache",
    "\n",
    "def",
    " ",
    "factorial",
    "(",
    "n",
    "):",
    "\n    ",
    "return",
    " ",
    "n",
    " ",
    "*",
    " ",
    "factorial",
    "(",
    "n",
    "-",
    "1",
    ")",
    "\n",
  ].map((words) => piece("pre", words, true));
  const tree: AxNode[] = [
    node("1", "RootWebArea", "functools", { childIds: ["dt", "p", "pre"] }),
    node("dt", "term", "", {
      parentId: "1",
      childIds: signature.map((each) => each.nodeId),
      backendDOMNodeId: 101,
    }),
    ...signature,
    node("p", "paragraph", "", {
      parentId: "1",
      childIds: prose.map((each) => each.nodeId),
      backendDOMNodeId: 102,
    }),
    ...prose,
    node("pre", "generic", "", {
      parentId: "1",
      childIds: code.map((each) => each.nodeId),
      backendDOMNodeId: 103,
    }),
    ...code,
  ];
  const factsOf = (dom: number): NodeFacts | undefined =>
    dom === 101 || dom === 102 || dom === 103
      ? { block: true }
      : dom > 1_000
        ? { pre: true }
        : undefined;
  const { lines } = outlineOf(tree, { maxChars: 10_000, factsOf });
  expect(written(lines)).toEqual([
    'text "@functools.cache(user_function)"',
    'text "Inspired by Mies van der Rohe\'s hall, it caches."',
    'text "@cache"',
    'text "def factorial(n):"',
    'text "    return n * factorial(n-1)"',
  ]);
  // Read out, the code keeps its indent.
  expect(pageText(lines, pageRefs().page("p"), 0, 4_000).lines).toEqual([
    "@functools.cache(user_function)",
    "Inspired by Mies van der Rohe's hall, it caches.",
    "@cache",
    "def factorial(n):",
    "    return n * factorial(n-1)",
  ]);
});

/** A price table as Chromium describes it: a row of column headers, one of
 * them holding a button that sorts, and a row led by its own header. */
const priceTable = (sales = "€23,418.65"): AxNode[] => [
  node("1", "RootWebArea", "Sales", { childIds: ["2"] }),
  node("2", "table", "", { parentId: "1", childIds: ["3", "4"], backendDOMNodeId: 2 }),
  node("3", "row", "", { parentId: "2", childIds: ["5", "6"], backendDOMNodeId: 3 }),
  node("5", "columnheader", "Region", { parentId: "3", childIds: ["51"], backendDOMNodeId: 5 }),
  node("51", "StaticText", "Region", { parentId: "5", backendDOMNodeId: 51 }),
  node("6", "columnheader", "Sales in euros", {
    parentId: "3",
    childIds: ["61", "62"],
    backendDOMNodeId: 6,
  }),
  node("61", "button", "Sales", { parentId: "6", childIds: ["63"], backendDOMNodeId: 61 }),
  node("63", "StaticText", "Sales", { parentId: "61", backendDOMNodeId: 63 }),
  node("62", "StaticText", " in euros", { parentId: "6", backendDOMNodeId: 62 }),
  node("4", "row", "", { parentId: "2", childIds: ["7", "8"], backendDOMNodeId: 4 }),
  node("7", "rowheader", "North", { parentId: "4", childIds: ["71"], backendDOMNodeId: 7 }),
  node("71", "StaticText", "North", { parentId: "7", backendDOMNodeId: 71 }),
  node("8", "cell", sales, { parentId: "4", childIds: ["81"], backendDOMNodeId: 8 }),
  node("81", "StaticText", sales, { parentId: "8", backendDOMNodeId: 81 }),
];

test("a table's headers read as their words, in page order, like its cells: in the first view, the text and what changed; a button in one is said once, by its ref", () => {
  const { lines } = outlineOf(priceTable(), { maxChars: 10_000 });
  const refs = pageRefs().page("p");
  expect(firstView(lines, refs, 4_000).lines).toEqual([
    "Region",
    'e1 button "Sales"',
    "in euros",
    "North",
    "€23,418.65",
  ]);
  expect(refs.node("e1")).toBe(61);
  expect(pageText(lines, refs, 0, 4_000).lines).toEqual([
    "Region",
    "in euros",
    "North",
    "€23,418.65",
  ]);
  expect(changes([], lines, refs, 4_000).lines).toEqual(
    expect.arrayContaining(["+ Region", "+ North"]),
  );
  // The whole tree says which words are headers.
  expect(wholeTree(lines, refs, 0, 4_000).lines).toEqual([
    'columnheader "Region"',
    'e1 button "Sales"',
    "in euros",
    'rowheader "North"',
    "€23,418.65",
  ]);
});

test("a header named only by its label or title is read everywhere, find gives it a ref, an empty one says nothing, and a long one is whole", () => {
  const long = "Share of all the people asked, in every region, ".repeat(6).trim();
  const header = (id: string, name: string, words?: string): AxNode[] => [
    node(id, "columnheader", name, {
      parentId: "1",
      backendDOMNodeId: Number(id),
      childIds: words ? [`${id}1`] : [],
    }),
    ...(words ? [node(`${id}1`, "StaticText", words, { parentId: id })] : []),
  ];
  const tree = [
    node("1", "row", "", { childIds: ["2", "3", "4", "5"], backendDOMNodeId: 1 }),
    ...header("2", ""),
    ...header("3", "Status"),
    ...header("4", "Price in euros", "€"),
    ...header("5", long, long),
  ];
  const { lines } = outlineOf(tree, { maxChars: 10_000 });
  const refs = pageRefs().page("p");
  const words = ["Status", "Price in euros", long];
  expect(firstView(lines, refs, 4_000).lines).toEqual(words);
  expect(pageText(lines, refs, 0, 4_000).lines).toEqual(words);
  expect(changes([], lines, refs, 4_000).lines.slice(0, 2)).toEqual([
    "+ Status",
    "+ Price in euros",
  ]);
  expect(wholeTree(lines, refs, 0, 4_000).lines[0]).toBe('columnheader "Status"');
  expect(found(lines, refs, "status", 0, 4_000).lines).toEqual(["e1 Status"]);
  expect(refs.node("e1")).toBe(3);
});

test("a header's words are said once in every read, however it holds them: an abbreviation, lines of its own, a heading", () => {
  const holding = (name: string, children: AxNode[]): AxNode[] => [
    node("1", "columnheader", name, { childIds: ["2"], backendDOMNodeId: 1 }),
    ...children,
  ];
  const headers: [string, AxNode[]][] = [
    [
      "Pld",
      [
        node("2", "Abbr", "Played", { parentId: "1", childIds: ["3"], backendDOMNodeId: 2 }),
        node("3", "StaticText", "Pld", { parentId: "2" }),
      ],
    ],
    [
      "Total Cost",
      [node("2", "StaticText", "Total\nCost", { parentId: "1", backendDOMNodeId: 2 })],
    ],
    [
      "Plan",
      [
        node("2", "heading", "Plan", { parentId: "1", childIds: ["3"], backendDOMNodeId: 2 }),
        node("3", "StaticText", "Plan", { parentId: "2" }),
      ],
    ],
    ["Flag", [node("2", "image", "Flag", { parentId: "1", backendDOMNodeId: 2 })]],
  ];
  for (const [name, children] of headers) {
    const { lines } = outlineOf(holding(name, children), {
      maxChars: 1_000,
      factsOf: (id) => (name === "Total Cost" && id === 2 ? { pre: true } : undefined),
    });
    const refs = pageRefs().page("p");
    expect(firstView(lines, refs, 4_000).lines).toEqual([name]);
    expect(pageText(lines, refs, 0, 4_000).lines).toEqual([name]);
    expect(changes([], lines, refs, 4_000).lines).toEqual([`+ ${name}`]);
    expect(wholeTree(lines, refs, 0, 4_000).lines).toEqual([`columnheader "${name}"`]);
    expect(found(lines, refs, name, 0, 4_000).lines).toEqual([`e1 ${name}`]);
  }
});

test("a header to act on that also holds a button gives both their refs", () => {
  const tree: AxNode[] = [
    node("1", "columnheader", "Owner Sort", {
      childIds: ["2", "3"],
      backendDOMNodeId: 1,
      properties: [{ name: "focusable", value: { value: true } }],
    }),
    node("2", "StaticText", "Owner ", { parentId: "1", backendDOMNodeId: 2 }),
    node("3", "button", "Sort", { parentId: "1", childIds: ["4"], backendDOMNodeId: 3 }),
    node("4", "StaticText", "Sort", { parentId: "3" }),
  ];
  const { lines } = outlineOf(tree, { maxChars: 1_000 });
  expect(firstView(lines, pageRefs().page("p"), 4_000).lines).toEqual([
    'e1 columnheader "Owner Sort"',
    'e2 button "Sort"',
  ]);
});

test("words in a header that take clicks are said once, by their ref", () => {
  const sorted: AxNode[] = [
    node("1", "columnheader", "Price", { childIds: ["2"], backendDOMNodeId: 1 }),
    node("2", "generic", "", { parentId: "1", childIds: ["3"], backendDOMNodeId: 2 }),
    node("3", "StaticText", "Price", { parentId: "2" }),
  ];
  const { lines } = outlineOf(sorted, {
    maxChars: 1_000,
    factsOf: (id) => (id === 2 ? { clickable: true } : undefined),
  });
  expect(firstView(lines, pageRefs().page("p"), 4_000).lines).toEqual(['e1 clickable "Price"']);
});

test("a header that is itself one to act on (a grid's, a sorted column's) keeps its ref, and its words are said once", () => {
  const { lines } = outlineOf(
    priceTable().map((each) =>
      each.nodeId === "5"
        ? { ...each, properties: [{ name: "focusable", value: { value: true } }] }
        : each,
    ),
    { maxChars: 10_000 },
  );
  const refs = pageRefs().page("p");
  const read = firstView(lines, refs, 4_000).lines;
  expect(read.filter((line) => line.includes("Region"))).toEqual(['e1 columnheader "Region"']);
  expect(refs.node("e1")).toBe(5);
  // The text has its words; what changed names it once.
  expect(pageText(lines, refs, 0, 4_000).lines[0]).toBe("Region");
  expect(
    changes([], lines, refs, 4_000).lines.filter((line) => line.includes("Region")),
  ).toHaveLength(1);
});
