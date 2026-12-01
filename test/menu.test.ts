// Browser's menu for a right-click, from what Matter forwards raw.
import { expect, test } from "vitest";
import { menuOf } from "../src/menu.js";

const raw = {
  linkURL: "",
  linkText: "",
  mediaType: "none",
  srcURL: "",
  selectionText: "",
  isEditable: false,
  misspelledWord: "",
  dictionarySuggestions: [],
  editFlags: {
    canCut: false,
    canCopy: false,
    canPaste: false,
    canSelectAll: false,
    canUndo: false,
    canRedo: false,
  },
};

test("a link only to http(s), media only from http(s) or data, and empty fields say nothing", () => {
  expect(menuOf({ ...raw, linkURL: "https://a.test/b", linkText: "B" })).toEqual({
    link: { url: "https://a.test/b", text: "B" },
  });
  expect(menuOf({ ...raw, linkURL: "javascript:alert(1)", linkText: "x" })).toEqual({});
  expect(menuOf({ ...raw, mediaType: "image", srcURL: "data:image/png;base64,AA" })).toEqual({
    media: { kind: "image", url: "data:image/png;base64,AA" },
  });
  expect(menuOf({ ...raw, mediaType: "image", srcURL: "file:///etc/passwd" })).toEqual({});
  expect(menuOf({ ...raw, mediaType: "canvas", srcURL: "https://a.test/c" })).toEqual({});
  expect(menuOf(raw)).toEqual({});
});

test("a field's flags are Browser's edits, no Paste among them", () => {
  const field = {
    ...raw,
    at: { x: 4, y: 5 },
    isEditable: true,
    selectionText: "helo",
    misspelledWord: "helo",
    dictionarySuggestions: ["hello", "help"],
    editFlags: { ...raw.editFlags, canCopy: true, canPaste: true, canUndo: true },
  };
  expect(menuOf(field)).toEqual({
    at: { x: 4, y: 5 },
    selection: "helo",
    editable: { misspelled: "helo", suggestions: ["hello", "help"], can: ["undo", "copy"] },
  });
});
