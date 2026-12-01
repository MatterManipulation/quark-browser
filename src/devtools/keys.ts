// The keys an agent presses by name, and the scroll Chromium's own keys make.
/** The DOM's key codes for keys an agent presses by name. */
export const KEYS: Record<string, { keyCode: number; text?: string }> = {
  Enter: { keyCode: 13, text: "\r" },
  Tab: { keyCode: 9 },
  Escape: { keyCode: 27 },
  Backspace: { keyCode: 8 },
  Delete: { keyCode: 46 },
  ArrowUp: { keyCode: 38 },
  ArrowDown: { keyCode: 40 },
  ArrowLeft: { keyCode: 37 },
  ArrowRight: { keyCode: 39 },
  Home: { keyCode: 36 },
  End: { keyCode: 35 },
  PageUp: { keyCode: 33 },
  PageDown: { keyCode: 34 },
  " ": { keyCode: 32, text: " " },
  Space: { keyCode: 32, text: " " },
};
/** How long a scroll key's own scroll gets before Browser makes it: several
 * frames, enough for a long page built for testing, in a window on screen.
 * A page slower than that to start scrolling may get a second scroll,
 * harmless and shown in the reply's "Scrolled to"; a longer wait would slow
 * every key. */
export const SCROLL_KEY_WAIT_MS = 80;
export const MODIFIER_BITS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 } as const;

/**
 * SCROLL_KEYS_SCROLL: on a Mac window on screen,
 * Chromium scrolls by Home, End, Page Up, Page Down, Space and the arrows
 * through its own input router, which a key Matter sends straight to the
 * page never passes: the page hears the key and doesn't move. So when an
 * agent presses one, nothing in focus takes it (a field, a list, a slider,
 * a button's Space), the page doesn't stop it, and nothing scrolled, Browser
 * scrolls as the key would with a wheel, real input the page sees, at the
 * scroller holding the focus, else the page. Each key's distance, from the
 * scroller as it is (`SCROLL_STATE`): what Chromium's own keys go.
 */
export const SCROLL_KEYS: Record<
  string,
  (to: { top: number; height: number; full: number }) => { dx: number; dy: number }
> = {
  Home: (to) => ({ dx: 0, dy: -to.top }),
  End: (to) => ({ dx: 0, dy: to.full - to.height - to.top }),
  PageDown: (to) => ({ dx: 0, dy: Math.round(to.height * 0.875) }),
  PageUp: (to) => ({ dx: 0, dy: -Math.round(to.height * 0.875) }),
  " ": (to) => ({ dx: 0, dy: Math.round(to.height * 0.875) }),
  Space: (to) => ({ dx: 0, dy: Math.round(to.height * 0.875) }),
  ArrowDown: () => ({ dx: 0, dy: 40 }),
  ArrowUp: () => ({ dx: 0, dy: -40 }),
  ArrowRight: () => ({ dx: 40, dy: 0 }),
  ArrowLeft: () => ({ dx: -40, dy: 0 }),
};

/** Where a scroll key would scroll, before it is pressed: the scroller
 * holding the focus (else the page), where it is, a point inside it in view,
 * and whether what has the focus takes the key itself. Watches the key for
 * the page stopping it. */
export const SCROLL_STATE = `(() => {
  let focus = document.activeElement;
  while (focus && focus.shadowRoot && focus.shadowRoot.activeElement) focus = focus.shadowRoot.activeElement;
  // What has the focus, as far as scroll keys go: a field takes them all
  // (its caret, its typing), a button its Space, a list or a slider its
  // arrows, Home and End.
  const role = (focus && focus.getAttribute("role")) || "";
  const takes = !focus ? "none"
    : /^input$/i.test(focus.localName) && /^(checkbox|radio|button|submit|reset|image|color|file)$/i.test(focus.type) ? "space"
    : /^input$/i.test(focus.localName) && /^range$/i.test(focus.type) ? "keys"
    : focus.isContentEditable || /^(input|textarea|select)$/i.test(focus.localName) || /^(textbox|combobox|searchbox)$/.test(role) ? "all"
    : /^(button|summary)$/i.test(focus.localName) || role === "button" ? "space"
    : /^(slider|spinbutton|listbox|option|menu|menubar|menuitem|tab|tablist|tree|treeitem|grid|radiogroup|radio)$/.test(role) || /^(audio|video)$/i.test(focus.localName) ? "keys"
    : "none";
  const scrolls = (element) => {
    const style = getComputedStyle(element);
    return /(auto|scroll)/.test(style.overflowY + style.overflowX) && (element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth);
  };
  let scroller = focus && focus !== document.body ? focus : null;
  while (scroller && scroller !== document.documentElement && !scrolls(scroller)) scroller = scroller.parentElement;
  const page = !scroller || scroller === document.documentElement || scroller === document.body;
  const element = page ? document.scrollingElement || document.documentElement : scroller;
  const box = page ? { left: 0, top: 0, right: innerWidth, bottom: innerHeight } : element.getBoundingClientRect();
  const x = (Math.max(0, box.left) + Math.min(innerWidth, box.right)) / 2;
  const y = (Math.max(0, box.top) + Math.min(innerHeight, box.bottom)) / 2;
  window[Symbol.for("matter.scroll")] = { element, stopped: false };
  addEventListener("keydown", (event) => setTimeout(() => {
    const watch = window[Symbol.for("matter.scroll")];
    if (watch) watch.stopped = event.defaultPrevented;
  }), { once: true });
  return { takes, x, y, top: element.scrollTop, left: element.scrollLeft, height: page ? innerHeight : element.clientHeight, full: element.scrollHeight };
})()`;

/** The scroller SCROLL_STATE found, where it is now, and whether the page stopped the key. */
export const SCROLL_AFTER = `(() => {
  const watch = window[Symbol.for("matter.scroll")];
  delete window[Symbol.for("matter.scroll")];
  return watch ? { top: watch.element.scrollTop, left: watch.element.scrollLeft, stopped: watch.stopped } : null;
})()`;
export const modifierBits = (modifiers: readonly (keyof typeof MODIFIER_BITS)[] = []) =>
  modifiers.reduce((bits, name) => bits | MODIFIER_BITS[name], 0);
