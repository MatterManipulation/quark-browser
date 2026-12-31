// Each of Browser's windows has an id of its own, which it tells Browser's
// backend as it opens and closes (`present`). Which window shows a page, and
// which comes forward to a tab, is Matter's alone to say (`oneWindow`).
import { useCall, useHere } from "@matter/sdk/window";
import { useEffect, useRef, useState } from "react";
import { browserService } from "../src/service.js";

let made = 0;

/** Tells Browser this window is open, for as long as it is drawn, and whether
 * it draws pages: with none that does, an agent's tab opens one, and with none
 * at all, the pages nobody plays sound in sleep. Said again to a Browser
 * started since (`run`), which knows nothing of it. Answers what went wrong. */
export function usePresent(run: string | undefined, draws: boolean) {
  // Away from Browser's computer a window draws no page there, so it says
  // nothing, and an agent's call there still opens one.
  const atComputer = useHere();
  const [window] = useState(() => `w${++made}`);
  const hereCall = useCall(browserService.present);
  const goneCall = useCall(browserService.present);
  const said = useRef<string>(undefined);
  useEffect(() => {
    if (!atComputer || !run || hereCall.busy || said.current === run) return;
    said.current = run;
    void hereCall.run({ window, open: true, draws });
  }, [atComputer, window, draws, run, hereCall.busy, hereCall.run]);
  // A handle of its own lets the closing word pass one still on its way.
  useEffect(() => {
    if (!atComputer) return;
    return () => {
      void goneCall.run({ window, open: false, draws });
    };
  }, [atComputer, window, draws, goneCall.run]);
  return hereCall.problem;
}

/** The tab that was in front last in each computer's Browser (its `On`), for as
 * long as Matter's page lives: coming back to the tabs, as from History, names
 * none. */
export const left = new Map<string | undefined, string>();
