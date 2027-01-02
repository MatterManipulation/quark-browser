// The address bar: the page's address while the person reads it, and what
// they type, with their open tabs and the pages they visited suggested as
// they go. Enter opens the highlighted one, Escape puts the address back.
import { useRead } from "@matter/sdk/window";
import { useContext, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isLocalHost, shownAddress } from "../src/addresses.js";
import { SEARCH_ENGINES, type SearchEngine } from "../src/model.js";
import { browserService, type Suggestion } from "../src/service.js";
import { Icon, type IconName } from "./icons.js";
import { Hung, OverPageContext } from "./over.js";

const ICONS: Record<Suggestion["kind"], IconName> = {
  go: "globe",
  search: "search",
  tab: "tab",
  page: "history",
};

export function AddressBar({
  url,
  engine,
  focusRequest,
  typed: typedBefore,
  profile,
  onGo,
  onSwitch,
  chip,
  fixed = false,
  fills = false,
}: {
  /** The page's address; empty on a new tab. */
  url: string;
  engine: SearchEngine;
  /** Changes when something asks the bar to take focus, as a new tab does. */
  focusRequest: number;
  /** What was typed for it before it was there, asked once it has the focus. */
  typed?: () => string;
  /** The profile whose open tabs and history supply suggestions. */
  profile: string | undefined;
  /** Goes to an address or search: `text` as typed, or a suggestion's `url`. */
  onGo(to: { text: string } | { url: string }): void;
  onSwitch(tab: string): void;
  /** The profile's chip, at the bar's start. */
  chip?: React.ReactNode;
  /** An address to read and copy, not to go by: nothing typed goes anywhere. */
  fixed?: boolean;
  /** At a phone's foot: the suggestions fill the page over it. */
  fills?: boolean;
}) {
  const over = useContext(OverPageContext);
  const [text, setText] = useState<string | undefined>();
  // What was typed, which suggestions are for; none once they're put away.
  const [typed, setTyped] = useState<string | undefined>();
  const [chosen, setChosen] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  /** The wait after a blur, ended with the bar so it never fires after it. */
  const lettingGo = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(lettingGo.current), []);
  // The suggestions hang across the toolbar the bar sits in, so an address
  // squeezed beside its buttons still lists them readably.
  const toolbar = useMemo(
    () => ({
      get current() {
        return bar.current?.parentElement ?? null;
      },
    }),
    [],
  );
  const list = useId();
  const editing = text !== undefined;
  const suggested = useRead(
    browserService.suggest,
    typed?.trim() && profile ? { text: typed, profile } : undefined,
  );
  // While the next come, the ones for what was typed a key before stay.
  const items =
    suggested.kind === "ready"
      ? suggested.value
      : suggested.kind === "loading"
        ? (suggested.last ?? [])
        : [];

  useEffect(() => {
    if (focusRequest === 0) return;
    input.current?.focus();
    input.current?.select();
  }, [focusRequest]);

  // A page that moves on while the person isn't typing shows its new address.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only as the address moves, never as typing ends.
  useEffect(() => {
    if (document.activeElement !== input.current) setText(undefined);
    // A new tab comes a moment after the bar took focus for it: it starts
    // empty, but for what was typed since.
    else if (!url && typed === undefined) setText("");
  }, [url]);

  // After that, so what was typed before the bar was there stays in it.
  const goOn = useEffectEvent(() => {
    const before = typedBefore?.();
    if (before) type(before);
  });
  useEffect(() => {
    if (focusRequest !== 0) goOn();
  }, [focusRequest]);

  const type = (value: string) => {
    setText(value);
    setTyped(value);
    setChosen(0);
  };

  const done = () => {
    setText(undefined);
    setTyped(undefined);
    input.current?.blur();
  };

  const pick = (item: Suggestion | undefined) => {
    if (!item) {
      if (text?.trim()) onGo({ text: text.trim() });
    } else if (item.kind === "tab") onSwitch(item.id);
    else onGo({ url: item.url });
    done();
  };

  const shown = shownAddress(url);
  const insecure = (() => {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "http:" && !isLocalHost(parsed.hostname);
    } catch {
      return false;
    }
  })();
  const open = editing && items.length > 0;
  const suggestions = open && (
    <div id={list} role="listbox" aria-label="Suggestions" className="browser-suggestions">
      {items.map((item, index) => (
        <div
          key={`${item.kind}-${item.kind === "tab" ? item.id : item.url}`}
          id={`${list}-${index}`}
          role="option"
          aria-selected={index === chosen}
          tabIndex={-1}
          className={`browser-suggestion${index === chosen ? " chosen" : ""}`}
          onMouseMove={() => setChosen(index)}
          onMouseDown={(event) => {
            event.preventDefault();
            pick(item);
          }}
        >
          <Icon name={ICONS[item.kind]} size={15} />
          <SuggestionText item={item} engine={engine} />
        </div>
      ))}
    </div>
  );

  return (
    <div
      className={`browser-address${editing ? " editing" : ""}`}
      data-fills={fills ? "" : undefined}
      ref={bar}
    >
      {chip}
      <div className="browser-address-field">
        <input
          ref={input}
          readOnly={fixed}
          className="browser-address-input"
          enterKeyHint="go"
          aria-label="Address and search"
          placeholder={`Search ${SEARCH_ENGINES[engine].title} or type an address`}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${list}-${chosen}` : undefined}
          value={editing ? text : url}
          onFocus={(event) => {
            if (!editing) setText(url);
            event.currentTarget.select();
          }}
          onBlur={() => {
            // A click on a suggestion lands before the bar lets go.
            clearTimeout(lettingGo.current);
            lettingGo.current = setTimeout(() => {
              if (document.activeElement !== input.current) {
                setText(undefined);
                setTyped(undefined);
              }
            }, 120);
          }}
          onChange={(event) => type(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && open) {
              event.preventDefault();
              setChosen((at) => (at + 1) % items.length);
            } else if (event.key === "ArrowUp" && open) {
              event.preventDefault();
              setChosen((at) => (at - 1 + items.length) % items.length);
            } else if (event.key === "Enter") {
              event.preventDefault();
              if (!fixed) pick(open ? items[chosen] : undefined);
            } else if (event.key === "Escape") {
              event.preventDefault();
              if (open) setTyped(undefined);
              else done();
            }
          }}
        />
        {!editing && url && (
          <div className="browser-address-shown" aria-hidden="true">
            {insecure && <span className="browser-address-insecure">Not secure</span>}
            <span className="browser-address-host">{shown.host}</span>
            <span className="browser-address-rest">{shown.rest}</span>
          </div>
        )}
      </div>
      {fills
        ? over && suggestions && createPortal(suggestions, over)
        : suggestions && <Hung anchor={toolbar}>{suggestions}</Hung>}
    </div>
  );
}

function SuggestionText({ item, engine }: { item: Suggestion; engine: SearchEngine }) {
  switch (item.kind) {
    case "go":
      return <span className="browser-suggestion-main">{item.url}</span>;
    case "search":
      return (
        <span className="browser-suggestion-main">
          {item.query}
          <span className="browser-suggestion-aside"> · Search {SEARCH_ENGINES[engine].title}</span>
        </span>
      );
    case "tab":
    case "page": {
      const shown = shownAddress(item.url);
      return (
        <>
          <span className="browser-suggestion-main">
            {item.title || `${shown.host}${shown.rest}`}
          </span>
          <span className="browser-suggestion-aside">
            {item.kind === "tab" ? "Switch to tab" : `${shown.host}${shown.rest}`}
          </span>
        </>
      );
    }
  }
}
