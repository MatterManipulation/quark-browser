import { defineUi } from "@matter/sdk/window";
import { BrowsePlace } from "./BrowsePlace.js";
import { HistoryPlace } from "./HistoryPlace.js";
import { Layout } from "./Layout.js";
import { MiniPlace } from "./MiniPlace.js";
import { SettingsPage } from "./SettingsPage.js";
import { SitesPage } from "./SitesPage.js";
import { TabGluon } from "./TabGluon.js";
import { views } from "./views.js";
import "./styles.css";

export default defineUi({
  views,
  components: { browse: BrowsePlace, history: HistoryPlace, tab: TabGluon, mini: MiniPlace },
  layout: Layout,
  settingsPages: { browser: SettingsPage, sites: SitesPage },
});
