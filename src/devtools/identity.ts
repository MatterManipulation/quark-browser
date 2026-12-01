// Whom Browser tells a page it is: Chrome, of the Chromium it runs on, in its
// user agent and its client hints alike.
/** A browser's user agent as Chrome's own says it: the app's and Electron's
 * names taken out, and Chrome's version cut to its major as Chrome's own
 * user agent has it, so sites serve the page they serve Chrome. */
export function chromeAgent(agent: string): string {
  return agent
    .replace(/ (?!(?:AppleWebKit|Chrome|Safari|Mobile)\/)[A-Za-z][\w.-]*\/[\w.-]+/g, "")
    .replace(/Chrome\/(\d+)[\d.]*/, "Chrome/$1.0.0.0")
    .replace(/\s+/g, " ")
    .trim();
}

/** What a page says of its browser, read in it before Browser says otherwise. */
export interface PageIdentity {
  agent: string;
  brands: readonly { brand: string; version: string }[];
  platform: string;
  mobile: boolean;
  hints?: {
    architecture?: string;
    bitness?: string;
    model?: string;
    platformVersion?: string;
    wow64?: boolean;
    fullVersionList?: readonly { brand: string; version: string }[];
  };
}

/** Reads `PageIdentity` in the page: its client hints where it has them. */
export const IDENTITY = `(async () => {
  const data = navigator.userAgentData;
  const hints = data
    ? await data
        .getHighEntropyValues(["architecture", "bitness", "model", "platformVersion", "wow64", "fullVersionList"])
        .catch(() => undefined)
    : undefined;
  return {
    agent: navigator.userAgent,
    brands: data ? data.brands : [],
    platform: data ? data.platform : "",
    mobile: data ? data.mobile : false,
    hints,
  };
})()`;

/** Chrome's own brand beside Chromium's, and the brand Chromium adds that
 * names no browser, which stands in when the page names none. */
const CHROME = "Google Chrome";
const CHROMIUM = "Chromium";
const NO_BRAND: { brand: string; major: string; full?: string } = {
  brand: "Not)A;Brand",
  major: "8",
};

/** The brand naming no browser, as the page had it: its exact name varies by version. */
const unbrandedOf = (page: PageIdentity): { brand: string; major: string; full?: string } => {
  const unbranded = page.brands.find((each) => each.brand !== CHROMIUM && each.brand !== CHROME);
  const unbrandedFull = page.hints?.fullVersionList?.find(
    (each) => each.brand === unbranded?.brand,
  );
  return unbranded
    ? {
        brand: unbranded.brand,
        major: unbranded.version,
        ...(unbrandedFull ? { full: unbrandedFull.version } : {}),
      }
    : NO_BRAND;
};

/** The page's platform, else the one its user agent names. */
const platformOf = (page: PageIdentity) =>
  page.platform ||
  (/Windows/.test(page.agent)
    ? "Windows"
    : /Macintosh/.test(page.agent)
      ? "macOS"
      : /Android/.test(page.agent)
        ? "Android"
        : /CrOS/.test(page.agent)
          ? "Chrome OS"
          : /Linux/.test(page.agent)
            ? "Linux"
            : "");

/**
 * The user agent and client hints Browser gives a page: Chrome's, of the
 * Chromium it runs on. Overriding the user agent alone empties the client
 * hints (navigator.userAgentData and the Sec-CH-UA headers), which Google's
 * sign-in, among others, refuses as an embedded browser; so the hints say
 * what the user agent says. Undefined when the user agent names no Chrome.
 */
export function chromeIdentity(page: PageIdentity) {
  const full = /Chrome\/(\d+(?:\.\d+){3})/.exec(page.agent)?.[1];
  const major = full?.split(".")[0];
  if (!full || !major) return undefined;
  const none = unbrandedOf(page);
  const platform = platformOf(page);
  const hints = page.hints ?? {};
  return {
    userAgent: chromeAgent(page.agent),
    userAgentMetadata: {
      brands: [
        { brand: none.brand, version: none.major },
        { brand: CHROMIUM, version: major },
        { brand: CHROME, version: major },
      ],
      fullVersionList: [
        { brand: none.brand, version: none.full ?? `${none.major}.0.0.0` },
        { brand: CHROMIUM, version: full },
        { brand: CHROME, version: full },
      ],
      platform,
      platformVersion: hints.platformVersion ?? "",
      architecture: hints.architecture ?? "",
      model: hints.model ?? "",
      mobile: page.mobile,
      bitness: hints.bitness ?? "",
      wow64: hints.wow64 ?? false,
    },
  };
}
