import { describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  installMazerProductionServiceWorker,
  installMazerServiceWorkerControllerReload
} from '../../src/boot/serviceWorkerLifecycle';
import { createUpdateReadyState } from '../../src/legacy-runtime/legacyUpdateReady';

// MAZER-PWA-009: the "Update ready" signal is the MAZER-PWA-006 deferred-update moment. These drive the real lifecycle
// with a fake navigator.serviceWorker (an EventTarget firing 'controllerchange'); the real browser hook is checked live.

const fakeServiceWorkerPage = (options: { controlledAtBoot: boolean; onUpdatePending?: (reloadNow: () => void) => void }) => {
  const serviceWorker = new EventTarget();
  const page = { hidden: false, idle: false };
  const visibility = new EventTarget();
  const reload = vi.fn();
  installMazerServiceWorkerControllerReload({
    controlledAtBoot: options.controlledAtBoot,
    addControllerChangeListener: (listener) => serviceWorker.addEventListener('controllerchange', listener),
    reload,
    deferReload: {
      addHiddenListener: (listener) => visibility.addEventListener('visibilitychange', listener),
      isHidden: () => page.hidden,
      isSafeToReload: () => page.idle
    },
    onUpdatePending: options.onUpdatePending
  });
  return {
    controllerChange: () => serviceWorker.dispatchEvent(new Event('controllerchange')),
    page,
    reload,
    visibilityChange: () => visibility.dispatchEvent(new Event('visibilitychange'))
  };
};

describe('update-ready signal from the service worker lifecycle (MAZER-PWA-009)', () => {
  test('an update on an already-controlled, visible page marks ready once and does not reload', () => {
    const ready = createUpdateReadyState({ reload: vi.fn() });
    const notified = vi.fn();
    ready.subscribe(notified);
    const sw = fakeServiceWorkerPage({ controlledAtBoot: true, onUpdatePending: () => ready.markReady('service-worker') });
    sw.page.idle = true;
    sw.controllerChange();
    sw.controllerChange();
    expect(ready.isReady()).toBe(true);
    expect(ready.source()).toBe('service-worker');
    expect(notified).toHaveBeenCalledOnce();
    expect(sw.reload).not.toHaveBeenCalled();
  });

  test('the first install claiming an uncontrolled page is NOT an update; a later controllerchange is', () => {
    const onUpdatePending = vi.fn();
    const sw = fakeServiceWorkerPage({ controlledAtBoot: false, onUpdatePending });
    sw.controllerChange();
    expect(onUpdatePending).not.toHaveBeenCalled();
    sw.controllerChange();
    expect(onUpdatePending).toHaveBeenCalledOnce();
    expect(sw.reload).not.toHaveBeenCalled();
  });

  test('the deferred auto-reload is unchanged: hidden AND idle still reloads once after the signal', () => {
    const onUpdatePending = vi.fn();
    const sw = fakeServiceWorkerPage({ controlledAtBoot: true, onUpdatePending });
    sw.controllerChange();
    expect(onUpdatePending).toHaveBeenCalledOnce();
    sw.page.hidden = true;
    sw.visibilityChange();
    expect(sw.reload).not.toHaveBeenCalled();
    sw.page.idle = true;
    sw.visibilityChange();
    sw.visibilityChange();
    expect(sw.reload).toHaveBeenCalledOnce();
  });

  test('a page that reloads at once (already hidden and idle) gets no signal: it is loading the new build', () => {
    const onUpdatePending = vi.fn();
    const sw = fakeServiceWorkerPage({ controlledAtBoot: true, onUpdatePending });
    sw.page.hidden = true;
    sw.page.idle = true;
    sw.controllerChange();
    expect(sw.reload).toHaveBeenCalledOnce();
    expect(onUpdatePending).not.toHaveBeenCalled();
  });

  test('a throwing listener never breaks the deferred reload', () => {
    const sw = fakeServiceWorkerPage({ controlledAtBoot: true, onUpdatePending: () => { throw new Error('menu gone'); } });
    expect(() => sw.controllerChange()).not.toThrow();
    sw.page.hidden = true;
    sw.page.idle = true;
    sw.visibilityChange();
    expect(sw.reload).toHaveBeenCalledOnce();
  });

  test('a tap on the row through reloadNow reloads once; the still-armed hidden listener never reloads again', () => {
    const captured: { reloadNow: (() => void) | null } = { reloadNow: null };
    const sw = fakeServiceWorkerPage({ controlledAtBoot: true, onUpdatePending: (now) => { captured.reloadNow = now; } });
    sw.controllerChange();
    const reloadNow = captured.reloadNow;
    if (!reloadNow) throw new Error('onUpdatePending got no reloadNow');
    reloadNow();
    expect(sw.reload).toHaveBeenCalledOnce();
    // The unloading document fires visibilitychange(hidden) while the menu is idle: no second reload.
    sw.page.hidden = true;
    sw.page.idle = true;
    sw.visibilityChange();
    reloadNow();
    expect(sw.reload).toHaveBeenCalledOnce();
  });

  test('without deferReload (immediate reload) there is no signal', () => {
    const onUpdatePending = vi.fn();
    const reload = vi.fn();
    let fire: () => void = () => undefined;
    installMazerServiceWorkerControllerReload({
      addControllerChangeListener: (listener) => { fire = listener; },
      controlledAtBoot: true,
      onUpdatePending,
      reload
    });
    fire();
    expect(reload).toHaveBeenCalledOnce();
    expect(onUpdatePending).not.toHaveBeenCalled();
  });

  test('never on localhost: no worker registers there, and boot wires the signal only off localhost', () => {
    const register = vi.fn();
    installMazerProductionServiceWorker({
      addLoadListener: (listener) => listener(),
      hostname: 'localhost',
      readyState: 'complete',
      register
    }, vi.fn());
    expect(register).not.toHaveBeenCalled();
    const main = readFileSync(resolve(process.cwd(), 'src/boot/main.ts'), 'utf8').replace(/\r\n/g, '\n');
    const guard = main.indexOf("if (!isLocalhostRuntime() && 'serviceWorker' in navigator) {\n    installMazerServiceWorkerControllerReload({");
    const hook = main.indexOf("onUpdatePending: (reloadNow) => {\n        lifecycleReloadNow = reloadNow;\n        mazerUpdateReady.markReady('service-worker');");
    expect(guard).toBeGreaterThan(-1);
    expect(hook).toBeGreaterThan(guard);
    expect(main.indexOf('\nconst boot = async', guard)).toBeGreaterThan(hook);
    // The row's tap reloads through the lifecycle's reloadNow on a real update (one reload, P3-1), plain reload in the lab.
    expect(main).toContain('bindMazerUpdateReadyReload(() => (lifecycleReloadNow ?? (() => window.location.reload()))());');
  });
});
