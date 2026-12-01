import { ActionMenu, useActionMenu } from "@matter/ui";
import type { ReactNode } from "react";
import { titleOf } from "../src/addresses.js";
import type { TabView } from "../src/view.js";

/** Both tab lists offer the same close action from the tab, by pointer or
 * keys; none while its computer is away (no `close`). */
export function TabActions({
  tab,
  close,
  children,
}: {
  tab: TabView;
  close: (() => void) | undefined;
  children(target: ReturnType<typeof useActionMenu>["target"]): ReactNode;
}) {
  const menu = useActionMenu({ disabled: !close });
  return (
    <>
      {children(menu.target)}
      {close && (
        <ActionMenu
          menu={menu}
          label={`Options for ${titleOf(tab.title, tab.url)}`}
          groups={[[{ label: "Close tab", danger: true, onSelect: close }]]}
        />
      )}
    </>
  );
}
