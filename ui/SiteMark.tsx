// A tab's site as a phone shows it, in the look of Matter's own marks there:
// its icon on a plain ground, or a letter in the site's colour where it has
// none, or none that this phone can load. Its words are beside it.
import { Icon } from "@matter/ui";
import { useState } from "react";
import { siteLetter } from "../src/addresses.js";
import type { TabView } from "../src/view.js";

export function SiteMark({ tab }: { tab: Pick<TabView, "url" | "title" | "icon"> }) {
  // The icon's address once it has loaded: until then the letter stands.
  const [loaded, setLoaded] = useState<string>();
  if (tab.url === "about:blank")
    return (
      <span className="browser-site-mark" aria-hidden="true">
        <Icon name="add" />
      </span>
    );
  const drawn = tab.icon !== undefined && loaded === tab.icon;
  const { letter, hue } = siteLetter(tab.url, tab.title);
  return (
    <span className="browser-site-mark" data-hue={drawn ? undefined : hue} aria-hidden="true">
      {!drawn && letter}
      {tab.icon && (
        <img
          src={tab.icon}
          alt=""
          hidden={!drawn}
          onLoad={() => setLoaded(tab.icon)}
          onError={() => setLoaded(undefined)}
        />
      )}
    </span>
  );
}
