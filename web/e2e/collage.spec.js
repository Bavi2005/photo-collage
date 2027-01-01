import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';
const sharp = createRequire(import.meta.url)('../../node_modules/sharp');

const photo = async (w, h, rgb) => ({ name: `p${w}.jpg`, mimeType: 'image/jpeg', buffer: await sharp({ create: { width: w, height: h, channels: 3, background: rgb } }).composite([{ input: Buffer.from(`<svg width="${w}" height="${h}"><circle cx="${w / 2}" cy="${h / 2}" r="${h / 3}" fill="#fff8"/></svg>`) }]).jpeg().toBuffer() });
const PHOTOS = await Promise.all([photo(1200, 800, '#b5533c'), photo(800, 1200, '#3c6fb5'), photo(1000, 1000, '#4a8f5c')]);
const shot = (page, info, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/pc-${info.project.name}-${name}.png` });
const fits = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

let admin;
test.beforeEach(async ({ page, playwright }) => {
  page.problems = [];
  page.on('pageerror', (e) => page.problems.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) page.problems.push(m.text()); });
  page.on('dialog', (d) => { page.problems.push(`dialog ${d.message()}`); d.dismiss(); });
  admin = await playwright.request.newContext({ baseURL: 'http://127.0.0.1:3798' });
  expect((await admin.post('/api/login', { data: { username: 'admin', password: 'browser-test-pw' } })).ok()).toBe(true);
});
test.afterEach(async ({ page }) => { expect(page.problems).toEqual([]); await admin.dispose(); });

async function couple(title = 'Aisha & Daniel') {
  const c = await (await admin.post('/api/admin/users', { data: { username: `u${Math.random().toString(36).slice(2, 10)}`, title, quota_bytes: 2 ** 30, event_date: '2027-02-14' } })).json();
  return { ...c, code: (await (await admin.get(`/api/events/${c.eventId}`)).json()).code, photos: async () => (await admin.get(`/api/events/${c.eventId}/photos`)).json() };
}
const signIn = async (page, c, at = '/login') => {
  await page.goto(at);
  await page.getByLabel('Username').fill(c.username);
  await page.getByLabel('Password').fill(c.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
};
const pick = (page, files) => page.locator('input[type=file][multiple]').setInputFiles(files);

test('admin makes a login, guests add photos, the couple looks after them', async ({ page, browser }, info) => {
  await signIn(page, { username: 'admin', password: 'browser-test-pw' }, '/admin');
  await page.getByRole('button', { name: 'New user' }).first().click();
  const name = `mei-${info.project.name}-${Date.now() % 1e6}`;
  await page.getByLabel('Names on the collage').fill('Mei & Arjun');
  await page.getByLabel('Username').fill(name);
  await page.getByRole('button', { name: 'Create login' }).click();
  const password = await page.locator('.creds dd').nth(2).innerText();
  await shot(page, info, '1-created');
  await page.getByRole('button', { name: 'Open collage' }).click();
  await page.getByRole('tab', { name: 'QR code' }).click();
  const link = await page.locator('a.link').innerText();
  await fits(page); await shot(page, info, '2-qr');

  const gctx = await browser.newContext({ ...info.project.use }), guest = await gctx.newPage();
  await guest.goto(new URL(link).pathname);
  await guest.getByLabel('Your name').fill('Uncle Tan');
  await pick(guest, PHOTOS);
  await expect(guest.locator('.mosaic .tile')).toHaveCount(3, { timeout: 20e3 });
  await expect(guest.locator('.tray')).toHaveCount(0);
  await fits(guest); await shot(guest, info, '3-guest');

  const cctx = await browser.newContext({ ...info.project.use }), host = await cctx.newPage();
  await signIn(host, { username: name, password });
  await expect(host.locator('.mosaic .tile')).toHaveCount(3);
  await fits(host); await shot(host, info, '4-studio');
  await host.locator('.mosaic .tile').first().click();
  await host.getByRole('button', { name: 'Hide from guests' }).click();
  await expect(host.getByText('Hidden from guests').first()).toBeVisible();
  await host.getByRole('button', { name: 'Favourite' }).click();
  await shot(host, info, '5-photo');
  await host.keyboard.press('Escape');
  const [zip] = await Promise.all([host.waitForEvent('download'), host.getByRole('link', { name: 'Download all' }).click()]);
  expect(zip.suggestedFilename()).toBe('Mei & Arjun.zip'); expect(await zip.failure()).toBeNull();
  for (const t of ['Mosaic', 'Heart', 'Polaroids']) {
    if (t === 'Mosaic') { await host.getByRole('tab', { name: 'Collage' }).click(); await host.getByRole('tab', { name: 'All photos' }).click(); }
    await host.getByRole('tab', { name: t }).click();
    await expect(host.locator('.stage.busy')).toHaveCount(0);
  }
  await fits(host); await shot(host, info, '6-collage');
  const [jpg] = await Promise.all([host.waitForEvent('download'), host.getByRole('button', { name: 'Download print quality' }).click()]);
  expect((await sharp(await jpg.path()).metadata()).width).toBeGreaterThan(2000);
  await host.getByRole('tab', { name: 'Settings' }).click(); await fits(host); await shot(host, info, '7-settings');
  await host.goto((await host.getByRole('link', { name: 'Live wall' }).getAttribute('href')));
  await expect(host.locator('.wall-grid img')).toHaveCount(2); await shot(host, info, '8-wall');
  await gctx.close(); await cctx.close();
});

test('a reply lost on the way back does not store the photo twice', async ({ page }) => {
  const c = await couple();
  let n = 0;
  await page.route('**/api/g/*/photos', async (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    if (++n === 1) { await r.fetch(); return r.abort('connectionreset'); }
    return r.continue();
  });
  await page.goto(`/e/${c.code}`);
  await pick(page, [PHOTOS[0]]);
  await expect(page.locator('.tray')).toHaveCount(0, { timeout: 20e3 });
  expect(n).toBe(2);
  await expect(page.locator('.mosaic .tile')).toHaveCount(1);
  expect(await c.photos()).toHaveLength(1);
});

test('code typed as a name, title or message is only ever text', async ({ page, context }) => {
  const x = '<img src=x onerror=alert(1)>', c = await couple(`${x} & "><script>alert(2)</script>`);
  await admin.patch(`/api/events/${c.eventId}`, { data: { message: '<svg onload=alert(3)>' } });
  await page.goto(`/e/${c.code}`);
  await page.getByLabel('Your name').fill(x);
  await pick(page, [PHOTOS[0]]);
  await expect(page.locator('.mosaic .tile')).toHaveCount(1, { timeout: 15e3 });
  await page.locator('.mosaic .tile').click();
  await expect(page.locator('.lb-top')).toContainText(x);
  await signIn(page, c);
  await expect(page.locator('h1')).toContainText('<script>'); await fits(page);
  const wall = await context.newPage(); await wall.goto(`/wall/${c.eventId}`);
  await expect(wall.locator('.wall-grid img')).toHaveCount(1);
});

test('a dropped connection does not take the page away, and a cancelled login asks to sign in', async ({ page }) => {
  await page.clock.install();
  const c = await couple();
  await signIn(page, c);
  await expect(page.getByText('Photos land here')).toBeVisible();
  await page.route('**/api/**', (r) => r.abort());
  await page.clock.runFor(21e3);
  await expect(page.locator('h1')).toContainText('Aisha'); await expect(page.locator('.toast')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await page.unroute('**/api/**');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('h1')).toContainText('Aisha');
  const u = (await (await admin.get('/api/admin/overview')).json()).users.find((v) => v.username === c.username);
  await admin.post(`/api/admin/users/${u.id}/password`);
  await page.clock.runFor(11e3);
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});

test('bad files and closed uploads are explained in words', async ({ page }) => {
  const c = await couple();
  await page.goto(`/e/${c.code}`);
  await pick(page, [{ name: 'notes.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a photo') }]);
  await expect(page.locator('.toast')).toContainText('isn’t a photo');
  await admin.patch(`/api/events/${c.eventId}`, { data: { uploads_open: false } });
  await page.reload();
  await expect(page.getByText('Uploads are closed')).toBeVisible();
  await page.goto('/e/doesnotexist');
  await expect(page.getByText('isn’t active')).toBeVisible();
});
