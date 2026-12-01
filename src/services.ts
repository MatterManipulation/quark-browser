import * as Layer from "effect/Layer";
import { Browser } from "./browser.js";
import { Grants } from "./grants.js";
import { History } from "./history.js";
import { OwnCards } from "./own-cards.js";
import { Pages } from "./pages/pages.js";

/** Browser's own services for one run, over Matter's services and the page
 * core (`PageCore`) the run has. */
export const browserServices = Browser.layer.pipe(
  Layer.provideMerge(Pages.layer),
  Layer.provideMerge(Layer.mergeAll(Grants.layer, History.layer, OwnCards.layer)),
);
