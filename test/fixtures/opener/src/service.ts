// The opener's one tool, apart from its start, so Browser's tests can call it
// without resolving Browser's contract package.
import { defineService } from "@matter/sdk";
import * as Schema from "effect/Schema";

export const Opener = defineService("opener", {
  open: {
    input: { url: Schema.String },
    output: Schema.Struct({
      tab: Schema.optionalKey(Schema.String),
      refused: Schema.optionalKey(Schema.String),
    }),
    tool: { title: "Open a page", description: "Opens a page in Browser." },
  },
});
