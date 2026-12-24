import { chromium } from "playwright-core";
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const b = await chromium.launch({ executablePath: exe });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.addInitScript(() => { (window as any).__TANDEM__ = { port: 7431, token: "dev" }; localStorage.setItem("tandem.onboarded", "1"); });
await p.goto("http://localhost:5183/?fake=1#/canvas"); await p.waitForSelector(".sidebar"); await p.waitForTimeout(1200);
await p.evaluate(() => { location.hash = "#/focus"; }); await p.waitForTimeout(900);
const at = () => p.evaluate(() => { const a = document.activeElement as HTMLElement; const pane = a?.closest("[data-pane], .focus-pane, section"); return `${a?.tagName}.${a?.className?.toString().slice(0, 40)} "${(a?.getAttribute("aria-label") ?? a?.textContent ?? "").slice(0, 30)}" pane=${pane?.className?.toString().slice(0, 30)}:${pane?.querySelector("header, .pane-title")?.textContent?.slice(0, 25)}`; });
console.log("start", await at());
const tip = p.getByRole("button", { name: "Got it" }); if (await tip.isVisible()) await tip.click(); await p.waitForTimeout(300);
console.log("after tip", await at());
for (const k of (process.argv[2] ?? "Escape,ArrowRight,ArrowRight,ArrowLeft,ArrowLeft,ArrowLeft,f").split(",")) { await p.keyboard.press(k); await p.waitForTimeout(400); console.log(k, await at()); }
await b.close();
