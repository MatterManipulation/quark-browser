import { Call } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import type { AgentActor } from "../src/pages/model.js";
import type { BrowserRig } from "./browser-rig.js";
import { through } from "./rig.js";

/** An agent's calls, as the rig's `calling` runs them, keeping the pictures
 * they attach (as base64) and the lines Browser logs while they run. */
export const calls = () => {
  const attached: { data: string; mimeType: string }[] = [];
  const logged: { message: string; fields: unknown }[] = [];
  // As the kit's logger writes a line: its words, then what is annotated.
  const log = Logger.make((options) => {
    const { message } = options;
    logged.push({
      message: (Array.isArray(message) ? message : [message]).map(String).join(" "),
      fields: Logger.formatStructured.log(options).annotations,
    });
  });
  const calling = <A, E>(actor: AgentActor, work: Effect.Effect<A, E, Call>) =>
    work.pipe(
      Effect.provideService(Call, {
        id: `call-${actor.agent.id}`,
        caller: { kind: "agent" },
        agent: actor.agent,
        ownAgent: undefined,
        attach: (part) =>
          Effect.sync(() => {
            if ("image" in part)
              attached.push({
                data: Buffer.from(part.image).toString("base64"),
                mimeType: part.mimeType,
              });
          }),
      }),
      Effect.provide(Logger.layer([log])),
    );
  return { attached, logged, calling };
};

/** An agent opens a tab of its own and is answered: the tab, and what it was told. */
export const open = (
  r: BrowserRig,
  actor: AgentActor,
  url = "https://a.test/",
  calling: <A, E>(
    actor: AgentActor,
    work: Effect.Effect<A, E, Call>,
  ) => Effect.Effect<A, E> = r.calling,
) =>
  Effect.gen(function* () {
    const before = new Set((yield* r.browser.tabs).map((tab) => tab.id));
    const text = yield* through(calling(actor, r.tools.open({ url })));
    const tab = (yield* r.browser.tabs).find((each) => !before.has(each.id))?.id as string;
    return { tab, text };
  });

/** The tab's page handle, once it has one. */
export const handleIn = (r: BrowserRig, tab: string) =>
  r
    .until(tab, (each) => each.page.state === "open")
    .pipe(Effect.map((each) => (each.page.state === "open" ? each.page.handle : "")));
