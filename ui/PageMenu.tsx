// Browser's menu at the person's right-click in a page, as Chrome's: what it
// offers follows what was clicked (a link, an image, chosen text, a field),
// and a click on nothing in particular offers the page's own moves.

import { ActionMenu, type ActionMenuState, type MenuAction } from "@matter/ui";
import { useLayoutEffect, useRef, useState } from "react";
import {
  EDIT_ACTIONS,
  type EditAction,
  type PageEdit,
  SEARCH_ENGINES,
  type SearchEngine,
} from "../src/model.js";
import type { PageMenu } from "../src/view.js";

export interface PageMenuActs {
  open(url: string): void;
  copy(text: string): void;
  search(text: string): void;
  edit(edit: PageEdit): void;
  go(where: "back" | "forward" | "reload"): void;
}

const EDIT_LABELS: Record<EditAction, string> = {
  undo: "Undo",
  redo: "Redo",
  cut: "Cut",
  copy: "Copy",
  selectAll: "Select all",
};
const MEDIA_LABELS = { image: "image", video: "video", audio: "audio" } as const;
const QUOTED = 20;

/** The menu's items for a right-click, in Chrome's order, a line between groups. */
export function pageMenuGroups(
  menu: PageMenu,
  page: { back: boolean; forward: boolean },
  engine: SearchEngine,
  acts: PageMenuActs,
): readonly (readonly MenuAction[])[] {
  const groups: MenuAction[][] = [];
  const { editable, link, media, selection } = menu;
  const replacing = editable?.misspelled;
  if (replacing && editable.suggestions.length)
    groups.push(
      editable.suggestions.map((word) => ({
        label: word,
        onSelect: () => acts.edit({ word, replacing }),
      })),
    );
  if (editable)
    groups.push(
      EDIT_ACTIONS.map((action) => ({
        label: EDIT_LABELS[action],
        onSelect: () => acts.edit(action),
        disabled: !editable.can.includes(action),
      })),
    );
  if (link)
    groups.push([
      { label: "Open link in new tab", onSelect: () => acts.open(link.url) },
      { label: "Copy link address", onSelect: () => acts.copy(link.url) },
    ]);
  if (media) {
    const kind = MEDIA_LABELS[media.kind];
    groups.push([
      { label: `Open ${kind} in new tab`, onSelect: () => acts.open(media.url) },
      { label: `Copy ${kind} address`, onSelect: () => acts.copy(media.url) },
    ]);
  }
  if (selection) {
    const quoted =
      selection.length > QUOTED ? `${selection.slice(0, QUOTED).trimEnd()}…` : selection;
    groups.push([
      ...(editable ? [] : [{ label: "Copy", onSelect: () => acts.edit("copy") }]),
      {
        label: `Search ${SEARCH_ENGINES[engine].title} for “${quoted}”`,
        onSelect: () => acts.search(selection),
      },
    ]);
  }
  if (!groups.length)
    groups.push([
      { label: "Back", onSelect: () => acts.go("back"), disabled: !page.back },
      { label: "Forward", onSelect: () => acts.go("forward"), disabled: !page.forward },
      { label: "Reload", onSelect: () => acts.go("reload") },
    ]);
  return groups;
}

/** Matter forwards the web page's own context request in page coordinates.
 * Only that request opens here; Browser's chrome never takes its right click. */
export function PageActions({
  request,
  groups,
  close,
}: {
  request: PageMenu;
  groups: readonly (readonly MenuAction[])[];
  close(): void;
}) {
  const origin = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [opening, setOpening] = useState<ActionMenuState["opening"]>(null);
  useLayoutEffect(() => {
    const thing = origin.current?.parentElement;
    if (!thing) return;
    const box = thing.getBoundingClientRect();
    setOpening({
      thing,
      from: document.activeElement,
      byKeys: request.at === undefined,
      place: {
        kind: "at",
        x: box.left + (request.at?.x ?? box.width / 2),
        y: box.top + (request.at?.y ?? box.height / 3),
      },
    });
  }, [request]);
  return (
    <>
      <span ref={origin} hidden />
      <ActionMenu menu={{ state: { opening, button, close } }} label="Page" groups={groups} />
    </>
  );
}
