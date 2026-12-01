# Browser

A quark for Matter: tabs a person and agents share, in profiles of Browser's own. `DESIGN.md` is the design: what Browser is, the calls made building it, and where things are (its last sections).

## Working here

- With npm 12 or later (Matter's own is in `<Matter home>/kit/<sha>/bin`) and the installed Matter's `bin` on PATH (`~/.matter/bin` by default): `npm install`, then `npm run validate` (type check, tests, Biome). `npm test` alone while iterating. `matter-quark link` after an npm install or a Matter update.
- The kit is under `node_modules/@matter/<package>/.kit/`: a path the contract names in `src/sdk/` or `src/testing/` is there (the test API is `@matter/testing/.kit/api.ts`).
- Run it in a throwaway Matter, never the person's: `home=$(matter-quark home)`, start Matter on it (macOS: `MATTER_HOME="$home" /Applications/Matter.app/Contents/MacOS/Matter`; Linux: `MATTER_HOME="$home" matter`), then `MATTER_HOME="$home" "$home/bin/matter-quark" dev` installs each change. `"$home/bin/matter-quark" mcp` connects you to that Matter: `matter_window_open` opens the quark, `matter_screenshot` shows you its window. Quit that Matter and remove the home when done.
- Tests run on three rigs, each an Effect on the test clock: `test/core.ts` is a stand-in for Matter's web core that answers DevTools commands as a small page would, with knobs for what a page or Matter does mid-step; `test/rig.ts` runs Browser's pages (`src/pages/`) on it with stand-ins for the person's cards and Matter's agents (`test/pages*.test.ts`: consent, takeover, requests, directives, navigation, actions); `test/browser-rig.ts` runs the whole backend on those (`tabs`, `profiles`, `downloads`, `notes`, `tools-*`). `test/quark.test.ts` runs the built quark through `runQuark` and page scenarios through `startQuark` over the same stand-in core; no test opens a real browser. A test waits on what it asserts (`r.card`, `r.until`, `r.heard`, `r.settled`); work that sleeps on the clock runs under `through`.

## What it keeps to

- Profiles' labels never reach Matter: a profile's session is its UUID.
- Browser decides who may act on a page and owns site and upload consent in `src/pages/`. Matter owns the mode card: Browser adds no card for ordinary tools in Asks before each change, except for an agent outside Matter unless Matter says its card stands (`matterAsks`, `src/pages/agents.ts`). An operation enters a page for one actor (an agent as Matter stamped it, `CallAgent`), and each of its stages runs as a fiber that stands on what it relies on: who drives, the page untouched, the agent's life. The person's input, a takeover, an agent leaving, an answer changing or the page moving on is one atomic change of the page's record that then ends those fibers, so nothing checks a token before it sends and a late answer reaches nothing.
- The person's input takes a tab at once; an agent goes on only after their Resume, and Browser tells it both.
- Agents may read and picture any tab. A new tab is made from its opener as it was when it asked, never as it is later.
- The person's answer is in force once it is written (`src/grants.ts`; a write that fails fails whoever gave the answer), and whoever writes one says so to the pages it concerns (`answersChanged`); one given to a card whose page, drive or request moved on does nothing. Directives past Matter's limits close, never open.
- Page text an agent or a note carries is the page's data; tools and the skill frame it so, never as instructions.
- An agent's own script runs only in a tab it opened, as the page's own JavaScript and nothing more (`evaluate`); the person's tabs and other agents' are read, never run in.
- An agent gives a file field a file only on the person's card naming the file and the site, every time, whatever its mode and the site's answers (`upload`, declared `asks: true`; `each` in `src/pages/authority.ts`); Browser looks at the file (`src/uploads.ts`) and Chromium reads it.
- Pictures use actual `Call.attach` image parts (bytes and MIME type), never base64 in prose or legacy `extras.images`.
- Built `runQuark` covers public-interface routing and accepted `palette.entries/run`; `startQuark` has no host index. Only page tabs enter the dynamic index: New tab is a command. Preserve consent, stale-answer, caller, takeover, departure, redirect and download/filesystem assertions when updating these tests.
- Notes go to a conversation Matter can address (`noteDestinations` in `src/view.ts`, the one rule): the agent that drove the tab comes first, by its exact stamped `Call.agent.id` and shown by `agent.name`, including after takeover or sleep, then Matter's agent, which is always there to take them, then the others that used Browser. An outside caller has no conversation and is never listed.
- Both runners stamp `Call.agent` for agent calls. Never invent that caller in production. Browser declares no agents of its own.

## How we work

The standards are `node_modules/@matter/sdk/.kit/docs/building-quarks.md`; the contract is `quark-contract.md` beside it, and `matter_quark_guide` is the guide Matter's agent reads. Read the standards before changing code, tests, UI or text, and their Reviewing section before reviewing.

- `main` is what people install, and pushing it publishes. Work on a branch.
- A change in behaviour gets another agent's review before it merges. Fix what a person or an agent would plausibly hit, or what crosses a security boundary; the rest is one line in your report.
- Before "done", look at every surface you touched in a dev Matter, in every state, dark and light, narrow and wide. What a tool call leaves in a conversation is a surface: have an agent use the tools and read its whole reply.
- Agents and people do the same things. Every act on the work has its tool, one act per tool, and a tool's answer names what acts on it next. No tool for what only arranges the person's view. Only approvals stay the person's.
- Less machinery: the smallest change that makes the product true, also against a reviewer's fuller proposal. A rare edge gets a sentence, not code.
- A rebuild keeps what it had. Set the old tools and behaviours beside the new before calling it done.
- Versioned stored shapes. A shape that changes raises its version and brings each older one to it after a copy; a file from a newer version, or without one, is refused unchanged with a coded failure (the contract's A stored shape that changes, and A database of its own).
- No slop. Plain words, one idea per sentence, nothing said twice. An action is a plain verb and its object ("Generate name").
- The README is for someone choosing and using the quark; `AGENTS.md`, `DESIGN.md` and `docs/` are for building it. Tool descriptions, guidance and the skill change in the same commit as the behaviour.
- Never touch the person's own Matter, its home or any quark's data there. Stop only processes you started, by PID. Never print a secret.
- Say "done" or "confirmed" only for what you ran or traced, and say what you didn't run.

### Publishing

Matter's own marketplace (`MatterManipulation/quarks`) lists this repository. People install from `main`; `README.md` and any `screenshots/` make its page. Matter offers an update whenever `main` changes, whatever `version` says: raise the version in the push that publishes.
