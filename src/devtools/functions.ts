// Browser's own functions as it calls them on an element of a page, in
// Browser's isolated world, where the page's scripts can't reach them. Each
// is a function's source, run in the page; none takes anything but values.
import type { EditAction } from "../model.js";

/** Whether a hit lands on the element or inside it, through shadow roots too,
 * and from a ::before or ::after, which has no parent, to its element. */
export const CONTAINS = `function (other) {
  for (let node = other; node; node = node.parentNode || node.host || node.element) if (node === this) return true;
  return false;
}`;

const LANDING = `Symbol.for("browser.landed")`;
/**
 * Watches, in the element's own document, where each press Browser sends
 * next lands (or, `judging` "move", its first move: a hover), and decides
 * it as the page dispatches it, from the event's own path, before any of
 * the page's handlers can change the tree: reached when the path holds this
 * element or the one the hit test named at its point (`aimed`, unless that
 * is the page's body or root, which hold everything), or `aimed` is inside a
 * closed shadow tree whose host the page names in its stead (a date field's
 * day box). One answer per press is kept, in the window of the world it runs
 * in (the element's may be a frame's), until its operation, `name`, ends
 * (`STOP_LANDING`): the person's own presses aren't heard after it, and
 * nothing here holds the page's elements.
 */
export const NOTE_LANDING = `function (aimed, judging, name) {
  const view = this.ownerDocument.defaultView;
  const key = ${LANDING};
  if (window[key]) window[key].stop();
  const target = this;
  const page = this.ownerDocument;
  const whole = (node) => node === page.body || node === page.documentElement;
  const decide = (path) => {
    if (path.includes(target) || (!whole(aimed) && path.includes(aimed))) return true;
    const hit = path[0];
    for (let node = aimed; node; node = node.parentNode || node.host) if (node.host === hit) return true;
    return { hit, body: whole(hit) };
  };
  const kind = judging === "move" ? "mousemove" : "mousedown";
  const answers = [];
  const heard = (event) => {
    if (event.isTrusted && !(judging === "move" && answers.length)) answers.push(decide(event.composedPath()));
  };
  view.addEventListener(kind, heard, true);
  window[key] = {
    answers,
    name,
    stop: () => {
      // First: a frame gone on to another site takes no more calls.
      delete window[key];
      view.removeEventListener(kind, heard, true);
    },
  };
}`;
/** The first of the watched presses (or the move) that didn't reach where it
 * was aimed: which, of how many, and whether it reached the page's body;
 * null when each reached it, or none was heard (a page that stopped the
 * event before Browser's listener). */
export const LANDED = `function () {
  const watch = window[${LANDING}];
  const answers = watch ? watch.answers : [];
  const missed = answers.findIndex((answer) => answer !== true);
  return missed < 0 ? null : { press: missed + 1, of: answers.length, body: answers[missed].body };
}`;
/** The element the watched `press` (counting from 1) reached. */
export const LANDED_ON = `function (press) {
  return window[${LANDING}].answers[press - 1].hit;
}`;
/** Ends the watch of the operation `name`, and no other's. */
export const STOP_LANDING = `function (name) {
  const watch = window[${LANDING}];
  if (watch && watch.name === name) watch.stop();
}`;
/** Text into the element, as typing would put it, and only there: in one
 * turn of the page's own, it takes the keyboard, is checked to hold it (a
 * page that moves it at once gets nothing), selects what it holds when
 * replacing, and inserts as the browser's own editing does. */
export const EDIT = `function (text, replace) {
  const holds = () => {
    let active = document.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
    for (let node = active; node; node = node.parentNode || node.host) if (node === this) return true;
    return false;
  };
  if (!holds()) this.focus();
  if (!holds()) return "moved";
  // A field that takes a value rather than text (a date, a number, a colour)
  // takes it whole, as its own picker would set it, or says it won't.
  if (this instanceof HTMLInputElement && /^(date|time|datetime-local|month|week|number|range|color)$/.test(this.type)) {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    const was = this.value;
    set.call(this, text);
    if (this.value.toLowerCase() !== String(text).toLowerCase()) {
      set.call(this, was);
      return "invalid:" + this.type;
    }
    this.dispatchEvent(new Event("input", { bubbles: true }));
    this.dispatchEvent(new Event("change", { bubbles: true }));
    return "typed";
  }
  if (replace) {
    if (typeof this.select === "function") this.select();
    else { const range = document.createRange(); range.selectNodeContents(this); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); }
  }
  if (!text) return replace && !document.execCommand("delete") ? "unsupported" : "typed";
  return document.execCommand("insertText", false, text) ? "typed" : "unsupported";
}`;
/** Each edit as a refusal names it. */
export const EDIT_WORDS: Record<EditAction, string> = {
  undo: "undo",
  redo: "redo",
  cut: "cut",
  copy: "copy",
  selectAll: "select everything",
};

/** The document the page's focus is in, through its same-site frames. */
export const FOCUSED_DOCUMENT = `(() => {
  let doc = document;
  while (doc.activeElement && doc.activeElement.contentDocument) doc = doc.activeElement.contentDocument;
  return doc;
})()`;

/** One of the page's own edits (undo, cut, selectAll…) where its focus is:
 * true once the page did it. */
export const EDITING = `function (command) {
  return ${FOCUSED_DOCUMENT}.execCommand(command);
}`;

/** Chooses the word at the caret, in a field or the page, without the space
 * after it, and answers the words chosen. */
export const SELECT_WORD = `function () {
  const doc = ${FOCUSED_DOCUMENT};
  const field = doc.activeElement;
  const inWord = (c) => /[\\p{L}\\p{N}_'’-]/u.test(c);
  if (field && typeof field.value === "string" && typeof field.selectionStart === "number") {
    const value = field.value;
    let start = field.selectionStart;
    let end = start;
    while (start > 0 && inWord(value[start - 1])) start -= 1;
    while (end < value.length && inWord(value[end])) end += 1;
    field.setSelectionRange(start, end);
    return value.slice(start, end);
  }
  const chosen = doc.getSelection();
  if (!chosen || !chosen.rangeCount || typeof chosen.modify !== "function") return "";
  chosen.collapseToStart();
  chosen.modify("move", "backward", "word");
  chosen.modify("extend", "forward", "word");
  const spaces = String(chosen).length - String(chosen).trimEnd().length;
  for (let left = spaces; left > 0; left -= 1) chosen.modify("extend", "backward", "character");
  return String(chosen);
}`;

/** Moves the keyboard to the element, through shadow roots, and says
 * whether it holds it then: a key aimed at an element goes there. */
export const FOCUS = `function () {
  const holds = () => {
    let active = document.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
    for (let node = active; node; node = node.parentNode || node.host) if (node === this) return true;
    return false;
  };
  if (!holds()) this.focus();
  return holds();
}`;
/** Whether the page disabled the element: itself, by a disabled fieldset, as
 * inert, or by aria-disabled. Input sent to it would do nothing. */
export const DISABLED = `function () {
  const element = this.nodeType === 1 ? this : this.parentElement;
  if (!element) return false;
  return element.matches(":disabled") || !!element.closest("[inert]") || element.closest("[aria-disabled=true]") !== null;
}`;
/** A submit control's form the browser holds back: its first invalid field,
 * by its label, and the browser's own message for it. */
export const HELD_BACK = `function (byEnter) {
  const element = this.nodeType === 1 ? this : this.parentElement;
  if (!element) return null;
  const submits = byEnter
    ? !!element.form
    : element.matches('button:not([type]), button[type=submit], input[type=submit], input[type=image]');
  const form = submits && (element.form || element.closest("form"));
  if (!form || form.noValidate) return null;
  const bad = form.querySelector(":invalid");
  if (!bad) return null;
  const label = (bad.labels && bad.labels[0] && bad.labels[0].textContent) || bad.getAttribute("aria-label") || bad.name || bad.id || bad.localName;
  return { field: String(label).replace(/\\s+/g, " ").trim(), message: String(bad.validationMessage || "") };
}`;
/** Whether a click on the element opens the system's file picker: a file
 * field, or a label of one. */
export const PICKS_FILE = `function () {
  const element = this.nodeType === 1 ? this : this.parentElement;
  if (!element) return false;
  const field = element.matches("label") ? element.control : element.closest("label") ? element.closest("label").control : element;
  return !!field && field.localName === "input" && field.type === "file";
}`;
/** Whether a press on `over` ticks this checkbox or radio by a label of its
 * own: inside one, and on no link, button or other control there. */
const BY_LABEL = `function (over) {
  if (!this.matches || !this.matches("input[type=checkbox], input[type=radio]")) return false;
  for (let node = over; node; node = node.assignedSlot || node.parentNode || node.host || node.element) {
    if ([...this.labels].includes(node)) return true;
    if (node.matches && node.matches("a, button, input, select, textarea, summary, [role=button], [role=link]")) return false;
  }
  return false;
}`;
/** The label a person presses for a checkbox or radio that isn't at its own
 * middle: its first one drawn. Null when what is there (`over`) is on a label
 * of its own already, and for anything else. */
export const LABEL_TO_PRESS = `function (over) {
  if (!this.matches("input[type=checkbox], input[type=radio]") || (${BY_LABEL}).call(this, over)) return null;
  return [...this.labels].find((label) => label.offsetWidth > 1 && label.offsetHeight > 1) || null;
}`;
/** Checks an element before input goes to it, in one turn of the page:
 * whether `over` (when distinct) belongs to the same target or, for a click
 * (`checkFile`), to a label that ticks it, whether the
 * element is disabled or opens a file picker, and (when `judging` is given)
 * watches where the input about to follow lands. */
export const PREPARE_ACT = `function (over, checkDisabled, checkFile, judging, name) {
  const contains = (${CONTAINS});
  if (over && !contains.call(this, over) && !contains.call(over, this) && !(checkFile && (${BY_LABEL}).call(this, over))) return "covered";
  if (checkDisabled && (${DISABLED}).call(this)) return "disabled";
  if (checkFile && (${PICKS_FILE}).call(this)) return "file-picker";
  if (judging) {
    // Events name a ::before or ::after by its element.
    const aimed = over && over.parentNode === undefined ? over.element : over;
    try { (${NOTE_LANDING}).call(this, aimed || this, judging, name); }
    catch { return "ok-unnoted"; }
  }
  return "ok";
}`;
/** The file field an element names, as an object: itself, the field a
 * label of it is for, else the nearest one around it, as an upload widget's
 * button stands beside its hidden field: the first of it and its three
 * nearest ancestors (never past its form) holding a file field, when that
 * holds exactly one. Else nothing. */
export const FILE_FIELD = `function () {
  const element = this.nodeType === 1 ? this : this.parentElement;
  if (!element) return null;
  const isFile = (field) => !!field && field.localName === "input" && field.type === "file";
  if (isFile(element)) return element;
  const label = element.closest("label");
  if (label && isFile(label.control)) return label.control;
  let around = element;
  for (let step = 0; around && step < 4; step += 1, around = around.parentElement) {
    const inside = around.querySelectorAll('input[type="file"]');
    if (inside.length) return inside.length === 1 ? inside[0] : null;
    if (around.localName === "form") return null;
  }
  return null;
}`;
/** A file field of Browser's own, made in the page's document and never in it. */
export const OWN_FILE_FIELD = `function () {
  const own = this.ownerDocument.createElement("input");
  own.type = "file";
  own.multiple = true;
  return own;
}`;
/** Moves the files of Browser's own field (`own`) to this one, as a pick
 * gives them, when `ref` still names it, in the page, enabled and taking
 * what the person's card was about; else gives nothing. */
export const GIVE_FILES = `function (ref, own, multiple, accept) {
  const named = (${FILE_FIELD}).call(ref);
  if (named !== this || !this.isConnected || this.matches(":disabled")) return false;
  if (this.multiple !== multiple || this.accept !== accept) return false;
  this.files = own.files;
  this.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  this.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}`;
/** What a file field takes, as the person's card is about it. */
export const FIELD_TAKES = `function () {
  return { multiple: this.multiple, accept: this.accept, disabled: this.disabled };
}`;
/** What covers a target, when the page names it nothing: its own words, else
 * the words of the shadow component it is drawn in (a privacy dialog's empty
 * backdrop), else its tag, so the agent always hears what is over it. */
export const COVERING = `function () {
  // Text nodes joined by spaces: a heading's words don't run into the next block's.
  const words = (node) => {
    const parts = [];
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text && parts.length < 200; text = walker.nextNode()) parts.push(text.data);
    return parts.join(" ").replace(/\\s+/g, " ").trim().slice(0, 80).trim();
  };
  const tag = (node) => "<" + node.localName + (node.id ? ' id="' + node.id + '"' : "") + ">";
  const element = this.nodeType === 1 ? this : this.parentElement;
  if (!element) return {};
  const own = element.getAttribute("aria-label") || words(element);
  if (own) return { words: own };
  const root = element.getRootNode();
  const inside = root && root.host ? words(root) : "";
  if (inside) return { words: inside, within: tag(root.host) };
  return { tag: tag(element) };
}`;
/** What each field that takes a value wants typed, for an agent told it refused one. */
export const VALUE_FORMS: Record<string, string> = {
  date: "a date as 2026-11-04",
  time: "a time as 14:30",
  "datetime-local": "a date and time as 2026-11-04T14:30",
  month: "a month as 2026-11",
  week: "a week as 2026-W45",
  number: "a number within its limits",
  range: "a number within its range",
  color: "a colour as #3366ff",
};
export const SELECT_VALUES = `function (values) {
  if (!(this instanceof HTMLSelectElement)) return "not-select";
  const wanted = new Set(values);
  let found = 0;
  for (const option of this.options) {
    const chosen = wanted.has(option.value) || wanted.has(option.label);
    if (chosen) found += 1;
    if (this.multiple || chosen) option.selected = chosen;
  }
  if (!found) return "none";
  this.dispatchEvent(new Event("input", { bubbles: true }));
  this.dispatchEvent(new Event("change", { bubbles: true }));
  return "selected";
}`;
/** Whether reading the page would answer more than `most` pieces: its
 * elements and texts, a long text one more for each 50 characters, as each of
 * its lines on screen is a piece too, with its own frames and shadow roots. */
export const HOLDS_MORE = `function (most) {
  let count = 0;
  const holds = (root) => {
    const walker = document.createTreeWalker(root, 5);
    for (let node; (node = walker.nextNode()); ) {
      count += node.nodeType === 3 ? 1 + Math.floor(node.length / 50) : 1;
      if (count > most) return true;
      const inside = node.shadowRoot || (node.localName === "iframe" && node.contentDocument);
      if (inside && holds(inside)) return true;
    }
    return false;
  };
  return holds(document);
}`;
export const WAIT_FOR = `function (text, gone, ms) {
  const done = () => {
    const shown = document.body ? document.body.innerText : "";
    return (text === null || shown.includes(text)) && (gone === null || !shown.includes(gone));
  };
  return new Promise((resolve) => {
    if (done()) return resolve(true);
    let looked = 0, later;
    const end = (met) => {
      observer.disconnect();
      removeEventListener("transitionend", look, true);
      clearTimeout(timer);
      clearTimeout(later);
      resolve(met);
    };
    const look = () => {
      clearTimeout(later);
      later = undefined;
      if (done()) return end(true);
      looked = performance.now();
    };
    // A page also shows and hides by a class or a style, which it may change
    // every frame to move something: those are looked at ten times a second.
    const observer = new MutationObserver((records) => {
      if (performance.now() - looked >= 100 || records.some((each) => each.type !== "attributes")) look();
      else later ??= setTimeout(look, 100);
    });
    observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    addEventListener("transitionend", look, true);
    const timer = setTimeout(() => end(done()), ms);
  });
}`;
/** Starts a quiet watcher in Browser's isolated world: tracks the latest
 * DOM mutation or scroll timestamp with no in-page setTimeout, so background
 * tabs are never throttled to 1,000 ms and no CDP evaluate sits open across waits.
 * Text or an attribute that was changing without a break for a second before
 * the action, begun `ago` ms ago (a clock, a ticker, an animation), is the
 * page's own, and never waited for. An element that comes or goes always is. */
export const WATCH_QUIET = `function (ago) {
  const key = Symbol.for("browser.quiet");
  if (window[key]) return window[key].start(ago);
  // Since when each part of a node (its text, one attribute)
  // changes without a break, and when it last did. A second without one is
  // a break: reading a huge page holds its scripts for most of that.
  const beats = new WeakMap();
  let began, asked, last, active;
  // When something of the page's own last changed.
  let steadyAt = -Infinity;
  // What changed since the page last came to rest and isn't its own: once
  // quiet it is at rest too, and starts over.
  const waited = new Set();
  const busy = () => {
    last = performance.now();
    active = true;
  };
  const isElement = (node) => node.nodeType === 1;
  const observer = new MutationObserver((records) => {
    const now = performance.now();
    // No action came for 20 s: the page is let be.
    if (now - asked > 20000) return entry.stop();
    let own = true;
    for (const record of records) {
      const { target, type, attributeName } = record;
      if (type === "childList" && [...record.addedNodes, ...record.removedNodes].some(isElement)) {
        own = false;
        continue;
      }
      if (!beats.has(target)) beats.set(target, new Map());
      const parts = beats.get(target);
      const part = attributeName ?? type;
      let beat = parts.get(part);
      if (!beat || now - beat.at >= 1000) parts.set(part, (beat = { from: now }));
      beat.at = now;
      if (beat.from <= began - 1000) {
        steadyAt = now;
        continue;
      }
      waited.add(beat);
      own = false;
    }
    if (!own) busy();
  });
  const entry = {
    start(ago) {
      last = asked = performance.now();
      began = last - ago;
      active = false;
      // What the action changed already, as its input landed, stays waited for.
      for (const beat of waited) {
        if (beat.from > began - 1000) continue;
        steadyAt = Math.max(steadyAt, beat.at);
        waited.delete(beat);
      }
    },
    read(needMs, activeNeedMs) {
      const now = performance.now();
      const idle = now - last;
      const done = idle >= (active ? activeNeedMs : needMs);
      if (done) {
        for (const beat of waited) beat.at = -Infinity;
        waited.clear();
      }
      // It stays only on a page that changes by itself, to know that from what the next action does.
      if (done && now - steadyAt > 1000) entry.stop();
      return { done, idle, active, steady: steadyAt > began - activeNeedMs };
    },
    stop() {
      observer.disconnect();
      removeEventListener("scroll", busy, true);
      delete window[key];
    },
  };
  entry.start(ago);
  observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  // A page on screen scrolls by a key smoothly, a frame at a time: it is
  // quiet once it stops, not while the scroll is still on its way.
  addEventListener("scroll", busy, true);
  window[key] = entry;
}`;

/** Reads the quiet watcher started by WATCH_QUIET: done once
 * `idle >= (active ? activeNeedMs : needMs)`, and `steady` while the page's
 * own changes, not waited for, go on. */
export const POLL_QUIET = `function (needMs, activeNeedMs) {
  const entry = window[Symbol.for("browser.quiet")];
  return entry ? entry.read(needMs, activeNeedMs ?? needMs) : { done: true, idle: needMs, active: false, steady: false };
}`;

/** Whether nothing came into the page, went or changed its words since this
 * last ran there: false the first time. What it watches with ends at the
 * first change, so a page asked no more is left with nothing. */
export const CONTENT_QUIET = `function () {
  const key = Symbol.for("browser.content");
  const quiet = window[key] !== undefined && !window[key].changed;
  if (window[key]) window[key].observer.disconnect();
  const watch = { changed: false };
  watch.observer = new MutationObserver(() => {
    watch.changed = true;
    watch.observer.disconnect();
  });
  watch.observer.observe(document, { subtree: true, childList: true, characterData: true });
  window[key] = watch;
  return quiet;
}`;

/** What a development build says draws the point (x, y) of the page's view:
 * the nearest component with a name (React's, Vue's or Svelte's), and the
 * file and line where the build gives them. Run in the page's own world, as
 * those frameworks keep it there, so what it answers is the page's word:
 * bounded, data. At most 40 elements up, and 100 components in all. */
export const SOURCE_AT = `function (x, y) {
  const text = (value, most) => typeof value === "string" && value ? value.slice(0, most) : undefined;
  const line = (value) => Number.isInteger(value) && value > 0 && value < 10000000 ? value : undefined;
  const named = (type) => type && (typeof type === "function" || typeof type === "object") ? text(type.displayName || type.name, 200) : undefined;
  let node = document.elementFromPoint(x, y);
  let seen = 0;
  for (let up = 0; node && up < 40; node = node.parentElement, up += 1) {
    const fiberKey = Object.keys(node).find((key) => key.startsWith("__reactFiber$"));
    if (fiberKey)
      for (let fiber = node[fiberKey]; fiber && seen < 100; fiber = fiber.return, seen += 1) {
        const component = named(fiber.type);
        if (!component) continue;
        const source = fiber._debugSource;
        return { component, file: text(source && source.fileName, 500), line: line(source && source.lineNumber) };
      }
    const vue = node.__vueParentComponent;
    if (vue && vue.type) return { component: text(vue.type.name || vue.type.__name, 200), file: text(vue.type.__file, 500) };
    const svelte = node.__svelte_meta;
    if (svelte && svelte.loc) return { file: text(svelte.loc.file, 500), line: line(svelte.loc.line) };
  }
  return null;
}`;

/** Floats the page's video in picture in picture, or brings it back: the one
 * playing (the largest), else the largest that can. Answers "entered",
 * "left", or "none" with no video that can float. Run with the person's
 * gesture, as the page's own button would. */
export const PICTURE_IN_PICTURE = `async function () {
  if (document.pictureInPictureElement) {
    await document.exitPictureInPicture();
    return "left";
  }
  const area = (video) => video.clientWidth * video.clientHeight;
  const videos = [...document.querySelectorAll("video")]
    .filter((video) => video.readyState > 0 && !video.disablePictureInPicture)
    .sort((a, b) => area(b) - area(a));
  const video = videos.find((each) => !each.paused) ?? videos[0];
  if (!video) return "none";
  await video.requestPictureInPicture();
  return "entered";
}`;
