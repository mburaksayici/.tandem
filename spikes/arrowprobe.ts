import { chromium } from "playwright-core";
const b = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
for (const hash of ["#/canvas", "#/history", "#/focus"]) {
  await p.goto("http://localhost:5173/" + hash); await p.waitForTimeout(3000); console.log((await p.content()).slice(0, 600));
  const who = () => p.evaluate(() => { const a = document.activeElement as HTMLElement; return a?.className + " | " + (a?.textContent ?? "").slice(0, 25); });
  await p.evaluate(() => (document.querySelector(".sidebar .side-item") as HTMLElement).focus());
  const log = [await who()];
  for (const k of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp"]) { await p.keyboard.press(k); await p.waitForTimeout(150); log.push(k + " -> " + await who()); }
  console.log(hash, log);
}
await b.close();
