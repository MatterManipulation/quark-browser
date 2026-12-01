import { IconFrame, Icon as MatterIcon, type IconName as MatterIconName } from "@matter/ui";
import { useState } from "react";

const SHARED = {
  back: "arrowLeft",
  forward: "arrowRight",
  reload: "reload",
  stop: "close",
  plus: "add",
  close: "close",
  annotate: "pencil",
  more: "more",
  search: "search",
  globe: "fetch",
  warn: "warning",
  folder: "folder",
  up: "chevronUp",
  down: "chevronDown",
  check: "check",
  play: "run",
  send: "arrowUp",
  trash: "delete",
  eye: "show",
  sidebar: "sidebar",
  minus: "minimize",
  open: "ownWindow",
  history: "history",
} as const satisfies Record<string, MatterIconName>;

const PATHS = {
  download: "M12 15V3M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5",
  tab: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-16a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2zM10 4v4M2 8h20M6 4v4",
  "wifi-off":
    "M12 20h.01M8.5 16.429a5 5 0 0 1 7 0M5 12.859a10 10 0 0 1 5.17-2.69M19 12.859a10 10 0 0 0-2.007-1.523M2 8.82a15 15 0 0 1 4.177-2.643M22 8.82a15 15 0 0 0-11.288-3.764M2 2l20 20",
  lock: "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-7a2 2 0 0 1 2 -2zM7 11V7a5 5 0 0 1 10 0v4",
  hand: "M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15",
  record: "M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0",
  inspect: "M18 16l4-4-4-4M6 8l-4 4 4 4M14.5 4l-5 16",
  mini: "M21 9V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10c0 1.1.9 2 2 2h4M14 13h6a2 2 0 0 1 2 2v3a2 2 0 0 1 -2 2h-6a2 2 0 0 1 -2 -2v-3a2 2 0 0 1 2 -2z",
} as const;

export type IconName = keyof typeof SHARED | keyof typeof PATHS;

export function Icon({
  name,
  size = 16,
}: {
  name: IconName;
  size?: 12 | 13 | 14 | 15 | 16 | 17 | 18 | 20 | 28;
}) {
  const className = `browser-icon browser-icon-${size}`;
  return name in SHARED ? (
    <MatterIcon name={SHARED[name as keyof typeof SHARED]} className={className} />
  ) : (
    <IconFrame className={className}>
      <path d={PATHS[name as keyof typeof PATHS]} />
    </IconFrame>
  );
}

/** An agent's mark on its tab: Matter's dotted ring, the agent at work. */
/** An agent's mark: turning, a step at a time, while `live` (the agent acts). */
export function AgentMark({
  size = 14,
  label,
  live = false,
}: {
  size?: number;
  label: string;
  live?: boolean;
}) {
  const dots = Array.from({ length: 8 }, (_, index) => {
    const angle = (index / 8) * Math.PI * 2;
    return { x: 7 + Math.cos(angle) * 5, y: 7 + Math.sin(angle) * 5 };
  });
  return (
    <svg
      className={live ? "browser-agent-mark live" : "browser-agent-mark"}
      width={size}
      height={size}
      viewBox="0 0 14 14"
      role="img"
      aria-label={label}
    >
      <title>{label}</title>
      {dots.map((dot) => (
        <circle key={`${dot.x}-${dot.y}`} cx={dot.x} cy={dot.y} r={1.15} fill="currentColor" />
      ))}
      <circle cx={7} cy={7} r={1.6} fill="currentColor" />
    </svg>
  );
}

/** A page's own icon, or the globe when it has none or it doesn't load. */
export function Favicon({ src }: { src: string | undefined }) {
  const [broken, setBroken] = useState<string>();
  if (!src || broken === src) return <Icon name="globe" size={14} />;
  return <img className="browser-favicon" src={src} alt="" onError={() => setBroken(src)} />;
}
