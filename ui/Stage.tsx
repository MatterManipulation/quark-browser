// The page area: a place for the page of the tab in front, and one out of
// sight for each tab an agent works in behind it, so its page goes on drawing
// and can be pictured without changing what the person sees. Matter keeps the
// pages and says which place shows each; a tab neither in front nor worked in
// has no place here, and its page rests. Over the page in front goes what
// Browser draws there: annotate's layer, find, a question waiting, and the
// page's own dialogs.
import { useHere } from "@matter/sdk/window";
import { Button, ProblemNotice, Tooltip } from "@matter/ui";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { siteName, siteOf, titleOf } from "../src/addresses.js";
import { drawnOf } from "../src/drawn.js";
import { fitOf, type PageSize } from "../src/sizes.js";
import type { TabView } from "../src/view.js";
import { asksFor, errorPage, foundLine } from "./format.js";
import { Icon } from "./icons.js";
import { DrawnContext } from "./over.js";
import { PageSurface } from "./surface.js";

/**
 * Where a tab's page has a place in a window: in front; out of sight, drawn
 * but unseen and out of the person's reach, while an agent drives it or works
 * in it, a phone's page shows it, or it records, behind the tab in front; or nowhere. A page that didn't load has
 * none: Browser's error page stands in its place.
 */
export function pagePlace(
  tab: TabView,
  front: TabView | undefined,
): "front" | "out-of-sight" | undefined {
  if (!tab.handle || tab.loadFailed) return undefined;
  if (tab.id === front?.id) return "front";
  // A recording goes on drawing behind the tab in front, or its video freezes.
  return tab.driver.kind === "agent" || tab.worked || tab.watched || tab.recording
    ? "out-of-sight"
    : undefined;
}

/** The room left around a page laid out at a size of its own. */
const SIZED_GAP = 16;

/** Where a page laid out at `size` is drawn in a stage of `room`: as large as
 * fits, never larger than its size, at the top in the middle; nowhere in a
 * stage with no room for it, which is no measurement of the place. */
export function sizedBox(size: PageSize, room: { width: number; height: number }) {
  const fit = fitOf(size, {
    width: room.width - 2 * SIZED_GAP,
    height: room.height - 2 * SIZED_GAP,
  });
  if (fit === undefined) return undefined;
  const width = Math.floor(size.width * fit);
  const height = Math.floor(size.height * fit);
  return {
    fit,
    style: {
      inset: "auto",
      left: Math.round((room.width - width) / 2),
      top: SIZED_GAP,
      width,
      height,
    },
  };
}

export function Stage({
  tabs,
  front,
  loading = front?.state.state === "loading",
  focusPage,
  onOver,
  onHere,
  onFit,
  children,
}: {
  tabs: readonly TabView[];
  front: TabView | undefined;
  /** Whether the page drawn in front is loading: its tab's is, unless said. */
  loading?: boolean;
  /** The tab whose page takes the person's keys, asked anew with each `n`. */
  focusPage?: { tab: string; n: number } | undefined;
  /** The layer over the page, for what hangs from the toolbar over it (`over.tsx`). */
  onOver?: (layer: HTMLElement | null) => void;
  /** Whether the page of the tab in front shows in this window now. */
  onHere?: (here: boolean) => void;
  /** How much smaller than its size the page in front, showing here, is drawn to fit. */
  onFit?: (tab: string, fit: number) => void;
  /** What Browser draws over the page in front, or in its place when it has none. */
  children: React.ReactNode;
}) {
  // What hangs from the toolbar is drawn over the page where the page shows
  // here, and in the stage itself where it doesn't (no page, or Matter shows
  // it elsewhere): a layer in each, the page's own preferred.
  const [inPage, setInPage] = useState<HTMLElement | null>(null);
  const [inStage, setInStage] = useState<HTMLElement | null>(null);
  const layer = inPage ?? inStage;
  const tellOver = useEffectEvent((to: HTMLElement | null) => {
    onOver?.(to);
  });
  useEffect(() => tellOver(layer), [layer]);
  // Which of this window's places show their page now, as Matter says.
  const [here, setHere] = useState<ReadonlySet<string>>(new Set());
  const mark = useCallback(
    (handle: string, shown: boolean) =>
      setHere((was) => {
        if (was.has(handle) === shown) return was;
        const next = new Set(was);
        if (shown) next.add(handle);
        else next.delete(handle);
        return next;
      }),
    [],
  );
  // Away from Browser's computer no page shows here: the stage draws what it is given.
  const away = !useHere();
  const placed = !away && !!front && pagePlace(front, front) === "front";
  const frontHere = placed && here.has(front.handle as string);
  const tellHere = useEffectEvent((shown: boolean) => {
    onHere?.(shown);
  });
  useEffect(() => tellHere(frontHere), [frontHere]);
  // The stage's room, for a page laid out at a size of its own.
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ width: number; height: number }>();
  useLayoutEffect(() => {
    const at = stage.current;
    if (!at) return;
    const measure = () => setRoom({ width: at.clientWidth, height: at.clientHeight });
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(at);
    return () => resized.disconnect();
  }, []);
  // The page in front, showing here, is laid out at its fit here: Browser hears each new one.
  const frontFit = front?.size && room && frontHere ? sizedBox(front.size, room)?.fit : undefined;
  const told = useRef<string>(undefined);
  const tellFit = useEffectEvent((tab: string, fit: number) => onFit?.(tab, fit));
  const frontId = front?.id;
  const frontHandle = front?.handle;
  useEffect(() => {
    if (!frontId || frontFit === undefined) return;
    const key = `${frontHandle} ${frontFit}`;
    if (told.current === key) return;
    told.current = key;
    tellFit(frontId, frontFit);
  }, [frontId, frontHandle, frontFit]);
  const over = (
    <>
      {loading && (
        <div className="browser-loading" role="progressbar" aria-label="Loading the page" />
      )}
      {children}
    </>
  );
  return (
    <div className="browser-stage" ref={stage} data-sized={front?.size ? "" : undefined}>
      {tabs.map((tab) => {
        const place = pagePlace(tab, front);
        if (!place || away) return null;
        const sized = tab.size && room ? sizedBox(tab.size, room) : undefined;
        const drawn = drawnOf(tab, sized?.fit ?? 1);
        return (
          // A page made anew (after its tab slept, or its guest ended) is a new place.
          <div key={tab.handle} className="browser-page" style={sized?.style}>
            <PageSurface
              tab={tab}
              title={titleOf(tab.title, tab.url)}
              focus={focusPage?.tab === tab.id ? focusPage.n : 0}
              outOfSight={place === "out-of-sight"}
              drawn={drawn}
              onHere={mark}
            >
              {place === "front" ? (
                <DrawnContext.Provider value={drawn}>
                  {over}
                  <div className="browser-over" ref={setInPage} />
                </DrawnContext.Provider>
              ) : null}
            </PageSurface>
          </div>
        );
      })}
      {!placed && over}
      <div className="browser-over" ref={setInStage} />
    </div>
  );
}

/** What a tab with no page shows: a new tab's start, a failure, or a page
 * coming. */
export function PageState({
  tab,
  recent,
  onReload,
  onOpen,
}: {
  tab: TabView;
  recent: readonly { url: string; title: string }[] | undefined;
  /** `press`: the person's own press, which may take the tab from an agent. */
  onReload(press: boolean): void;
  onOpen(url: string, press: boolean): void;
}) {
  if (tab.url === "about:blank")
    return (
      <div className="browser-start">
        <div className="browser-start-inner">
          {recent && recent.length > 0 && (
            <nav aria-label="Recent pages" className="browser-start-recent">
              <h2>Recent</h2>
              <ul>
                {recent.map((page) => {
                  const site = siteOf(page.url);
                  return (
                    <li key={page.url}>
                      <button type="button" onClick={() => onOpen(page.url, true)} title={page.url}>
                        <Icon name="globe" size={14} />
                        <span className="browser-start-title">{titleOf(page.title, page.url)}</span>
                        <span className="browser-start-site">{site ? siteName(site) : ""}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          )}
        </div>
      </div>
    );
  if (tab.loadFailed) {
    const failed = tab.loadFailed;
    return <ErrorPage page={errorPage(failed)} onTryAgain={(press) => onOpen(failed.url, press)} />;
  }
  if (tab.state.state === "failed")
    return tab.state.problem.code === "PAGE_GONE" ? (
      <ErrorPage page={errorPage({ crashed: true })} covers onTryAgain={onReload} />
    ) : (
      <div className="browser-failed">
        <ProblemNotice problem={tab.state.problem} />
        <button type="button" className="browser-text-button" onClick={() => onReload(true)}>
          Reload
        </button>
      </div>
    );
  return null;
}

/** A page Browser shows in place of one that didn't load or crashed: what
 * happened, Chromium's code to search for, and Try again. An offline one
 * tries again by itself once the network is back, as Chrome's does. */
function ErrorPage({
  page,
  covers,
  onTryAgain,
}: {
  page: ReturnType<typeof errorPage>;
  /** Drawn over a page that is still there, a crashed one's grey: it hides it. */
  covers?: boolean;
  /** `press`: the person's own press, not the page trying again by itself. */
  onTryAgain(press: boolean): void;
}) {
  const again = useEffectEvent(() => onTryAgain(false));
  useEffect(() => {
    if (!page.offline) return;
    const back = () => again();
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, [page.offline]);
  return (
    <div className={`browser-error${covers ? " covers" : ""}`} role="alert">
      <div className="browser-error-inner">
        <Icon name={page.offline ? "wifi-off" : "globe"} size={28} />
        <h2>{page.title}</h2>
        {page.detail && <p>{page.detail}</p>}
        <button type="button" className="browser-error-again" onClick={() => onTryAgain(true)}>
          Try again
        </button>
      </div>
    </div>
  );
}

/** A page's passkey request: what Browser can use, and the site's other ways. */
export function PasskeyWaiting({ tab, onElsewhere }: { tab: TabView; onElsewhere(): void }) {
  if (!tab.passkey) return null;
  return (
    <div className="browser-passkey" role="status">
      <Icon name="lock" size={15} />
      <p>
        This site asks for a passkey. Browser can use a security key plugged into this computer, but
        not passkeys saved in iCloud Keychain or on your phone yet.
      </p>
      <button type="button" className="browser-passkey-other" onClick={onElsewhere}>
        Use another way
      </button>
    </div>
  );
}

/** A page's question that waits for the person to take over from an agent. */
export function PermissionWaiting({ tab }: { tab: TabView }) {
  const waiting = tab.permission;
  if (!waiting) return null;
  return (
    <p className="browser-permission-waiting" role="status">
      {asksFor(waiting)}. Take over to answer.
    </p>
  );
}

/** Find in page, at the stage's top right. */
export function FindBar({
  tab,
  onFind,
  onClose,
}: {
  tab: TabView;
  onFind(text: string, forward: boolean, next: boolean): void;
  onClose(): void;
}) {
  const [text, setText] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  return (
    <search className="browser-find" aria-label="Find in page">
      <input
        ref={field}
        aria-label="Find in page"
        placeholder="Find in page"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          if (event.target.value) onFind(event.target.value, true, false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && text) {
            event.preventDefault();
            onFind(text, !event.shiftKey, true);
          } else if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
      />
      <span className="browser-find-count" aria-live="polite">
        {text ? foundLine(tab.found) : ""}
      </span>
      <Tooltip label="Previous match">
        <Button
          type="button"
          aria-label="Previous match"
          title="Previous match"
          disabled={!text}
          onClick={() => onFind(text, false, true)}
          icon={<Icon name="up" size={14} />}
        />
      </Tooltip>
      <Tooltip label="Next match">
        <Button
          type="button"
          aria-label="Next match"
          title="Next match"
          disabled={!text}
          onClick={() => onFind(text, true, true)}
          icon={<Icon name="down" size={14} />}
        />
      </Tooltip>
      <Tooltip label="Close find">
        <Button
          type="button"
          aria-label="Close find"
          onClick={onClose}
          icon={<Icon name="close" size={12} />}
        />
      </Tooltip>
    </search>
  );
}

/** A page's alert or confirm, drawn by Browser over its page and named by
 * its site, so a page can't pass it off as Matter's. */
export function PageDialog({
  tab,
  onAnswer,
}: {
  tab: TabView;
  onAnswer(accept: boolean, text?: string): void;
}) {
  // On a tab an agent drives, the dialog is the agent's to answer: the
  // person's card waits until they take the tab over.
  const dialog = tab.driver.kind === "agent" ? undefined : tab.dialog;
  const [text, setText] = useState(dialog?.defaultText ?? "");
  const first = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setText(dialog?.defaultText ?? "");
    if (dialog?.kind === "prompt") field.current?.focus();
    else first.current?.focus();
  }, [dialog]);
  if (!dialog) return null;
  const site = siteOf(tab.url);
  const leave = dialog.kind === "beforeunload";
  return (
    <div className="browser-dialog-scrim">
      <form
        className="browser-dialog"
        role="alertdialog"
        aria-label={`${site ? siteName(site) : "This page"} says`}
        onSubmit={(event) => {
          event.preventDefault();
          onAnswer(true, dialog.kind === "prompt" ? text : undefined);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onAnswer(false);
          }
        }}
      >
        <div className="browser-dialog-site">{site ? siteName(site) : "This page"} says</div>
        <p className="browser-dialog-message">
          {leave ? "Leave this page? Changes you made may not be saved." : dialog.message}
        </p>
        {dialog.kind === "prompt" && (
          <input
            ref={field}
            aria-label="Your answer"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        )}
        <div className="browser-dialog-actions">
          {dialog.kind !== "alert" && (
            <button type="button" className="browser-text-button" onClick={() => onAnswer(false)}>
              {leave ? "Stay" : "Cancel"}
            </button>
          )}
          <button ref={first} type="submit" className="browser-text-button primary">
            {leave ? "Leave" : "OK"}
          </button>
        </div>
      </form>
    </div>
  );
}
