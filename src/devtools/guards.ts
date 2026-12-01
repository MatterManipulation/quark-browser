// What Browser adds to every document of a page before the page's own
// scripts: each keeps what is Browser's under a `Symbol.for` key no page's
// name meets, and tells Browser through console words kept out of the
// page's logs.
/**
 * What Chrome's own `window.chrome` holds on any page, which Electron's
 * leaves empty: `app`, `csi` and `loadTimes`. Google's sign-in refuses a
 * browser whose window.chrome lacks them ("This browser or app may not be
 * secure"), as it refuses one embedded in an app; Browser is the person's
 * own browser, so its pages get them, each where the page has none of its
 * own. Run in each document before its own scripts, with `window` bound.
 */
export const CHROME_GLOBALS = `(() => {
  const chrome = window.chrome;
  if (!chrome || typeof chrome !== "object") return;
  const seconds = () => Date.now() / 1000;
  if (!("app" in chrome))
    chrome.app = {
      isInstalled: false,
      InstallState: { DISABLED: "disabled", INSTALLED: "installed", NOT_INSTALLED: "not_installed" },
      RunningState: { CANNOT_RUN: "cannot_run", READY_TO_RUN: "ready_to_run", RUNNING: "running" },
      getDetails() { return null; },
      getIsInstalled() { return false; },
      runningState() { return "cannot_run"; },
    };
  if (!("csi" in chrome))
    chrome.csi = () => ({ startE: Date.now(), onloadT: Date.now(), pageT: 0, tran: 15 });
  if (!("loadTimes" in chrome))
    chrome.loadTimes = () => {
      const now = seconds();
      return {
        requestTime: now,
        startLoadTime: now,
        commitLoadTime: now,
        finishDocumentLoadTime: now,
        finishLoadTime: now,
        firstPaintTime: now,
        firstPaintAfterLoadTime: 0,
        navigationType: "Other",
        wasFetchedViaSpdy: true,
        wasNpnNegotiated: true,
        npnNegotiatedProtocol: "h2",
        wasAlternateProtocolAvailable: false,
        connectionInfo: "h2",
      };
    };
})()`;

/** What a page says, through its console, as a passkey request starts and
 * ends: Browser reads these, and keeps them out of the page's logs. */
export const PASSKEY_ASKED = "\u2063matter:passkey:asked";
export const PASSKEY_ENDED = "\u2063matter:passkey:ended";
/** The key, on `navigator.credentials`, of what ends a waiting passkey request. */
export const PASSKEY_STOP = "matter.passkey.stop";

/**
 * Browser can't reach the person's own passkeys (iCloud Keychain, a phone)
 * without an entitlement Apple grants slowly, and Chromium shows nothing
 * while a request waits for a security key, so a site's passkey step would
 * hang with no way past it. This wraps the page's passkey requests: each
 * tells Browser at once, which shows the person what it can and can't use,
 * and ends as a refusal when they choose another way, so the site offers its
 * own. Autofill's requests (mediation "conditional") are left alone. Run in
 * each document before its own scripts, with `window` bound.
 */
export const PASSKEY_GUARD = `(() => {
  const credentials = window.navigator && window.navigator.credentials;
  if (!credentials || typeof credentials.get !== "function") return;
  const debug = window.console.debug.bind(window.console);
  const stops = new Set();
  Object.defineProperty(credentials, Symbol.for(${JSON.stringify(PASSKEY_STOP)}), {
    value: () => {
      for (const stop of [...stops]) stop();
    },
  });
  for (const name of ["get", "create"]) {
    const original = credentials[name].bind(credentials);
    credentials[name] = (options) => {
      if (!options || !options.publicKey || options.mediation === "conditional") return original(options);
      const controller = new window.AbortController();
      const theirs = options.signal;
      if (theirs) {
        if (theirs.aborted) controller.abort(theirs.reason);
        else theirs.addEventListener("abort", () => controller.abort(theirs.reason), { once: true });
      }
      const stop = () =>
        controller.abort(new window.DOMException("The person chose another way to sign in.", "NotAllowedError"));
      stops.add(stop);
      debug(${JSON.stringify(PASSKEY_ASKED)});
      return original({ ...options, signal: controller.signal }).finally(() => {
        stops.delete(stop);
        debug(${JSON.stringify(PASSKEY_ENDED)});
      });
    };
  }
})()`;

/** What PROMPT_RETURNS_NULL tells Browser of a prompt the page asked, never the page's log. */
export const PROMPT_ASKED = "\u2063matter:prompt";
/**
 * A page's prompt() answers null, as a browser's does when the person
 * cancels it: Electron throws instead, before anyone could answer, which
 * pages don't expect. Browser hears what it asked (PROMPT_ASKED), so the
 * action that raised it can say so.
 */
export const PROMPT_RETURNS_NULL = `(() => {
  const debug = window.console.debug.bind(window.console);
  Object.defineProperty(window, "prompt", {
    configurable: true,
    writable: true,
    value: function prompt(message, defaultText) {
      debug(${JSON.stringify(PROMPT_ASKED)}, JSON.stringify({ message: String(message ?? ""), defaultText: String(defaultText ?? "") }));
      return null;
    },
  });
})()`;

/** What FULLSCREEN tells Browser, never the page's log. */
export const FULLSCREEN_ON = "\u2063matter:fullscreen:on";
export const FULLSCREEN_OFF = "\u2063matter:fullscreen:off";
/** Where Browser ends a page's full screen: `window[Symbol.for(FULLSCREEN_EXIT)]()`. */
export const FULLSCREEN_EXIT = "matter.fullscreen.exit";

/**
 * A page's full screen, in Browser's window: Matter refuses the browser's
 * own, which would fill Matter's whole page over its cards, so every page
 * runs this first. An element that asks fills the page, the page hears it
 * as it would, and Browser is told (FULLSCREEN_ON) to put its own parts
 * away. It ends as Chrome's does: the page's exit, Escape before the page
 * has it, the element leaving the page, or Browser (FULLSCREEN_EXIT). A
 * frame's own request stays refused: it would fill only its frame. CSS's
 * `:fullscreen` and a video's built-in full-screen button aren't reached.
 */
export const FULLSCREEN = `(() => {
  if (window !== window.top) return;
  const debug = window.console.debug.bind(window.console);
  const MARK = "data-matter-fullscreen";
  const style = document.createElement("style");
  style.textContent = "[" + MARK + "]{position:fixed!important;inset:0!important;width:100%!important;height:100%!important;min-width:0!important;min-height:0!important;max-width:none!important;max-height:none!important;margin:0!important;box-sizing:border-box!important;transform:none!important;z-index:2147483647!important}video[" + MARK + "]{object-fit:contain!important;background:#000}html:has([" + MARK + "]){overflow:hidden!important}";
  let held = null;
  let watch = null;
  const tell = (element) => {
    for (const type of ["fullscreenchange", "webkitfullscreenchange"])
      (element.isConnected ? element : document).dispatchEvent(new Event(type, { bubbles: true, composed: true }));
  };
  const leave = () => {
    const element = held;
    held = null;
    watch.disconnect();
    element.removeAttribute(MARK);
    style.remove();
    debug(${JSON.stringify(FULLSCREEN_OFF)});
    tell(element);
  };
  const enter = function () {
    if (!(this instanceof Element) || !this.isConnected)
      return Promise.reject(new TypeError("Failed to execute 'requestFullscreen' on 'Element': The element is not in a document."));
    if (held === this) return Promise.resolve();
    const before = held;
    if (before) before.removeAttribute(MARK);
    else {
      (document.head || document.documentElement).append(style);
      watch ??= new MutationObserver(() => { if (held && !held.isConnected) leave(); });
      watch.observe(document, { childList: true, subtree: true });
      debug(${JSON.stringify(FULLSCREEN_ON)});
    }
    held = this;
    this.setAttribute(MARK, "");
    tell(this);
    return Promise.resolve();
  };
  const exit = () => {
    if (!held) return Promise.reject(new TypeError("Failed to execute 'exitFullscreen' on 'Document': Document not active"));
    leave();
    return Promise.resolve();
  };
  const method = (proto, names, value) => {
    for (const name of names) Object.defineProperty(proto, name, { value, configurable: true, writable: true });
  };
  const getter = (names, get) => {
    for (const name of names) Object.defineProperty(Document.prototype, name, { get, configurable: true });
  };
  method(Element.prototype, ["requestFullscreen", "webkitRequestFullscreen", "webkitRequestFullScreen"], enter);
  if (window.HTMLVideoElement) method(HTMLVideoElement.prototype, ["webkitEnterFullscreen", "webkitEnterFullScreen"], enter);
  method(Document.prototype, ["exitFullscreen", "webkitExitFullscreen", "webkitCancelFullScreen"], exit);
  getter(["fullscreenElement", "webkitFullscreenElement", "webkitCurrentFullScreenElement"], () => held);
  getter(["fullscreenEnabled", "webkitFullscreenEnabled"], () => true);
  getter(["fullscreen", "webkitIsFullScreen"], () => !!held);
  window.addEventListener("keydown", (event) => {
    if (!held || event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    leave();
  }, true);
  Object.defineProperty(window, Symbol.for(${JSON.stringify(FULLSCREEN_EXIT)}), { value: () => { if (held) leave(); } });
})()`;

/**
 * Whether a document paints no background of its own (called on it): none on
 * its root or body, a colour or an image. Drawn on Browser's transparent
 * surface, such a page would show Matter's glass under text meant for a
 * browser's canvas.
 */
export const PLAIN_PAGE = `function () {
  const root = this.documentElement;
  if (!root) return false;
  const painted = (element) => {
    if (!element) return false;
    const style = getComputedStyle(element);
    const color = style.backgroundColor;
    const clear = !color || color === "transparent" || /^rgba\\(.*,\\s*0\\)$/.test(color);
    return !clear || (style.backgroundImage && style.backgroundImage !== "none");
  };
  return !painted(root) && !painted(this.body);
}`;
/**
 * A plain page (PLAIN_PAGE) given the canvas a browser paints under it, in
 * any of Matter's themes and wherever it is drawn: the colour of the scheme it
 * uses (`Canvas`), white, or dark when it declares a dark colour scheme. From
 * a sheet Browser adopts (no element of the page's own changes), checked as it
 * loads and again once it has. A page that paints its own background stays
 * exactly as it is.
 */
export const PAGE_WHITE = `(() => {
  if (window !== window.top) return;
  const mark = Symbol.for("matter.page-white");
  if (window[mark]) return;
  window[mark] = true;
  const plain = (${PLAIN_PAGE});
  let sheet = null;
  const apply = () => {
    if (!document.documentElement || !("adoptedStyleSheets" in document)) return;
    // Judged without Browser's own sheet, which would make it look painted.
    if (sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((each) => each !== sheet);
    if (!plain.call(document)) return;
    if (!sheet) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(":root { background-color: Canvas; }");
    }
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  };
  document.addEventListener("DOMContentLoaded", apply);
  window.addEventListener("load", apply);
  if (document.readyState !== "loading") apply();
})()`;
