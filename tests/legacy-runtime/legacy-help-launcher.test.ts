import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createLegacyHelpLauncher } from '../../src/legacy-runtime/legacyHelpLauncher';
import type { HelpMountHandle, HelpMountOptions } from '../../src/ui/help/helpMount';
import { createHelpDraft, type HelpDraft, type HelpSubmitPayload } from '../../src/ui/help/helpState';

/**
 * Help launcher (MAZER-ONB-001 family): the scene-facing seam. A fake mount stands in for the DOM sheet (no jsdom);
 * the submit seam is a mock, so nothing reaches the network.
 */

const ROOT = process.cwd();
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8').replace(/\r\n?/g, '\n');
const DEVICE = Object.freeze({ platform: 'ios' as const, standalone: false, viewport: '390x844' });
const sendingDraft = (patch: Partial<HelpDraft>): HelpDraft => ({ ...createHelpDraft(), phase: 'sending', view: 'form', ...patch });
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

const fakeMount = () => {
  const mounted: HelpMountOptions[] = [];
  const closes = vi.fn();
  const loadMount = vi.fn(async () => ({
    mountHelpPopup: (options: HelpMountOptions): HelpMountHandle => {
      mounted.push(options);
      let closed = false;
      return {
        close: () => { if (!closed) { closed = true; closes(); options.onClose(); } },
        isClosed: () => closed,
        popup: {} as HelpMountHandle['popup'],
        scrim: {} as HelpMountHandle['scrim']
      };
    }
  }));
  return { closes, loadMount, mounted };
};

describe('help launcher', () => {
  it('flag off: open() refuses and nothing loads', async () => {
    const mount = fakeMount();
    const launcher = createLegacyHelpLauncher({ isEnabled: () => false, loadMount: mount.loadMount, onClosed: vi.fn() });
    expect(launcher.isEnabled()).toBe(false);
    expect(launcher.open({ gameMode: 'menu', level: '3' })).toBe(false);
    await flush();
    expect(mount.loadMount).not.toHaveBeenCalled();
    expect(launcher.isOpen()).toBe(false);
  });

  it('the flag is read once per launcher life, and a throwing flag reads as off', () => {
    const isEnabled = vi.fn(() => true);
    const launcher = createLegacyHelpLauncher({ isEnabled, onClosed: vi.fn() });
    launcher.isEnabled();
    launcher.isEnabled();
    expect(isEnabled).toHaveBeenCalledTimes(1);
    const broken = createLegacyHelpLauncher({ isEnabled: () => { throw new Error('x'); }, onClosed: vi.fn() });
    expect(broken.isEnabled()).toBe(false);
  });

  it('opens once, hands the scene hooks to the sheet, and calls onClosed when it goes', async () => {
    const mount = fakeMount();
    const onClosed = vi.fn();
    const onAllTips = vi.fn();
    const launcher = createLegacyHelpLauncher({ isDarkTheme: () => true, isEnabled: () => true, loadMount: mount.loadMount, onClosed });
    expect(launcher.open({ gameMode: 'play', level: '12' }, { allTipsLabel: 'All tips', includeShards: true, onAllTips })).toBe(true);
    expect(launcher.isOpen()).toBe(true);
    expect(launcher.open({ gameMode: 'play', level: '12' })).toBe(false);
    await flush();
    expect(mount.mounted).toHaveLength(1);
    expect(mount.mounted[0]).toMatchObject({ allTipsLabel: 'All tips', includeShards: true, onAllTips, theme: 'dark' });
    mount.mounted[0]!.onClose();
    expect(launcher.isOpen()).toBe(false);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('submit sends exactly the nine v2 fields: trimmed draft, topic, validated context and the device half', async () => {
    const mount = fakeMount();
    const submit = vi.fn(async (_payload: HelpSubmitPayload) => ({ ref: 'MZ-4K7P2X', status: 'saved' as const }));
    const launcher = createLegacyHelpLauncher({ isEnabled: () => true, loadMount: mount.loadMount, onClosed: vi.fn(), readDevice: () => DEVICE, submit });
    launcher.open({ gameMode: 'endless', level: '12' });
    await flush();
    await mount.mounted[0]!.submit(sendingDraft({ category: 'bug', message: ' hi ' }));
    const payload = submit.mock.calls[0]![0];
    expect(Object.keys(payload).sort()).toEqual([
      'p_build_id', 'p_category', 'p_email', 'p_game_mode', 'p_message', 'p_platform', 'p_player_level', 'p_standalone', 'p_viewport'
    ]);
    expect(payload).toMatchObject({
      p_category: 'bug',
      p_email: null,
      p_game_mode: 'endless',
      p_message: 'hi',
      p_platform: 'ios',
      p_player_level: 12,
      p_standalone: false,
      p_viewport: '390x844'
    });
    // The form no longer lists these facts (2026-12-08): the sheet is handed no context hook, only the payload carries them.
    expect(mount.mounted[0]).not.toHaveProperty('context');
    expect(JSON.stringify(payload)).not.toMatch(/user_?id|ip_?address|device_?id|userAgent/i);

    const junk = createLegacyHelpLauncher({ isEnabled: () => true, loadMount: mount.loadMount, onClosed: vi.fn(), readDevice: () => DEVICE, submit });
    junk.open({ gameMode: 'NOT A MODE!', level: 'abc' });
    await flush();
    await mount.mounted[1]!.submit(sendingDraft({ message: 'hi' }));
    expect(submit.mock.calls[1]![0]).toMatchObject({ p_category: null, p_game_mode: null, p_player_level: null });
  });

  it('"menu" and "play" are screen states, never sent (or shown) as the game mode', async () => {
    const mount = fakeMount();
    const submit = vi.fn(async (_payload: HelpSubmitPayload) => ({ ref: null, status: 'saved' as const }));
    for (const gameMode of ['menu', 'play']) {
      const launcher = createLegacyHelpLauncher({ isEnabled: () => true, loadMount: mount.loadMount, onClosed: vi.fn(), readDevice: () => DEVICE, submit });
      launcher.open({ gameMode, level: '3' });
      await flush();
      const options = mount.mounted.at(-1)!;
      await options.submit(sendingDraft({ message: 'hi' }));
      expect(submit.mock.calls.at(-1)![0].p_game_mode, gameMode).toBeNull();
    }
  });

  it('signed in comes from the scene (isSignedIn), read at open; it is never a URL flag, and a throw reads as guest', async () => {
    const mount = fakeMount();
    const signedIn = createLegacyHelpLauncher({ isEnabled: () => true, isSignedIn: () => true, loadMount: mount.loadMount, onClosed: vi.fn() });
    signedIn.open({ gameMode: 'endless', level: '1' });
    await flush();
    expect(mount.mounted[0]).toMatchObject({ signedIn: true });
    const guest = createLegacyHelpLauncher({ isEnabled: () => true, isSignedIn: () => false, loadMount: mount.loadMount, onClosed: vi.fn() });
    guest.open({ gameMode: 'endless', level: '1' });
    await flush();
    expect(mount.mounted[1]).toMatchObject({ signedIn: false });
    const broken = createLegacyHelpLauncher({ isEnabled: () => true, isSignedIn: () => { throw new Error('x'); }, loadMount: mount.loadMount, onClosed: vi.fn() });
    broken.open({ gameMode: 'endless', level: '1' });
    await flush();
    expect(mount.mounted[2]).toMatchObject({ signedIn: false });
    // Every send has p_email null: the server uses the account email (a signed-out caller is refused there).
    const submit = vi.fn(async (_payload: HelpSubmitPayload) => ({ ref: null, status: 'saved' as const }));
    const withSubmit = createLegacyHelpLauncher({ isEnabled: () => true, isSignedIn: () => true, loadMount: mount.loadMount, onClosed: vi.fn(), readDevice: () => DEVICE, submit });
    withSubmit.open({ gameMode: 'endless', level: '1' });
    await flush();
    await mount.mounted[3]!.submit(sendingDraft({ message: 'hi', signedIn: true }));
    expect(submit.mock.calls[0]![0].p_email).toBeNull();
    const launcherSource = read('src/legacy-runtime/legacyHelpLauncher.ts');
    expect(launcherSource).not.toMatch(/location|URLSearchParams|authFixture|helpSignedIn/);
  });

  it('a failed chunk load (offline) closes cleanly and the game is untouched', async () => {
    const onClosed = vi.fn();
    const launcher = createLegacyHelpLauncher({
      isEnabled: () => true,
      loadMount: () => Promise.reject(new Error('chunk')),
      onClosed
    });
    expect(launcher.open({ gameMode: 'menu', level: '1' })).toBe(true);
    await flush();
    expect(launcher.isOpen()).toBe(false);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('destroy (scene shutdown) closes the sheet without calling onClosed; activate re-arms it', async () => {
    const mount = fakeMount();
    const onClosed = vi.fn();
    const launcher = createLegacyHelpLauncher({ isEnabled: () => true, loadMount: mount.loadMount, onClosed });
    launcher.open({ gameMode: 'menu', level: '1' });
    await flush();
    launcher.destroy();
    expect(mount.closes).toHaveBeenCalledTimes(1);
    expect(onClosed).not.toHaveBeenCalled();
    expect(launcher.open({ gameMode: 'menu', level: '1' })).toBe(false);
    launcher.activate();
    expect(launcher.open({ gameMode: 'menu', level: '1' })).toBe(true);
  });

  it('destroy while the chunk is still loading mounts nothing', async () => {
    const mount = fakeMount();
    const launcher = createLegacyHelpLauncher({ isEnabled: () => true, loadMount: mount.loadMount, onClosed: vi.fn() });
    launcher.open({ gameMode: 'menu', level: '1' });
    launcher.destroy();
    await flush();
    expect(mount.mounted).toHaveLength(0);
  });
});

describe('help stays out of the boot bundle (source pins)', () => {
  const launcher = read('src/legacy-runtime/legacyHelpLauncher.ts');
  const menu = read('src/scenes/MenuScene.ts');
  const main = read('src/boot/main.ts');

  it('only a dynamic import loads the sheet; the mount is imported as a type only', () => {
    expect(launcher).toContain("import('../ui/help/helpMount')");
    expect(launcher).toMatch(/import type \{[^}]*\} from '\.\.\/ui\/help\/helpMount'/);
    expect(launcher).not.toMatch(/^import \{[^}]*\} from '\.\.\/ui\/help\/(helpMount|helpPopup)'/m);
    expect(menu).not.toContain('ui/help');
    expect(main).not.toContain('ui/help');
  });

  it('the scene opens Help from both Menus and hides the pause surfaces while it is open', () => {
    expect(menu.match(/case 'help':\n\s+this\.openLegacyHelp\(\);/g)).toHaveLength(2);
    expect(menu).toMatch(/private buildPauseOverlay\(\): void \{\n\s+if \(this\.feedbackLauncher\.isOpen\(\)\) \{\n\s+return;\n\s+\}\n\s+if \(this\.helpLauncher\.isOpen\(\)\) \{\n\s+return;/);
    expect(menu).toContain('helpAvailable: this.helpLauncher.isEnabled()');
    // The rating prompt never mounts over Help.
    const idle = menu.slice(menu.indexOf('private isRatingPromptSurfaceIdle('), menu.indexOf('\n  }\n', menu.indexOf('private isRatingPromptSurfaceIdle(')));
    expect(idle).toContain('!this.helpLauncher.isOpen()');
  });

  it('Help is open to every player: no auth gate in the launcher', () => {
    expect(launcher).not.toMatch(/getAuthSnapshot|authenticated/);
  });

  it('the scene passes its real session state and its game mode id (never the menu/play screen state)', () => {
    expect(menu).toMatch(/createLegacyHelpLauncher\(\{[\s\S]*?isSignedIn: \(\) => this\.authSnapshot\.status === 'authenticated',/);
    expect(menu).toContain('this.helpLauncher.open({ gameMode: this.runGameModeId, level:');
  });

  it('Close and Escape never end a send in flight, and Escape never drops a typed draft (no duplicate rows)', () => {
    const mount = read('src/ui/help/helpMount.ts');
    expect(mount).toContain("if (popup.getDraft().phase !== 'sending') close();");
    // Only the message can be typed now (no email box), so a draft counts as typed when the message has text.
    expect(mount).toMatch(/onEscape: \(\) => \{[\s\S]*?draft\.phase !== 'sending' && draft\.message\.trim\(\)\.length === 0\) close\(\);/);
    expect(mount).toMatch(/scrim\.addEventListener\('click'[\s\S]*?draft\.phase !== 'sending' && draft\.message\.trim\(\)\.length === 0\) close\(\);/);
  });
});
