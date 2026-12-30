// What an address is to Browser: what the address bar opens for what was
// typed, which schemes a page may reach, a page's site, and how an address
// reads. Pure, and the one owner of these rules.
import { SEARCH_ENGINES, type SearchEngine } from "./model.js";
import { PAGE_LIMITS } from "./pages/model.js";

/** Schemes no page, person or agent opens in Browser: they reach the
 * computer's files, run script in the address bar, or show Chromium's own
 * pages. */
const REFUSED_SCHEMES = new Set([
  "about",
  "blob",
  "chrome",
  "chrome-extension",
  "chrome-untrusted",
  "data",
  "devtools",
  "file",
  "filesystem",
  "javascript",
  "view-source",
  "ws",
  "wss",
]);

/** Where an address leads. */
export type Destination =
  /** A web page, opened in the tab. */
  | { kind: "web"; url: string }
  /** Another app on the computer (`mailto:`, `zoommtg:`), opened only once the person says so. */
  | { kind: "app"; url: string }
  /** Never opened. */
  | { kind: "refused"; scheme: string };

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;

/** Where `url`, a whole address with its scheme, leads. */
export function destinationOf(url: string): Destination {
  const scheme = SCHEME.exec(url)?.[1]?.toLowerCase();
  if (!scheme || url.length > PAGE_LIMITS.urlChars)
    return { kind: "refused", scheme: scheme ?? "" };
  if (scheme === "http" || scheme === "https") {
    const parsed = parsedUrl(url);
    return parsed?.hostname ? { kind: "web", url: parsed.href } : { kind: "refused", scheme };
  }
  if (REFUSED_SCHEMES.has(scheme)) return { kind: "refused", scheme };
  return { kind: "app", url };
}

const parsedUrl = (text: string) => {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
};

/** A page a development server on this computer serves: http or https at
 * exactly localhost, 127.x.x.x or [::1], never a name that resolves there,
 * a local network's or a file. Only such a page is asked what component a
 * note is on. */
export function isDevPage(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return (
      (protocol === "http:" || protocol === "https:") &&
      (hostname === "localhost" ||
        hostname === "[::1]" ||
        /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname))
    );
  } catch {
    return false;
  }
}

/** A host that is this computer, or a name only a local network resolves. */
export function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "::1" ||
    host === "0.0.0.0" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
/** `host`, `host:port` or either with a path, as people type an address. */
const HOSTLIKE = /^(\[[0-9a-f:.]+\]|[^\s/?#:@[\]]+)(:\d{1,5})?([/?#]\S*)?$/i;

/** What the address bar opens for what the person typed: an address, with
 * `https://` assumed (`http://` for this computer and local names), or a
 * search with their engine. */
export function addressOf(typed: string, engine: SearchEngine): Destination {
  const text = typed.trim();
  if (!text) return { kind: "refused", scheme: "" };
  // A whole web address is one, spaces and all.
  if (/^https?:\/\//i.test(text)) return destinationOf(text);
  const host = HOSTLIKE.exec(text);
  // `localhost:3000` reads as a scheme to URL; a port after a host is a port.
  if (host && !/\s/.test(text)) {
    const name = host[1] ?? "";
    const local = isLocalHost(name) || IPV4.test(name) || name.startsWith("[");
    if (local || /\.[a-z][a-z0-9-]{1,62}$/i.test(name) || /\.xn--[a-z0-9-]+$/i.test(name)) {
      const scheme = isLocalHost(name) || (IPV4.test(name) && privateIpv4(name)) ? "http" : "https";
      const found = destinationOf(`${scheme}://${text}`);
      if (found.kind === "web") return found;
    }
  }
  if (SCHEME.test(text) && !/\s/.test(text)) return destinationOf(text);
  return { kind: "web", url: searchUrl(engine, text) };
}

const privateIpv4 = (ip: string) =>
  /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);

export const searchUrl = (engine: SearchEngine, query: string) =>
  SEARCH_ENGINES[engine].url.replace("%s", encodeURIComponent(query.trim()));

/** A page's site: its exact `scheme://host:port`, as answers about it are
 * kept. None for an address that has no site of its own. */
export function siteOf(url: string): string | undefined {
  const parsed = parsedUrl(url);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return undefined;
  return parsed.origin;
}

/** A site exactly, as answers about sites and Matter's directives name it:
 * `scheme://host:port`, the port said even when it is the scheme's own. */
export function exactSite(url: string): string | undefined {
  const parsed = parsedUrl(url);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return undefined;
  const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  return `${parsed.protocol}//${parsed.hostname}:${port}`;
}

/** A site as the person reads it: its host, with the port when it has one,
 * and the scheme only when it isn't https. */
export function siteName(site: string): string {
  const parsed = parsedUrl(site);
  if (!parsed) return site;
  return parsed.protocol === "https:" ? parsed.host : `${parsed.protocol}//${parsed.host}`;
}

/** An address as the bar shows it while the person isn't typing: the host and
 * the rest, which the window draws quieter. */
export function shownAddress(url: string): { host: string; rest: string } {
  const parsed = parsedUrl(url);
  if (!parsed?.host) return { host: url, rest: "" };
  const host = parsed.host.replace(/^www\./, "");
  const rest = `${parsed.pathname === "/" ? "" : parsed.pathname}${parsed.search}${parsed.hash}`;
  return {
    host: parsed.protocol === "http:" && !isLocalHost(parsed.hostname) ? `http://${host}` : host,
    rest: safeDecode(rest),
  };
}

const safeDecode = (text: string) => {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
};

/** An email address, as titles put the signed-in person's. */
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
/** A title that carries a one-time code says so in words like these. */
const SAYS_CODE = /\b(?:code|verification|verify|otp|passcode|pin|2fa|one-time|security)\b/i;
/** A code: four to eight digits, maybe in two groups ("123 456"), standing alone. */
const CODE = /(?<![\w#.,])\d{3,4}[ -]?\d{1,4}(?![\w.,])/g;

/**
 * A page's title as Browser shows it, everywhere it shows one (its tabs, its
 * window's name, Matter's palette, what agents list): the page's own words
 * on one line, without what a site puts in a title that isn't the page's
 * name, the person's email address and, where the title says it holds one,
 * a one-time code. The page's address stands in when nothing is left.
 */
export function titleOf(title: string, url: string): string {
  let shown = title.replace(/\s+/g, " ").replace(EMAIL, "");
  if (SAYS_CODE.test(shown))
    shown = shown.replace(CODE, (code) => (/\d{4}/.test(code.replace(/[ -]/, "")) ? "•••" : code));
  // What a removed address leaves: separators with nothing between them.
  shown = shown
    .replace(/(\s*[-–—|·:]\s*)(?:[-–—|·:]\s*)+/g, "$1")
    .replace(/^[\s\-–—|·:]+|[\s\-–—|·:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (shown) return shown;
  const { host, rest } = shownAddress(url);
  return url === "about:blank" ? "New tab" : `${host}${rest}`;
}

/** A tab's site as it shows beside its title: the host's name, without
 * www or a port. */
export function tabSite(url: string): string {
  const parsed = parsedUrl(url);
  return parsed?.hostname ? parsed.hostname.replace(/^www\./, "") : "";
}

/** A site as one letter and one of the theme's six hues: the first letter or
 * digit of its host, coloured by it (FNV-1a). An address with no name of its
 * own (`127.0.0.1:5173`, `localhost:3000`) has its page's title's letter, and
 * its port's part in the colour, so two servers on one computer differ. */
export function siteLetter(url: string, title: string): { letter: string; hue: number } {
  const parsed = parsedUrl(url);
  const nameless =
    !parsed?.hostname || parsed.hostname === "localhost" || /^\[|^[\d.]+$/.test(parsed.hostname);
  const of = nameless ? (parsed?.host ?? url) : tabSite(url);
  const [letter = ""] = /[\p{L}\p{N}]/u.exec(nameless ? titleOf(title, url) : of) ?? [];
  let hash = 0x811c9dc5;
  for (const char of of) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193);
  return { letter: letter.toUpperCase(), hue: ((hash >>> 0) % 6) + 1 };
}
