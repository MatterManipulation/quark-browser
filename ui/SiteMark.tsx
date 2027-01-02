// A tab's site as a phone shows it, in the look of Matter's own marks there:
// its icon on a plain ground, or a letter in the site's colour where it has
// none, or none that can be had. Its words are beside it.
//
// The phone never loads the icon's address itself. The page chose it, and
// loading it from here would hand any site a tab is on the phone's own network
// address, this browser's cookies for it and a request inside the phone's
// network. The tab's computer reads it, in the tab's profile, and sends the data.
import { useRead } from "@matter/sdk/window";
import { Icon } from "@matter/ui";
import { useState } from "react";
import { siteLetter } from "../src/addresses.js";
import { browserService } from "../src/service.js";
import type { TabView } from "../src/view.js";

export function SiteMark({ tab }: { tab: Pick<TabView, "id" | "url" | "title" | "icon"> }) {
  const read = useRead(browserService.icon, tab.icon ? { id: tab.id, icon: tab.icon } : undefined);
  const data = read.kind === "ready" ? read.value.data : undefined;
  const icon = data?.startsWith("data:") ? data : undefined;
  // The icon once it has loaded: until then the letter stands.
  const [loaded, setLoaded] = useState<string>();
  if (tab.url === "about:blank")
    return (
      <span className="browser-site-mark" aria-hidden="true">
        <Icon name="add" />
      </span>
    );
  const drawn = icon !== undefined && loaded === icon;
  const { letter, hue } = siteLetter(tab.url, tab.title);
  return (
    <span className="browser-site-mark" data-hue={drawn ? undefined : hue} aria-hidden="true">
      {!drawn && letter}
      {icon && (
        <img
          src={icon}
          alt=""
          hidden={!drawn}
          onLoad={() => setLoaded(icon)}
          onError={() => setLoaded(undefined)}
        />
      )}
    </span>
  );
}
