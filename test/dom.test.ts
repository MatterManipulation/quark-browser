// What a DOM snapshot says of a page's nodes (`src/devtools/dom.ts`).
import { expect, test } from "vitest";
import { layoutOf } from "../src/devtools/dom.js";

test("a checkbox, radio or file field at opacity 0 is there, as the page draws its own over it; any other element, or one inside something at opacity 0, is hidden", () => {
  const strings = ["1", "0", "type", "checkbox", "radio", "file", "text"];
  // [its parent, its opacity, its type attribute], by index into `strings`.
  const nodes: [number, number, number?][] = [
    [-1, 0],
    [0, 1, 3],
    [0, 1, 4],
    [0, 1, 5],
    [0, 1, 6],
    [0, 1],
    [5, 0, 3],
    // What a file field holds: hidden with it.
    [3, 0],
  ];
  const { facts } = layoutOf({
    documents: [
      {
        nodes: {
          backendNodeId: nodes.map((_, index) => index),
          parentIndex: nodes.map(([parent]) => parent),
          attributes: nodes.map(([, , type]) => (type === undefined ? [] : [2, type])),
        },
        layout: {
          nodeIndex: nodes.map((_, index) => index),
          bounds: nodes.map(() => [0, 0, 20, 20]),
          styles: nodes.map(([, opacity]) => [opacity]),
        },
      },
    ],
    strings,
  });
  const hidden = nodes.map((_, index) => facts.get(index)?.hidden === true);
  expect(hidden).toEqual([false, false, false, false, true, true, true, true]);
});
