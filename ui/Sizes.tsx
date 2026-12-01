// The size a tab's page is laid out at in place of the window's
// (`src/sizes.ts`): one of a few from a menu, or the person's own.
import { ActionMenu, Button, type MenuGroups, TextField, useActionMenu } from "@matter/ui";
import { type RefObject, useState } from "react";
import {
  type PageSize,
  SIDE,
  SIZE_LABELS,
  SIZE_NAMES,
  SIZES,
  sizeName,
  sizeWords,
} from "../src/sizes.js";

/** Both Page size in More and the size chip offer these same choices. */
export function sizeGroups(
  size: PageSize | undefined,
  onPick: (size: PageSize | undefined) => void,
  onCustom: () => void,
): MenuGroups {
  const named = size && sizeName(size);
  return [
    [
      { kind: "choice", label: "Window", checked: !size, onSelect: () => onPick(undefined) },
      ...SIZE_NAMES.map((name) => ({
        kind: "choice" as const,
        label: `${SIZE_LABELS[name]} · ${SIZES[name].width} × ${SIZES[name].height}`,
        checked: named === name,
        onSelect: () => onPick(SIZES[name]),
      })),
      { kind: "choice", label: "Custom…", checked: !!size && !named, onSelect: onCustom },
    ],
  ];
}

export function SizeChip({
  size,
  anchor,
  groups,
}: {
  size: PageSize | undefined;
  anchor: RefObject<HTMLDivElement | null>;
  groups: MenuGroups;
}) {
  const menu = useActionMenu();
  return (
    <div {...menu.target} className="browser-popover-anchor browser-size-anchor" ref={anchor}>
      <button
        {...menu.button}
        type="button"
        className="browser-zoom"
        title={size ? "Page size" : "Its size couldn't be put back: pick one"}
        aria-label={
          size
            ? `Laid out at ${sizeWords(size)}. Change the page's size`
            : "Its size is unsure. Pick one"
        }
      >
        {size ? sizeWords(size) : "Size unsure"}
      </button>
      <ActionMenu menu={menu} label="Page size" groups={groups} />
    </div>
  );
}

/** A side as the person typed it: a whole number of CSS pixels in bounds, or nothing. */
const sideOf = (typed: string) => {
  const side = Number(typed);
  return Number.isInteger(side) && side >= SIDE.min && side <= SIDE.max ? side : undefined;
};

/** The person's own size: a width and a height, laid out as a computer's
 * page is (a phone's or tablet's is one of the named ones). */
export function CustomSize({
  size,
  anchor,
  onPick,
  onClose,
}: {
  size: PageSize | undefined;
  /** The control it was opened from, which gets the keys back as it is put away. */
  anchor: RefObject<HTMLElement | null>;
  onPick(size: PageSize): void;
  onClose(): void;
}) {
  const [width, setWidth] = useState(String(size?.width ?? SIZES.laptop.width));
  const [height, setHeight] = useState(String(size?.height ?? SIZES.laptop.height));
  const w = sideOf(width);
  const h = sideOf(height);
  const away = () => {
    anchor.current?.querySelector("button")?.focus();
    onClose();
  };
  return (
    <form
      className="browser-popover browser-custom-size"
      aria-label="Custom page size"
      onSubmit={(event) => {
        event.preventDefault();
        if (w && h) onPick({ width: w, height: h, mobile: false });
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        away();
      }}
    >
      <div className="browser-custom-size-fields">
        <TextField
          size="sm"
          inputMode="numeric"
          aria-label="Width"
          value={width}
          invalid={w === undefined}
          autoFocus
          onChange={(event) => setWidth(event.target.value)}
        />
        <span aria-hidden="true">×</span>
        <TextField
          size="sm"
          inputMode="numeric"
          aria-label="Height"
          value={height}
          invalid={h === undefined}
          onChange={(event) => setHeight(event.target.value)}
        />
      </div>
      <p className="browser-custom-size-note">
        {w && h ? "Pixels" : `Each side ${SIDE.min} to ${SIDE.max} pixels`}
      </p>
      <div className="browser-custom-size-actions">
        <Button size="sm" variant="ghost" onClick={away}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={!w || !h}>
          Lay out
        </Button>
      </div>
    </form>
  );
}
