// A tab's page from another of the person's computers: where its address is
// that computer's own localhost, the person's own view of it here, which
// Matter carries and draws (`LoopbackView`), a second document beside the tab
// there. Elsewhere (any other address, a phone) the tab's place holds what
// it held before: the card, a start or a failure.
import { LoopbackView, useComputer, useHere } from "@matter/sdk/window";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { shownAddress } from "../src/addresses.js";
import type { TabView } from "../src/view.js";

/** Whether `tab` is an agent's to move: one drives it, or opened it and the
 * person hasn't taken it over. */
const agentsTab = (tab: TabView) =>
  tab.driver.kind === "agent" || (tab.owner.kind === "agent" && tab.driver.kind !== "person");

/** Where `to` is, beside `from`: its path on the same site, else its site too. */
const beside = (from: string, to: string) => {
  const at = URL.parse(to);
  if (at && at.origin === URL.parse(from)?.origin) return `${at.pathname}${at.search}${at.hash}`;
  const { host, rest } = shownAddress(to);
  return `${host}${rest}`;
};

/** The person's own view of a tab's page: what the tab's page does there, or
 * asks, is no word of this one's. */
export interface View {
  /** The tab's computer, by its name. */
  readonly on: string;
  /** The tab is an agent's to move: the person moves nothing in it from here. */
  readonly agents: boolean;
  /** Where the tab there has gone since the view was opened, and the press
   * that opens the view there. */
  readonly moved: { readonly to: string; readonly go: () => void } | undefined;
}

/** `tab`'s place away from Browser's computer. */
export interface AwayPlace {
  /** The view drawn in the tab's place, when one is. */
  readonly view: View | undefined;
  /** The address of what is drawn: the view's own, else the tab's. */
  readonly address: string;
  /** The person sends their own tab somewhere: the view goes with it, once. */
  follow(): void;
  /** Opens the view anew at its address. */
  reload(): void;
  /** What is drawn in the tab's place: the view, or `otherwise`. */
  page(otherwise: ReactNode): ReactNode;
}

/** The address a tab's view was opened at, held however the tab there moves:
 * opening another would lose what the person did in it, and ask that address
 * again (a sign-in's callback). */
interface Held {
  readonly tab: string;
  readonly address: string;
  /** The tab's address there when the person sent it on its way: the next
   * address it moves to is theirs. */
  readonly follows: string | undefined;
}

const answerOf = (tab: string, address: string) => `${tab} ${address}`;

export function useAwayPlace(tab: TabView | undefined): AwayPlace {
  const computer = useComputer();
  const away = !useHere();
  const reached = computer?.reached !== false;
  const asked = away && computer !== undefined && tab !== undefined;
  const now = tab ? (tab.loadFailed?.url ?? tab.url) : "";
  const [held, setHeld] = useState<Held>();
  // The tab and address whose place Matter drew no view in: no other's answer.
  const [otherwise, setOtherwise] = useState<string>();
  const [opened, setOpened] = useState(0);
  const reload = useCallback(() => setOpened((count) => count + 1), []);

  const kept = asked && held?.tab === tab.id ? held : undefined;
  // Held while it is a view; where there is none, the place is the tab's own.
  const following =
    kept?.follows !== undefined && tab !== undefined && now !== kept.follows && !agentsTab(tab);
  const holds = kept !== undefined && otherwise !== answerOf(kept.tab, kept.address) && !following;
  const address = holds ? kept.address : now;
  if (asked && (kept === undefined || kept.address !== address || following))
    setHeld({ tab: tab.id, address, follows: undefined });

  const follow = useCallback(() => setHeld((was) => was && { ...was, follows: now }), [now]);
  // A send that led nowhere (it loaded, at the same address) is over.
  const loading = tab?.state.state === "loading";
  const loaded = useRef(!loading);
  useEffect(() => {
    if (!loading && !loaded.current) setHeld((was) => was && { ...was, follows: undefined });
    loaded.current = !loading;
  }, [loading]);

  // Its computer back: a view that couldn't load opens by itself, and one
  // that is drawn stays, with what the person did in it.
  const place = useRef<HTMLDivElement>(null);
  const gone = useRef(false);
  useEffect(() => {
    if (!reached) gone.current = true;
    else if (gone.current) {
      gone.current = false;
      if (place.current && !place.current.querySelector("webview")) reload();
    }
  }, [reached, reload]);

  const answer = tab && answerOf(tab.id, address);
  const view: View | undefined =
    asked && otherwise !== answer
      ? {
          on: computer.name,
          agents: agentsTab(tab),
          moved:
            now === address
              ? undefined
              : {
                  to: beside(address, now),
                  go: () => setHeld({ tab: tab.id, address: now, follows: undefined }),
                },
        }
      : undefined;
  return {
    view,
    address,
    follow,
    reload,
    page: (instead) =>
      asked && answer !== undefined ? (
        <div className="browser-local" ref={place}>
          <LoopbackView
            key={`${tab.id} ${opened}`}
            computer={computer}
            url={address}
            fallback={
              <Otherwise key={answer} answer={answer} drawn={setOtherwise}>
                {instead}
              </Otherwise>
            }
          />
        </div>
      ) : (
        instead
      ),
  };
}

/** Says it is drawn in `answer`'s place, before anything is painted, until it isn't. */
function Otherwise({
  answer,
  drawn,
  children,
}: {
  answer: string;
  drawn(answer: string | undefined): void;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    drawn(answer);
    return () => drawn(undefined);
  }, [answer, drawn]);
  return children;
}
