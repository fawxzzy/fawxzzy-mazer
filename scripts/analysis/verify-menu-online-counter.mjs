/** Real canvas regression for the main-menu online count and the Menu dropdown row order (MAZER-UI-024, reworked 2026-12-03).
 *
 * The online count used to be a header counter left of the title. Zac's 2026-12-03 picks moved it into the main-menu
 * Menu dropdown as its LAST row ("<n> online", a pulsing dot in the icon slot, not tappable) and reordered the rows:
 * Sound, Profile, Leaderboard, Guide, Settings. For each layout, on the real rendered canvas with the synthetic
 * authenticated QA fixture (no network, no live account):
 *   1. no "Welcome" text and no `header-identity` label exists;
 *   2. header controls (L6, Menu A): the one Menu button sits right of the title, and the retired settings, profile
 *      and leaderboard corner icons are not built while the dropdown is closed;
 *   3. the header counter is gone: with `__MAZER_QA__.setPresenceCount(7)` and the dropdown still closed there is no
 *      "online" text anywhere on the main screen;
 *   4. with the count set to 7 and the dropdown opened by a real click, the rows read top to bottom Sound, Profile,
 *      Leaderboard, Guide, Settings, "7 online"; every row is inside the viewport; tapping "7 online" does nothing
 *      (the dropdown stays open, no other row or sheet opens);
 *   5. with the count released (undefined) there is no "online" row and no gap: Settings is the last row again,
 *      and the panel is exactly one row shorter than with the count.
 * Run after building, or pass --skip-build. Pass --base-url=http://localhost:PORT for a running dev server.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { REPO_ROOT } from '../visual/common.mjs';
import { launchPreviewServer, stopPreviewServer } from '../visual/preview-server.mjs';
import { createCaptureOutputDirectory } from './capture-world-identity-ui-evidence.mjs';
import {
  MENU_DROPDOWN_TOGGLE_ACTION,
  clickPoint,
  getVisualButtonPoint,
  readDiagnostics,
  waitForAuthenticatedFixtureReady
} from './capture-ui-surfaces.mjs';

const LAYOUTS = [
  { name: 'phone-390', viewport: { width: 390, height: 844 }, mobile: true },
  { name: 'phone-360', viewport: { width: 360, height: 740 }, mobile: true },
  { name: 'desktop-1280', viewport: { width: 1280, height: 720 }, mobile: false }
];

// Help (flagged on by default since 2026-11-28) sits right after Guide when it is listed; the order test below
// accepts it there and nowhere else.
const EXPECTED_ROWS = ['Sound', 'Profile', 'Leaderboard', 'Guide', 'Settings'];
const withHelp = (rows) => (rows.includes('Help') ? [...EXPECTED_ROWS.slice(0, 4), 'Help', 'Settings'] : EXPECTED_ROWS);
const ONLINE_ROW_TEXT = '7 online';
const WAIT_MS = 10_000;

const rectOf = (b) => ({ left: b.left ?? b.x, top: b.top ?? b.y, right: b.right ?? (b.x + b.width), bottom: b.bottom ?? (b.y + b.height) });

const readHeader = (page) => page.evaluate(() => {
  const scene = window.__MAZER_GAME__.scene.getScene('MenuScene');
  const diagnostics = JSON.parse(document.documentElement.getAttribute('data-mazer-visual-diagnostics'));
  const rect = (b) => ({ left: b.left ?? b.x, top: b.top ?? b.y, right: b.right ?? (b.x + b.width), bottom: b.bottom ?? (b.y + b.height) });
  const byAction = (action) => {
    const button = scene.uiButtons.find((candidate) => candidate.semanticAction === action);
    return button ? rect(button.bounds) : null;
  };
  return {
    welcome: scene.uiTexts.filter((text) => text.active && text.visible && /welcome/i.test(text.text)).map((text) => text.text),
    identityLabel: scene.uiTexts.some((text) => text.active && text.name === 'header-identity'),
    menu: byAction('Menu'),
    onlineTexts: scene.uiTexts.filter((text) => text.active && text.visible && /online/i.test(text.text)).map((text) => text.text),
    retired: ['Leaderboard', 'Account', 'Settings'].filter((action) => byAction(action) !== null),
    title: rect(diagnostics.title.bounds)
  };
});

// The dropdown rows as the diagnostics see them, top to bottom (the toggle itself is excluded).
const readDropdownRows = async (page) => {
  const buttons = (await readDiagnostics(page)).visual?.buttons ?? [];
  const names = new Set([...EXPECTED_ROWS, 'Help']);
  return buttons
    .filter((button) => button?.active !== false && button?.bounds && (names.has(button.text) || /\bonline$/.test(button.text ?? '')))
    .map((button) => ({ text: button.text, bounds: rectOf(button.bounds) }))
    .sort((a, b) => a.bounds.top - b.bounds.top);
};

const waitForRows = async (page, predicate, what) => {
  const deadline = Date.now() + WAIT_MS;
  let rows = [];
  while (Date.now() < deadline) {
    rows = await readDropdownRows(page);
    if (predicate(rows)) {
      return rows;
    }
    await page.waitForTimeout(100);
  }
  throw new Error(`${what}: never held (last rows: ${JSON.stringify(rows.map((row) => row.text))})`);
};

const settle = (page, ms = 400) => page.evaluate((wait) => new Promise((done) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), wait)), ms);

const panelHeight = (rows) => rows.at(-1).bounds.bottom - rows[0].bounds.top;

const main = async () => {
  const baseUrlArg = process.argv.find((arg) => arg.startsWith('--base-url='));
  const externalBaseUrl = baseUrlArg ? baseUrlArg.slice('--base-url='.length) : null;
  if (externalBaseUrl === null && !process.argv.includes('--skip-build')) {
    if (process.platform === 'win32') {
      execFileSync('cmd.exe', ['/d', '/s', '/c', 'npm run build'], { cwd: REPO_ROOT, stdio: 'inherit' });
    } else execFileSync('npm', ['run', 'build'], { cwd: REPO_ROOT, stdio: 'inherit' });
  }
  const output = createCaptureOutputDirectory();
  const report = { checks: [], liveAuth: false, output };
  const preview = externalBaseUrl === null ? await launchPreviewServer() : { baseUrl: externalBaseUrl, child: null };
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    for (const { name, viewport, mobile } of LAYOUTS) {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block', reducedMotion: 'reduce' });
      try {
        await context.route('**/*', (route) => new URL(route.request().url()).origin === new URL(preview.baseUrl).origin
          ? route.continue() : route.abort());
        const page = await context.newPage();
        await page.goto(`${preview.baseUrl}/?content=core-only&runtimeDiagnostics=1&authFixture=authenticated&mazeSeed=3749`, { waitUntil: 'load', timeout: 60_000 });
        await waitForAuthenticatedFixtureReady(page);
        await page.waitForFunction(() => {
          const v = JSON.parse(document.documentElement.getAttribute('data-mazer-visual-diagnostics'));
          const stage = v?.runtime?.generation?.drawStage;
          return (stage?.complete || stage?.lifecyclePhase === 'settled') && v?.title?.progressPercent >= 95;
        }, null, { timeout: 30_000 });
        await settle(page, 300);

        // 1-2: no identity label, one Menu button right of the title, no retired corner icons.
        const header = await readHeader(page);
        assert.deepEqual(header.welcome, [], `${name}: a Welcome label is rendered: ${JSON.stringify(header.welcome)}`);
        assert.equal(header.identityLabel, false, `${name}: the retired header-identity username label is still built`);
        assert(header.menu, `${name}: the Menu button is missing: ${JSON.stringify(header)}`);
        assert.deepEqual(header.retired, [], `${name}: a retired corner icon is still built while the dropdown is closed`);
        // Hit rectangles are grown to the 44 px touch floor, so place by centre.
        const centre = (r) => (r.left + r.right) / 2;
        assert(centre(header.menu) > header.title.right, `${name}: the Menu button is not right of the title`);

        // 3: the header counter is gone, even with a count and the dropdown closed.
        await page.evaluate(() => window.__MAZER_QA__.setPresenceCount(7));
        await settle(page, 700);
        const closed = await readHeader(page);
        assert.deepEqual(closed.onlineTexts, [], `${name}: an online counter is still on the main screen: ${JSON.stringify(closed.onlineTexts)}`);

        // 4: open the dropdown with a real click; rows in the picked order, the count last.
        const togglePoint = getVisualButtonPoint((await readDiagnostics(page)).visual, MENU_DROPDOWN_TOGGLE_ACTION);
        assert(togglePoint, `${name}: no Menu toggle point`);
        await clickPoint(page, togglePoint, MENU_DROPDOWN_TOGGLE_ACTION);
        const withCount = await waitForRows(page, (rows) => rows.some((row) => row.text === ONLINE_ROW_TEXT), `${name}: the "${ONLINE_ROW_TEXT}" row`);
        await settle(page, 600);
        const withCountSettled = await readDropdownRows(page);
        const expectedRows = withHelp(withCountSettled.map((row) => row.text));
        const wanted = [...expectedRows, ONLINE_ROW_TEXT];
        assert.deepEqual(withCountSettled.map((row) => row.text), wanted, `${name}: rows are not ${JSON.stringify(wanted)} top to bottom`);
        for (const row of withCountSettled) {
          assert(row.bounds.left >= 0 && row.bounds.right <= viewport.width && row.bounds.top >= 0 && row.bounds.bottom <= viewport.height, `${name}: row "${row.text}" is outside the viewport: ${JSON.stringify(row.bounds)}`);
        }
        await page.screenshot({ path: join(output, `${name}-with-count.png`) });

        // Inert: tapping the status row changes nothing.
        const onlineRow = withCountSettled.at(-1);
        await clickPoint(page, { x: Math.round(centre(onlineRow.bounds)), y: Math.round((onlineRow.bounds.top + onlineRow.bounds.bottom) / 2) }, ONLINE_ROW_TEXT);
        await settle(page, 400);
        assert.deepEqual((await readDropdownRows(page)).map((row) => row.text), wanted, `${name}: tapping the online row changed the dropdown`);

        // 5: released count -> no row, no gap, one row shorter, Settings last.
        await page.evaluate(() => window.__MAZER_QA__.setPresenceCount(undefined));
        const without = await waitForRows(page, (rows) => rows.length === expectedRows.length && !rows.some((row) => /online/.test(row.text)), `${name}: the dropdown without a count`);
        await settle(page, 400);
        const withoutSettled = await readDropdownRows(page);
        assert.deepEqual(withoutSettled.map((row) => row.text), expectedRows, `${name}: rows without a count are not ${JSON.stringify(expectedRows)}`);
        const rowHeight = (withCountSettled[1].bounds.top - withCountSettled[0].bounds.top);
        const shorter = panelHeight(withCountSettled) - panelHeight(withoutSettled);
        assert(Math.abs(shorter - rowHeight) <= 1, `${name}: the panel is ${shorter}px shorter without the count, expected one row (${rowHeight}px)`);
        await page.screenshot({ path: join(output, `${name}-no-count.png`) });
        report.checks.push({ name, rowsWithCount: withCountSettled.map((row) => row.text), rowsWithoutCount: without.map((row) => row.text), passed: true });
        process.stdout.write(`PASS ${name}: no header counter; rows ${wanted.join(' / ')}; online row inert; released count leaves ${expectedRows.join(' / ')} with no gap\n`);
      } finally { await context.close(); }
    }
    report.passed = true;
  } catch (error) {
    report.passed = false;
    report.error = error.message;
    throw error;
  } finally {
    writeFileSync(join(output, 'menu-online-counter.json'), JSON.stringify(report, null, 2));
    await browser?.close();
    if (preview.child) {
      await stopPreviewServer(preview.child);
    }
    process.stdout.write(`Evidence: ${output}\n`);
  }
};

main().catch((error) => { console.error(error); process.exitCode = 1; });
