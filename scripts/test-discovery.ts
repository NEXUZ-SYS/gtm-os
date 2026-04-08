/**
 * Test script: Company discovery with Playwright scraping
 * Usage: npx tsx scripts/test-discovery.ts
 */
import { chromium } from "playwright";

const TEST_URLS = [
  "https://www.giraffas.com.br",
  "https://www.mcdonalds.com.br",
  "https://www.habbibs.com.br",
];

async function scrapeWithPlaywright(url: string): Promise<string | null> {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  try {
    console.log(`  Scraping ${url}...`);
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15000 });

    // Extract main text content
    const text = await page.evaluate(() => {
      // Remove scripts, styles, nav, footer
      const remove = document.querySelectorAll("script, style, nav, footer, header, iframe, noscript");
      remove.forEach((el) => el.remove());

      const body = document.querySelector("main") || document.body;
      return body?.innerText?.trim() || "";
    });

    console.log(`  ✓ Got ${text.length} chars from ${url}`);
    return text.length > 50 ? text.slice(0, 3000) : null;
  } catch (err) {
    console.error(`  ✗ Failed ${url}: ${err instanceof Error ? err.message : err}`);
    return null;
  } finally {
    await browser.close();
  }
}

async function main() {
  console.log("=== Company Discovery Test (Playwright) ===\n");

  for (const url of TEST_URLS) {
    const content = await scrapeWithPlaywright(url);
    if (content) {
      console.log(`  Preview: ${content.slice(0, 200).replace(/\n/g, " ")}...\n`);
    } else {
      console.log(`  No usable content\n`);
    }
  }

  console.log("=== Done ===");
}

main().catch(console.error);
