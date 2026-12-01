// Where a tab's notes can go (`noteDestinations`): the agent that worked in
// the tab first, Matter's own agent always, then every other agent that used
// Browser, in the order Browser heard them.
import { expect, test } from "vitest";
import { noteDestinations } from "../src/view.js";

const PLANNER = { id: "agent-other", name: "Project planner" };
const WRITER = { id: "agent-writer", name: "Writer" };
const MATTER = { title: "Matter's agent" };
const PERSON = { kind: "person" } as const;

test("the agent that worked in the tab comes first: driving it, taken over from, or its owner", () => {
  const agents = [WRITER, PLANNER];
  const planner = { to: PLANNER.id, title: PLANNER.name };
  const writer = { to: WRITER.id, title: WRITER.name };
  expect(
    noteDestinations({ driver: { kind: "agent", agent: PLANNER }, owner: PERSON }, agents),
  ).toEqual([planner, MATTER, writer]);
  expect(
    noteDestinations({ driver: { kind: "person", from: PLANNER }, owner: PERSON }, agents),
  ).toEqual([planner, MATTER, writer]);
  // Asleep, its page gone: the agent that opened it.
  expect(
    noteDestinations(
      { driver: { kind: "free" }, owner: { kind: "agent", agent: PLANNER } },
      agents,
    ),
  ).toEqual([planner, MATTER, writer]);
});

test("Matter's agent is always there, first on the person's own tab; an agent Browser doesn't list is no destination", () => {
  expect(noteDestinations({ driver: { kind: "free" }, owner: PERSON }, [])).toEqual([MATTER]);
  expect(noteDestinations({ driver: { kind: "free" }, owner: PERSON }, [WRITER, PLANNER])).toEqual([
    MATTER,
    { to: WRITER.id, title: WRITER.name },
    { to: PLANNER.id, title: PLANNER.name },
  ]);
  // Driven by an agent with no conversation here (Matter's own, or one outside Matter).
  expect(
    noteDestinations(
      {
        driver: { kind: "agent", agent: { id: "outside-1", name: "External caller" } },
        owner: PERSON,
      },
      [WRITER],
    ),
  ).toEqual([MATTER, { to: WRITER.id, title: WRITER.name }]);
});
