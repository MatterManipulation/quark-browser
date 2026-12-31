// A profile's history: the pages visited, newest first, by day, searched as
// the person types; one opens in a new tab, and any can be forgotten.
import { problemOf } from "@matter/sdk";
import type { PlaceProps } from "@matter/sdk/window";
import { useCall, useLive, useNavigate, useRead, useWindowName } from "@matter/sdk/window";
import {
  Button,
  ListState,
  MenuField,
  ProblemNotice,
  SearchField,
  Tooltip,
  useInHand,
  useSidebar,
  WindowDock,
} from "@matter/ui";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { shownAddress, titleOf } from "../src/addresses.js";
import type { Visited } from "../src/history.js";
import { browserService } from "../src/service.js";
import { Icon } from "./icons.js";
import type { views } from "./views.js";
import { usePresent } from "./windows.js";

/** What failed, as the window says it. */
type Problem = ReturnType<typeof problemOf>;

/** A day's heading, as people say it. */
export function dayOf(at: number, now: number): string {
  const day = new Date(at);
  const today = new Date(now);
  const start = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((start(today) - start(day)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return day.toLocaleDateString(undefined, {
    weekday: days < 7 ? "long" : undefined,
    day: "numeric",
    month: "long",
    year: day.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
}

/** Pages as read for one profile and one search. */
interface Listing {
  profile: string;
  query: string;
  pages: Visited[];
  more: boolean;
}

export function HistoryPlace({ params }: PlaceProps<typeof views, "history">) {
  const navigate = useNavigate<typeof views>();
  const { picked } = useSidebar();
  const profiles = useLive(browserService.view, (view) => view.profiles) ?? [];
  const forgetPageCall = useCall(browserService.forgetPage);
  const openCall = useCall(browserService.open);
  const pagesCall = useCall(browserService.pages);
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState<Problem | undefined>();
  useWindowName("History");
  const presentProblem = usePresent(
    useLive(browserService.view, (view) => view.started),
    false,
  );
  const profile =
    profiles.find((each) => each.id === params.profile) ?? profiles.find((each) => each.default);

  // The newest pages, read again for another profile or other words.
  const profileId = profile?.id;
  const newest = useRead(
    browserService.pages,
    profileId ? { profile: profileId, query } : undefined,
  );
  const result =
    newest.kind === "ready" ? newest.value : "last" in newest ? newest.last : undefined;
  const read = useMemo(
    (): Listing | undefined =>
      result && profileId
        ? { profile: profileId, query, pages: [...result.pages], more: result.more }
        : undefined,
    [result, profileId, query],
  );
  const stale = newest.kind !== "ready";
  // What the person did to the pages read since: older ones shown, some removed.
  const [changed, setChanged] = useState<{ of: Listing; to: Listing }>();
  const listing = changed && changed.of === read ? changed.to : read;
  // The read shown now, which what finishes later checks it was for.
  const shownRead = useRef(read);
  useLayoutEffect(() => {
    shownRead.current = read;
  });
  /** Changes what `base` read, unless another read is shown by now. */
  const change = (base: Listing, to: (was: Listing) => Listing) => {
    if (shownRead.current !== base) return false;
    setChanged((was) => ({ of: base, to: to(was?.of === base ? was.to : base) }));
    return true;
  };
  // Show older asks once at a time, its button off meanwhile.
  const [asking, setAsking] = useState(false);
  const showOlder = async (base: Listing, from: Listing) => {
    setAsking(true);
    try {
      const older = await pagesCall.run({
        profile: from.profile,
        query: from.query,
        before: from.pages.at(-1)?.last,
      });
      if (!older.ok) return;
      const found = older.value;
      if (
        change(base, (was) => ({ ...was, pages: [...was.pages, ...found.pages], more: found.more }))
      )
        setProblem(undefined);
    } catch (error) {
      if (shownRead.current === base) setProblem(problemOf(error));
    } finally {
      setAsking(false);
    }
  };

  const now = Date.now();
  const days: { day: string; pages: Visited[] }[] = [];
  for (const page of listing?.pages ?? []) {
    const day = dayOf(page.last, now);
    const last = days.at(-1);
    if (last?.day === day) last.pages.push(page);
    else days.push({ day, pages: [page] });
  }

  // In the hand the search is the bar's.
  const phone = useInHand();
  const search = (
    <SearchField
      className="browser-history-search"
      label="Search history"
      value={query}
      onValue={setQuery}
    />
  );

  return (
    <div className="browser-history" data-phone={phone ? "" : undefined}>
      {phone && <WindowDock label="History">{search}</WindowDock>}
      <div className="browser-history-head">
        {!phone && search}
        {profiles.length > 1 && (
          <MenuField
            className="browser-history-profile"
            size="sm"
            label="Profile"
            value={profile?.id ?? ""}
            options={profiles.map((each) => ({ value: each.id, label: each.name }))}
            onChange={(profile) => navigate("history", { profile })}
          />
        )}
      </div>
      {newest.kind === "failed" && (
        <div className="browser-history-failed">
          <ProblemNotice problem={newest.problem} />
          <Button size="sm" onClick={newest.again}>
            Try again
          </Button>
        </div>
      )}
      <ProblemNotice
        problem={[forgetPageCall.problem, openCall.problem, pagesCall.problem, presentProblem].find(
          (failure) => failure,
        )}
      />
      {problem && <ProblemNotice problem={problem} />}
      {listing === undefined ? (
        newest.kind !== "failed" && <ListState tone="loading">Reading history…</ListState>
      ) : listing.pages.length === 0 ? (
        <ListState tone="muted">
          {query ? "No page you visited matches." : "Pages you visit show here."}
        </ListState>
      ) : (
        <div className="browser-history-list" aria-busy={stale}>
          {days.map((group) => (
            <section key={group.day} aria-label={group.day}>
              <h2>{group.day}</h2>
              <ul>
                {group.pages.map((page) => {
                  const shown = shownAddress(page.url);
                  return (
                    <li key={page.url}>
                      <button
                        type="button"
                        className="browser-history-page"
                        title={page.url}
                        disabled={stale}
                        onClick={async () => {
                          try {
                            const opened = await openCall.run({
                              url: page.url,
                              profile: listing.profile,
                            });
                            if (!opened.ok) return;
                            navigate("browse", { tab: opened.value.id });
                            picked();
                          } catch (error) {
                            setProblem(problemOf(error));
                          }
                        }}
                      >
                        <time dateTime={new Date(page.last).toISOString()}>
                          {new Date(page.last).toLocaleTimeString(undefined, {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </time>
                        <span className="browser-history-title">
                          {titleOf(page.title, page.url)}
                        </span>
                        <span className="browser-history-host">{shown.host}</span>
                      </button>
                      <Tooltip label="Remove from history">
                        <Button
                          type="button"
                          className="browser-history-remove"
                          aria-label={`Remove ${titleOf(page.title, page.url)} from history`}
                          title="Remove from history"
                          disabled={stale}
                          onClick={async () => {
                            const base = read;
                            if (!base) return;
                            if (
                              !(
                                await forgetPageCall.run({
                                  profile: listing.profile,
                                  url: page.url,
                                })
                              ).ok
                            )
                              return;
                            change(base, (was) => ({
                              ...was,
                              pages: was.pages.filter((each) => each.url !== page.url),
                            }));
                          }}
                          icon={<Icon name="close" size={12} />}
                        />
                      </Tooltip>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {listing.more && (
            <Button
              size="sm"
              variant="ghost"
              disabled={stale || asking}
              onClick={() => read && void showOlder(read, listing)}
            >
              Show older
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
