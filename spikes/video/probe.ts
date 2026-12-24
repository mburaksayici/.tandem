// Throwaway: screenshot a few states of the sandbox UI and list their controls.
import { chromium } from "playwright-core";
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const b = await chromium.launch({ executablePath: exe });
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
await p.addInitScript(() => { (window as any).__TANDEM__ = { port: 7431, token: "dev" }; localStorage.setItem("tandem.onboarded", "1"); localStorage.setItem("tandem.settings", JSON.stringify({ theme: "dark" })); });
await p.goto("http://localhost:5183/?fake=1&ghfake=1#/canvas"); await p.waitForSelector(".sidebar"); await p.waitForTimeout(1500);
for (const s of (process.argv[2] ?? "canvas,focus").split(",")) {
  await p.evaluate((h) => { location.hash = `#/${h}`; }, s); await p.waitForTimeout(1500);
  await p.screenshot({ path: `/tmp/tandem-video/probe-${s}.png` });
  console.log(s, JSON.stringify(await p.evaluate(() => [...document.querySelectorAll("main button, .topbar button, [role=button]")].slice(0, 40).map((e) => `${e.className}|${(e.textContent ?? "").trim().slice(0, 30)}|${e.getAttribute("aria-label") ?? ""}`))));
}
await b.close();
