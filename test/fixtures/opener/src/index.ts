// A quark that opens a page through Browser's contract from a tool of its
// own, so an agent's call reaches Browser as another quark's open with the
// agent behind it. Its answer is the tab, or the code Browser refused with.
import { browser } from "@matter/browser/browser";
import { defineQuark, implement } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import { Opener } from "./service.js";

export default defineQuark({
  services: [Opener],
  uses: [browser.v1],
  start: Effect.gen(function* () {
    const pages = yield* browser.v1;
    return [
      implement(Opener, {
        open: ({ url }) =>
          pages.open({ url }).pipe(
            Effect.map(({ tab }) => ({ tab })),
            Effect.catch((failure) => Effect.succeed({ refused: failure.code })),
          ),
      }),
    ];
  }),
});
