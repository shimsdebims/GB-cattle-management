/**
 * Fixes from the farmer's iPhone feedback:
 *  1. Cattle screen: the filter chips were squashed to half height.
 *  2. Dashboard tiles open the screen behind the number (Inactive → inactive cows).
 *  3. The Inactive tile is always on the dashboard, even at 0.
 *  4. After typing in a pop-up (inactive reason) the app no longer stays cut
 *     off at keyboard height.
 */
const { createFakeApi } = require('./fakeApi');
const { start, tab } = require('./harness');

const TODAY = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
const SHOTS = process.env.SHOTS;

(async () => {
  const api = createFakeApi({ today: () => TODAY });
  ['Juliette', 'Maggy', 'Maria', 'Neza', 'Amani', 'Bella'].forEach((n, i) => api.cow(`A0${i + 1}`, n));
  const { page, check, finish, url } = await start({ api, port: 4183 });
  const vp = page.viewportSize();
  const herdCow = (name) => api.db.cattle.find((c) => c.name === name);
  const rectOf = (text) =>
    page.evaluate((t) => {
      const el = [...document.querySelectorAll('div')].reverse().find((d) => d.textContent === t && d.offsetParent);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, height: r.height };
    }, text);

  await page.goto(url);
  await page.getByText('Total', { exact: true }).first().waitFor({ timeout: 20000 });

  // 3. Inactive tile always shown.
  check('Dashboard shows the Inactive tile at 0', await page.getByLabel('Inactive: 0').isVisible().catch(() => false));

  // 1. Chips have their full height and sit above the first card.
  await page.getByLabel('Total: 6').click();
  await page.waitForTimeout(800);
  const chip = await page.evaluate(() => {
    const t = [...document.querySelectorAll('div')].reverse().find((d) => d.textContent === 'Inactive' && d.offsetParent);
    const r = t.parentElement.getBoundingClientRect(); // the chip around the text
    return { top: r.top, bottom: r.bottom, height: r.height };
  });
  const card = await rectOf('Juliette');
  check('Total tile opens the herd', !!card);
  check('Filter chips are full height (≥ 28px)', chip && chip.height >= 28, JSON.stringify(chip));
  check('Chips sit above the first cow card, not under it', chip && card && chip.bottom <= card.top, JSON.stringify({ chip, card }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/dec-cattle.png` });

  // 4. Make a cow inactive with the keyboard "open" (smaller visible area), then close it.
  await page.getByText('Maggy', { exact: true }).last().click();
  await page.getByText('Make inactive', { exact: true }).last().waitFor({ timeout: 8000 });
  await page.getByText('Make inactive', { exact: true }).last().click();
  await page.getByLabel('Reason for inactive').last().click();
  await page.setViewportSize({ width: vp.width, height: Math.round(vp.height * 0.55) }); // keyboard up
  await page.waitForTimeout(300);
  await page.getByLabel('Reason for inactive').last().fill('Tarie');
  await page.getByText('Make inactive', { exact: true }).last().click();
  await page.waitForTimeout(300);
  await page.setViewportSize(vp); // keyboard down
  await page.waitForTimeout(900);
  check('Cow made inactive', herdCow('Maggy').current_status === 'Inactive' && herdCow('Maggy').inactive_reason === 'Tarie');
  const sizes = await page.evaluate(() => ({
    root: document.getElementById('root').getBoundingClientRect().height,
    win: window.innerHeight,
    scroll: window.scrollY,
  }));
  check('After the keyboard closes the app fills the whole screen again', Math.abs(sizes.root - sizes.win) <= 1 && sizes.scroll === 0, JSON.stringify(sizes));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/dec-after-keyboard.png` });

  // 2. Dashboard Inactive tile → herd filtered to inactive cows.
  await page.getByLabel(/back/i).first().click();
  await page.waitForTimeout(400);
  const tabBar = await page.evaluate(() => {
    const t = [...document.querySelectorAll('div')].reverse().find((d) => d.textContent === 'Analytics' && d.offsetParent);
    const r = t.getBoundingClientRect();
    return { y: r.top, height: r.height };
  });
  check('Tab bar is back at the bottom of the screen', tabBar && tabBar.y + tabBar.height >= sizes.win - 60, JSON.stringify(tabBar));
  await tab(page, 'Dashboard');
  await page.waitForTimeout(800);
  check('Dashboard Inactive tile now shows 1', await page.getByLabel('Inactive: 1').isVisible().catch(() => false));
  await page.getByLabel('Inactive: 1').click();
  await page.waitForTimeout(800);
  const shown = await page.evaluate(() => document.body.innerText);
  check('Inactive tile opens the herd on the Inactive filter (only Maggy)', shown.includes('Maggy') && shown.includes('Tarie') && !/\bJuliette\b/.test(shown.split('My Cattle').pop()), '');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/dec-inactive-filter.png` });

  // Going back to the tab normally is not stuck on the filter: Active tile → Active.
  await tab(page, 'Dashboard');
  await page.waitForTimeout(600);
  await page.getByLabel('Active: 5').click();
  await page.waitForTimeout(800);
  const active = (await page.evaluate(() => document.body.innerText)).split('My Cattle').pop();
  check('Active tile opens the herd on Active (5 cows, not Maggy)', active.includes('Juliette') && !active.includes('Tarie'));

  // Milk and money tiles go somewhere useful.
  await tab(page, 'Dashboard');
  await page.waitForTimeout(600);
  await page.getByLabel(/^Expenses:/).click();
  await page.waitForTimeout(800);
  check('Expenses tile opens Financial', await page.getByText(/Financial|Expenses/).last().isVisible().catch(() => false));

  process.exit((await finish()) ? 0 : 1);
})().catch((e) => {
  console.error(e.message.split('\n')[0]);
  process.exit(2);
});
