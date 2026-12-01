// The tab's Record control: Record while nothing records its page; while
// something does, how long it has gone and Stop, beside the Recording badge
// Matter draws in the page's own frame. At its limit the recording waits,
// whole, for Save; one Matter ended by itself kept nothing, which the note says.
import { Button, Tooltip } from "@matter/ui";
import { useEffect, useState } from "react";
import type { TabView } from "../src/view.js";
import { Icon } from "./icons.js";

/** `ms` as a clock reads it: "0:07", "1:00". */
export const elapsed = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1_000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** Now, each second, while `on`. */
function useSecond(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const each = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(each);
  }, [on]);
  return now;
}

export function RecordControl({
  tab,
  busy,
  onRecord,
  onStop,
}: {
  tab: TabView | undefined;
  busy: boolean;
  onRecord(): void;
  onStop(): void;
}) {
  const recording = tab?.recording;
  const limit = !!recording && "limit" in recording;
  const now = useSecond(!!recording && !limit);
  if (!recording)
    return (
      <Tooltip label="Record the page as a video, with no sound">
        <Button
          type="button"
          aria-label="Record the page"
          title="Record the page as a video, with no sound"
          disabled={!tab?.handle || busy}
          onClick={onRecord}
          icon={<Icon name="record" size={17} />}
        />
      </Tooltip>
    );
  return (
    <fieldset className="browser-recording" aria-label="Recording">
      <span className="browser-recording-dot" aria-hidden="true" />
      <span className="browser-recording-time">
        {"limit" in recording ? "Limit reached" : elapsed(now - recording.startedAt)}
      </span>
      <button type="button" className="browser-recording-stop" disabled={busy} onClick={onStop}>
        {limit ? "Save" : "Stop"}
      </button>
    </fieldset>
  );
}

/** A tab's mark in the lists of tabs while its page records. */
export function RecordingMark() {
  return <span className="browser-recording-dot" role="img" aria-label="Recording" />;
}

/** What became of a recording Matter ended by itself. */
export function recordingEndedWords(reason: NonNullable<TabView["recordingEnded"]>) {
  if (reason === "quit") return "The recording ended when Matter quit, and nothing was kept.";
  return reason === "page-ended"
    ? "The recording ended as the page went to another one. Nothing was kept."
    : "The recording failed. Nothing was kept.";
}
