import '../dom/primitives.css';
import './inFlowNotice.css';
import { createStatusBanner, type StatusBannerTone } from '../dom/StatusBanner';
import { NEON_TEXT_SKIN } from '../skin/neonTextSkin';
import { paintMechanicIconCanvas, resolveMechanicIconAccentCss, type MechanicIconId } from '../../render/mechanicIcons';
import { shardToneCss } from '../../render/shardLook';

/**
 * In-flow notice (reusable): one calm kit StatusBanner floating at the top of the play view, under the header
 * controls. Non-modal: the board keeps playing and only the banner takes taps. No copy lives here; the caller passes
 * the title (the small marker tag) and the body.
 *
 * Loaded on demand (src/legacy-runtime/legacyInFlowNoticeHost.ts), so neither this module nor its CSS is in the boot
 * bundle. First user: the shard first-time hint and the star-unlocked notice; the planned first-time card system can
 * mount it unchanged.
 *
 * Skin: the neon edge text skin (pick B, 2026-11-27) through the kit StatusBanner. With a `heading` the card is the
 * rich layout: icon well (a mechanic icon registry image, drawn by the board's own painter), the small marker as the
 * kicker, the heading in the accent, then the body. The accent is the icon's board colour unless `accent` is given.
 * The rim light runs round while the card is up (a still rim under reduced motion).
 *
 * Entry: one 200 ms fade and 8 px slide, no flicker (the stepped blink was removed 2026-12-02).
 * Reduced motion: no slide, no rim spin, a short opacity crossfade only (same meaning).
 */

export type InFlowNoticeDismissReason = 'action' | 'timeout' | 'replaced' | 'closed';

export interface InFlowNoticeProps {
  /** Short tag before the body (e.g. "New"); empty falls back to the tone's own label. */
  readonly title?: string;
  readonly body: string;
  /** Optional heading line between the marker and the body (the rich card layout). */
  readonly heading?: string;
  /** Optional registry icon shown in the icon well (rich layout only). */
  readonly icon?: MechanicIconId;
  /** Optional accent (CSS colour); defaults to the icon's board colour, else the tone's. */
  readonly accent?: string;
  /**
   * Optional shard tone (0xRRGGBB) for a shard icon's gem; omitted = the resting gold. Given, the card follows the
   * shard: `setShardTone` repaints the icon and, unless `accent` was set to something else, the accent.
   */
  readonly iconShardTone?: number;
  readonly tone?: StatusBannerTone;
  /** Button label (e.g. "Got it"). No label = no button. */
  readonly actionLabel?: string;
  /** Auto-dismiss after this many ms; omit to stay until dismissed. */
  readonly autoDismissMs?: number;
  /** Screen y (CSS px) of the banner's top edge. */
  readonly topPx: number;
  /**
   * When set, the banner sits this far (CSS px, plus the bottom safe area) above the bottom edge instead and
   * `topPx` is ignored. For callers whose anchor would sit under a top banner.
   */
  readonly bottomPx?: number;
  readonly reducedMotion: boolean;
  /** Called once, however the notice went away. */
  readonly onDismiss?: (reason: InFlowNoticeDismissReason) => void;
}

export interface InFlowNoticeHandle {
  readonly element: HTMLElement;
  close(reason?: InFlowNoticeDismissReason): void;
  isOpen(): boolean;
  /** Hides or shows the notice without closing it (hidden = not seen, not read out, no taps; timers keep running). */
  setHidden(hidden: boolean): void;
  /** Recolours a card shown with `iconShardTone` (icon gem and accent) to the shard's current tone; no-op otherwise. */
  setShardTone?(tone: number): void;
  /** The card's box on screen (CSS px), or null once it is closed. Read by the host to see whether the player is under it. */
  rect?(): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null;
  /** Dims the card (still readable, still tappable) while the player walks under it; off again when the player leaves. */
  setYielding?(yielding: boolean): void;
}

export const IN_FLOW_NOTICE_HOST_CLASS = 'mazer-inflow-notice-host';
/** Matches --mazer-token-motion-duration-base (the slide-out before removal). */
const CLOSE_TRANSITION_MS = 200;
/** The registry icon inside the icon well. */
const NOTICE_ICON_PX = NEON_TEXT_SKIN.glyph.iconPx;

export const mountInFlowNotice = (props: InFlowNoticeProps, ownerDocument: Document = document): InFlowNoticeHandle => {
  const host = ownerDocument.createElement('div');
  host.className = IN_FLOW_NOTICE_HOST_CLASS;
  const fromBottom = props.bottomPx !== undefined;
  if (fromBottom) host.style.bottom = `calc(${Math.max(0, Math.round(props.bottomPx ?? 0))}px + env(safe-area-inset-bottom, 0px))`;
  else host.style.top = `${Math.max(0, Math.round(props.topPx))}px`;
  let open = true;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const close = (reason: InFlowNoticeDismissReason = 'closed'): void => {
    if (!open) return;
    open = false;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    banner.classList.remove('mazer-inflow-notice--open');
    const view = ownerDocument.defaultView;
    const remove = (): void => host.remove();
    if (view && !props.reducedMotion) view.setTimeout(remove, CLOSE_TRANSITION_MS);
    else remove();
    props.onDismiss?.(reason);
  };

  const rich = Boolean(props.heading);
  const banner = createStatusBanner({
    message: props.body,
    tone: props.tone ?? 'info',
    className: [
      'mazer-inflow-notice',
      fromBottom ? 'mazer-inflow-notice--bottom' : '',
      props.reducedMotion ? 'mazer-inflow-notice--reduced' : 'mazer-status-banner--live',
      rich ? 'mazer-status-banner--rich' : ''
    ].filter(Boolean).join(' '),
    actionLabel: props.actionLabel,
    onAction: props.actionLabel ? () => close('action') : undefined
  }, ownerDocument);
  banner.dataset.mazerComponent = 'InFlowNotice';
  const accent = props.accent ?? (props.icon ? resolveMechanicIconAccentCss(props.icon) : undefined);
  if (accent) banner.style.setProperty('--mazer-neon-accent', accent);
  const marker = banner.querySelector('.mazer-status-banner__marker');
  const message = banner.querySelector('.mazer-status-banner__message');
  let heading: HTMLElement | null = null;
  let iconCanvas: HTMLCanvasElement | null = null;
  if (rich) {
    heading = ownerDocument.createElement('span');
    heading.className = 'mazer-status-banner__heading';
    message?.before(heading);
    if (props.icon) {
      const well = ownerDocument.createElement('span');
      well.className = 'mazer-status-banner__glyph';
      well.setAttribute('aria-hidden', 'true');
      const canvas = ownerDocument.createElement('canvas');
      const dpr = ownerDocument.defaultView?.devicePixelRatio ?? 1;
      if (paintMechanicIconCanvas(canvas as never, props.icon, NOTICE_ICON_PX, dpr, undefined, props.iconShardTone)) {
        well.append(canvas);
        iconCanvas = canvas;
      }
      banner.prepend(well);
    }
  }
  const markerText = props.title || (marker?.textContent ?? '');
  // A live region announces changes, not the text it was inserted with: insert it empty, fill it once it is in the page.
  if (marker) marker.textContent = '';
  if (message) message.textContent = '';
  const fill = (): void => {
    if (marker) marker.textContent = markerText;
    if (heading) heading.textContent = props.heading ?? '';
    if (message) message.textContent = props.body;
  };

  host.append(banner);
  ownerDocument.body.append(host);
  const view = ownerDocument.defaultView;
  // Next frame, so the open transition runs from the closed state and the region already exists when it is filled.
  if (view?.requestAnimationFrame) {
    view.requestAnimationFrame(() => {
      if (!open) return;
      fill();
      banner.classList.add('mazer-inflow-notice--open');
    });
  } else {
    fill();
    banner.classList.add('mazer-inflow-notice--open');
  }
  if (props.autoDismissMs !== undefined && props.autoDismissMs > 0) {
    timer = setTimeout(() => close('timeout'), props.autoDismissMs);
  }
  const setHidden = (hidden: boolean): void => {
    // visibility (not display or [hidden]): the host's flex layout stays put and the banner leaves the a11y tree.
    host.style.visibility = hidden ? 'hidden' : '';
  };
  const followsShard = props.iconShardTone !== undefined;
  const accentFollowsShard = followsShard && (props.accent === undefined || props.accent === shardToneCss(props.iconShardTone ?? 0));
  let lastTone = props.iconShardTone;
  const setShardTone = (tone: number): void => {
    if (!open || !followsShard || tone === lastTone) return;
    lastTone = tone;
    if (accentFollowsShard) banner.style.setProperty('--mazer-neon-accent', shardToneCss(tone));
    if (iconCanvas && props.icon) {
      paintMechanicIconCanvas(iconCanvas as never, props.icon, NOTICE_ICON_PX, ownerDocument.defaultView?.devicePixelRatio ?? 1, undefined, tone);
    }
  };
  const rect = (): { x: number; y: number; width: number; height: number } | null => {
    if (!open) return null;
    const box = banner.getBoundingClientRect();
    return { x: box.left, y: box.top, width: box.width, height: box.height };
  };
  const setYielding = (yielding: boolean): void => {
    if (!open) return;
    if (yielding) banner.classList.add('mazer-inflow-notice--yield');
    else banner.classList.remove('mazer-inflow-notice--yield');
  };
  return { element: banner, close, isOpen: () => open, setHidden, setShardTone, rect, setYielding };
};
