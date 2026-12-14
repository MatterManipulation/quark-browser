// The downloads button and its list: the person's and agents' files, how
// far each got, and the way to each on disk. Browser never opens one.
import type { QuarkClient } from "@matter/sdk/window";
import { useHere } from "@matter/sdk/window";
import { Button, relativeTime, Tooltip, useNow } from "@matter/ui";
import { useEffect, useRef, useState } from "react";
import { siteName, siteOf } from "../src/addresses.js";
import { flagOf } from "../src/files.js";
import type { Download } from "../src/model.js";
import { downloadLine, downloadName } from "./format.js";
import { Icon } from "./icons.js";
import { Hung } from "./over.js";

export function Downloads({
  downloads,
  client,
  onRemove,
  onCancel,
  onSave,
  onFailed,
  kept,
}: {
  downloads: readonly Download[];
  /** A file just kept (a recording the person stopped): the list opens once, on its row. */
  kept?: { readonly id: string; readonly n: number } | undefined;
  client: Pick<QuarkClient, "showInFolder" | "pickSaveFile">;
  onRemove(id: string): void;
  onCancel(id: string): void;
  /** Where the person chose to save a download that waits for it. */
  onSave(id: string, path: string): void;
  /** The chooser couldn't ask where (on another computer, or one that can't open). */
  onFailed(error: unknown): void;
}) {
  // Show in folder and Save… act on Browser's computer's own screen.
  const here = useHere();
  const [open, setOpen] = useState(false);
  const shown = useRef(0);
  useEffect(() => {
    if (!kept || kept.n === shown.current) return;
    shown.current = kept.n;
    setOpen(true);
  }, [kept]);
  // A download the person starts opens the list once, so they see it began
  // and where it goes; an agent's doesn't cover their page.
  const known = useRef<ReadonlySet<string> | undefined>(undefined);
  const mine = downloads
    .filter((each) => each.by.kind === "person")
    .map((each) => each.id)
    .join("\n");
  useEffect(() => {
    const now = new Set(mine ? mine.split("\n") : []);
    const was = known.current;
    known.current = now;
    if (was && [...now].some((id) => !was.has(id))) setOpen(true);
  }, [mine]);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const going = downloads.filter((each) => each.state === "going");
  const progress = going.reduce(
    (sum, each) => ({
      received: sum.received + each.received,
      total: sum.total + (each.total ?? 0),
    }),
    { received: 0, total: 0 },
  );
  const ratio = progress.total ? Math.min(1, progress.received / progress.total) : undefined;

  useEffect(() => {
    if (!open) return;
    const within = (node: EventTarget | null) =>
      node instanceof Node && !!(panel.current?.contains(node) || anchor.current?.contains(node));
    const away = (event: PointerEvent) => {
      if (!within(event.target)) setOpen(false);
    };
    // A press in a page takes the focus without a pointer event Matter's page hears.
    const left = (event: FocusEvent) => {
      if (within(event.target) && !within(event.relatedTarget)) setOpen(false);
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("focusout", left, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("focusout", left, true);
    };
  }, [open]);

  if (downloads.length === 0) return null;
  return (
    <div className="browser-popover-anchor" ref={anchor}>
      <Tooltip label="Downloads">
        <Button
          ref={button}
          type="button"
          className={`browser-tool-active browser-downloads-button${going.length ? " going" : ""}`}
          aria-label={going.length ? `Downloads, ${going.length} in progress` : "Downloads"}
          variant="ghost"
          active={open}
          aria-expanded={open}
          onClick={() => setOpen((was) => !was)}
          icon={
            <span>
              <Icon name="download" />
              {going.length > 0 && (
                <svg className="browser-downloads-ring" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="10.5" pathLength={1} className="track" />
                  <circle
                    cx="12"
                    cy="12"
                    r="10.5"
                    pathLength={1}
                    className="done"
                    strokeDasharray={`${ratio ?? 0.25} 1`}
                  />
                </svg>
              )}
            </span>
          }
        />
      </Tooltip>
      {open && (
        <Hung anchor={anchor} span="end">
          <DownloadsPopover
            panel={panel}
            downloads={downloads}
            kept={kept}
            here={here}
            client={client}
            onClose={() => {
              setOpen(false);
              button.current?.focus();
            }}
            onRemove={onRemove}
            onCancel={onCancel}
            onSave={onSave}
            onFailed={onFailed}
          />
        </Hung>
      )}
    </div>
  );
}

/** Mounted only while the popover is open so `useNow()` doesn't tick while closed. */
function DownloadsPopover({
  panel,
  downloads,
  kept,
  here,
  client,
  onClose,
  onRemove,
  onCancel,
  onSave,
  onFailed,
}: {
  panel: React.RefObject<HTMLDivElement | null>;
  downloads: readonly Download[];
  kept?: { readonly id: string; readonly n: number } | undefined;
  here: boolean;
  client: Pick<QuarkClient, "showInFolder" | "pickSaveFile">;
  onClose(): void;
  onRemove(id: string): void;
  onCancel(id: string): void;
  onSave(id: string, path: string): void;
  onFailed(error: unknown): void;
}) {
  const now = useNow();
  return (
    <div
      ref={panel}
      className="browser-popover browser-downloads"
      role="dialog"
      aria-label="Downloads"
      // A press on a part of it that takes no focus of its own keeps the focus in it.
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <ul>
        {downloads.map((each) => {
          const site = siteOf(each.url);
          return (
            <li
              key={each.id}
              className={`browser-download ${each.state}`}
              aria-current={each.id === kept?.id ? true : undefined}
            >
              <Icon name={each.risky ? "warn" : "download"} size={16} />
              <div className="browser-download-text">
                <span className="browser-download-name" title={downloadName(each)}>
                  {downloadName(each)}
                </span>
                <span className="browser-download-line">
                  {downloadLine(each)}
                  {site ? ` · ${siteName(site)}` : ""}
                  {each.state !== "going" ? ` · ${relativeTime(each.at, now)}` : ""}
                </span>
                {(each.by.kind === "agent" || each.risky) && (
                  <span className="browser-download-tags">
                    {each.by.kind === "agent" && (
                      <span className="browser-tag">{each.by.agent.name}'s</span>
                    )}
                    {each.risky && (
                      <span className="browser-tag warn">
                        {flagOf(each.name) === "archive" ? "Archive" : "Program"}
                      </span>
                    )}
                  </span>
                )}
                {each.state === "going" && each.total ? (
                  <progress
                    className="browser-download-progress"
                    max={each.total}
                    value={each.received}
                    aria-label={`${each.name} progress`}
                  />
                ) : null}
              </div>
              {here && each.path && each.state === "done" && (
                <Tooltip label="Show in folder">
                  <Button
                    type="button"
                    aria-label={`Show ${each.name} in its folder`}
                    onClick={() => void client.showInFolder(each.path as string).catch(onFailed)}
                    icon={<Icon name="folder" size={15} />}
                  />
                </Tooltip>
              )}
              {each.state === "choose" &&
                (here ? (
                  <button
                    type="button"
                    className="browser-text-button"
                    onClick={() =>
                      void client
                        .pickSaveFile({
                          title: `Save ${each.name}`,
                          suggestedName: each.name,
                        })
                        .then((path) => path && onSave(each.id, path), onFailed)
                    }
                  >
                    Save…
                  </button>
                ) : (
                  <span className="browser-download-elsewhere">
                    Choose where it goes in Matter on its computer.
                  </span>
                ))}
              {(each.state === "going" || each.state === "choose") && (
                <Tooltip label="Stop">
                  <Button
                    type="button"
                    aria-label={`Stop downloading ${each.name}`}
                    onClick={() => onCancel(each.id)}
                    icon={<Icon name="stop" size={12} />}
                  />
                </Tooltip>
              )}
              {each.state !== "going" && each.state !== "held" && each.state !== "choose" && (
                <Tooltip label="Remove from list">
                  <Button
                    type="button"
                    aria-label={`Take ${each.name} off the list`}
                    onClick={() => onRemove(each.id)}
                    icon={<Icon name="close" size={12} />}
                  />
                </Tooltip>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
