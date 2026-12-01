import type { CallAgent } from "@matter/sdk";

export const DEFAULT_ID = "6f1c2a4e-1b7d-4c3a-9e2f-0a1b2c3d4e5f";
export const WORK_ID = "0b8e7d6c-5a4b-4c3d-8e2f-1a2b3c4d5e6f";

/** The agents that call, as Matter stamps them: how to reach each, and each absolutely. */
export const claude: CallAgent = {
  id: "agent-claude",
  kind: "matter",
  name: "Matter's agent",
  access: "own",
};
export const other: CallAgent = {
  id: "agent-other",
  kind: "quark",
  quark: { id: "projects", title: "Projects" },
  name: "Project planner",
  access: "own",
};
/** The agents as Browser's pages know them. */
export const CLAUDE = { id: "agent-claude", name: "Matter's agent" };
export const OTHER = { id: "agent-other", name: "Project planner" };
