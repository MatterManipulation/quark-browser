// Browser's shortcuts, as Chrome has them: one table for the keys its window
// takes and the ones it asks Matter to take from a page that has focus (the
// `shortcuts` directive), with Cmd on macOS and Ctrl elsewhere. The page never
// sees one of these.

export const SHORTCUTS = [
  "address",
  "new-tab",
  "reopen-tab",
  "close-tab",
  "reload",
  "back",
  "forward",
  "find",
  "zoom-in",
  "zoom-out",
  "zoom-reset",
] as const;
export type Shortcut = (typeof SHORTCUTS)[number];

/** Each shortcut's keys, as `KeyboardEvent.key` names them, with the command key held. */
const TABLE: readonly { key: string; shift?: true; shortcut: Shortcut }[] = [
  { key: "l", shortcut: "address" },
  { key: "t", shortcut: "new-tab" },
  { key: "t", shift: true, shortcut: "reopen-tab" },
  { key: "w", shortcut: "close-tab" },
  { key: "r", shortcut: "reload" },
  { key: "[", shortcut: "back" },
  { key: "]", shortcut: "forward" },
  { key: "f", shortcut: "find" },
  { key: "=", shortcut: "zoom-in" },
  { key: "+", shift: true, shortcut: "zoom-in" },
  { key: "-", shortcut: "zoom-out" },
  { key: "0", shortcut: "zoom-reset" },
];

/** Which modifier is the command key on a platform. */
const commandOf = (platform: string) => (platform === "darwin" ? "meta" : "ctrl");

/** The shortcut a key press is, or none: the platform's command key held, the
 * other one and Alt not, and Shift exactly as the table has it. */
export function shortcutOf(
  press: { key: string; meta: boolean; ctrl: boolean; alt: boolean; shift: boolean },
  platform: string,
): Shortcut | undefined {
  const command = commandOf(platform);
  if (!press[command] || press[command === "meta" ? "ctrl" : "meta"] || press.alt) return undefined;
  const key = press.key.toLowerCase();
  return TABLE.find((each) => each.key === key && !!each.shift === press.shift)?.shortcut;
}

/** The keys Browser asks Matter to take from a page, for the `shortcuts` directive. */
export function shortcutKeys(platform: string) {
  const command = commandOf(platform);
  return TABLE.map((each) => ({
    key: each.key,
    [command]: true as const,
    ...(each.shift ? { shift: true as const } : {}),
  })) as { key: string; meta?: true; ctrl?: true; shift?: true }[];
}
