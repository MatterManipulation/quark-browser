// What kind of risky file a download is, for the words the person reads:
// Matter flags a download risky and names it safely; Browser says which.
// And the name a file of a page is first given. Pure, for the window as for
// the backend.
import { tabSite } from "./addresses.js";
import { safeFileName } from "./policy.js";

const PROGRAM = new Set([
  ".app",
  ".apk",
  ".appimage",
  ".bat",
  ".cmd",
  ".com",
  ".command",
  ".cpl",
  ".deb",
  ".dmg",
  ".exe",
  ".hta",
  ".jar",
  ".js",
  ".jse",
  ".lnk",
  ".msi",
  ".msix",
  ".pkg",
  ".ps1",
  ".rpm",
  ".scr",
  ".sh",
  ".vbs",
  ".workflow",
]);
const ARCHIVE = new Set([
  ".7z",
  ".bz2",
  ".gz",
  ".iso",
  ".rar",
  ".tar",
  ".tgz",
  ".xz",
  ".zip",
  ".zst",
]);

/** A program or an archive, by its name. */
export function flagOf(name: string): "program" | "archive" | undefined {
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot).toLowerCase() : "";
  if (PROGRAM.has(extension)) return "program";
  if (ARCHIVE.has(extension)) return "archive";
  return undefined;
}

/** The name a file of a page (its picture, its recording) is first given:
 * its site, the day and the time, as a screenshot's is
 * ("example.com 2026-11-10 at 22.55.12.png"). */
export function pageFileName(url: string, at: Date, extension: string): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  const time = `${two(at.getHours())}.${two(at.getMinutes())}.${two(at.getSeconds())}`;
  return safeFileName(`${tabSite(url) || "Page"} ${day} at ${time}.${extension}`);
}
