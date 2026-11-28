import { expect, test, type Page } from '@playwright/test';

// Needs internet access: the worker fetches example.com and the X oEmbed endpoint.
const WEB_URL = 'https://example.com/';
const X_URL = 'https://twitter.com/jack/status/20?s=20';
const EMAIL = 'e2e@example.com';
const PASSWORD = 'e2e-password-123';

test.describe.configure({ mode: 'serial' });

async function open(page: Page, url: string) {
  await page.goto(url);
  await page.waitForLoadState('networkidle'); // dev server: wait for hydration before typing
}

async function save(page: Page, text: string) {
  await page.getByLabel('저장할 URL').fill(text);
  await page.getByRole('button', { name: '저장', exact: true }).click();
}

test('unauthenticated users are redirected to login', async ({ page }) => {
  await open(page, '/inbox');
  await expect(page).toHaveURL(/\/login\?next=%2Finbox/);
});

test('sign up and land on an empty inbox', async ({ page }) => {
  await open(page, '/login');
  await page.getByRole('link', { name: '계정 만들기' }).click();
  await page.locator('form[data-ready="true"]').waitFor();
  await page.getByLabel('이메일').fill(EMAIL);
  await page.getByLabel(/비밀번호/).fill(PASSWORD);
  await page.getByRole('button', { name: '가입하기' }).click();
  await expect(page).toHaveURL(/\/inbox/);
  await expect(page.getByText('저장한 항목이 없어요')).toBeVisible();
});

test('save URLs, worker fills metadata, then organize and search', async ({ page }) => {
  await open(page, '/login');
  await page.getByLabel('이메일').fill(EMAIL);
  await page.getByLabel(/비밀번호/).fill(PASSWORD);
  await page.getByRole('button', { name: '로그인' }).last().click();
  await expect(page).toHaveURL(/\/inbox/);

  // 1) save: immediate card, then async metadata
  await save(page, WEB_URL);
  const webCard = page.getByTestId('item-card').filter({ hasText: 'example.com' }).first();
  await expect(webCard).toBeVisible({ timeout: 5_000 }); // shown right away, before analysis finishes
  await expect(page.getByText('Example Domain')).toBeVisible();

  await save(page, `look at this ${X_URL}`);
  await expect(page.getByText('just setting up my twttr').first()).toBeVisible();

  // duplicate (different URL form) does not create a second card
  await save(page, 'https://x.com/jack/status/20');
  await expect(page.getByText('이미 저장된 항목이에요')).toBeVisible();
  await expect(page.getByTestId('item-card')).toHaveCount(2);

  // 2) item detail: memo, tag, collection
  await open(page, '/collections');
  await page.getByLabel('새 컬렉션 이름').fill('Reading');
  await page.getByRole('button', { name: '만들기' }).click();
  await expect(page.getByText('Reading')).toBeVisible();

  await open(page, '/inbox');
  await page.getByRole('link', { name: 'just setting up my twttr' }).first().click();
  await expect(page).toHaveURL(/\/items\//);
  await page.getByLabel('메모').fill('first tweet ever zebra');
  await page.getByRole('button', { name: '메모 저장' }).click();
  await expect(page.getByRole('status').filter({ hasText: '저장됨' })).toBeVisible();

  await page.getByLabel('태그 추가').fill('history');
  await page.getByRole('button', { name: '추가' }).click();
  await expect(page.getByText('#history')).toBeVisible();

  await page.getByLabel('Reading').click(); // state flips after the API round trip
  await expect(page.getByLabel('Reading')).toBeChecked();
  await page.reload();
  await expect(page.getByLabel('메모')).toHaveValue('first tweet ever zebra');
  await expect(page.getByLabel('Reading')).toBeChecked();
  await expect(page.getByText('#history')).toBeVisible();

  // 3) collection and tag views
  await open(page, '/collections');
  await page.getByRole('link', { name: /Reading/ }).click();
  await expect(page.getByText('just setting up my twttr')).toBeVisible();
  await open(page, '/tags');
  await page.getByRole('link', { name: /#history/ }).click();
  await expect(page.getByTestId('item-card')).toHaveCount(1);

  // 4) search: title, memo
  await open(page, '/search?q=twttr');
  await expect(page.getByText('just setting up my twttr')).toBeVisible();
  await open(page, '/search?q=zebra');
  await expect(page.getByTestId('item-card')).toHaveCount(1);
  await open(page, '/search?q=example');
  await expect(page.getByText('Example Domain')).toBeVisible();
  await open(page, '/search?q=doesnotexistxyz');
  await expect(page.getByText('검색 결과가 없어요')).toBeVisible();
});

test('share target: unauthenticated share returns after login and saves', async ({ page, context }) => {
  await context.clearCookies();
  const shareUrl = `/share?title=Shared&text=${encodeURIComponent('Check this https://example.org/?utm_source=x')}`;
  await open(page, shareUrl);
  await expect(page).toHaveURL(/\/login\?next=/);

  await page.getByLabel('이메일').fill(EMAIL);
  await page.getByLabel(/비밀번호/).fill(PASSWORD);
  await page.getByRole('button', { name: '로그인' }).last().click();

  await expect(page.getByText('저장 완료')).toBeVisible();
  await expect(page).toHaveURL(/\/inbox/, { timeout: 10_000 });
  await expect(page.getByTestId('item-card')).toHaveCount(3); // example.com + X post + shared example.org
});

test('share target: no URL shows a clear error', async ({ page }) => {
  await open(page, '/login');
  await page.getByLabel('이메일').fill(EMAIL);
  await page.getByLabel(/비밀번호/).fill(PASSWORD);
  await page.getByRole('button', { name: '로그인' }).last().click();
  await expect(page).toHaveURL(/\/inbox/);
  await open(page, '/share?text=hello+world');
  await expect(page.getByText('URL을 찾지 못했어요')).toBeVisible();
});

test('manifest declares a GET share target', async ({ request }) => {
  const r = await request.get('/manifest.webmanifest');
  const m = await r.json();
  expect(m.share_target).toMatchObject({ action: '/share', method: 'GET' });
  expect(m.icons.map((i: { sizes: string }) => i.sizes)).toEqual(['192x192', '512x512']);
  expect((await request.get('/icons/icon-512.png')).ok()).toBe(true);
  expect((await request.get('/sw.js')).ok()).toBe(true);
});
