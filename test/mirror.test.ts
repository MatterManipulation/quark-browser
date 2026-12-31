// What a page's own DevTools events have said, folded into one value: its
// dialog, its console and network logs, the words Browser's guards send, and
// the server's statuses, through new documents and guests.
import { expect, test } from "vitest";
import {
  FULLSCREEN_OFF,
  FULLSCREEN_ON,
  PASSKEY_ASKED,
  PASSKEY_ENDED,
  PROMPT_ASKED,
} from "../src/devtools/guards.js";
import {
  emptyMirror,
  heard,
  type Mirror,
  newDocument,
  newGuest,
  since,
} from "../src/devtools/mirror.js";
import { PAGE_LIMITS } from "../src/pages/model.js";

/** The mirror after each event, heard in order at time 1. */
const after = (events: [string, Record<string, unknown>][], from: Mirror = emptyMirror) =>
  events.reduce((mirror, [method, params]) => heard(mirror, method, params, 1), from);
const said = (...args: unknown[]): [string, Record<string, unknown>] => [
  "Runtime.consoleAPICalled",
  { type: "log", args: args.map((value) => ({ value })) },
];

test("a page's dialog is kept while it waits, and goes once it closes", () => {
  const open = after([
    [
      "Page.javascriptDialogOpening",
      { type: "prompt", message: "Your name?", defaultPrompt: "Kim" },
    ],
  ]);
  expect(open.dialog).toEqual({ kind: "prompt", message: "Your name?", defaultText: "Kim" });
  expect(after([["Page.javascriptDialogClosed", {}]], open).dialog).toBeUndefined();
  // A kind it doesn't know is an alert.
  expect(
    after([["Page.javascriptDialogOpening", { type: "other", message: "Hi" }]]).dialog,
  ).toEqual({
    kind: "alert",
    message: "Hi",
  });
});

test("what Browser's guards say through the console is Browser's word, never the page's log", () => {
  const mirror = after([
    said(PASSKEY_ASKED),
    said(FULLSCREEN_ON),
    said(PROMPT_ASKED, JSON.stringify({ message: "Why?", defaultText: "Because" })),
  ]);
  expect(mirror).toMatchObject({
    passkey: true,
    fullscreen: true,
    prompted: { message: "Why?", defaultText: "Because" },
  });
  expect(mirror.console).toEqual({ entries: [], cursor: 0 });
  const ended = after([said(PASSKEY_ENDED), said(FULLSCREEN_OFF)], mirror);
  expect(ended).toMatchObject({ passkey: false, fullscreen: false });
  // A prompt whose words didn't parse was asked all the same.
  expect(after([said(PROMPT_ASKED, "{")]).prompted).toEqual({ message: "" });
  expect(ended.console.entries).toEqual([]);
});

test("the console keeps the latest entries, each bounded, numbered so a reader reads only what came after", () => {
  const many = Array.from({ length: PAGE_LIMITS.consoleEntries + 5 }, (_, n) =>
    said(`line ${n + 1}`),
  );
  const mirror = after([
    ...many,
    [
      "Runtime.consoleAPICalled",
      {
        type: "error",
        args: [{ value: "x".repeat(PAGE_LIMITS.entryChars + 10) }],
        stackTrace: { callFrames: [{ url: "https://a.test/app.js?token=1", lineNumber: 9 }] },
      },
    ],
    ["Runtime.exceptionThrown", { exceptionDetails: { exception: { description: "Boom" } } }],
  ]);
  expect(mirror.console.entries).toHaveLength(PAGE_LIMITS.consoleEntries);
  expect(mirror.console.cursor).toBe(PAGE_LIMITS.consoleEntries + 7);
  const [cut, thrown] = since(mirror.console, mirror.console.cursor - 2);
  expect(cut).toMatchObject({ level: "error", source: "https://a.test/app.js:10" });
  expect(cut?.text).toHaveLength(PAGE_LIMITS.entryChars + 1);
  expect(thrown).toMatchObject({ level: "error", text: "Boom" });
  expect(since(mirror.console, mirror.console.cursor)).toEqual([]);
});

test("the network log keeps each request's end, its address without its query, bounded too", () => {
  const request = (id: string, url = `https://a.test/${id}?key=secret`) =>
    [
      "Network.requestWillBeSent",
      { requestId: id, request: { method: "POST", url }, type: "XHR" },
    ] as [string, Record<string, unknown>];
  const mirror = after([
    request("1"),
    request("2"),
    ["Network.responseReceived", { requestId: "1", response: { status: 404 } }],
    ["Network.loadingFailed", { requestId: "2", errorText: "net::ERR_FAILED" }],
    // Its answer's body broke off: it goes, logged once.
    ["Network.loadingFailed", { requestId: "1", errorText: "net::ERR_ABORTED" }],
    // One whose start wasn't heard isn't logged.
    ["Network.responseReceived", { requestId: "9", response: { status: 200 } }],
  ]);
  expect(mirror.network.entries).toEqual([
    { seq: 1, at: 1, method: "POST", url: "https://a.test/1", type: "XHR", status: 404 },
    {
      seq: 2,
      at: 1,
      method: "POST",
      url: "https://a.test/2",
      type: "XHR",
      failed: "net::ERR_FAILED",
    },
  ]);
  expect(mirror.requests.size).toBe(0);
  const many = Array.from({ length: PAGE_LIMITS.networkEntries + 3 }, (_, n) => [
    request(`r${n}`),
    ["Network.responseReceived", { requestId: `r${n}`, response: { status: 200 } }] as [
      string,
      Record<string, unknown>,
    ],
  ]).flat();
  const busy = after(many);
  expect(busy.network.entries).toHaveLength(PAGE_LIMITS.networkEntries);
  expect(busy.network.cursor).toBe(PAGE_LIMITS.networkEntries + 3);
});

test("a new document forgets the last one's dialog and words but keeps the logs and statuses; a new guest drops Browser's white script too", () => {
  const status = (url: string, code: number): [string, Record<string, unknown>] => [
    "Network.responseReceived",
    { type: "Document", requestId: url, response: { url, status: code } },
  ];
  const before: Mirror = {
    ...after([
      status("https://a.test/", 200),
      status("https://a.test/gone", 404),
      ["Page.javascriptDialogOpening", { type: "alert", message: "Hi" }],
      said(PASSKEY_ASKED),
      said(FULLSCREEN_ON),
      said("kept"),
    ]),
    world: 7,
    accessibility: true,
    white: { id: "script-1" },
  };
  const next = newDocument(before);
  expect(next).toMatchObject({ passkey: false, fullscreen: false, accessibility: true });
  expect(next.dialog).toBeUndefined();
  expect(next.world).toBeUndefined();
  expect(next.console).toBe(before.console);
  expect([...next.statuses]).toEqual([
    ["https://a.test/", 200],
    ["https://a.test/gone", 404],
  ]);
  expect(next.white).toEqual({ id: "script-1" });
  const guest = newGuest(before);
  expect(guest.white).toBeUndefined();
  expect(guest.accessibility).toBe(false);
  // The latest twenty statuses are kept, the newest word for an address last.
  const statuses = after([
    ...Array.from({ length: 25 }, (_, n) => status(`https://a.test/${n}`, 200)),
    status("https://a.test/24", 500),
  ]).statuses;
  expect(statuses.size).toBe(20);
  expect([...statuses].at(-1)).toEqual(["https://a.test/24", 500]);
});

test("an event that says nothing new leaves the mirror as it was, so the page's record isn't replaced", () => {
  const nothingNew: [string, Record<string, unknown>][] = [
    ["Network.dataReceived", { requestId: "q", dataLength: 1 }],
    ["Page.frameResized", {}],
    // Nothing to forget: no dialog waits, no world was made.
    ["Page.javascriptDialogClosed", {}],
    ["Runtime.executionContextsCleared", {}],
    // The end of a request it never saw go, and a link's new tab.
    [
      "Network.responseReceived",
      { requestId: "unknown", type: "Fetch", response: { status: 200 } },
    ],
    ["Network.loadingFailed", { requestId: "unknown", errorText: "net::ERR_ABORTED" }],
    ["Page.windowOpen", { url: "https://a.test/", windowFeatures: [] }],
  ];
  for (const [method, params] of nothingNew)
    expect(heard(emptyMirror, method, params, 1), method).toBe(emptyMirror);
});
