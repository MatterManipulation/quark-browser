// A tab's page where the person isn't at Browser's computer (another
// computer's Matter, a phone): the page shows only in Matter on that
// computer, so its place says so, quietly, as an empty place does, with the
// one thing that works from here: the address in this device's own browser.
// Who works there the agent's bar over it says, from Browser's own word that
// it acts, with Take over and Resume. The head, the tab's row and the address bar already
// say its title and address; Back, Forward, Reload and the address bar act on
// the page there.
import { problemOf } from "@matter/sdk";
import { type QuarkClient, useComputer } from "@matter/sdk/window";
import { Button, ProblemNotice } from "@matter/ui";
import { useState } from "react";
import type { TabView } from "../src/view.js";

/** Whether, away from Browser's computer, `tab` is this card: a page only
 * its computer draws. A new tab's start and a page that failed are the tab's
 * own to show anywhere, with what recovers them there. */
export const cardAway = (tab: TabView) =>
  !(tab.url === "about:blank" || tab.loadFailed || tab.state.state === "failed");

export function TabCard({
  tab,
  client,
  waits = false,
  compact = false,
}: {
  tab: TabView;
  /** What opens the address in this device's browser; none, no button. */
  client?: Pick<QuarkClient, "openExternal"> | undefined;
  /** Its page is on its way, and no window on its computer draws pages yet. */
  waits?: boolean;
  /** Drawn small (a held tab, the mini player): its one line, and its
   * button only where there is room for it. */
  compact?: boolean;
}) {
  // The computer the page shows on, by its name.
  const where = useComputer()?.name ?? "its computer";
  const [problem, setProblem] = useState<ReturnType<typeof problemOf>>();
  const open = () =>
    void client?.openExternal(tab.url).then(
      () => setProblem(undefined),
      (error: unknown) => setProblem(problemOf(error)),
    );
  return (
    <div className="browser-card" data-compact={compact ? "" : undefined}>
      <p>
        {waits
          ? `This page loads once Browser is open in Matter on ${where}.`
          : `This page shows in Matter on ${where}.`}
      </p>
      {client && (
        <Button className="browser-card-open" onClick={open}>
          Open on this device
        </Button>
      )}
      {!compact && (
        <p className="browser-card-note">
          Opens in this device's browser, without that computer's sign‑ins.
        </p>
      )}
      <ProblemNotice problem={problem} />
    </div>
  );
}
