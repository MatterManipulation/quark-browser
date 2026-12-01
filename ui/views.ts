import { defineViews } from "@matter/sdk/window";
import * as Schema from "effect/Schema";
import { profileIdSchema, tabIdSchema } from "../src/ids.js";

/** Browser's places: its tabs, with `tab` the one in front (`new` asks for
 * a new one, as the palette's New tab does), and a profile's history; and
 * each tab as a gluon, drawn wherever another quark holds it. */
export const views = defineViews({
  browse: {
    title: "Browser",
    // One window: a tab an agent or another quark opens arrives in the
    // Browser window the person has, which only then opens if there is none.
    oneWindow: true,
    params: Schema.Struct({
      tab: Schema.optionalKey(tabIdSchema),
      new: Schema.optionalKey(Schema.Literal(true)),
    }),
  },
  history: {
    title: "History",
    params: Schema.Struct({ profile: Schema.optionalKey(profileIdSchema) }),
    parent: "browse",
  },
  tab: { title: "Tab", gluon: { place: "browse", param: "tab" } },
  /** A tab's page in the small window floating above the others, with the
   * way back to its tab. */
  mini: {
    title: "Mini player",
    params: Schema.Struct({ tab: tabIdSchema }),
  },
});
