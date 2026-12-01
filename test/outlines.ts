// Outlines written as text, the way an agent would read them, turned into
// Browser's lines: `[ref=7]` is the line's DOM node, `@x,y,w,h` its box.
import type { Line } from "../src/outline.js";
import { type Naming, naming, nodeNamed, noNames, type PageRefs } from "../src/reading.js";

const LINE = /^( *)- (\S+)(?: (.*?))?(?: \[ref=(\d+)\])?(?: @(-?\d+),(-?\d+),(\d+),(\d+))?$/;

export function lines(outline: string): Line[] {
  return outline.split("\n").flatMap((raw) => {
    const found = LINE.exec(raw);
    if (!found) return [];
    const [, indent = "", role = "", rest = "", node, x, y, width, height] = found;
    const level = /\[level=(\d)\]/.exec(rest)?.[1];
    return [
      {
        depth: indent.length / 2,
        role,
        label: rest.replace(/ ?\[level=\d\]/, "").replace(/ ?\[offscreen\]/, ""),
        ...(node ? { node: Number(node) } : {}),
        ...(level ? { level: Number(level) } : {}),
        ...(/\[offscreen\]/.test(rest) ? { offscreen: true as const } : {}),
        ...(width !== undefined
          ? { box: { x: Number(x), y: Number(y), width: Number(width), height: Number(height) } }
          : {}),
      },
    ];
  });
}

/** Pages' refs as Browser keeps them across reads (`naming`, at most `kept`
 * names): `page(p)` writes page p's refs, each name given for good as it is
 * written, and `node` reads back the DOM node a name gives on that page. */
export function refs(kept?: number) {
  let names: Naming = noNames;
  return {
    page: (page: string): PageRefs & { node(short: string): number | undefined } => ({
      short: (node) => {
        const [short, next] = naming(names, page, (each) => each.short(node), kept);
        names = next;
        return short;
      },
      node: (short) => nodeNamed(names, page, short),
    }),
  };
}
