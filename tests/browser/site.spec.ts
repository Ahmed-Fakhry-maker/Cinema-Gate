import { expect, test as base, type Page } from '@playwright/test';

// One pixel, so posters load without the internet.
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const json = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Keeps every test offline, plays the part of Firebase, and fails on errors a visitor's browser would log. */
const test = base.extend<{ outside: string[]; account: { confirmed: boolean; emailFails?: boolean; uid?: string; email?: string }; site: void }>({
  outside: async ({}, use) => { await use([]); },
  account: async ({}, use) => { await use({ confirmed: true }); },
  site: [async ({ page, outside, account }, use, info) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (message) => {
      if (/Content Security Policy/.test(message.text())) problems.push(message.text());
    });
    await page.route(/^https:\/\//, async (route) => {
      const url = route.request().url();
      outside.push(url);
      if (url.startsWith('https://image.tmdb.org/')) return route.fulfill({ contentType: 'image/png', body: PIXEL });
      const uid = account.uid ?? `user-${info.testId}`;
      const email = account.email ?? `${uid}@example.com`;
      const now = Math.floor(Date.now() / 1000);
      const idToken = `${json({ alg: 'none' })}.${json({ sub: uid, email, name: 'Test Person', email_verified: account.confirmed, auth_time: now, iat: now, exp: now + 3600 })}.x`;
      if (url.startsWith('https://securetoken.googleapis.com/')) {
        return route.fulfill({ json: { access_token: idToken, id_token: idToken, refresh_token: 'r', expires_in: '3600', token_type: 'Bearer', user_id: uid } });
      }
      if (url.includes('accounts:sendOobCode')) {
        return account.emailFails
          ? route.fulfill({ status: 400, json: { error: { code: 400, message: 'TOO_MANY_ATTEMPTS_TRY_LATER' } } })
          : route.fulfill({ json: { email } });
      }
      if (url.includes('accounts:update')) return route.fulfill({ json: { localId: uid, email, displayName: 'Test Person' } });
      if (url.includes('accounts:signInWithPassword') || url.includes('accounts:signUp')) {
        return route.fulfill({ json: { localId: uid, email, displayName: 'Test Person', idToken, refreshToken: 'r', expiresIn: '3600' } });
      }
      if (url.includes('accounts:lookup')) {
        return route.fulfill({ json: { users: [{ localId: uid, email, emailVerified: account.confirmed, displayName: 'Test Person', providerUserInfo: [{ providerId: 'password', email, rawId: email }] }] } });
      }
      if (url.includes('accounts:delete')) return route.fulfill({ json: {} });
      return route.abort();
    });
    await use();
    expect(problems).toEqual([]);
  }, { auto: true }],
});

const films = (page: Page) => page.locator('.film-grid article');

async function open(page: Page, path = '/') {
  await page.addInitScript(() => localStorage.setItem('cinema-gate-analytics', 'declined'));
  await page.goto(path);
}

async function fillSignIn(page: Page) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email Address').fill('someone@example.com');
  await dialog.getByLabel('Password', { exact: true }).fill('not-a-real-password');
  await dialog.getByRole('button', { name: 'Sign In', exact: true }).click();
}

async function signIn(page: Page) {
  await fillSignIn(page);
  await expect(page.getByRole('button', { name: 'Account: Test Person' })).toBeVisible();
}

test('browsing keeps filters, page, and scroll position', async ({ page }) => {
  await open(page, '/?genre=Drama&page=2'); // an address from before the list moved
  await expect(page).toHaveURL('/browse?genre=Drama&page=2');
  await expect(page.getByRole('heading', { name: 'Drama Movies' })).toBeVisible();
  await expect(films(page)).toHaveCount(5);
  await page.goto('/browse');
  await expect(films(page)).toHaveCount(60);
  const link = films(page).nth(40).getByRole('heading').getByRole('link');
  await link.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(500);
  await link.click();
  await expect(page).toHaveTitle('Test Film 41 (2001) – Cinema Gate');
  await page.getByRole('button', { name: 'Back to Browse' }).click();
  await expect(films(page)).toHaveCount(60);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 50);
});

test('search finds a film and can be shared as a link', async ({ page }) => {
  await open(page, '/browse');
  await page.getByLabel('Search movies').fill('spider');
  await expect(films(page)).toHaveCount(1);
  await expect(page).toHaveURL('/browse?q=spider');
  await page.reload();
  await expect(page.getByLabel('Search movies')).toHaveValue('spider');
  await expect(films(page).getByRole('heading')).toHaveText('Spider Garden');
});

test('film pages open directly with their own title and description, and unknown addresses answer 404', async ({ page, request }) => {
  await page.addInitScript(() => localStorage.setItem('cinema-gate-analytics', 'declined'));
  const film = await page.goto('/films/7');
  expect(film?.status()).toBe(200);
  expect(film?.headers()['content-security-policy']).toContain("default-src 'self'");
  await expect(page.getByRole('heading', { level: 1, name: 'Spider Garden' })).toBeVisible();
  await expect(page).toHaveTitle('Spider Garden (1997) – Cinema Gate');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', 'The story of film 7.');
  expect(JSON.parse(await page.locator('script[type="application/ld+json"]').textContent() ?? '{}'))
    .toMatchObject({ '@type': 'Movie', name: 'Spider Garden', dateCreated: '1997' });
  expect((await page.goto('/films/99999'))?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Movie Unavailable' })).toBeVisible();
  expect((await page.goto('/no-such-page'))?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();

  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.status()).toBe(200);
  expect(await sitemap.text()).toContain('<loc>http://127.0.0.1:3300/browse?sort=rating</loc>');
  expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap: http://127.0.0.1:3300/sitemap.xml');
});

test('Watch trailer opens above ratings and reviews only when a trailer is available', async ({ page }) => {
  const embed = 'https://www.youtube-nocookie.com/embed/testTrailer';
  await page.route(embed, (route) => route.fulfill({ contentType: 'text/html', body: '' }));
  await open(page, '/films/7');
  const trailer = page.getByRole('button', { name: 'Watch trailer' });
  const reviews = page.getByRole('region', { name: 'Ratings and reviews' });
  await expect(trailer).toBeVisible();
  await expect(reviews).toBeVisible();
  const button = (await trailer.boundingBox())!;
  expect(button.y + button.height).toBeLessThanOrEqual((await reviews.boundingBox())!.y);
  await expect(page.getByRole('heading', { name: 'More about this film' })).toHaveCount(0);

  await trailer.click();
  const dialog = page.getByRole('dialog', { name: 'Spider Garden trailer' });
  await expect(dialog.locator('iframe')).toHaveAttribute('src', embed);
  await dialog.getByRole('button', { name: 'Close trailer' }).click();
  await expect(dialog).toBeHidden();
  await expect(trailer).toBeFocused();

  await page.goto('/films/8');
  await expect(reviews).toBeVisible();
  await expect(trailer).toHaveCount(0);
});

test('saving while signed out finishes after signing in, and removing can be undone', async ({ page }) => {
  await open(page, '/browse');
  await page.getByRole('button', { name: 'Add Test Film 3 to watchlist' }).click();
  await expect(page.getByLabel('Email Address')).toBeFocused();
  await signIn(page);
  await expect(page.getByText('Test Film 3 is on your watchlist.')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Watchlist' }).click();
  await page.getByRole('button', { name: 'Remove Test Film 3 from watchlist' }).click();
  await expect(page.getByRole('heading', { name: 'Your watchlist is empty' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('heading', { name: 'Test Film 3' })).toBeVisible();

  // Every page agrees on what is saved, without loading the list again.
  const nav = page.getByRole('navigation', { name: 'Primary navigation' });
  await nav.getByRole('link', { name: 'Browse' }).click();
  await expect(page.getByRole('button', { name: 'Remove Test Film 3 from watchlist' })).toBeVisible();
  await page.getByRole('link', { name: 'Test Film 3', exact: true }).click();
  await page.getByRole('button', { name: 'In Watchlist' }).click();
  await expect(page.getByRole('button', { name: 'Add to Watchlist' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Add Test Film 3 to watchlist' })).toBeVisible();
});

test('a review fits its text while writing and editing, and can be deleted', async ({ page }) => {
  await open(page, `/films/${test.info().project.name === 'phone' ? 10 : 11}`);
  await page.getByRole('main').getByRole('button', { name: 'Sign In' }).click();
  await signIn(page);
  await page.getByRole('radio', { name: '8 stars' }).check();
  const comment = page.getByLabel('Written Review');
  await expect(comment).toHaveCSS('resize', 'none');
  await comment.fill('Worth watching.');
  const height = () => comment.evaluate((field) => field.clientHeight);
  const shortHeight = await height();
  const review = 'A slow opening gives way to a wonderful final act. '.repeat(12).trim();
  await comment.fill(review);
  await expect.poll(height).toBeGreaterThan(shortHeight);
  await page.getByRole('button', { name: 'Publish Review' }).click();
  await expect(page.getByRole('article').getByText(review)).toBeVisible();
  // Your own review comes back after a reload, though the rest of the page is the same for everyone.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Edit your rating' })).toBeVisible();
  await expect(comment).toHaveValue(review);
  await expect.poll(height).toBeGreaterThan(shortHeight);
  expect(await comment.evaluate((field) => field.scrollHeight - field.clientHeight)).toBeLessThanOrEqual(1);
  await comment.fill('Worth watching.');
  await expect.poll(height).toBe(shortHeight);
  await comment.fill('One\nTwo\nThree\nFour\nFive\nSix');
  await expect.poll(height).toBeGreaterThan(shortHeight);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete Review' }).click();
  await expect(page.getByText('Your review has been removed.')).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
});

test('a rating can stand alone, spoilers start hidden, and members vote and sort', async ({ page, account }) => {
  const phone = test.info().project.name === 'phone';
  await open(page, `/films/${phone ? 60 : 61}`);
  await page.getByRole('main').getByRole('button', { name: 'Sign In' }).click();
  await signIn(page);

  // A rating on its own counts, though there is nothing to read yet.
  await page.getByRole('radio', { name: '3 stars' }).check();
  await page.getByRole('button', { name: 'Save Rating' }).click();
  await expect(page.getByText('Your rating has been saved.')).toBeVisible();
  await expect(page.getByText('1 rating', { exact: true })).toBeVisible();
  await expect(page.getByText(/^No written reviews yet/)).toBeVisible();

  await page.getByLabel('Headline').fill('A twist too far');
  await page.getByLabel('Written Review').fill('The narrator imagined it all.');
  await page.getByLabel('My review gives away the plot').check();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  const twist = page.getByRole('article').filter({ hasText: 'A twist too far' });
  await expect(twist.getByText('The narrator imagined it all.')).toBeVisible(); // your own stays open

  await page.getByRole('button', { name: /^Account: / }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(twist.getByText('Contains spoilers')).toBeVisible();
  await expect(twist.getByText('The narrator imagined it all.')).toHaveCount(0);

  account.uid = `voter-${phone ? 'phone' : 'desktop'}`;
  await page.getByRole('main').getByRole('button', { name: 'Sign In' }).click();
  await signIn(page);
  await twist.getByRole('button', { name: 'Show spoiler' }).click();
  await expect(twist.getByText('The narrator imagined it all.')).toBeVisible();
  const helpful = twist.getByRole('button', { name: /^Helpful/ });
  await helpful.click();
  await expect(helpful).toHaveAttribute('aria-pressed', 'true');
  await expect(helpful).toHaveText('Helpful (1)');
  await page.reload();
  await expect(helpful).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('radio', { name: '9 stars' }).check();
  await page.getByLabel('Written Review').fill('Loved every minute of it.');
  await page.getByRole('button', { name: 'Publish Review' }).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  const first = page.getByRole('article').first();
  await expect(first).toContainText('Loved every minute of it.');
  await page.getByLabel('Sort by').selectOption('lowest');
  await expect(first).toContainText('A twist too far');
  await page.getByLabel('Sort by').selectOption('highest');
  await expect(first).toContainText('Loved every minute of it.');
  await page.getByLabel('Sort by').selectOption('helpful');
  await expect(first).toContainText('A twist too far');
});

test('the home page leads to films, and a new rating and review appear on its film page, not the home page', async ({ page }) => {
  const id = test.info().project.name === 'phone' ? 50 : 51;
  const words = `Stayed with me for days (${id}).`;
  await open(page);
  await expect(page.getByRole('heading', { level: 1, name: 'What did you just watch?' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Top rated on TMDB' })).toBeVisible();
  await page.getByLabel('Find a film to review').fill(`Film ${id}`);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(`/browse?q=Film+${id}`);
  await films(page).getByRole('heading').getByRole('link').click();

  // Signing in carries on to the review form.
  await page.getByRole('button', { name: 'Be the first to rate it' }).click();
  await signIn(page);
  const star = page.getByRole('radio', { name: '1 star', exact: true });
  await expect(star).toBeFocused();
  await expect(star).toBeInViewport();
  await page.getByRole('radio', { name: '10 stars' }).check();
  await page.getByLabel('Written Review').fill(words);
  await page.getByRole('button', { name: 'Publish Review' }).click();
  await expect(page.getByRole('button', { name: 'Edit your rating' })).toBeVisible();
  const review = page.getByRole('article').filter({ hasText: words });
  await expect(review.getByText('Test Person')).toBeVisible();
  await expect(review.getByText('Your review', { exact: true })).toBeVisible();
  await expect(page.getByText('1 rating', { exact: true })).toBeVisible();

  // Home shows only TMDB's chart; members' ratings and reviews are on each film's page.
  const fresh = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/home');
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Home' }).click();
  await fresh;
  await expect(page.getByRole('heading', { name: 'Top rated on TMDB' })).toBeVisible();
  await expect(page.getByRole('status', { name: 'Loading top rated films' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Most rated' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Latest reviews' })).toHaveCount(0);
  await expect(page.getByText(words)).toHaveCount(0);
});

test('the top ten opens one gate at a time by mouse, touch and keyboard', async ({ page }) => {
  const phone = test.info().project.name === 'phone';
  await open(page);
  const gates = page.getByRole('main').getByRole('listitem');
  const gate = (rank: number) => page.locator(`main button[aria-label^="${rank}. "]`);
  const expectOpen = async (rank: number) => {
    await expect(gate(rank)).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('main [aria-expanded="true"]')).toHaveCount(1);
  };
  await expect(gates).toHaveCount(10);
  await expectOpen(1);
  await expect(page.getByRole('link', { name: 'Rate this film: Test Film 1', exact: true })).toBeVisible();

  if (phone) {
    await gate(6).tap();
    await expectOpen(6);
    // The gate above closed, and this one is still fully on screen.
    await expect(page.getByRole('link', { name: 'Test Film 6', exact: true })).toBeInViewport({ ratio: 1 });
  } else {
    await gate(6).hover();
    await expectOpen(6);
    // Resting the mouse there doesn't open the gates that slide past it.
    await page.waitForTimeout(700);
    await expectOpen(6);
  }

  await gate(2).focus();
  await page.keyboard.press('Enter');
  await expectOpen(2);
  await expect(gate(2)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Test Film 2', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(gate(3)).toBeFocused();
  await page.keyboard.press('Space');
  await expectOpen(3);

  // With no still, a gate shows the poster; with no poster either, it is plain with its title.
  await expect(gates.nth(2).locator('img')).toHaveAttribute('src', /poster3/);
  await expect(gates.nth(3).locator('img')).toHaveCount(0);
  await gate(4).focus();
  await page.keyboard.press('Enter');
  await expectOpen(4);

  await page.getByRole('link', { name: 'Rate this film: Test Film 4' }).click();
  await expect(page).toHaveURL('/films/4');
  await page.getByRole('button', { name: 'Back to Home' }).click();
  await expectOpen(4);
  await page.reload();
  await expectOpen(1);
});

test('the home page says when films don’t load, and tries again', async ({ page }) => {
  let answer: 'error' | 'empty' | 'films' = 'error';
  await page.route('**/api/home', (route) => {
    if (answer === 'error') return route.fulfill({ status: 502, json: { error: 'Down.' } });
    return answer === 'empty' ? route.fulfill({ json: { topRated: [] } }) : route.fallback();
  });
  await open(page);
  await expect(page.getByRole('heading', { name: 'Films didn’t load' })).toBeVisible();
  answer = 'empty';
  await page.getByRole('button', { name: 'Try Again' }).click();
  await expect(page.getByText('Top rated films are temporarily unavailable.')).toBeVisible();
  answer = 'films';
  await page.getByRole('button', { name: 'Try Again' }).click();
  await expect(page.getByRole('link', { name: 'Rate this film: Test Film 1', exact: true })).toBeVisible();
});

test('signing in waits until the email address is confirmed', async ({ page, account, outside }) => {
  account.confirmed = false;
  await open(page, `/films/${test.info().project.name === 'phone' ? 30 : 31}`);
  await page.getByRole('main').getByRole('button', { name: 'Sign In' }).click();
  const dialog = page.getByRole('dialog');
  await fillSignIn(page);
  await expect(dialog.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Account: / })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Send a New Link' }).click();
  await expect(dialog.getByText('Link sent.')).toBeVisible();
  expect(outside.some((url) => url.includes('accounts:sendOobCode'))).toBe(true);
  await dialog.getByRole('button', { name: 'I’ve Confirmed' }).click();
  await expect(dialog.getByText('Your address isn’t confirmed yet.')).toBeVisible();

  // Neither closing the dialog nor reloading gets them in.
  await dialog.getByRole('button', { name: 'Close sign in dialog' }).click();
  await page.reload();
  await expect(page.getByRole('banner').getByRole('button', { name: 'Sign In' })).toBeVisible();
  await expect(page.getByLabel('Written Review')).toHaveCount(0);

  await page.getByRole('main').getByRole('button', { name: 'Sign In' }).click();
  await fillSignIn(page);
  await expect(dialog.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
  account.confirmed = true;
  await dialog.getByRole('button', { name: 'I’ve Confirmed' }).click();
  await expect(page.getByRole('button', { name: 'Account: Test Person' })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('radio', { name: '8 stars' }).check();
  await page.getByLabel('Written Review').fill('Confirmed and happy.');
  await page.getByRole('button', { name: 'Publish Review' }).click();
  await expect(page.getByRole('article').getByText('Confirmed and happy.')).toBeVisible();
});

for (const emailFails of [false, true]) {
  test(`signing up waits for confirmation when the email ${emailFails ? 'could not be' : 'was'} sent`, async ({ page, account, outside }) => {
    account.confirmed = false;
    account.emailFails = emailFails;
    await open(page, '/films/32');
    await page.getByRole('main').getByRole('button', { name: 'Create Account' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill('Test Person');
    await dialog.getByLabel('Email Address').fill('someone@example.com');
    await dialog.getByLabel('Password', { exact: true }).fill('not-a-real-password');
    await dialog.getByRole('button', { name: 'Create Account', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
    await expect(dialog.getByText(emailFails ? 'we couldn’t send the email' : 'We sent a link to')).toBeVisible();
    expect(outside.some((url) => url.includes('accounts:sendOobCode'))).toBe(true);
    await expect(page.getByRole('button', { name: /^Account: / })).toHaveCount(0);

    // Opening the link leads back to the site, which then signs them in.
    account.confirmed = true;
    await page.reload();
    await expect(page.getByRole('button', { name: 'Account: Test Person' })).toBeVisible();
  });
}

test('a reported review reaches the moderator, who can remove it', async ({ page, account }) => {
  const phone = test.info().project.name === 'phone';
  const film = `/films/${phone ? 40 : 41}`;
  const words = `Rude words from ${phone ? 'a phone' : 'a computer'}.`;
  const signOut = async () => {
    await page.getByRole('button', { name: /^Account: / }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('banner').getByRole('button', { name: 'Sign In' })).toBeVisible();
  };
  await open(page, film);
  await page.getByRole('main').getByRole('button', { name: 'Sign In' }).click();
  await signIn(page);
  await page.getByRole('radio', { name: '1 star', exact: true }).check();
  await page.getByLabel('Written Review').fill(words);
  await page.getByRole('button', { name: 'Publish Review' }).click();
  await expect(page.getByRole('article').getByText(words)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Report / })).toHaveCount(0);
  await page.goto('/moderation');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.goto(film);
  await signOut();

  // Reporting while signed out carries on after signing in, here as the moderator.
  account.uid = 'moderator';
  account.email = 'moderator@example.com';
  await page.getByRole('button', { name: 'Report Test Person’s review' }).click();
  await signIn(page);
  await page.getByRole('dialog').getByRole('radio', { name: 'Abusive or hateful' }).check();
  await page.getByRole('button', { name: 'Send Report' }).click();
  await expect(page.getByText('Thanks. We’ll take a look at this review.')).toBeVisible();

  await page.getByRole('button', { name: /^Account: / }).click();
  await page.getByRole('link', { name: 'Reported reviews' }).click();
  const item = page.getByRole('listitem').filter({ hasText: words });
  await expect(item.getByText('Abusive or hateful')).toBeVisible();
  await item.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove Review' }).click();
  await expect(page.getByText('Review removed.')).toBeVisible();
  await expect(item).toHaveCount(0);
  await page.goto(film);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText(words)).toHaveCount(0);
});

test('names lead to member pages, and a blocked member can no longer post', async ({ page, account }) => {
  const kind = test.info().project.name === 'phone' ? 'phone' : 'desktop';
  const [first, second] = kind === 'phone' ? [70, 71] : [80, 81];
  const signOut = async () => {
    await page.getByRole('button', { name: /^Account: / }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('banner').getByRole('button', { name: 'Sign In' })).toBeVisible();
  };
  const signInFromFilm = async (uid: string, email?: string) => {
    account.uid = uid;
    account.email = email;
    await page.getByRole('main').getByRole('button', { name: 'Sign In' }).click();
    await signIn(page);
  };

  await open(page, `/films/${first}`);
  await signInFromFilm(`blocked-${kind}`);
  await page.getByRole('radio', { name: '2 stars' }).check();
  await page.getByLabel('Written Review').fill('They all dream it.');
  await page.getByLabel('My review gives away the plot').check();
  await page.getByRole('button', { name: 'Publish Review' }).click();
  await expect(page.getByText('They all dream it.')).toHaveCount(2); // in the form and in the list

  // The name leads to the author's page, and Back returns from a film to it.
  await page.getByRole('article').getByRole('link', { name: 'Test Person' }).click();
  await expect(page).toHaveURL(/\/members\/\d+$/);
  await expect(page).toHaveTitle('Test Person’s reviews – Cinema Gate');
  await expect(page.getByRole('heading', { level: 1, name: 'Test Person' })).toBeVisible();
  await expect(page.getByText(/^1 rating · 1 review · Rating films since/)).toBeVisible();
  await expect(page.getByText('This is your public page.')).toBeVisible();
  await page.getByRole('article').getByRole('link', { name: `Test Film ${first}` }).click();
  await page.getByRole('button', { name: 'Back to Member' }).click();
  await expect(page).toHaveURL(/\/members\/\d+$/);
  const profile = page.url();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // To everyone else, spoilers start hidden there too.
  await signOut();
  await expect(page.getByText('This is your public page.')).toHaveCount(0);
  await expect(page.getByText('They all dream it.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show spoiler' }).click();
  await expect(page.getByText('They all dream it.')).toBeVisible();

  await page.goto(`/films/${first}`);
  await signInFromFilm('moderator', 'moderator@example.com');
  await page.getByRole('button', { name: 'Report Test Person’s review' }).click();
  await page.getByRole('dialog').getByRole('radio', { name: 'Spam' }).check();
  await page.getByRole('button', { name: 'Send Report' }).click();
  await page.goto('/moderation');
  const item = page.getByRole('listitem').filter({ hasText: 'They all dream it.' });
  await item.getByRole('button', { name: 'Block Member' }).click();
  await expect(page.getByRole('dialog').getByRole('checkbox')).toBeChecked();
  await page.getByRole('dialog').getByRole('button', { name: 'Block Member' }).click();
  await expect(page.getByText('Test Person is blocked.')).toBeVisible();
  await expect(item).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Blocked members' })).toBeVisible();
  await page.goto(profile);
  await expect(page.getByText('Test Person hasn’t written any reviews yet.')).toBeVisible();
  await signOut();

  await page.goto(`/films/${second}`);
  await signInFromFilm(`blocked-${kind}`);
  await expect(page.getByText('A moderator has stopped this account')).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Be the first to rate it' })).toHaveCount(0);
});

test('an account can be deleted, along with its reviews', async ({ page, outside }) => {
  await open(page, `/films/${test.info().project.name === 'phone' ? 20 : 21}`);
  await page.getByRole('main').getByRole('button', { name: 'Sign In' }).click();
  await signIn(page);
  await page.getByRole('radio', { name: '10 stars' }).check();
  await page.getByLabel('Written Review').fill('Soon to be gone.');
  await page.getByRole('button', { name: 'Publish Review' }).click();
  await expect(page.getByRole('article').getByText('Soon to be gone.')).toBeVisible();

  await page.getByRole('button', { name: 'Account: Test Person' }).click();
  await page.getByRole('button', { name: 'Delete account' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete your account?' });
  await expect(dialog.getByLabel('Enter your password to confirm')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Account: Test Person' })).toBeFocused();

  await page.getByRole('button', { name: 'Account: Test Person' }).click();
  await page.getByRole('button', { name: 'Delete account' }).click();
  await dialog.getByLabel('Enter your password to confirm').fill('not-a-real-password');
  await dialog.getByRole('button', { name: 'Delete Account' }).click();
  await expect(page.getByText('Your account and everything in it are deleted.')).toBeVisible();
  await expect(page.getByRole('banner').getByRole('button', { name: 'Sign In' })).toBeVisible();
  expect(outside.some((url) => url.includes('accounts:delete'))).toBe(true);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('Soon to be gone.')).toHaveCount(0);
});

test('analytics loads only after the visitor accepts', async ({ page, outside }) => {
  const google = () => outside.filter((url) => /googletagmanager|google-analytics|firebaseinstallations/.test(url));
  const banner = page.getByRole('region', { name: 'Visitor statistics' });
  await page.goto('/browse');
  await expect(films(page)).toHaveCount(60);
  await expect(banner).toBeVisible();
  // The chat button stays clear of the banner.
  await expect.poll(async () => {
    const chat = (await page.getByRole('button', { name: 'Ask Marquee' }).boundingBox())!;
    return (await banner.boundingBox())!.y - (chat.y + chat.height);
  }).toBeGreaterThanOrEqual(0);

  await banner.getByRole('button', { name: 'Decline' }).click();
  await page.reload();
  await expect(films(page)).toHaveCount(60);
  await expect(banner).toBeHidden();
  expect(google()).toEqual([]);

  await page.getByRole('button', { name: 'Cookie settings' }).click();
  await expect(banner).toBeFocused();
  await banner.getByRole('button', { name: 'Accept' }).click();
  await expect.poll(() => google().length).toBeGreaterThan(0);
});

test('every page credits TMDB and fits the screen', async ({ page }) => {
  for (const path of ['/', '/browse', '/films/7', '/watchlist', '/privacy']) {
    await open(page, path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('This product uses the TMDB API but is not endorsed or certified by TMDB.')).toBeVisible();
    await expect(page.getByAltText('The Movie Database (TMDB)')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
});

test('the privacy page gives an email address that is easy to tap', async ({ page }) => {
  await open(page, '/privacy');
  await expect(page.getByRole('heading', { name: 'Contact' })).toBeVisible();
  const email = page.getByRole('main').getByRole('link', { name: /@/ });
  await expect(email).toHaveAttribute('href', `mailto:${await email.innerText()}`);
  expect((await email.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test('the account menu leads to the privacy page', async ({ page }) => {
  await open(page);
  await page.getByRole('banner').getByRole('button', { name: 'Sign In' }).click();
  await signIn(page);
  const account = page.getByRole('button', { name: 'Account: Test Person' });
  await account.click();
  await page.getByRole('banner').getByRole('link', { name: 'Privacy' }).click();
  await expect(page).toHaveURL('/privacy');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(account).toHaveAttribute('aria-expanded', 'false');
});
