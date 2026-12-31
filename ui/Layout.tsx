// What Browser's places share on a phone: the list of tabs, which stays as it
// is while a tab or History is the page over it. Anywhere else each place
// draws its own.
import type { LayoutProps } from "@matter/sdk/window";
import { useCall, useHere, useLive, useNavigate } from "@matter/sdk/window";
import { SidebarLayout, useInHand, useSidebar } from "@matter/ui";
import { browserService } from "../src/service.js";
import { NewTabField, useNewTabField } from "./NewTabField.js";
import { Sidebar } from "./Sidebar.js";
import type { views } from "./views.js";

/** A phone away from Browser's computer, where no page can be drawn. */
export function useOnPhone(): boolean {
  const here = useHere();
  return useInHand() && !here;
}

export function Layout(props: LayoutProps<typeof views>) {
  const phone = useOnPhone();
  const { place, children } = props;
  return phone && (place.view === "browse" || place.view === "history") ? (
    <NewTabField>
      <SidebarLayout sidebar={<Tabs {...props} />}>{children}</SidebarLayout>
    </NewTabField>
  ) : (
    children
  );
}

function Tabs({ place, client }: LayoutProps<typeof views>) {
  const navigate = useNavigate<typeof views>();
  const { picked } = useSidebar();
  const { hold, giveBack } = useNewTabField();
  const { tabs, profiles, windows } = useLive(browserService.view);
  const opening = useCall(browserService.open);
  const closing = useCall(browserService.close);
  const front = place.view === "browse" ? place.params.tab : undefined;
  const show = (tab: string) => navigate("browse", { tab });
  const openNew = async (profile: string | undefined) => {
    hold();
    const opened = await opening.run(profile ? { profile } : {});
    // A press while one opens starts nothing, and ends nothing.
    if (!opened.ok) return opened.reason === "busy" ? undefined : giveBack();
    show(opened.value.id);
    picked();
  };
  return (
    <Sidebar
      tabs={tabs}
      profiles={profiles}
      front={front}
      onPick={show}
      onClose={(id) => void closing.run({ id })}
      onNew={() => void openNew(tabs.find((tab) => tab.id === front)?.profile)}
      phone={{
        client,
        drawn: windows > 0,
        problem: opening.problem ?? closing.problem,
        onNewIn: (profile) => void openNew(profile),
        onHistory: () => {
          navigate("history", {});
          picked();
        },
      }}
    />
  );
}
