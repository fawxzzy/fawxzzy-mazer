/**
 * Help screen: what the Help form sends WITH the message (pick 4B, 2026-12-07), read and worded in one pure place.
 *
 * The fields and their allowed values are the v2 RPC's (docs/ops/sql-proposals/mazer-help-notify-20261207/apply.sql,
 * mazer.mazer_submit_help_request_v2): level 0..1000000, game mode `^[a-z][a-z0-9_]{0,31}$`, platform one of
 * ios / android / desktop / other, standalone a boolean (installed app vs browser tab), viewport `^[0-9]{2,5}x[0-9]{2,5}$`,
 * build `^[A-Za-z0-9._+-]{1,64}$`. The server turns an unusable value into NULL, never an error; this module drops the
 * same values first, so the line above Send names exactly what is sent.
 *
 * Never sent: an IP address, a device id, the full user agent, or anything stored on the device. The user agent is read
 * here only to pick one of the four platform words.
 */

export type HelpPlatform = 'ios' | 'android' | 'desktop' | 'other';

/** Everything that rides along with the message (the account itself is the server's auth.uid(), never a parameter). */
export interface HelpSendContext {
  readonly buildId: string | null;
  readonly playerLevel: number | null;
  readonly gameMode: string | null;
  readonly platform: HelpPlatform | null;
  readonly standalone: boolean | null;
  readonly viewport: string | null;
}

const BUILD_PATTERN = /^[A-Za-z0-9._+-]{1,64}$/;
const MODE_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
const VIEWPORT_PATTERN = /^[0-9]{2,5}x[0-9]{2,5}$/;
/** Runtime screen states, not game modes: "menu" is never sent or shown as the mode. */
const NOT_A_GAME_MODE: ReadonlySet<string> = new Set(['menu', 'play']);

export interface HelpNavigatorLike {
  readonly userAgent?: string;
  readonly platform?: string;
  readonly maxTouchPoints?: number;
  /** iOS Safari: true when opened from the Home Screen icon. */
  readonly standalone?: boolean;
}

export interface HelpWindowLike {
  readonly navigator?: HelpNavigatorLike;
  readonly innerWidth?: number;
  readonly innerHeight?: number;
  readonly matchMedia?: (query: string) => { readonly matches: boolean };
}

/** One of the four platform words. iPadOS reports itself as a Mac, so a touch "MacIntel" counts as iOS. */
export const resolveHelpPlatform = (nav: HelpNavigatorLike | undefined): HelpPlatform | null => {
  if (!nav || typeof nav.userAgent !== 'string') return null;
  const ua = nav.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  if (/Windows|Macintosh|Mac OS X|CrOS|Linux|X11/.test(ua)) return 'desktop';
  return 'other';
};

/** Installed app (Home Screen / installed PWA) vs a browser tab. Null when the browser cannot tell. */
export const resolveHelpStandalone = (win: HelpWindowLike | undefined): boolean | null => {
  if (!win) return null;
  if (win.navigator?.standalone === true) return true;
  if (typeof win.matchMedia !== 'function') return win.navigator?.standalone === false ? false : null;
  try {
    return win.matchMedia('(display-mode: standalone)').matches === true;
  } catch {
    return null;
  }
};

/** "390x844" (CSS pixels of the window), or null when it would not pass the server's shape check. */
export const resolveHelpViewport = (width: unknown, height: unknown): string | null => {
  if (typeof width !== 'number' || typeof height !== 'number') return null;
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  const value = `${Math.round(width)}x${Math.round(height)}`;
  return VIEWPORT_PATTERN.test(value) ? value : null;
};

/** The device half of the context, read from the window at send time (the sheet may have rotated since opening). */
export const readHelpDeviceContext = (
  win: HelpWindowLike | undefined = typeof window === 'undefined' ? undefined : window
): Pick<HelpSendContext, 'platform' | 'standalone' | 'viewport'> => ({
  platform: resolveHelpPlatform(win?.navigator),
  standalone: resolveHelpStandalone(win),
  viewport: resolveHelpViewport(win?.innerWidth, win?.innerHeight)
});

/** Applies the server's best-effort rules client side, so what is shown is exactly what is kept. */
export const normalizeHelpSendContext = (context: Partial<HelpSendContext>): HelpSendContext => {
  const level = context.playerLevel;
  const mode = context.gameMode;
  const build = context.buildId;
  const viewport = context.viewport;
  return {
    buildId: typeof build === 'string' && BUILD_PATTERN.test(build) ? build : null,
    playerLevel: typeof level === 'number' && Number.isInteger(level) && level >= 0 && level <= 1_000_000 ? level : null,
    gameMode: typeof mode === 'string' && MODE_PATTERN.test(mode) && !NOT_A_GAME_MODE.has(mode) ? mode : null,
    platform: context.platform === 'ios' || context.platform === 'android' || context.platform === 'desktop' || context.platform === 'other'
      ? context.platform
      : null,
    standalone: typeof context.standalone === 'boolean' ? context.standalone : null,
    viewport: typeof viewport === 'string' && VIEWPORT_PATTERN.test(viewport) ? viewport : null
  };
};

const PLATFORM_WORDS: Readonly<Record<HelpPlatform, string>> = Object.freeze({
  ios: 'iPhone or iPad',
  android: 'Android',
  desktop: 'computer',
  other: 'other device'
});

const GAME_MODE_WORDS: Readonly<Record<string, string>> = Object.freeze({ endless: 'Endless' });

const gameModeWord = (mode: string): string => (
  GAME_MODE_WORDS[mode] ?? `${mode.charAt(0).toUpperCase()}${mode.slice(1).replace(/_/g, ' ')}`
);

/**
 * The plain-words parts of the "Sent with your message" line, in send order. One part per field that is not null, so the
 * line never names a field that is not sent and never hides one that is. A signed-in send also carries the account.
 */
export const resolveHelpAttachedParts = (context: HelpSendContext, options: { signedIn?: boolean } = {}): string[] => {
  const parts: string[] = [];
  if (options.signedIn === true) parts.push('your account');
  if (context.playerLevel !== null) parts.push(`Level ${context.playerLevel}`);
  if (context.gameMode !== null) parts.push(gameModeWord(context.gameMode));
  if (context.platform !== null) parts.push(PLATFORM_WORDS[context.platform]);
  if (context.standalone !== null) parts.push(context.standalone ? 'installed app' : 'browser tab');
  if (context.viewport !== null) parts.push(`screen ${context.viewport.replace('x', '×')}`);
  if (context.buildId !== null) parts.push(`version ${context.buildId}`);
  return parts;
};
