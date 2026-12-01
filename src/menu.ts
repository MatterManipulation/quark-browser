// The person's right-click in a page, as Browser's menu has it, from what
// Matter forwards raw (WebContextMenu): pure, so it is tested on the fields as
// Electron gives them.
import type { WebContextMenu } from "@matter/sdk";
import type { EditAction } from "./model.js";
import type { PageMenu } from "./view.js";

/** Each of Browser's menu edits, by the flag that says the field can do it. */
const EDITS: readonly [EditAction, keyof WebContextMenu["editFlags"]][] = [
  ["undo", "canUndo"],
  ["redo", "canRedo"],
  ["cut", "canCut"],
  ["copy", "canCopy"],
  ["selectAll", "canSelectAll"],
];
const MEDIA = new Set(["image", "video", "audio"]);

/** What Browser's menu offers for a right-click: a link only to http(s), and
 * an image or a video only from http(s) or data. */
export function menuOf(raw: WebContextMenu & { at?: { x: number; y: number } }): PageMenu {
  const link = /^https?:/i.test(raw.linkURL) ? raw.linkURL : "";
  const media = MEDIA.has(raw.mediaType) && /^(https?|data):/i.test(raw.srcURL) ? raw.srcURL : "";
  return {
    ...(raw.at ? { at: raw.at } : {}),
    ...(link ? { link: { url: link, text: raw.linkText } } : {}),
    ...(media ? { media: { kind: raw.mediaType as "image" | "video" | "audio", url: media } } : {}),
    ...(raw.selectionText ? { selection: raw.selectionText } : {}),
    ...(raw.isEditable
      ? {
          editable: {
            ...(raw.misspelledWord ? { misspelled: raw.misspelledWord } : {}),
            suggestions: raw.dictionarySuggestions.slice(0, 5),
            can: EDITS.flatMap(([action, flag]) => (raw.editFlags[flag] ? [action] : [])),
          },
        }
      : {}),
  };
}
