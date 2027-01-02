// What can be done to a tab from a phone, where its page can't be shown: the
// rows of its page there, and the menu a finger held on its row opens. Each
// acts on the tab at its computer, but the phone's own browser and clipboard.
import { problemOf } from "@matter/sdk";
import { type QuarkClient, useCall, useComputer } from "@matter/sdk/window";
import type { IconName, MenuAction } from "@matter/ui";
import { useState } from "react";
import { isLocalHost } from "../src/addresses.js";
import { browserService } from "../src/service.js";
import type { TabView } from "../src/view.js";

export type TabAct = MenuAction<{ icon: IconName }>;

/** Whether only the tab's own computer can open `url`: its own loopback. */
const onlyThere = (url: string) => {
  const host = URL.parse(url)?.hostname;
  return host !== undefined && isLocalHost(host) && !host.endsWith(".local");
};

export function useTabActs(client: Pick<QuarkClient, "openExternal">) {
  const where = useComputer()?.name ?? "its computer";
  const { run: move, problem: moving } = useCall(browserService.history);
  const [failure, setFailure] = useState<ReturnType<typeof problemOf>>();
  const said = (work: Promise<unknown>) =>
    void work.then(
      () => setFailure(undefined),
      (error: unknown) => setFailure(problemOf(error)),
    );
  return {
    problem: failure ?? moving,
    /** `drawn`: a window on its computer draws pages, so one that loads is on its way. */
    acts(tab: TabView, drawn: boolean): readonly TabAct[] {
      const url = tab.loadFailed?.url ?? tab.url;
      if (url === "about:blank") return [];
      return [
        {
          label: "Open in this phone's browser",
          icon: "ownWindow",
          detail: `Without ${where}'s sign-ins`,
          disabled: onlyThere(url) && `Only ${where} can open this address`,
          onSelect: () => said(client.openExternal(url)),
        },
        {
          label: "Copy address",
          icon: "copy",
          onSelect: () => said(navigator.clipboard.writeText(url)),
        },
        drawn && tab.state.state === "loading"
          ? {
              label: "Stop",
              icon: "stop",
              onSelect: () => void move({ id: tab.id, go: "stop", press: true }),
            }
          : {
              label: "Reload",
              icon: "reload",
              onSelect: () => void move({ id: tab.id, go: "reload", press: true }),
            },
      ];
    },
  };
}
