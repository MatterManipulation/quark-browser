// Browser's stand-in for Matter's web pages in a window test, telling any
// second place for a page that it shows in Browser.
import { testWebPages } from "@matter/testing";

export const webPages = () => testWebPages({ elsewhere: "Shown in Browser" });
