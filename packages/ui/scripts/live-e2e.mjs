/**
 * Live browser smoke: intake fixture → matrix locale-sort → three cards.
 * Run: node scripts/live-e2e.mjs  (from packages/ui, with vite + server up)
 */
import { chromium } from 'playwright';

const UI = process.env.UI_ORIGIN ?? 'http://localhost:5173';
const INTAKE_URL =
  'https://status.hashicorp.com/incidents/api-latency-elevated-us-east-1';

async function main() {
  const browser = await chromium.launch({
    headless: true,
    channel: 'chrome',
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });

  await page.goto(UI, { waitUntil: 'networkidle' });

  // Live mode (demo fixtures off by default)
  const demo = page.locator('label.demo-toggle', {
    hasText: 'Use demo fixtures',
  }).locator('input');
  if (await demo.isChecked()) await demo.uncheck();

  const health = page.locator('.health');
  await health.waitFor({ timeout: 10_000 });
  const healthText = await health.innerText();
  if (!/intake\s+live/i.test(healthText)) {
    throw new Error(`Health did not show intake live: ${healthText}`);
  }

  await page.locator('label.demo-toggle', { hasText: 'saved intake' })
    .locator('input')
    .check();

  await page.fill('#source-url', INTAKE_URL);
  await page.click('button:has-text("Fetch")');

  await page.locator('.panel', { hasText: 'Source' }).waitFor({ timeout: 15_000 });
  const sourceText = await page.locator('.panel').filter({ hasText: 'Source' }).first().innerText();
  if (!/elevated API latency|Terraform Cloud/i.test(sourceText)) {
    throw new Error(`Source card missing intake content: ${sourceText.slice(0, 400)}`);
  }

  await page.fill('.corpus-field__input', 'locale-sort');
  await page.click('button:has-text("Run matrix")');

  await page.locator('.panel', { hasText: 'Matrix' }).waitFor({ timeout: 20_000 });
  await page.locator('.panel', { hasText: 'Verdict' }).waitFor({ timeout: 20_000 });

  const matrixText = await page.locator('.panel').filter({ hasText: 'Matrix' }).first().innerText();
  const verdictText = await page
    .locator('.panel')
    .filter({ hasText: 'Verdict' })
    .first()
    .innerText();

  if (!/Locale|fail|pass/i.test(matrixText)) {
    throw new Error(`Matrix card unexpected: ${matrixText.slice(0, 400)}`);
  }
  if (!/Environment-attributed|env_attributed|fails under locale/i.test(verdictText)) {
    throw new Error(`Verdict card unexpected: ${verdictText.slice(0, 500)}`);
  }

  // control-passes → not_proven
  await page.fill('.corpus-field__input', 'control-passes');
  await page.click('button:has-text("Run matrix")');
  await page.waitForTimeout(500);
  await page.locator('.eyebrow--sage', { hasText: 'Not proven' }).waitFor({
    timeout: 20_000,
  });

  console.log(
    JSON.stringify(
      {
        ok: true,
        healthOk: true,
        sourceOk: true,
        matrixOk: true,
        verdictLocaleSort: 'env_attributed (eyebrow Environment-attributed)',
        verdictControlPasses: 'not_proven',
        pageErrors: errors,
      },
      null,
      2,
    ),
  );

  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
