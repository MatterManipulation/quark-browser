// The field a press on New tab gives the focus on a phone, until the tab's own
// address is there to take it: an iPhone's keyboard comes only for a focus given
// in the press itself, and stays as it goes on from one field to another.
import { createContext, type ReactNode, useContext, useRef, useState } from "react";

/** Elsewhere a focus brings the keyboard whenever it comes: the address takes it itself. */
const onIphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

const NewTabFieldContext = createContext({
  /** In the press itself: it takes the focus, where it is to (whether it has it). */
  hold: (): boolean => false,
  /** What was typed in it, once, for the address that took the focus from it. */
  typed: (): string => "",
  /** No tab came: the focus goes back to what had it. */
  giveBack: () => {},
});

export const useNewTabField = () => useContext(NewTabFieldContext);

/** Draws `children` and the field beside them, not in them: Matter moves the
 * focus as its pages change, and takes it from the page that goes. */
export function NewTabField({ children }: { children: ReactNode }) {
  const field = useRef<HTMLInputElement>(null);
  const from = useRef<Element | null>(null);
  const [acts] = useState(() => {
    const typed = () => {
      const own = field.current;
      if (!own) return "";
      const text = own.value;
      own.value = "";
      own.hidden = true;
      return text;
    };
    return {
      hold: () => {
        const own = field.current;
        if (!own || !onIphone()) return false;
        if (document.activeElement === own) return true;
        from.current = document.activeElement;
        // Nothing of an earlier press, whose tab never took it.
        own.value = "";
        own.hidden = false;
        own.focus({ preventScroll: true });
        return true;
      },
      typed,
      giveBack: () => {
        const own = field.current;
        if (own && document.activeElement === own) {
          // Not in TypeScript's own `FocusOptions` yet: a finger's press shows no ring.
          const quiet = { preventScroll: true, focusVisible: false };
          if (from.current instanceof HTMLElement) from.current.focus(quiet);
          own.blur();
        }
        typed();
      },
    };
  });
  return (
    <NewTabFieldContext.Provider value={acts}>
      {children}
      <input
        ref={field}
        hidden
        className="browser-new-tab-field"
        aria-label="Address and search"
        enterKeyHint="go"
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
      />
    </NewTabFieldContext.Provider>
  );
}
