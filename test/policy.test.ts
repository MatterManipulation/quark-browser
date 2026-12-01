// Browser's rules for who may do what on a page (ported from Matter's web-rules tests).
import { describe, expect, it } from "vitest";
import {
  agentMay,
  consentFor,
  type Driving,
  downloadBy,
  driverAfter,
  freeName,
  safeFileName,
} from "../src/policy.js";

const agent = (id: string) => ({ id, name: id });

describe("who drives", () => {
  const driving: Driving<{ id: string; name: string }> = { kind: "agent", agent: agent("a") };
  it("is the person once they take over, until Resume gives it back to the same agent", () => {
    const taken = driverAfter(driving, { take: { kind: "button" } });
    // How it was taken goes with it, for the agent to be told.
    expect(taken).toEqual({ kind: "person", from: agent("a"), by: { kind: "button" } });
    expect(agentMay(taken, "a")).toBe("person-drives");
    expect(driverAfter(taken, "resume")).toEqual(driving);
    expect(driverAfter(driverAfter(taken, { take: { kind: "page" } }), "resume")).toEqual(driving);
  });
  it("lets an agent take a free surface, and keeps another agent's from it", () => {
    expect(agentMay({ kind: "free" }, "b")).toBe("takes");
    expect(agentMay(driving, "a")).toBe("drives");
    expect(agentMay(driving, "b")).toBe("another-drives");
    expect(driverAfter({ kind: "person" }, "resume")).toEqual({ kind: "free" });
  });
});

describe("consent", () => {
  const never = { answer: undefined, forTask: false };
  it("adds no card in Asks before each change where Matter's mode card stood, without granting the site", () => {
    expect(consentFor("asks", never, true)).toBe("go");
    expect(consentFor("asks", { answer: true, forTask: true }, true)).toBe("go");
  });
  it("in Asks before each change, asks for every change Matter didn't ask about: a page's own act, an agent outside Matter", () => {
    expect(consentFor("asks", never, false)).toBe("ask-each");
    expect(consentFor("asks", { answer: true, forTask: true }, false)).toBe("ask-each");
  });
  it("asks for every change when Browser has not heard the agent's mode", () => {
    expect(consentFor(undefined, never, true)).toBe("ask-each");
    expect(consentFor(undefined, { answer: true, forTask: true }, true)).toBe("ask-each");
  });
  it("asks once per site when the agent decides when to ask, and not where the person allowed it", () => {
    expect(consentFor("decides", never, true)).toBe("ask-site");
    expect(consentFor("decides", { answer: true, forTask: false }, true)).toBe("go");
    expect(consentFor("decides", { answer: undefined, forTask: true }, true)).toBe("go");
  });
  it("acts unasked when the agent works on its own", () => {
    expect(consentFor("own", never, true)).toBe("go");
    expect(consentFor("own", { answer: true, forTask: false }, true)).toBe("go");
  });
  it("never changes a site the person denied, whatever the mode", () => {
    for (const access of ["own", "decides", "asks", undefined] as const)
      expect(consentFor(access, { answer: false, forTask: true }, true)).toBe("denied");
  });
});

describe("whose a download is", () => {
  it("is nobody's for sure when no input started it, whoever acted last", () => {
    expect(downloadBy(false, { kind: "person" })).toEqual({ kind: "unknown" });
    expect(downloadBy(false, { kind: "agent", agent: "a" })).toEqual({ kind: "unknown" });
  });
  it("is the actor's that its document was held to, and nobody's for sure when the quark acted", () => {
    expect(downloadBy(true, { kind: "agent", agent: "a" })).toEqual({ kind: "agent", agent: "a" });
    expect(downloadBy(true, { kind: "person" })).toEqual({ kind: "person" });
    expect(downloadBy(true, { kind: "quark" })).toEqual({ kind: "unknown" });
  });
});

describe("download names", () => {
  it("are one safe name on every system", () => {
    expect(safeFileName("../../etc/passwd")).toBe("_.._etc_passwd");
    expect(safeFileName("report:\u0007final?.pdf")).toBe("report__final_.pdf");
    expect(safeFileName("  .hidden. ")).toBe("hidden");
    expect(safeFileName("CON.txt")).toBe("download-CON.txt");
    expect(safeFileName("")).toBe("download");
    const long = safeFileName(`${"a".repeat(300)}.tar.gz`);
    expect(long).toHaveLength(120);
    expect(long.endsWith(".gz")).toBe(true);
  });
  it("never take one already there", () => {
    const taken = new Set(["a.pdf", "a (2).pdf", "notes"]);
    expect(freeName("a.pdf", (name) => taken.has(name))).toBe("a (3).pdf");
    expect(freeName("notes", (name) => taken.has(name))).toBe("notes (2)");
    expect(freeName("b.pdf", (name) => taken.has(name))).toBe("b.pdf");
  });
});
