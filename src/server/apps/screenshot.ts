// Screenshot of a running app with the system Chrome via playwright-core (no bundled browser download).
import { chromium } from "playwright-core";

/** Loads `url` headless at 1440x900 and writes a PNG to `file`. Throws if Chrome or the page fails. */
export async function screenshot(url: string, file: string): Promise<void> {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(url, { waitUntil: "load", timeout: 30_000 });
    await page.waitForTimeout(1500); // dev servers often paint after load (HMR client, data fetches)
    await page.screenshot({ path: file });
  } finally {
    await browser.close();
  }
}
