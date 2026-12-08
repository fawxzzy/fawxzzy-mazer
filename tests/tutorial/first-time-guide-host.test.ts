/**
 * First-time cards slice 4 (spec section 7, section 8 item 5): the Guide with `?lab=firsttime` on. Rows stay hidden
 * until their card is met, a "New" pill shows until the Guide that showed it closes, "All tips" shows every row until
 * close, and "Show tips again" clears the seen record (the rows hide again). Flag off: the model is exactly today's.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEGACY_FIRST_TIME_CARDS } from '../../src/legacy-runtime/legacyFirstTimeCards';
import { LEGACY_FIRST_TIME_GUIDE_LABELS } from '../../src/legacy-runtime/legacyFirstTimeGuide';
import {
  armLegacyFirstTimeGuideAllTips,
  isLegacyFirstTimeGuideAllTipsAvailable,
  noteLegacyFirstTimeGuideClosed,
  resolveLegacyFirstTimeGuideFootActions,
  resolveLegacyFirstTimeGuideSheetOptions,
  runLegacyFirstTimeGuideFootAction
} from '../../src/legacy-runtime/legacyFirstTimeGuideHost';
import { resolveLegacyFirstTimeSceneSession } from '../../src/legacy-runtime/legacyFirstTimeSceneSession';
import { resolveFirstTimeSeenStorageKey } from '../../src/legacy-runtime/legacyFirstTimeStore';
import { LEGACY_GUIDE_ROWS, buildLegacyGuideSheetModel } from '../../src/legacy-runtime/legacyGuideContent';
import type { TutorialStorage } from '../../src/tutorial/index.ts';

class MemoryStorage implements TutorialStorage {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null { return this.data.get(key) ?? null; }
  setItem(key: string, value: string): void { this.data.set(key, value); }
  removeItem(key: string): void { this.data.delete(key); }
}

/** A scene with the members the session reads, and a window with the query and device storage. */
const sceneWith = (search: string, storage = new MemoryStorage()) => {
  vi.stubGlobal('window', { location: { search }, localStorage: storage });
  const scene = { authSnapshot: null, uiDirty: false, resolveBrowserLocalStorage: () => storage };
  const model = () => buildLegacyGuideSheetModel('menu', { firstTime: resolveLegacyFirstTimeGuideSheetOptions(scene) });
  const meet = (cardId: string) => {
    const card = LEGACY_FIRST_TIME_CARDS.find((entry) => entry.id === cardId)!;
    resolveLegacyFirstTimeSceneSession(scene).store()!.markSeen(card.token);
  };
  return { scene, storage, model, meet };
};

const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('first-time Guide (slice 4)', () => {
  it('flag off (?lab=off kill switch): no options, and the model is the same object shape as today (no new keys)', () => {
    const { scene, model } = sceneWith('?lab=off');
    expect(resolveLegacyFirstTimeGuideSheetOptions(scene)).toBeUndefined();
    const sheet = model();
    expect(sheet.rows).toBe(LEGACY_GUIDE_ROWS);
    expect(Object.keys(sheet).sort()).toEqual(['closeLabel', 'context', 'keyboardLine', 'rows', 'title']);
  });

  it('a new account: Wrap and Switch hidden, no pill, "All tips" and "Show tips again" at the foot', () => {
    const { model } = sceneWith('?lab=firsttime');
    const sheet = model();
    expect(ids(sheet.rows)).toEqual(ids(LEGACY_GUIDE_ROWS).filter((id) => id !== 'wrap' && id !== 'bleed-gate' && id !== 'locked-gate'));
    expect([...(sheet.newRowIds ?? [])]).toEqual([]);
    expect(sheet.newPillLabel).toBe('New');
    expect(sheet.footActions).toEqual([
      { id: 'all-tips', label: 'All tips' },
      { id: 'show-tips-again', label: 'Show tips again' }
    ]);
  });

  it('meeting Wrap shows its row with a "New" pill until the Guide that showed it closes', () => {
    const { scene, model, meet } = sceneWith('?lab=firsttime');
    meet('mechanic.wrap');
    const sheet = model();
    expect(ids(sheet.rows)).toContain('wrap');
    expect(ids(sheet.rows)).not.toContain('bleed-gate');
    expect([...(sheet.newRowIds ?? [])]).toEqual(['wrap']);
    noteLegacyFirstTimeGuideClosed(scene);
    const reopened = model();
    expect(ids(reopened.rows)).toContain('wrap');
    expect([...(reopened.newRowIds ?? [])]).toEqual([]);
  });

  it('meeting the locked gate shows the Locked star row with a "New" pill, and not the Key row (hazard layer off)', () => {
    const { model, meet } = sceneWith('?lab=firsttime');
    meet('mechanic.locked-gate');
    const sheet = model();
    expect(ids(sheet.rows)).toContain('locked-gate');
    expect(ids(sheet.rows)).not.toContain('wrap');
    expect([...(sheet.newRowIds ?? [])]).toEqual(['hazard-shard', 'locked-gate'].filter((id) => ids(sheet.rows).includes(id)));
  });

  it('both met: every row shows, and "All tips" leaves the foot', () => {
    const { model, meet } = sceneWith('?lab=firsttime');
    meet('mechanic.wrap');
    meet('mechanic.switch');
    meet('mechanic.locked-gate');
    const sheet = model();
    expect(ids(sheet.rows)).toEqual(ids(LEGACY_GUIDE_ROWS));
    expect(sheet.footActions?.map((action) => action.id)).toEqual(['show-tips-again']);
  });

  it('"All tips" shows every row until the Guide closes, without a pill or a write', () => {
    const { scene, storage, model } = sceneWith('?lab=firsttime');
    runLegacyFirstTimeGuideFootAction(scene, 'all-tips');
    // Not open yet: the action needs the Guide's state, so nothing happens.
    expect(scene.uiDirty).toBe(false);
    model();
    runLegacyFirstTimeGuideFootAction(scene, 'all-tips');
    expect(scene.uiDirty).toBe(true);
    const sheet = model();
    expect(ids(sheet.rows)).toEqual(ids(LEGACY_GUIDE_ROWS));
    expect([...(sheet.newRowIds ?? [])]).toEqual([]);
    expect(sheet.footActions?.map((action) => action.id)).toEqual(['show-tips-again']);
    noteLegacyFirstTimeGuideClosed(scene);
    expect(ids(model().rows)).not.toContain('wrap');
    expect(storage.data.get(resolveFirstTimeSeenStorageKey('guest'))).toBeUndefined();
  });

  it('"Show tips again" clears the seen record: the rows hide again and the device hint key is untouched', () => {
    const { scene, storage, model, meet } = sceneWith('?lab=firsttime');
    storage.setItem('mazer.tutorial.acks:device', 'kept');
    meet('mechanic.wrap');
    model();
    noteLegacyFirstTimeGuideClosed(scene);
    expect(storage.data.has(resolveFirstTimeSeenStorageKey('guest'))).toBe(true);
    model();
    runLegacyFirstTimeGuideFootAction(scene, 'show-tips-again');
    expect(storage.data.has(resolveFirstTimeSeenStorageKey('guest'))).toBe(false);
    expect(storage.data.get('mazer.tutorial.acks:device')).toBe('kept');
    expect(ids(model().rows)).not.toContain('wrap');
    // Closing after the reset marks nothing viewed (the pill state went with the record).
    noteLegacyFirstTimeGuideClosed(scene);
    expect(storage.data.has(resolveFirstTimeSeenStorageKey('guest'))).toBe(false);
  });

  it('Level Preview: the Guide reads the in-memory record and writes nothing', () => {
    const { scene, storage, model, meet } = sceneWith('?lab=firsttime&previewLevel=22');
    meet('mechanic.wrap');
    expect(ids(model().rows)).toContain('wrap');
    noteLegacyFirstTimeGuideClosed(scene);
    expect(storage.data.size).toBe(0);
  });

  it('the foot actions are pure: "All tips" only while something is hidden', () => {
    expect(resolveLegacyFirstTimeGuideFootActions(0).map((action) => action.label)).toEqual([LEGACY_FIRST_TIME_GUIDE_LABELS.showTipsAgain]);
    expect(resolveLegacyFirstTimeGuideFootActions(2).map((action) => action.label))
      .toEqual([LEGACY_FIRST_TIME_GUIDE_LABELS.allTips, LEGACY_FIRST_TIME_GUIDE_LABELS.showTipsAgain]);
    // Help on (`?lab=help`): "All tips" moves into the Help screen; "Show tips again" stays at the Guide foot.
    expect(resolveLegacyFirstTimeGuideFootActions(2, { allTipsInHelp: true }).map((action) => action.id)).toEqual(['show-tips-again']);
    expect(resolveLegacyFirstTimeGuideFootActions(2, { allTipsInHelp: false }).map((action) => action.id)).toEqual(['all-tips', 'show-tips-again']);
  });
});

describe('first-time Guide with Help on: "All tips" lives in Help (MAZER-ONB-001 family)', () => {
  it('the Guide foot keeps only "Show tips again" while rows are hidden', () => {
    const { scene } = sceneWith('?lab=firsttime');
    const options = resolveLegacyFirstTimeGuideSheetOptions(scene, { allTipsInHelp: true });
    expect(options?.hiddenRowIds.size).toBe(3);
    expect(options?.footActions.map((action) => action.id)).toEqual(['show-tips-again']);
  });

  it('Help offers "All tips" only while the first-time flag is on and something is hidden', () => {
    expect(isLegacyFirstTimeGuideAllTipsAvailable(sceneWith('?lab=off').scene)).toBe(false);
    const { scene, meet } = sceneWith('?lab=firsttime');
    expect(isLegacyFirstTimeGuideAllTipsAvailable(scene)).toBe(true);
    meet('mechanic.wrap');
    meet('mechanic.switch');
    meet('mechanic.locked-gate');
    expect(isLegacyFirstTimeGuideAllTipsAvailable(scene)).toBe(false);
  });

  it('arming from Help opens the next Guide with every row, no pill and no write; closing resets it', () => {
    const { scene, storage } = sceneWith('?lab=firsttime');
    const helpModel = () => buildLegacyGuideSheetModel('menu', {
      firstTime: resolveLegacyFirstTimeGuideSheetOptions(scene, { allTipsInHelp: true }),
      help: true
    });
    armLegacyFirstTimeGuideAllTips(scene);
    expect(scene.uiDirty).toBe(true);
    const sheet = helpModel();
    expect(ids(sheet.rows)).toContain('wrap');
    expect(ids(sheet.rows)).toContain('bleed-gate');
    expect(ids(sheet.rows)).toContain('help');
    expect([...(sheet.newRowIds ?? [])]).toEqual([]);
    expect(sheet.footActions?.map((action) => action.id)).toEqual(['show-tips-again']);
    noteLegacyFirstTimeGuideClosed(scene);
    expect(ids(helpModel().rows)).not.toContain('wrap');
    expect(storage.data.get(resolveFirstTimeSeenStorageKey('guest'))).toBeUndefined();
  });

  it('arming while a Guide state exists just turns "All tips" on', () => {
    const { scene, model } = sceneWith('?lab=firsttime');
    model();
    armLegacyFirstTimeGuideAllTips(scene);
    expect(ids(model().rows)).toEqual(ids(LEGACY_GUIDE_ROWS));
  });
});
