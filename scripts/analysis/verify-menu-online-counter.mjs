/** Real canvas regression for the online count and the Menu dropdown row order (MAZER-UI-024, reworked 2026-12-03 and
 * 2026-12-08).
 *
 * The online count used to be a header counter left of the title, then (2026-12-03) the last row of the main-menu
 * dropdown. Zac's 2026-12-08 picks (1B + 2B) moved it to the Leaderboard sheet: ONE "<dot> <n> online" counter in the
 * sheet's header block with the "ENDLESS" mode eyebrow and "Highest level reached" under it. Corrected 2026-12-09 after his
 * real-phone check: all three are horizontally centred, the eyebrow sits between two equal hairlines, and the counter is
 * in its own row ABOVE the eyebrow. For each layout, on the real rendered canvas with the synthetic authenticated QA fixture and the top-3
 * leaderboard fixture (no network, no live account):
 *   1. no "Welcome" text and no `header-identity` label exists;
 *   2. header controls (L6, Menu A): the one Menu button sits right of the title, and the retired settings, profile
 *      and leaderboard corner icons are not built while the dropdown is closed;
 *   3. no counter on the main screen: with `__MAZER_QA__.setPresenceCount(7)` and the dropdown closed there is no
 *      "online" text anywhere;
 *   4. the dropdown, opened by a real click with the count still set, reads the Guide and Sound header icon buttons
 *      (left of the toggle), then Mail, Profile, Leaderboard, Settings, (Help) and has NO "online" row; every row is inside
 *      the viewport;
 *   5. a real click on Leaderboard opens the sheet: the eyebrow "ENDLESS", the line "Highest level reached" and exactly
 *      one counter reading "7" + "online"; the eyebrow's glyphs, the caption and the counter group are each centred on the
 *      sheet centre (within 1 px), the two rules are equal in length (within 1 px) and end 12 px from the glyphs, and the
 *      counter sits ABOVE the eyebrow (not on its line); nothing leaves the viewport;
 *   6. a count change repaints the counter IN PLACE ("1.2k" for 1234) on the same text object (no sheet rebuild), still centred;
 *   7. a released count (undefined) hides the counter and leaves the header block.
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
  { name: 'phone-320', viewport: { width: 320, height: 568 }, mobile: true },
  { name: 'desktop-1280', viewport: { width: 1280, height: 720 }, mobile: false }
];

// Guide and Sound are header icon buttons left of the toggle (2026-12-09 picks): they read top to bottom first, Guide then
// Sound ("Sound: On/Off" folds to "Sound"). Help (flagged on by default since 2026-11-28) sits directly under Settings when
// it is listed; the order test below accepts it there and nowhere else.
const EXPECTED_ROWS = ['Guide', 'Sound', 'Mail', 'Profile', 'Leaderboard', 'Settings'];
const withHelp = (rows) => (rows.includes('Help') ? [...EXPECTED_ROWS, 'Help'] : EXPECTED_ROWS);
const rowName = (text) => (/^Sound\b/.test(text ?? '') ? 'Sound' : text);
const COUNTER = 'leaderboard-online-counter';
const WAIT_MS = 10_000;
// Every sheet text carries 8 px of padding on each side (padLegacyCompactUiText); glyph edges are inside it.
const TEXT_PAD_X = 8;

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

// The Leaderboard sheet header as drawn: the eyebrow, its caption and the counter's parts (visible ones only).
const readSheetHeader = (page) => page.evaluate((counter) => {
  const scene = window.__MAZER_GAME__.scene.getScene('MenuScene');
  const live = (text) => text.active && text.visible && text.alpha > 0;
  const box = (text) => {
    const b = text.getBounds();
    return { left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height, centerY: b.y + (b.height / 2) };
  };
  const named = (name) => scene.uiTexts.find((text) => text.name === name && live(text)) ?? null;
  const read = (text) => (text === null ? null : { text: text.text, box: box(text), tag: text.getData?.('qaTag') ?? null });
  return {
    overlay: scene.overlay,
    eyebrow: read(named('leaderboard-mode-eyebrow')),
    caption: read(named('leaderboard-mode-caption')),
    number: read(named(`${counter}-number`)),
    word: read(named(`${counter}-word`)),
    onlineWords: scene.uiTexts.filter((text) => live(text) && /online/i.test(text.text)).length,
    rules: scene.uiGraphics.find((g) => g.name === 'leaderboard-mode-rules' && g.active)?.getData('rules') ?? null
  };
}, COUNTER);

// Visible glyph span of a sheet text: its box less the 8 px padding each side; the eyebrow also carries one trailing
// letter-spacing step (2 px) after its last glyph.
const glyphs = (text, trailing = 0) => ({ left: text.box.left + TEXT_PAD_X, right: text.box.right - TEXT_PAD_X - trailing });
const centreOf = (span) => (span.left + span.right) / 2;
// The counter group is dot (8) + gap (7) + number + gap (4) + word; it starts 15 px left of the number's glyphs.
const counterSpan = (header) => ({ left: header.number.box.left + TEXT_PAD_X - 15, right: header.word.box.right - TEXT_PAD_X });
const assertCentred = (name, header, viewport) => {
  assert(header.rules && header.rules.left && header.rules.right, `${name}: the title rules are missing: ${JSON.stringify(header.rules)}`);
  const { left: leftRule, right: rightRule } = header.rules;
  const sheetCentre = (leftRule.x1 + rightRule.x2) / 2;
  const eyebrow = glyphs(header.eyebrow, 2);
  assert(Math.abs(centreOf(eyebrow) - sheetCentre) <= 1, `${name}: the title is not centred (${centreOf(eyebrow)} vs ${sheetCentre})`);
  assert(Math.abs(centreOf(glyphs(header.caption)) - sheetCentre) <= 1, `${name}: the description is not centred`);
  assert(Math.abs((leftRule.x2 - leftRule.x1) - (rightRule.x2 - rightRule.x1)) <= 1, `${name}: the two title rules differ in length: ${JSON.stringify(header.rules)}`);
  assert(Math.abs((eyebrow.left - leftRule.x2) - 12) <= 1.5 && Math.abs((rightRule.x1 - eyebrow.right) - 12) <= 1.5, `${name}: a rule is not 12 px from the title glyphs`);
  assert(leftRule.x1 >= 0 && rightRule.x2 <= viewport.width, `${name}: a rule leaves the viewport`);
  if (header.number !== null && header.word !== null) {
    const counter = counterSpan(header);
    assert(Math.abs(centreOf(counter) - sheetCentre) <= 1.5, `${name}: the counter is not centred (${centreOf(counter)} vs ${sheetCentre})`);
    assert(counter.left >= leftRule.x1 && counter.right <= rightRule.x2, `${name}: the counter leaves the sheet`);
    assert(header.number.box.centerY < header.eyebrow.box.centerY - 8, `${name}: the counter is not above the title`);
  }
};

const tagCounterNumber = (page) => page.evaluate((counter) => {
  const scene = window.__MAZER_GAME__.scene.getScene('MenuScene');
  const number = scene.uiTexts.find((text) => text.name === `${counter}-number`);
  number?.setData('qaTag', 'first-build');
  return Boolean(number);
}, COUNTER);

// The dropdown rows as the diagnostics see them, top to bottom (the toggle itself is excluded).
const readDropdownRows = async (page) => {
  const buttons = (await readDiagnostics(page)).visual?.buttons ?? [];
  const names = new Set([...EXPECTED_ROWS, 'Help']);
  return buttons
    .filter((button) => button?.active !== false && button?.bounds && (names.has(rowName(button.text)) || /\bonline$/.test(button.text ?? '')))
    .map((button) => ({ text: rowName(button.text), bounds: rectOf(button.bounds) }))
    .sort((a, b) => (a.bounds.top - b.bounds.top) || (a.bounds.left - b.bounds.left));
};

const waitFor = async (read, predicate, what) => {
  const deadline = Date.now() + WAIT_MS;
  let last;
  while (Date.now() < deadline) {
    last = await read();
    if (predicate(last)) {
      return last;
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`${what}: never held (last: ${JSON.stringify(last)})`);
};

const settle = (page, ms = 400) => page.evaluate((wait) => new Promise((done) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), wait)), ms);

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
        await page.goto(`${preview.baseUrl}/?content=core-only&runtimeDiagnostics=1&authFixture=authenticated&leaderboardFixture=top3&mazeSeed=3749`, { waitUntil: 'load', timeout: 60_000 });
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

        // 3: no counter on the main screen, even with a count and the dropdown closed.
        await page.evaluate(() => window.__MAZER_QA__.setPresenceCount(7));
        await settle(page, 700);
        const closed = await readHeader(page);
        assert.deepEqual(closed.onlineTexts, [], `${name}: an online counter is on the main screen: ${JSON.stringify(closed.onlineTexts)}`);

        // 4: open the dropdown with a real click; rows in the picked order and no online row.
        const togglePoint = getVisualButtonPoint((await readDiagnostics(page)).visual, MENU_DROPDOWN_TOGGLE_ACTION);
        assert(togglePoint, `${name}: no Menu toggle point`);
        await clickPoint(page, togglePoint, MENU_DROPDOWN_TOGGLE_ACTION);
        await waitFor(() => readDropdownRows(page), (rows) => rows.some((row) => row.text === 'Settings'), `${name}: the dropdown rows`);
        await settle(page, 600);
        const rows = await readDropdownRows(page);
        // Nothing may hide from the row probe: every active button except Tap to Play, the toggle and the scrim must be one
        // of the expected rows. The Update ready row never shows in this fixture; if one ever does, add it here on purpose.
        const everyButton = ((await readDiagnostics(page)).visual?.buttons ?? []).filter((button) => button?.active !== false && button?.bounds);
        const dropdownTexts = everyButton
          .map((button) => rowName(button.text))
          .filter((text) => !/^(TAP TO PLAY|PRESS TO PLAY|Menu|Close menu)$/.test(text ?? ''));
        assert.deepEqual([...dropdownTexts].sort(), [...withHelp(dropdownTexts)].sort(), `${name}: the active buttons are not exactly the expected rows: ${JSON.stringify(dropdownTexts)}`);
        const expectedRows = withHelp(rows.map((row) => row.text));
        assert.deepEqual(rows.map((row) => row.text), expectedRows, `${name}: rows are not ${JSON.stringify(expectedRows)} top to bottom (no online row)`);
        for (const row of rows) {
          assert(row.bounds.left >= 0 && row.bounds.right <= viewport.width && row.bounds.top >= 0 && row.bounds.bottom <= viewport.height, `${name}: row "${row.text}" is outside the viewport: ${JSON.stringify(row.bounds)}`);
        }
        assert.deepEqual((await readHeader(page)).onlineTexts, [], `${name}: the open dropdown still shows an online text`);
        await page.screenshot({ path: join(output, `${name}-dropdown.png`) });

        // 5: a real click on Leaderboard opens the sheet with the header block and the one counter.
        const leaderboardRow = rows.find((row) => row.text === 'Leaderboard');
        await clickPoint(page, { x: Math.round(centre(leaderboardRow.bounds)), y: Math.round((leaderboardRow.bounds.top + leaderboardRow.bounds.bottom) / 2) }, 'Leaderboard');
        const sheet = await waitFor(() => readSheetHeader(page), (s) => s.overlay === 'leaderboard' && s.number?.text === '7' && s.word !== null, `${name}: the Leaderboard counter "7 online"`);
        await settle(page, 400);
        assert.equal(sheet.eyebrow?.text, 'ENDLESS', `${name}: the mode eyebrow is not ENDLESS: ${JSON.stringify(sheet.eyebrow)}`);
        assert.equal(sheet.caption?.text, 'Highest level reached', `${name}: the eyebrow's line is wrong: ${JSON.stringify(sheet.caption)}`);
        assert.equal(sheet.word.text, 'online', `${name}: the counter word is not "online"`);
        assert.equal(sheet.onlineWords, 1, `${name}: expected exactly one "online" text on the sheet, saw ${sheet.onlineWords}`);
        assert(sheet.word.box.right - TEXT_PAD_X <= viewport.width, `${name}: the counter ends outside the viewport`);
        assertCentred(name, sheet, viewport);
        assert(sheet.caption.box.centerY > sheet.eyebrow.box.centerY, `${name}: the description is not under the title`);
        await page.screenshot({ path: join(output, `${name}-leaderboard-7.png`) });

        // 6: a count change repaints in place (same text object, no rebuild).
        assert(await tagCounterNumber(page), `${name}: no counter number object to tag`);
        await page.evaluate(() => window.__MAZER_QA__.setPresenceCount(1234));
        const changed = await waitFor(() => readSheetHeader(page), (s) => s.number?.text === '1.2k', `${name}: the counter repaint to "1.2k"`);
        assert.equal(changed.number.tag, 'first-build', `${name}: the counter was rebuilt for a count change (the tagged object is gone)`);
        assert(changed.word.box.right - TEXT_PAD_X <= viewport.width, `${name}: "1.2k online" ends outside the viewport`);
        assertCentred(name, changed, viewport);
        await page.screenshot({ path: join(output, `${name}-leaderboard-1.2k.png`) });

        // 7: released count -> no counter; the header block stays.
        await page.evaluate(() => window.__MAZER_QA__.setPresenceCount(undefined));
        const released = await waitFor(() => readSheetHeader(page), (s) => s.number === null && s.word === null, `${name}: the counter hidden after release`);
        assert.equal(released.eyebrow?.text, 'ENDLESS', `${name}: the eyebrow left with the counter`);
        assert(released.rules?.left && released.rules?.right, `${name}: the title rules left with the counter`);
        assertCentred(name, released, viewport);
        assert.equal(released.onlineWords, 0, `${name}: an online text is still visible after release`);
        report.checks.push({ name, rows: rows.map((row) => row.text), counter: `${sheet.number.text} ${sheet.word.text}`, passed: true });
        process.stdout.write(`PASS ${name}: no counter on the main screen or in the dropdown (${expectedRows.join(' / ')}); Leaderboard header centred (ENDLESS between equal rules, one "7 online" above), in-place "1.2k", hidden on release\n`);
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
