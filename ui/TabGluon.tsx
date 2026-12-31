import { problemOf } from "@matter/sdk";
// Held previews picture the page without taking it from where it shows. Panes
// draw its one live surface, with the way back to Browser only where Matter
// supplies no frame.
import type { GluonProps, QuarkClient } from "@matter/sdk/window";
import { useCall, useHere, useLive, useRead, useSetting } from "@matter/sdk/window";
import { Button, ListState, ProblemNotice, Tooltip } from "@matter/ui";
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { shownAddress, titleOf } from "../src/addresses.js";
import { drawnOf } from "../src/drawn.js";
import type { SearchEngine } from "../src/model.js";
import { browserService, settings } from "../src/service.js";
import type { TabView } from "../src/view.js";
import { AddressBar } from "./AddressBar.js";
import { AgentChip, ViewLines } from "./AgentChip.js";
import { Icon } from "./icons.js";
import { useAwayPlace } from "./LocalView.js";
import { OverPageContext } from "./over.js";
import { PageState, Stage } from "./Stage.js";
import { PageSurface } from "./surface.js";
import { cardAway, TabCard } from "./TabCard.js";
import type { views } from "./views.js";

/** What a held tab's chrome asks for. */
export interface HeldCalls {
  /** Wakes the sleeping tab, as a pane does; a preview leaves it asleep. */
  wake(): void;
  /** How much smaller than its size a sized page is drawn here. */
  fit(fit: number): void;
  history(go: "back" | "forward" | "reload" | "stop"): void;
  go(to: { text: string } | { url: string }): void;
  /** Browser's window, on this tab or the one named. */
  openInBrowser(tab?: string): void;
  control(change: "take" | "resume"): void;
}

export function TabGluon({ id, open, place, framed, client }: GluonProps<typeof views>) {
  const view = useLive(browserService.view);
  const [search] = useSetting(settings.search);
  const wakeCall = useCall(browserService.wake);
  const historyCall = useCall(browserService.history);
  const goCall = useCall(browserService.go);
  const goTypedCall = useCall(browserService.goTyped);
  const controlCall = useCall(browserService.control);
  const fitCall = useCall(browserService.fit, { latest: true });
  const [problem, setProblem] = useState<ReturnType<typeof problemOf>>();
  const tab = view.tabs.find((each) => each.id === id);
  const failed = useCallback((error: unknown) => setProblem(problemOf(error)), []);
  if (!view.ready) return null;
  if (!tab) return <ListState>This tab was closed.</ListState>;
  if (place === "preview") return <TabPreview tab={tab} />;
  const call = (work: Promise<unknown>) => void work.catch(failed);
  return (
    <div className="browser-held">
      <ProblemNotice
        problem={
          problem ??
          historyCall.problem ??
          goCall.problem ??
          goTypedCall.problem ??
          controlCall.problem
        }
      />
      <HeldTab
        tab={tab}
        client={client}
        framed={framed}
        engine={search}
        on={{
          wake: () => call(wakeCall.run({ id })),
          fit: (fit) => call(fitCall.run({ id, fit })),
          history: (go) => call(historyCall.run({ id, go, press: true })),
          go: (to) =>
            call(
              "text" in to
                ? goTypedCall.run({ id, text: to.text, press: true })
                : goCall.run({ id, url: to.url, press: true }),
            ),
          openInBrowser: (other) => open("browse", { tab: other ?? id }),
          control: (change) => call(controlCall.run({ id, change })),
        }}
      />
    </div>
  );
}

/** The size a page no place draws is drawn at, out of sight, for its picture:
 * a laptop's window, so the picture is the page as a person sees it. */
const PREVIEW_PAGE = { width: 1280, height: 800 };

/** A held tab looked at: a still picture of its page's top, at the box's
 * width, under one line of its address (the holder's head names it). Looking
 * moves nothing and wakes nothing: a page no place draws is drawn out of sight
 * while its picture is taken, which never takes it from a place that shows it,
 * and a sleeping page stays asleep. */
function TabPreview({ tab }: { tab: TabView }) {
  const awake = Boolean(tab.handle) && !tab.loadFailed && tab.state.state !== "asleep";
  const loading = tab.state.state === "loading";
  // The out-of-sight place is asked for first, the picture once it has had a
  // frame; the read then stays, so the picture it brings stays shown.
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    if (placed || !awake) return;
    const frame = requestAnimationFrame(() => setPlaced(true));
    return () => cancelAnimationFrame(frame);
  }, [placed, awake]);
  const picture = useRead(
    browserService.picture,
    awake && placed && !loading ? { id: tab.id } : undefined,
  );
  const taking = awake && picture.kind !== "ready" && picture.kind !== "failed";
  const title = titleOf(tab.title, tab.url);
  const { host, rest } = shownAddress(tab.url);
  return (
    <figure className="browser-held browser-held-preview">
      <figcaption>
        <Tooltip label={tab.url}>
          <span className="browser-preview-address">
            <span>{host}</span>
            {rest}
          </span>
        </Tooltip>
      </figcaption>
      <div className="browser-preview-picture" data-ready={picture.kind === "ready" || undefined}>
        {taking && tab.handle && (
          <div className="browser-preview-page" style={PREVIEW_PAGE}>
            <PageSurface tab={tab} title={title} focus={0} outOfSight drawn={drawnOf(tab, 1)} />
          </div>
        )}
        {picture.kind === "ready" ? (
          <PagePicture png={picture.value.png} title={title} />
        ) : (
          <PreviewState
            tab={tab}
            loading={loading}
            failed={
              picture.kind === "failed"
                ? { message: picture.problem.message, again: picture.again }
                : undefined
            }
          />
        )}
      </div>
    </figure>
  );
}

/** The page's picture at the box's width, never larger than the page was
 * drawn: a page a narrow window drew stays its own size, not blown up. */
function PagePicture({ png, title }: { png: string; title: string }) {
  const [drawnWidth, setDrawnWidth] = useState<number>();
  return (
    <img
      src={`data:image/png;base64,${png}`}
      alt={title}
      style={drawnWidth ? { maxWidth: `min(100%, ${drawnWidth}px)` } : undefined}
      // The picture is in the screen's pixels: a page's width is that over the pixel ratio.
      onLoad={(event) =>
        setDrawnWidth(event.currentTarget.naturalWidth / (window.devicePixelRatio || 1))
      }
    />
  );
}

/** What a preview's picture place says while it has no picture. */
function PreviewState({
  tab,
  loading,
  failed,
}: {
  tab: TabView;
  loading: boolean;
  /** Its picture didn't come: what happened, and the one thing to do. */
  failed: { message: string; again: () => void } | undefined;
}) {
  if (failed)
    return (
      <p className="browser-preview-state">
        <span>{failed.message}</span>
        <Button size="xs" variant="ghost" onClick={failed.again}>
          Try again
        </Button>
      </p>
    );
  if (tab.state.state === "asleep" || !tab.handle)
    return <p className="browser-preview-state">Asleep. It wakes when you open it.</p>;
  return (
    <p className="browser-preview-state" role="status">
      {loading ? "Loading the page…" : "Taking a picture…"}
    </p>
  );
}

/** A held tab as it is drawn: its chrome, who works in it, and its page. */
export function HeldTab({
  tab,
  client,
  engine,
  on,
  framed = false,
}: {
  tab: TabView;
  /** What opens its address in this device's own browser, away from its computer. */
  client?: Pick<QuarkClient, "openExternal">;
  engine: SearchEngine;
  on: HeldCalls;
  framed?: boolean;
}) {
  // Held where the person isn't at Browser's computer, its page shows there alone.
  const away = !useHere() && cardAway(tab);
  const [over, setOver] = useState<HTMLElement | null>(null);
  const awayPlace = useAwayPlace(tab);
  const { view } = awayPlace;
  const viewed = view !== undefined;
  const moveBy = (way: "back" | "forward") => {
    awayPlace.follow();
    on.history(way);
  };
  const blank = tab.url === "about:blank";
  const loading = !viewed && tab.state.state === "loading";
  const asleep = !viewed && tab.state.state === "asleep" && !blank;
  const wake = useEffectEvent(() => on.wake());
  useEffect(() => {
    if (asleep) wake();
  }, [asleep]);
  return (
    <OverPageContext.Provider value={over}>
      <div className="browser-toolbar browser-held-toolbar">
        <Tooltip label="Back">
          <Button
            type="button"
            className="browser-held-nav"
            aria-label="Back"
            disabled={!tab.back || view?.agents}
            onClick={() => moveBy("back")}
            icon={<Icon name="back" size={18} />}
          />
        </Tooltip>
        <Tooltip label="Forward">
          <Button
            type="button"
            className="browser-held-nav"
            aria-label="Forward"
            disabled={!tab.forward || view?.agents}
            onClick={() => moveBy("forward")}
            icon={<Icon name="forward" size={18} />}
          />
        </Tooltip>
        <Tooltip label={loading ? "Stop loading" : "Reload"}>
          <Button
            type="button"
            className="browser-held-nav"
            aria-label={loading ? "Stop loading" : "Reload"}
            disabled={blank}
            onClick={() => (viewed ? awayPlace.reload() : on.history(loading ? "stop" : "reload"))}
            icon={<Icon name={loading ? "stop" : "reload"} size={loading ? 15 : 17} />}
          />
        </Tooltip>
        <AddressBar
          url={blank ? "" : viewed ? awayPlace.address : tab.url}
          engine={engine}
          focusRequest={0}
          profile={tab.profile}
          fixed={view?.agents === true}
          onGo={(to) => {
            awayPlace.follow();
            on.go(to);
          }}
          onSwitch={on.openInBrowser}
        />
        <AgentChip
          tab={tab}
          view={view}
          onTakeOver={() => on.control("take")}
          onResume={() => on.control("resume")}
        />
        {!framed && (
          <Tooltip label="Open in Browser">
            <Button
              type="button"
              aria-label="Open in Browser"
              onClick={() => on.openInBrowser()}
              icon={<Icon name="open" size={17} />}
            />
          </Tooltip>
        )}
      </div>
      {view && <ViewLines tab={tab} view={view} />}
      <Stage
        tabs={[tab]}
        front={tab}
        loading={loading}
        onOver={setOver}
        onFit={(_, fit) => on.fit(fit)}
      >
        {awayPlace.page(
          away ? (
            <TabCard tab={tab} client={client} compact />
          ) : (
            <PageState
              tab={tab}
              recent={undefined}
              onReload={() => on.history("reload")}
              onOpen={(url) => on.go({ url })}
            />
          ),
        )}
      </Stage>
    </OverPageContext.Provider>
  );
}
