// Browser's More: a new tab, the page's own tools where the person can see
// the page, and settings. Away from Browser's computer (another computer's
// Matter, a phone) the page shows only there, so its tools aren't offered.
import type { MenuGroups } from "@matter/ui";
import { type Profile, ZOOM_STEPS } from "../src/model.js";
import type { TabView } from "../src/view.js";
import { zoomStep } from "./format.js";
import { pageToolRows, type Tools } from "./PageTools.js";

export function moreGroups({
  here,
  narrow,
  tools,
  named,
  front,
  sizes,
  act,
}: {
  /** Whether the person is at Browser's computer, where its pages show. */
  here: boolean;
  /** The toolbar's page tools are rows here. */
  narrow: boolean;
  tools: Tools;
  /** The profiles beside Default. */
  named: readonly Profile[];
  front: TabView | undefined;
  /** Page size's choices. */
  sizes: MenuGroups;
  act: {
    openTab(profile?: string): void;
    find(): void;
    zoom(factor: number): void;
    pictureInPicture(): void;
    mini(): void;
    savePicture(): void;
    settings(): void;
  };
}): MenuGroups {
  const page = !front?.handle;
  const newTab: MenuGroups[number] = [
    { label: "New tab", onSelect: () => act.openTab() },
    ...(named.length
      ? [
          {
            kind: "submenu" as const,
            label: "New tab in profile",
            groups: [
              named.map((profile) => ({
                label: profile.name,
                onSelect: () => act.openTab(profile.id),
              })),
            ],
          },
        ]
      : []),
  ];
  const settings: MenuGroups[number] = [{ label: "Browser settings", onSelect: act.settings }];
  if (!here) return [newTab, settings];
  return [
    newTab,
    narrow ? pageToolRows(tools) : [],
    [{ label: "Find in page", onSelect: act.find, disabled: page }],
    [
      {
        kind: "submenu",
        label: "Zoom",
        groups: [
          [
            {
              label: "Zoom in",
              onSelect: () => front && act.zoom(zoomStep(ZOOM_STEPS, front.zoom, 1)),
              disabled: !front || front.zoom >= (ZOOM_STEPS.at(-1) ?? 3),
            },
            {
              label: "Zoom out",
              onSelect: () => front && act.zoom(zoomStep(ZOOM_STEPS, front.zoom, -1)),
              disabled: !front || front.zoom <= ZOOM_STEPS[0],
            },
            ...(front && front.zoom !== 1
              ? [{ label: "Actual size", onSelect: () => act.zoom(1) }]
              : []),
          ],
        ],
      },
      { kind: "submenu", label: "Page size", groups: sizes, disabled: page },
    ],
    [
      { label: "Picture in picture", onSelect: act.pictureInPicture, disabled: page },
      { label: "Mini player", onSelect: act.mini, disabled: page },
      { label: "Save a picture of the page…", onSelect: act.savePicture, disabled: page },
    ],
    settings,
  ];
}
