// A page's accessibility tree as an agent reads it: one line per node that
// says something, indented by depth, each element an agent can act on known
// by its DOM node, and no form field's value, which may be a password, a
// card number or a code. Pure, so it is tested on trees as DevTools gives them.

/** A node as DevTools' `Accessibility.getFullAXTree` gives it. */
export interface AxNode {
  nodeId: string;
  ignored?: boolean;
  role?: { value?: unknown };
  name?: { value?: unknown };
  properties?: { name: string; value?: { value?: unknown } }[];
  /** A field's value, which the outline never reads out. */
  value?: { value?: unknown };
  childIds?: string[];
  parentId?: string;
  backendDOMNodeId?: number;
}

/** A node's box in the viewport, in its CSS pixels. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One node of an outline. */
export interface Line {
  depth: number;
  /** `heading`, `text`, `button`… */
  role: string;
  /** Its name, quoted, and the states worth saying: `"Sign in" [disabled]`. */
  label: string;
  /** Its DOM node, when an agent can act on it: what a ref names. */
  node?: number;
  /** The element holding a line of words, which `find` names with a ref so
   * the words can be hovered or clicked; other reads leave words without refs. */
  at?: number;
  /** A heading's level. */
  level?: number;
  /** Laid out wholly outside the viewport when it was read. */
  offscreen?: true;
  /** Where it was in the viewport, when the read asked for boxes. */
  box?: Box;
  /** A line of words with links inside, as the page runs them together:
   * each part words, or a link by its DOM node and name. */
  parts?: readonly Part[];
}

/** Part of a line of words: words, or a link inside them. */
export type Part = string | { node: number; name: string };

/** Words and links run together as the page has them: its words keep the
 * spaces at their edges, so a space falls where the page has one and
 * nowhere else ("[Mies van der Rohe]'s", "@functools.cache(…)"). */
export function runTogether(
  parts: readonly Part[],
  link: (part: { node: number; name: string }) => string,
) {
  return parts
    .map((part) => (typeof part === "string" ? part : link(part)))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** What is said of a page too large to read, in place of what it holds. */
export const TOO_LARGE =
  "This page is too large to read here. In a tab you opened, evaluate can answer a part of it; or open a page that holds only that part.";

/** All the outline of such a page holds. */
export const UNREAD: Line = { depth: 0, role: "text", label: JSON.stringify(TOO_LARGE) };

/** Whether an outline is that of a page too large to read. */
export const isUnread = (lines: readonly Line[]) => lines[0] === UNREAD;

export interface Outline {
  lines: Line[];
  /** Lines past the outline's length, and nodes a viewport outline left out. */
  leftOut: { lines: number; offscreen: number };
}

/** What the page's DOM says of a node beyond its accessibility (DOMSnapshot). */
export interface NodeFacts {
  /** Drawn invisibly (opacity 0, its own or an ancestor's; not a checkbox's,
   * radio's or file field's own, which a page hides to draw another in its
   * place), or wholly before the page's start where no scrolling reaches:
   * gone, with what it holds. */
  hidden?: true;
  /** Takes clicks, by the page's own listeners or as a link (DOMSnapshot's isClickable). */
  clickable?: true;
  /** A field the page marks as a secret: a password, a card's, a one-time code. */
  secret?: true;
  /** A field's value as the DOM holds it, where its accessibility says none. */
  value?: string;
  /** What names a link or an image that names itself nothing: its alt, or
   * the file its address ends in. */
  named?: string;
  /** Laid out as a block of its own (display block, flex, grid…): a run of
   * words never goes on across one. */
  block?: true;
  /** Laid out keeping its text's spaces and line breaks (white-space pre…):
   * code, read exactly as written, a line of the read each of its lines. */
  pre?: true;
}

export interface OutlineOptions {
  /** The outline's length at most, as its lines would be written out. */
  maxChars: number;
  /** Only the subtree of this DOM node. */
  scope?: number;
  /** Only nodes an agent acts on, and headings. */
  interactive?: boolean;
  /** Each laid-out node's box in the viewport, by its DOM node; none when not laid out. */
  boxOf?: (node: number) => Box | undefined;
  viewport?: { width: number; height: number };
  /** Leave out what is outside the viewport, rather than mark it. */
  onlyViewport?: boolean;
  /** Each actionable line's box. */
  boxes?: boolean;
  /** What the page's DOM says of a node, by its DOM node. */
  factsOf?: (node: number) => NodeFacts | undefined;
}

/** Roles an agent acts on. */
const ACTIONABLE = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "checkbox",
  "radio",
  "combobox",
  "listbox",
  "option",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "switch",
  "slider",
  "spinbutton",
  "treeitem",
  "textField",
  "TextField",
  "PopUpButton",
  "ComboBoxSelect",
  "ComboBoxGrouping",
  "Date",
  "DateTime",
  "InputTime",
]);
/** Roles that say nothing of their own: their children read in their place. */
const QUIET = new Set([
  "generic",
  "none",
  "presentation",
  "InlineTextBox",
  "LineBreak",
  "RootWebArea",
  "WebArea",
  "group",
  "Section",
  "LayoutTable",
  "LayoutTableRow",
  "LayoutTableCell",
  "paragraph",
  "div",
]);
/** Fields that hold typed text: read out only where the page's DOM says it
 * isn't a secret, else only whether they hold anything. */
const FIELDS = new Set(["textbox", "searchbox", "TextField", "textField"]);
/** Controls whose value is a choice on a scale or list, never a secret. */
const VALUED = new Set(["slider", "spinbutton", "combobox", "ComboBoxSelect", "PopUpButton"]);
/** A date's or a time's field, which reads as its whole value (`= "2026-11-04"`),
 * not as the day, month and year boxes inside it. */
const DATES = new Set(["Date", "DateTime", "InputTime", "date", "time"]);
/** Roles that say nothing of their own, which ROLELESS_CLICKABLE may make one to act on. */
const ROLELESS = new Set([
  "generic",
  "none",
  "presentation",
  "div",
  "Section",
  "group",
  "paragraph",
]);
/** Roles that start a block of their own: a run of words and links never
 * goes on across one. */
const BLOCKS = new Set([
  "paragraph",
  "listitem",
  "list",
  "table",
  "row",
  "cell",
  "gridcell",
  "columnheader",
  "rowheader",
  "LayoutTable",
  "LayoutTableRow",
  "LayoutTableCell",
  "blockquote",
  "figure",
  "Figcaption",
  "caption",
  "term",
  "definition",
  "DescriptionList",
  "DescriptionListTerm",
  "DescriptionListDetail",
  "heading",
  "separator",
  "LineBreak",
  "Section",
  "article",
  "region",
  "main",
  "navigation",
  "banner",
  "contentinfo",
  "complementary",
  "form",
  "dialog",
  "alertdialog",
  "Pre",
]);
/** Blocks whose name is only the words they hold (a gallery's caption cell,
 * a table row): their words say it, whole, where a name would cut them. */
const NAMED_BY_WORDS = new Set([
  "cell",
  "gridcell",
  "row",
  "LayoutTableCell",
  "LayoutTableRow",
  "figure",
  "Figcaption",
  "caption",
  "listitem",
  "paragraph",
  "blockquote",
  "term",
  "definition",
  "DescriptionListTerm",
  "DescriptionListDetail",
]);
/** A table's headers: each a line of its own, unless it holds something to act on. */
export const HEADERS = new Set(["columnheader", "rowheader"]);
/** A footnote's marker or a reference's way back (`[1]`, `[a]`, `^`, `a`):
 * read as its words, never a link of its own. */
const MARKER = /^(\[[^\]]{1,12}\]|[\^↑]|[a-z])$/;
/** Characters that show nothing (a word joiner, a soft hyphen…). */
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/g;

/** States worth saying, as an agent decides by them. */
const STATES = ["checked", "pressed", "selected", "expanded", "disabled", "required", "invalid"];

const text = (value: unknown) => (typeof value === "string" ? value : "");
const quoted = (value: string, max = 200) => {
  const one = value.replace(/\s+/g, " ").trim();
  return JSON.stringify(one.length > max ? `${one.slice(0, max)}…` : one);
};

/** Words cut to `max` characters, an ellipsis marking the cut. */
const clipped = (words: string, max: number) => {
  const one = words.replace(/\s+/g, " ");
  return one.length > max ? `${one.slice(0, max)}…` : one;
};

const outside = (box: Box, view: { width: number; height: number }) =>
  box.x + box.width <= 0 || box.y + box.height <= 0 || box.x >= view.width || box.y >= view.height;

/** About how long a line is written out, to keep an outline to its length. */
const sizeOf = (line: Line) =>
  line.depth * 2 +
  line.role.length +
  line.label.length +
  (line.node !== undefined ? 12 : 0) +
  (line.offscreen ? 12 : 0) +
  (line.parts?.filter((part) => typeof part !== "string").length ?? 0) * 10 +
  4;

/** Words and links being run together into one line, as the page reads them. */
interface Run {
  depth: number;
  parts: Part[];
  /** Whether any part was laid out in view, and whether any was laid out at all. */
  seen: boolean;
  placed: boolean;
  links: Line[];
  at?: number;
  /** Code: its words kept exactly as written, a line each of its lines. */
  pre?: true;
}

/** One outline as it is read: the tree, what was asked of it, and what it
 * came to so far. Made and filled within one `outlineOf`, never kept. */
interface Reading {
  readonly byId: ReadonlyMap<string, AxNode>;
  readonly options: OutlineOptions;
  /** Words and links run together into one line, until a block or a line of
   * another kind ends the run; never in a read of controls only, or one that
   * wants each link's box. */
  readonly runs: boolean;
  readonly lines: Line[];
  length: number;
  readonly leftOut: { lines: number; offscreen: number };
  run: Run | undefined;
}

/** Where a node is: its box, and whether it is wholly out of view. */
interface Place {
  box?: Box;
  offscreen: boolean;
}

const add = (reading: Reading, line: Line) => {
  const size = sizeOf(line);
  if (reading.leftOut.lines || reading.length + size > reading.options.maxChars) {
    reading.leftOut.lines += 1;
    return;
  }
  reading.lines.push(line);
  reading.length += size;
};

const placeOf = ({ options }: Reading, node: AxNode): Place => {
  const box =
    node.backendDOMNodeId === undefined ? undefined : options.boxOf?.(node.backendDOMNodeId);
  return {
    ...(box ? { box } : {}),
    offscreen: !!box && !!options.viewport && outside(box, options.viewport),
  };
};

/** Whether a node, or anything it holds, is a control of the page's own. */
const holdsControl = (byId: Reading["byId"], id: string, depth = 0): boolean => {
  const node = byId.get(id);
  if (!node || depth > 50) return false;
  if (ACTIONABLE.has(text(node.role?.value))) return true;
  return (node.childIds ?? []).some((child) => holdsControl(byId, child, depth + 1));
};

/** The words a node holds, as one line. */
const wordsUnder = (byId: Reading["byId"], id: string): string => {
  const words: string[] = [];
  const walk = (at: string, depth: number) => {
    const node = byId.get(at);
    if (!node || depth > 50 || words.join(" ").length > 200) return;
    if (text(node.role?.value) === "StaticText") words.push(text(node.name?.value));
    for (const child of node.childIds ?? []) walk(child, depth + 1);
  };
  walk(id, 0);
  return words.join(" ").replace(/\s+/g, " ").trim();
};

/**
 * ROLELESS_CLICKABLE, the one rule that makes an element an agent acts on
 * from what the page does rather than what it says: the DOM says it takes
 * clicks (DOMSnapshot's isClickable), its role says nothing, it holds no
 * control of its own (that control is what's acted on), and it holds words
 * to name it by. A wrapper listening for its children's clicks fails the
 * third test; a bare box with no words, the fourth. One that holds others
 * like it (a board and its cards, a card and its star) is one to act on, and
 * so is each of them; one whose words are all in another it holds is only a
 * wrapper, whose clicks that other one brings it.
 */
const rolelessClickable = (
  byId: Reading["byId"],
  node: AxNode,
  role: string,
  facts: NodeFacts | undefined,
) =>
  !!facts?.clickable &&
  !node.ignored &&
  ROLELESS.has(role) &&
  !(node.childIds ?? []).some((child) => holdsControl(byId, child)) &&
  wordsUnder(byId, node.nodeId).length > 0;

/** What a role-less clickable holds that takes clicks too: nothing, others
 * beside words or a picture of its own, or one that holds `all` it has. */
const holdsClickable = (reading: Reading, node: AxNode, depth = 0): "none" | "some" | "all" => {
  const { byId, options } = reading;
  const factsOf = (each: AxNode) =>
    each.backendDOMNodeId === undefined ? undefined : options.factsOf?.(each.backendDOMNodeId);
  const spoken = (node.childIds ?? []).flatMap((id) => {
    const child = byId.get(id);
    const says = wordsUnder(byId, id) || text(child?.role?.value) === "img";
    return child && says && !factsOf(child)?.hidden ? [child] : [];
  });
  if (depth > 50) return "none";
  // It holds no control of its own, so neither does what it holds.
  const held = spoken.map((child) =>
    factsOf(child)?.clickable && !child.ignored && ROLELESS.has(text(child.role?.value))
      ? "all"
      : holdsClickable(reading, child, depth + 1),
  );
  if (held.length === 1) return held[0] ?? "none";
  return held.some((each) => each !== "none") ? "some" : "none";
};

/** The lines a run of words and links comes to. */
const linesOfRun = (done: Run): Line[] => {
  if (!done.parts.some((part) => typeof part === "string" && part.trim())) return done.links;
  // Out of view only when something of it was laid out and none in view:
  // a list's number, laid out by no node of its own, says nothing.
  const where = {
    ...(done.at !== undefined ? { at: done.at } : {}),
    ...(done.placed && !done.seen ? { offscreen: true as const } : {}),
  };
  if (done.pre) {
    const code = done.parts.map((part) => (typeof part === "string" ? part : part.name)).join("");
    return code
      .replace(/^\s*\n/, "")
      .trimEnd()
      .split("\n")
      .map((row) => ({
        depth: done.depth,
        role: "text",
        label: JSON.stringify(row.trimEnd()),
        ...where,
      }));
  }
  const linked = done.parts.some((part) => typeof part !== "string");
  return [
    {
      depth: done.depth,
      role: "text",
      label: quoted(
        runTogether(done.parts, (part) => part.name),
        Number.MAX_SAFE_INTEGER,
      ),
      ...(linked ? { parts: done.parts } : {}),
      ...where,
    },
  ];
};

/** Ends the run going on, which becomes its lines. */
const flush = (reading: Reading) => {
  const done = reading.run;
  reading.run = undefined;
  if (done) for (const line of linesOfRun(done)) add(reading, line);
};

/** Adds words, or a link (`line`), to the run at `depth`, starting one there. */
const extend = (
  reading: Reading,
  depth: number,
  part: Part,
  place: Place,
  at?: number,
  line?: Line,
) => {
  if (reading.run && reading.run.depth !== depth) flush(reading);
  reading.run ??= {
    depth,
    parts: [],
    seen: false,
    placed: false,
    links: [],
    ...(at !== undefined ? { at } : {}),
  };
  const run = reading.run;
  if (run.at === undefined && at !== undefined) run.at = at;
  run.parts.push(part);
  if (place.box) {
    run.placed = true;
    if (!place.offscreen) run.seen = true;
  }
  if (line) run.links.push(line);
};

/** What a node is, read once from its accessibility and the page's DOM. */
interface About {
  readonly role: string;
  readonly facts: NodeFacts | undefined;
  readonly properties: ReadonlyMap<string, unknown>;
  /** Made an element to act on by ROLELESS_CLICKABLE. */
  readonly roleless: boolean;
  readonly name: string;
  /** Starts a block of its own, which ends a run of words. */
  readonly block: boolean;
  readonly actionable: boolean;
}

const aboutOf = ({ byId, options }: Reading, node: AxNode): About => {
  const role = text(node.role?.value);
  const facts =
    node.backendDOMNodeId === undefined ? undefined : options.factsOf?.(node.backendDOMNodeId);
  const properties = new Map(
    (node.properties ?? []).map((property) => [property.name, property.value?.value]),
  );
  const focusable = properties.get("focusable") === true;
  const roleless = rolelessClickable(byId, node, role, facts);
  const name = roleless
    ? wordsUnder(byId, node.nodeId)
    : text(node.name?.value).replace(INVISIBLE, "").trim() ||
      (role === "link" || role === "img" ? (facts?.named ?? "") : "") ||
      (role === "link" ? wordsUnder(byId, node.nodeId).replace(INVISIBLE, "").trim() : "");
  const actionable =
    !node.ignored &&
    node.backendDOMNodeId !== undefined &&
    (roleless ||
      ACTIONABLE.has(role) ||
      (focusable && role !== "RootWebArea" && role !== "WebArea"));
  return {
    role,
    facts,
    properties,
    roleless,
    name,
    block: BLOCKS.has(role) || !!facts?.block,
    actionable,
  };
};

const holdsActionable = (reading: Reading, node: AxNode, depth = 0): boolean =>
  (node.childIds ?? []).some((id) => {
    const child = reading.byId.get(id);
    if (!child || depth > 50) return false;
    return aboutOf(reading, child).actionable || holdsActionable(reading, child, depth + 1);
  });

/** A node's own words (`StaticText`). `said` is the name of the nearest node
 * above that said one: its own text below it says nothing more. `holder` is
 * the nearest element above, which holds its words. */
const words = (
  reading: Reading,
  node: AxNode,
  { name, facts }: About,
  depth: number,
  said: string,
  holder: number | undefined,
) => {
  const { options, runs } = reading;
  // Its words as the page has them, the spaces at their edges too;
  // code's exactly, its line breaks and indents with them.
  const raw = text(node.name?.value).replace(INVISIBLE, "");
  const written = facts?.pre ? raw : raw.replace(/\s+/g, " ");
  // Only spaces: the gap between two words or links, in a run of them.
  if (!name && written && runs && reading.run?.depth === depth) {
    reading.run.parts.push(written);
    if (facts?.pre) reading.run.pre = true;
  }
  // Words a node above already said, as its name, say nothing more.
  if (!name || said.includes(name) || options.interactive) return;
  const place = placeOf(reading, node);
  if (place.offscreen && options.onlyViewport) {
    reading.leftOut.offscreen += 1;
    return;
  }
  // Whole: a page's words are never cut; a read pages them instead.
  if (runs) {
    extend(reading, depth, written, place, holder);
    if (facts?.pre && reading.run) reading.run.pre = true;
    return;
  }
  add(reading, {
    depth,
    role: "text",
    label: quoted(name, 400),
    ...(holder !== undefined ? { at: holder } : {}),
    ...(place.offscreen ? { offscreen: true as const } : {}),
  });
};

/** Whether a node has a line of its own: one an agent acts on, a heading,
 * or, outside a read of controls only, one that names itself or is a picture
 * or a frame. */
const hasLine = (options: OutlineOptions, node: AxNode, about: About) =>
  !node.ignored &&
  (about.actionable ||
    about.role === "heading" ||
    (!options.interactive &&
      ((about.name && !QUIET.has(about.role) && !NAMED_BY_WORDS.has(about.role)) ||
        about.role === "img" ||
        about.role === "Iframe")));

/** A node's name, quoted, and the states and value worth saying. */
const labelOf = (node: AxNode, { role, name, facts, properties }: About): string[] => {
  const label: string[] = name ? [quoted(name, HEADERS.has(role) ? Infinity : 200)] : [];
  for (const state of STATES) {
    const value = properties.get(state);
    if (value === true || value === "true" || value === "mixed")
      label.push(value === "mixed" ? `[${state}=mixed]` : `[${state}]`);
  }
  // A field's value is read out only where the page says it isn't a
  // secret; never what it draws of one (a password's dots).
  const value = text(node.value?.value) || (facts?.value ?? "");
  if (
    value &&
    (VALUED.has(role) || DATES.has(role) || (FIELDS.has(role) && facts && !facts.secret))
  )
    label.push(`= ${quoted(value, 100)}`);
  else if (value && FIELDS.has(role)) label.push("[filled]");
  return label;
};

/** Where what a node holds is read: at `depth`, under the name `saying`. */
interface Under {
  readonly depth: number;
  readonly saying: string;
}

/** A node with a line of its own, written out, or run into the words around
 * it when it is a link among them. Answers where what it holds is read, or
 * nothing when the line says all of it. */
const line = (
  reading: Reading,
  node: AxNode,
  about: About,
  depth: number,
  said: string,
): Under | undefined => {
  const { options, runs, byId } = reading;
  const { role, name, roleless, actionable, properties } = about;
  const { box, offscreen } = placeOf(reading, node);
  const holds = roleless ? holdsClickable(reading, node) : "none";
  if (holds === "all") return { depth, saying: said };
  // Out of view, with what it holds.
  if (offscreen && options.onlyViewport) {
    reading.leftOut.offscreen += 1;
    return undefined;
  }
  const label = labelOf(node, about);
  const level = properties.get("level");
  const written: Line = {
    depth,
    role: roleless ? "clickable" : role || "node",
    label: label.join(" "),
    ...(actionable && node.backendDOMNodeId !== undefined ? { node: node.backendDOMNodeId } : {}),
    ...(HEADERS.has(role) && !actionable ? { at: node.backendDOMNodeId } : {}),
    ...(role === "heading" && typeof level === "number" ? { level } : {}),
    ...(offscreen ? { offscreen: true as const } : {}),
    ...(actionable && options.boxes && box ? { box } : {}),
  };
  // A link among words reads in their line, its words its own; a
  // footnote's marker reads as its words alone.
  if (
    runs &&
    role === "link" &&
    written.node !== undefined &&
    label.length === 1 &&
    !(node.childIds ?? []).some((child) => holdsControl(byId, child))
  ) {
    const place = { ...(box ? { box } : {}), offscreen };
    if (MARKER.test(name)) extend(reading, depth, name, place);
    else
      extend(
        reading,
        depth,
        { node: written.node, name: clipped(name, 200) },
        place,
        undefined,
        written,
      );
    return undefined;
  }
  flush(reading);
  add(reading, written);
  // A field says all it holds, and a role-less clickable's words are its name.
  if (FIELDS.has(role) || DATES.has(role)) return undefined;
  if (roleless && holds === "none") return undefined;
  // So does a header's name, but for what it holds to act on.
  if (HEADERS.has(role) && !holdsActionable(reading, node)) return undefined;
  return { depth: depth + 1, saying: name || said };
};

/** What a node says of its own. Answers where what it holds is read, or
 * nothing when none of it is. */
const own = (
  reading: Reading,
  node: AxNode,
  about: About,
  depth: number,
  said: string,
  holder: number | undefined,
): Under | undefined => {
  if (about.role === "ListMarker" && reading.runs && about.name) {
    // A list's number or bullet starts its item's words.
    extend(reading, depth, `${about.name} `, placeOf(reading, node), holder);
    return undefined;
  }
  if (about.role === "StaticText") {
    words(reading, node, about, depth, said, holder);
    return { depth, saying: said };
  }
  const opened = HEADERS.has(about.role) && !about.actionable && holdsActionable(reading, node);
  return !opened && hasLine(reading.options, node, about)
    ? line(reading, node, about, depth, said)
    : { depth, saying: said };
};

const visit = (
  reading: Reading,
  id: string,
  depth: number,
  seen: Set<string>,
  said: string,
  holder?: number,
) => {
  if (seen.has(id)) return;
  seen.add(id);
  const node = reading.byId.get(id);
  if (!node) return;
  const about = aboutOf(reading, node);
  // Hidden from sight is gone, with all it holds.
  if (about.facts?.hidden) return;
  if (about.block) flush(reading);
  const under = own(reading, node, about, depth, said, holder);
  if (!under) return;
  const holds = about.role === "StaticText" ? holder : (node.backendDOMNodeId ?? holder);
  for (const child of node.childIds ?? [])
    visit(reading, child, under.depth, seen, under.saying, holds);
  if (about.block) flush(reading);
};

/** The outline of `nodes`, at most `options.maxChars` long. A node laid out
 * wholly outside the viewport is marked offscreen, or left out of a viewport
 * outline and counted. */
export function outlineOf(nodes: readonly AxNode[], options: OutlineOptions): Outline {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const root =
    options.scope === undefined
      ? nodes.find((node) => !node.parentId || !byId.has(node.parentId))
      : nodes.find((node) => node.backendDOMNodeId === options.scope && !node.ignored);
  const reading: Reading = {
    byId,
    options,
    runs: !options.interactive && !options.boxes,
    lines: [],
    length: 0,
    leftOut: { lines: 0, offscreen: 0 },
    run: undefined,
  };
  if (root) visit(reading, root.nodeId, 0, new Set(), "");
  flush(reading);
  return { lines: reading.lines, leftOut: reading.leftOut };
}
