// Each of Browser's windows has an id of its own, which it tells Browser's
// backend as it opens and closes (`present`). Which window shows a page, and
// which comes forward to a tab, is Matter's alone to say (`oneWindow`).
import { useState } from "react";

let made = 0;

/** This window's id for Browser's backend, for as long as it is drawn. */
export function useWindowId() {
  const [id] = useState(() => `w${++made}`);
  return id;
}
