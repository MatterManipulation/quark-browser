// What Browser's places share on a phone: the list of tabs, which stays as it
// is while a tab or History is the page over it. Anywhere else each place
// draws its own.
import type { LayoutProps } from "@matter/sdk/window";
import { useCall, useHere, useLive, useNavigate } from "@matter/sdk/window";
import { SidebarLayout, useInHand, useSidebar } from "@matter/ui";
import { browserService } from "../src/service.js";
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
    <SidebarLayout sidebar={<Tabs {...props} />}>{children}</SidebarLayout>
  ) : (
    children
  );
}

function Tabs({ place, client }: LayoutProps<typeof views>) {
  const navigate = useNavigate<typeof views>();
  const { picked } = useSidebar();
  const { tabs, profiles } = useLive(browserService.view);
  const opening = useCall(browserService.open);
  const closing = useCall(browserService.close);
  const front = place.view === "browse" ? place.params.tab : undefined;
  const show = (tab: string) => navigate("browse", { tab });
  const openNew = async (profile: string | undefined) => {
    const opened = await opening.run(profile ? { profile } : {});
    if (!opened.ok) return;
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
