// A tab's page in the small window Matter floats above the others (`open`
// with `{ mini: true }`): the same live page Browser's window draws, moved
// here without loading again, and Back to tab, which closes this window so
// the page goes back to Browser's window on the tab, opening one first when
// none is open, so the page is never left without a place. A tab that
// slept wakes as it is shown; once the tab is closed the window says so.
import type { PlaceProps } from "@matter/sdk/window";
import { useCall, useHere, useLive, useOpen, useWindowName } from "@matter/sdk/window";
import { ListState, ProblemNotice } from "@matter/ui";
import { useEffect, useState } from "react";
import { titleOf } from "../src/addresses.js";
import { browserService } from "../src/service.js";
import { Icon } from "./icons.js";
import { useAwayPlace } from "./LocalView.js";
import { PageState, Stage } from "./Stage.js";
import { cardAway, TabCard } from "./TabCard.js";
import type { views } from "./views.js";

export function MiniPlace({ params, close, client }: PlaceProps<typeof views, "mini">) {
  const open = useOpen<typeof views>();
  const here = useHere();
  const view = useLive(browserService.view);
  const wakeCall = useCall(browserService.wake);
  const historyCall = useCall(browserService.history);
  const fitCall = useCall(browserService.fit, { latest: true });
  const tab = view.tabs.find((each) => each.id === params.tab);
  // Its frame names the page, which is how Browser's window says where it shows.
  useWindowName(tab ? titleOf(tab.title, tab.url) : "Mini player");
  const awayPlace = useAwayPlace(tab);
  const asleep = !awayPlace.view && tab?.state.state === "asleep" && tab.url !== "about:blank";
  const id = params.tab;
  useEffect(() => {
    if (asleep) void wakeCall.run({ id }).catch(() => undefined);
  }, [asleep, id, wakeCall.run]);
  // The way back: Browser's window on the tab, then this window closes and
  // the page goes there. With none of Browser's windows open, one opens
  // first and this one closes only once it is there: a page no place draws
  // with no window open would sleep, and load again from nothing.
  const [returning, setReturning] = useState(false);
  const there = view.ready && view.windows > 0;
  useEffect(() => {
    if (returning && there) close?.();
  }, [returning, there, close]);
  const back = () => {
    if (close && there) return close();
    open("browse", { tab: id });
    setReturning(true);
  };
  if (!view.ready) return null;
  if (!tab) return <ListState>This tab was closed.</ListState>;
  // Away from Browser's computer, its page shows there alone.
  const away = !here && cardAway(tab);
  return (
    <div className="browser-mini">
      <div className="browser-mini-bar">
        <button type="button" className="browser-mini-back" onClick={back}>
          <Icon name="back" size={15} />
          Back to tab
        </button>
      </div>
      <ProblemNotice problem={wakeCall.problem ?? historyCall.problem} />
      <Stage
        tabs={[tab]}
        front={tab}
        {...(awayPlace.view ? { loading: false } : {})}
        onFit={(each, fit) => void fitCall.run({ id: each, fit }).catch(() => undefined)}
      >
        {awayPlace.page(
          away ? (
            <TabCard tab={tab} client={client} compact />
          ) : (
            <PageState
              tab={tab}
              recent={undefined}
              onReload={() => void historyCall.run({ id, go: "reload", press: true })}
              onOpen={() => back()}
            />
          ),
        )}
      </Stage>
    </div>
  );
}
