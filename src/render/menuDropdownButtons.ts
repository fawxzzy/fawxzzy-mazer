import type Phaser from 'phaser';
import type { LegacyHitRect } from '../legacy-runtime/legacyHitTarget';
import {
  CLOSED_LEGACY_MENU_DROPDOWN_STATE,
  LEGACY_MENU_DROPDOWN_DISABLED_ALPHA,
  LEGACY_MENU_DROPDOWN_ICON_SIZE_PX,
  LEGACY_MENU_DROPDOWN_ITEMS,
  LEGACY_MENU_DROPDOWN_LABEL_FONT_PX,
  LEGACY_MENU_DROPDOWN_TOGGLE_ACTION,
  resolveLegacyMenuDropdownLayout,
  resolveLegacyMenuDropdownLinearProgress,
  resolveLegacyMenuDropdownProgress,
  resolveLegacyMenuDropdownRowAlpha,
  resolveLegacyMenuDropdownSlideOffset,
  resolveLegacyMenuDropdownTap,
  setLegacyMenuDropdownOpen,
  type LegacyMenuDropdownItem,
  type LegacyMenuDropdownItemId,
  type LegacyMenuDropdownLayout,
  type LegacyMenuDropdownRect,
  type LegacyMenuDropdownState
} from '../legacy-runtime/legacyMenuDropdown';
import {
  MENU_DROPDOWN_ACCENT,
  MENU_DROPDOWN_FOREGROUND,
  MENU_DROPDOWN_PANEL_FILL,
  drawMenuBurgerGlyph,
  drawMenuDropdownPanel
} from './menuDropdownArt';
import { drawMenuQuickButtonPlate, resolveMenuQuickPlatePlan } from './menuQuickButtonArt';
import {
  resolveLegacyMenuQuickAlpha,
  resolveLegacyMenuQuickLayout,
  resolveLegacyMenuQuickSlideOffset
} from '../legacy-runtime/legacyMenuQuickButtons';
import { toCyberArcadeCssHex } from './cyberArcadeMaterial';
import { themeIconColor } from '../theme/themes';
import { resolveButtonIconPressedTextureKey } from './buttonIcons';
import { drawPresenceDot } from './presenceCounterView';
import {
  UPDATE_READY_ACCENT,
  drawUpdateReadyBadge,
  drawUpdateReadyRefreshIcon,
  drawUpdateReadyRowTone,
  resolveUpdateReadyBadgePlan
} from './updateReadyArt';
import {
  MAIL_ACCENT,
  drawMailRowIcon,
  drawMailRowTone,
  drawMailSymbol,
  resolveMailSymbolPlan
} from './mailArt';
import {
  LEGACY_PRESENCE_DOT_DIAMETER_PX,
  resolveLegacyPresenceDotAlpha
} from '../legacy-runtime/legacyPresenceCounterLayout';

/** Invisible hit zones (alpha 0.001 so Phaser still hit-tests them); the colour is a theme token, never seen. */
const HIT_ZONE_FILL = MENU_DROPDOWN_PANEL_FILL;
const HIT_ZONE_ALPHA = 0.001;
/** Gap between the open toggle's X and its optional visible label (no screen passes one since 2026-12-09). */
const OPEN_TOGGLE_LABEL_GAP_PX = 6;
/** Glyph size inside a header quick button (the touch target stays 44 px). */
const QUICK_BUTTON_ICON_SIZE_PX = 22;

/**
 * L6 main-menu dropdown wiring (Phaser). MenuScene (Wave 5C guarded) only asks this controller for its buttons while
 * the menu has no overlay, closes it on Esc, and supplies a small host. Everything else (toggle, scrim, panel, rows,
 * open/close animation, highlight) lives here.
 *
 * Input: the toggle sits at the old header depth (3). While the panel is open a full-screen transparent scrim (depth 5)
 * sits over everything else, so the Start hit zone and the tap-anywhere start never see a tap; the rows (depth 7) sit
 * over the scrim. The scrim also counts as an "other button" for the tap-anywhere exclusion, so even a tap that slips
 * past the object hit test cannot start a run while the panel is open or closing.
 *
 * MAZER-UI-095: the in-game Menu is a second instance of this same controller (same panel, rows, hit zones, timings).
 * It passes options the main menu does not: the open X publishes 'Resume' (no visible word since 2026-12-09), a tap on
 * the X or outside the panel calls `dismissed` (the scene resumes the run), and some rows keep the panel open when
 * picked (Sound, the two-tap Reset level / Main menu arm). Rows may carry a state word or be disabled.
 */

/** Structural twin of MenuScene's UiButton (kept local so the scene's interface stays private). */
export interface MenuDropdownUiButton {
  background: Phaser.GameObjects.Rectangle;
  bounds: LegacyHitRect;
  iconOnly?: boolean;
  label: Phaser.GameObjects.Text;
  semanticAction?: string;
  setActive(active: boolean): void;
  text: string;
  updateFrame?(time: number): void;
  destroy(): void;
}

export interface MenuDropdownHost<TId extends string = LegacyMenuDropdownItemId> {
  readonly scene: Phaser.Scene;
  readonly fontFamily: string;
  now(): number;
  reducedMotion(): boolean;
  /** Header-family blink alpha for the closed toggle (the same pulse the old corner icons used). */
  blinkAlpha(time: number, active: boolean): number;
  /** Texture for a row's icon image; null = the row has no image (it is painted by `drawIcon`). */
  textureKey(id: TId): string | null;
  /** Optional named frame on that texture (the HUD atlas glyphs). */
  textureFrame?(id: TId): string | undefined;
  /** Crops, sizes and places a HUD icon image exactly like the header icons. */
  placeIcon(image: Phaser.GameObjects.Image, id: TId, centerX: number, centerY: number, size: number, alpha: number): void;
  /** Optional vector icon painter for rows without an image (Reset level, Main menu, and the Guide and Sound header chips). `lit` = highlighted row (C pressed colours). */
  drawIcon?(graphics: Phaser.GameObjects.Graphics, id: TId, centerX: number, centerY: number, size: number, alpha: number, lit: boolean): void;
  prepareText(text: Phaser.GameObjects.Text): void;
  /** Runs a row's action (opens Settings, the account surface or the Leaderboard). */
  select(id: TId): void;
  requestRebuild(): void;
  /** Called every menu frame by the toggle (keeps per-frame menu side effects the retired corner icons owned). */
  tick?(time: number): void;
  /**
   * The clock the scene hands every button's `updateFrame(time)` each frame (the held sim time while a dropdown is open).
   * The toggle's build-time first frame reads it, not `now()`, so blink, update badge and the Mail pulse start all share one
   * clock; `now()` is the real clock the dropdown's own slide, fade and press flash use. Unset: falls back to `now()`.
   */
  frameNow?(): number;
  /**
   * When set, a tap on the X or outside the panel closes it at once and calls this (the in-game menu resumes the run).
   * Unset (main menu): the panel animates closed and nothing else happens.
   */
  dismissed?(): void;
  /** Rows whose pick leaves the panel open (in-game Sound toggle, the first press of a two-tap row). */
  keepOpenOnSelect?(id: TId): boolean;
  /** Colour of the live dot on an info row (default: the panel accent). */
  readonly presenceDotColor?: number;
}

export interface MenuDropdownToggleOptions {
  /** Name the closed toggle publishes (default 'Menu'). */
  readonly closedAction?: string;
  /** Name the open toggle (the X) publishes; default = closedAction. In game this is 'Resume' (a name for QA, not a label on screen). */
  readonly openAction?: string;
  /** Optional visible label drawn to the left of the open X (no screen uses one since 2026-12-09). Its touch area joins the toggle's. */
  readonly openLabel?: string | null;
  /** MAZER-PWA-009: the gold ring-pulse "!" at the closed toggle's top-right corner (main menu, update waiting). */
  readonly updateBadge?: boolean;
  /**
   * MAZER-MSG-003: the unread envelope at the closed toggle's top-right corner (top LEFT while the update badge holds the right).
   * `mailPulseStart` is asked (with the frame time) only while the symbol is visible; it returns when the one-time pulse of a
   * notable update began, or null for none (always null under Reduced Motion).
   */
  readonly mailSymbol?: boolean;
  readonly mailPulseStart?: (timeMs: number) => number | null;
}

/** One header icon button (Sound, Guide): a row's id, its words for QA, and Sound's on/off (null = no such state). */
export interface MenuDropdownQuickItem<TId extends string = LegacyMenuDropdownItemId> {
  readonly id: TId;
  readonly label: string;
  readonly semanticAction: string;
  readonly on?: boolean | null;
}

/**
 * Header icon chips that sit LEFT of the toggle while the panel is open (Zac, 2026-12-08 ask, 2026-12-09 picks). `items` are
 * in display order (left to right). Picking one runs the same host.select / keepOpenOnSelect path a row did, so Sound flips
 * in place and Guide closes the panel and opens the Guide. `dividerBeforeId` draws a hairline above that row.
 */
export interface MenuDropdownQuickInput<TId extends string = LegacyMenuDropdownItemId> {
  readonly items: readonly MenuDropdownQuickItem<TId>[];
  readonly dividerBeforeId?: TId;
}

export interface MenuDropdownBuildInput<TId extends string = LegacyMenuDropdownItemId> {
  quick?: MenuDropdownQuickInput<TId>;
  toggleFrame: LegacyMenuDropdownRect;
  toggleHit: LegacyHitRect;
  viewport: { width: number; height: number };
  safeArea?: { left?: number; right?: number };
  items?: readonly LegacyMenuDropdownItem<TId>[];
  panelWidth?: number;
  toggle?: MenuDropdownToggleOptions;
}

export const MENU_DROPDOWN_TOGGLE_DEPTH = 3;
export const MENU_DROPDOWN_SCRIM_DEPTH = 5;
export const MENU_DROPDOWN_PANEL_DEPTH = 6;
export const MENU_DROPDOWN_ROW_DEPTH = 7;
/** How long the toggle keeps its pressed look after a tap (a quick touch tap is otherwise a single frame). */
export const MENU_TOGGLE_PRESS_FLASH_MS = 180;

const hitRect = (rect: LegacyMenuDropdownRect): LegacyHitRect => ({
  bottom: rect.top + rect.height,
  centerX: rect.left + (rect.width / 2),
  centerY: rect.top + (rect.height / 2),
  height: rect.height,
  left: rect.left,
  right: rect.left + rect.width,
  top: rect.top,
  width: rect.width
});

export class LegacyMenuDropdownController<TId extends string = LegacyMenuDropdownItemId> {
  private state: LegacyMenuDropdownState = CLOSED_LEGACY_MENU_DROPDOWN_STATE;
  private highlightIndex: number | null = null;
  private closeRebuildPending = false;

  constructor(private readonly host: MenuDropdownHost<TId>) {}

  isOpen(): boolean {
    return this.state.open;
  }

  /** 0 closed .. 1 fully open, eased like the panel (the Menu header uses it to fade what sits behind the buttons). */
  openProgress(): number {
    return this.progress();
  }

  /** True while the panel is open or still animating closed (input stays blocked for the whole close). */
  isShown(): boolean {
    return this.state.open || resolveLegacyMenuDropdownLinearProgress(this.state, this.host.now(), this.host.reducedMotion()) > 0;
  }

  open(): void {
    if (this.state.open) {
      return;
    }
    this.state = setLegacyMenuDropdownOpen(this.state, true, this.host.now(), this.host.reducedMotion());
    this.highlightIndex = null;
    this.closeRebuildPending = false;
    this.host.requestRebuild();
  }

  /** Closes the panel; returns whether it was open. `instant` skips the close animation (used when a row is picked). */
  close(instant = false): boolean {
    const wasOpen = this.state.open;
    if (!wasOpen && !instant) {
      return false;
    }
    this.state = setLegacyMenuDropdownOpen(this.state, false, this.host.now(), this.host.reducedMotion(), instant);
    this.highlightIndex = null;
    if (instant || this.host.reducedMotion()) {
      this.closeRebuildPending = false;
      this.host.requestRebuild();
    } else {
      // Rows and scrim stay (non-interactive) until the close animation ends, then one rebuild drops them.
      this.closeRebuildPending = true;
    }
    return wasOpen;
  }

  toggle(): void {
    if (this.state.open) {
      this.dismiss();
    } else {
      this.open();
    }
  }

  /** The scene calls this on every UI rebuild: anything other than the surface that owns the panel snaps it shut. */
  syncVisibility(visible: boolean): void {
    if (!visible && (this.state.open || this.closeRebuildPending)) {
      this.state = CLOSED_LEGACY_MENU_DROPDOWN_STATE;
      this.highlightIndex = null;
      this.closeRebuildPending = false;
    }
  }

  buildButtons(input: MenuDropdownBuildInput<TId>): MenuDropdownUiButton[] {
    const items = input.items ?? (LEGACY_MENU_DROPDOWN_ITEMS as unknown as readonly LegacyMenuDropdownItem<TId>[]);
    const layout = resolveLegacyMenuDropdownLayout<TId>({
      items,
      panelWidth: input.panelWidth,
      safeArea: input.safeArea,
      toggleFrame: input.toggleFrame,
      toggleHit: input.toggleHit,
      viewport: input.viewport
    });
    const toggle = this.createToggle(input, layout);
    const buttons: MenuDropdownUiButton[] = [toggle];
    if (this.isShown()) {
      buttons.push(this.createScrim(input, layout));
      layout.rows.forEach((_row, index) => buttons.push(this.createRow(layout, index)));
      if (input.quick !== undefined && input.quick.items.length > 0) {
        // The toggle's own touch target is the anchor.
        buttons.push(...this.createQuickButtons(input.quick, toggle.bounds));
      }
    }
    return buttons;
  }

  /**
   * The dropdown animates on the host's clock (the scene's REAL clock), not on the frame `time` the scene hands the
   * buttons: while the menu is open the scene freezes the game behind it (legacyMenuFreezeClock.ts) and that frame time
   * holds, but the slide, fade, press flash and dot pulse must keep moving. State is written and read with host.now().
   */
  private progress(): number {
    return resolveLegacyMenuDropdownProgress(this.state, this.host.now(), this.host.reducedMotion());
  }

  /** The X or a tap outside: the main menu animates shut; the in-game menu shuts at once and resumes. */
  private dismiss(): void {
    if (this.host.dismissed === undefined) {
      this.close();
      return;
    }
    this.close(true);
    this.host.dismissed();
  }

  private createToggle(input: MenuDropdownBuildInput<TId>, panelLayout: LegacyMenuDropdownLayout<TId>): MenuDropdownUiButton {
    const { scene } = this.host;
    const frame = input.toggleFrame;
    const size = Math.min(frame.width, frame.height);
    const centerX = frame.left + (frame.width / 2);
    const centerY = frame.top + (frame.height / 2);
    const closedAction = input.toggle?.closedAction ?? LEGACY_MENU_DROPDOWN_TOGGLE_ACTION;
    const openAction = input.toggle?.openAction ?? closedAction;
    const openLabelText = input.toggle?.openLabel ?? null;
    // An optional word beside the open X (right-aligned against the X, row font, accent colour); none is passed today.
    const openLabel = openLabelText === null
      ? null
      : scene.add.text(Math.round(frame.left - OPEN_TOGGLE_LABEL_GAP_PX), Math.round(centerY), openLabelText, {
        color: toCyberArcadeCssHex(MENU_DROPDOWN_ACCENT),
        fontFamily: this.host.fontFamily,
        fontSize: `${LEGACY_MENU_DROPDOWN_LABEL_FONT_PX}px`
      }).setOrigin(1, 0.5).setDepth(MENU_DROPDOWN_TOGGLE_DEPTH).setVisible(false);
    if (openLabel !== null) {
      this.host.prepareText(openLabel);
    }
    // While open, the visible label is part of the Resume target: the zone grows left to cover it (never below 44 px).
    const widen = openLabel !== null && this.state.open;
    const widenedLeft = widen
      ? Math.min(input.toggleHit.left, Math.floor(openLabel.x - openLabel.width) - OPEN_TOGGLE_LABEL_GAP_PX)
      : input.toggleHit.left;
    const layout: LegacyMenuDropdownLayout<TId> = widen
      ? {
        ...panelLayout,
        toggle: {
          height: panelLayout.toggle.height,
          left: widenedLeft,
          top: panelLayout.toggle.top,
          width: (panelLayout.toggle.left + panelLayout.toggle.width) - widenedLeft
        }
      }
      : panelLayout;
    const hit = widen ? hitRect(layout.toggle) : input.toggleHit;
    const background = scene.add.rectangle(hit.centerX, hit.centerY, hit.width, hit.height, HIT_ZONE_FILL, HIT_ZONE_ALPHA);
    background.setInteractive({ useHandCursor: true });
    background.setDepth(MENU_DROPDOWN_TOGGLE_DEPTH);
    // Drawn around (0, 0) and positioned at the frame centre so the blink scale grows from the centre.
    const graphics = scene.add.graphics({ x: centerX, y: centerY }).setDepth(MENU_DROPDOWN_TOGGLE_DEPTH);
    // MAZER-PWA-009: its own Graphics (world coordinates, never scaled by the blink) so the badge keeps full strength.
    const badgeGraphics = input.toggle?.updateBadge === true ? scene.add.graphics().setDepth(MENU_DROPDOWN_TOGGLE_DEPTH) : null;
    const mailGraphics = input.toggle?.mailSymbol === true ? scene.add.graphics().setDepth(MENU_DROPDOWN_TOGGLE_DEPTH) : null;
    const label = scene.add.text(centerX, centerY, '', { fontFamily: this.host.fontFamily, fontSize: '1px' })
      .setOrigin(0.5)
      .setVisible(false);
    let active = false;
    let drawnKey = '';
    let drawnBadgeKey = '';
    let drawnMailKey = '';
    // MAZER-UI-097: C's pressed look (soft cyan ring) shows while the pointer is on the toggle and for a beat after a tap.
    let pressedUntil = 0;
    background.on('pointerover', () => { active = true; });
    background.on('pointerout', () => { active = false; });
    background.on('pointerdown', () => {
      pressedUntil = this.host.now() + MENU_TOGGLE_PRESS_FLASH_MS;
      this.toggle();
    });
    const updateFrame = (time: number): void => {
      this.host.tick?.(time);
      const progress = this.progress();
      const open = progress > 0.4;
      const pressed = active || this.host.now() < pressedUntil;
      const key = `${progress.toFixed(3)}|${open}|${pressed}`;
      if (key !== drawnKey) {
        drawnKey = key;
        graphics.clear();
        // MAZER-UI-097: one ink for the lines in both states, like C (menu / menuOpen); the X is marked by its cyan dust
        // dot. The ink stays the foreground the Guide's Menu row passes, so the guide and the button remain one draw.
        drawMenuBurgerGlyph(graphics, 0, 0, size, progress, themeIconColor(MENU_DROPDOWN_FOREGROUND), 1, pressed);
      }
      if (this.state.open) {
        graphics.setAlpha(1).setScale(1);
      } else {
        // MAZER-UI-097: a pressed toggle holds full alpha so C's pressed ring and cyan lines read through the blink.
        graphics.setAlpha(pressed ? 1 : Math.max(this.host.blinkAlpha(time, active), progress)).setScale(1);
      }
      openLabel?.setAlpha(progress).setVisible(this.state.open && progress > 0.01);
      if (badgeGraphics !== null) {
        const plan = resolveUpdateReadyBadgePlan({
          centerX,
          centerY,
          openProgress: progress,
          panelOpen: this.state.open,
          reducedMotion: this.host.reducedMotion(),
          size,
          timeMs: time
        });
        // Redraw only on a change (a still Reduced Motion ring or a hidden badge costs nothing per frame).
        const badgeKey = plan.visible ? `${plan.alpha.toFixed(3)}|${plan.pulsePhase.toFixed(3)}` : 'hidden';
        if (badgeKey !== drawnBadgeKey) {
          drawnBadgeKey = badgeKey;
          badgeGraphics.clear();
          drawUpdateReadyBadge(badgeGraphics, plan);
        }
      }
      if (mailGraphics !== null) {
        const base = {
          centerX,
          centerY,
          openProgress: progress,
          panelOpen: this.state.open,
          side: input.toggle?.updateBadge === true ? 'left' as const : 'right' as const,
          size
        };
        const visible = resolveMailSymbolPlan(base).visible;
        const pulseStart = visible ? (input.toggle?.mailPulseStart?.(time) ?? null) : null;
        const mailPlan = resolveMailSymbolPlan({ ...base, pulseElapsedMs: pulseStart === null ? null : time - pulseStart });
        const mailKey = mailPlan.visible ? `${mailPlan.alpha.toFixed(3)}|${mailPlan.pulse === null ? '-' : mailPlan.pulse.toFixed(2)}` : 'hidden';
        if (mailKey !== drawnMailKey) {
          drawnMailKey = mailKey;
          mailGraphics.clear();
          drawMailSymbol(mailGraphics, mailPlan);
        }
      }
      if (this.closeRebuildPending && !this.isShown()) {
        this.closeRebuildPending = false;
        this.host.requestRebuild();
      }
    };
    // Same clock as the scene's per-frame button loop (MenuDropdownHost.frameNow), never the real clock.
    updateFrame(this.host.frameNow?.() ?? this.host.now());
    const action = this.state.open ? openAction : closedAction;
    return {
      background,
      bounds: hitRect(layout.toggle),
      iconOnly: true,
      label,
      semanticAction: action,
      setActive: (value: boolean) => { active = value; },
      text: action,
      updateFrame,
      destroy: () => {
        graphics.destroy();
        badgeGraphics?.destroy();
        mailGraphics?.destroy();
        background.destroy();
        label.destroy();
        openLabel?.destroy();
      }
    };
  }

  /** The header icon buttons (Sound, Guide): one 44 px touch target each, drawn over the scrim like a row. */
  private createQuickButtons(quick: MenuDropdownQuickInput<TId>, anchor: LegacyHitRect): MenuDropdownUiButton[] {
    const entries = resolveLegacyMenuQuickLayout<TId>({
      anchorLeft: anchor.left,
      ids: quick.items.map((item) => item.id),
      toggleHit: anchor
    });
    return entries.map((entry, index) => this.createQuickButton(quick.items[index]!, entry.rect, index, entries.length));
  }

  private createQuickButton(
    item: MenuDropdownQuickItem<TId>,
    rect: LegacyMenuDropdownRect,
    index: number,
    count: number
  ): MenuDropdownUiButton {
    const { scene } = this.host;
    const centerX = rect.left + (rect.width / 2);
    const centerY = rect.top + (rect.height / 2);
    const background = scene.add.rectangle(centerX, centerY, rect.width, rect.height, HIT_ZONE_FILL, HIT_ZONE_ALPHA);
    background.setDepth(MENU_DROPDOWN_ROW_DEPTH);
    if (this.state.open) {
      background.setInteractive({ useHandCursor: true });
    }
    const plate = scene.add.graphics().setDepth(MENU_DROPDOWN_ROW_DEPTH);
    const iconGraphics = this.host.drawIcon === undefined ? null : scene.add.graphics().setDepth(MENU_DROPDOWN_ROW_DEPTH);
    const label = scene.add.text(0, 0, '', { fontFamily: this.host.fontFamily, fontSize: '1px' }).setVisible(false);
    let active = false;
    let pressedUntil = 0;
    background.on('pointerover', () => { active = true; });
    background.on('pointerout', () => { active = false; });
    background.on('pointerdown', () => {
      if (this.state.open) {
        pressedUntil = this.host.now() + MENU_TOGGLE_PRESS_FLASH_MS;
        this.pick(item.id);
      }
    });
    let drawnKey = '';
    const updateFrame = (): void => {
      if (!this.state.open && background.input?.enabled) {
        background.disableInteractive();
      }
      const progress = this.progress();
      const alpha = resolveLegacyMenuQuickAlpha(progress, index, count);
      const slide = resolveLegacyMenuQuickSlideOffset(progress);
      const lit = this.state.open && (active || this.host.now() < pressedUntil);
      const key = `${alpha.toFixed(3)}|${slide}|${lit}|${item.on ?? 'x'}`;
      if (key === drawnKey) {
        return;
      }
      drawnKey = key;
      plate.clear();
      drawMenuQuickButtonPlate(plate, rect, slide, lit, item.on ?? null, alpha);
      if (iconGraphics !== null) {
        iconGraphics.clear();
        const glyphAlpha = resolveMenuQuickPlatePlan(lit, item.on ?? null, alpha).glyphAlpha;
        this.host.drawIcon?.(iconGraphics, item.id, centerX + slide, centerY, QUICK_BUTTON_ICON_SIZE_PX, glyphAlpha, lit);
      }
    };
    updateFrame();
    return {
      background,
      bounds: hitRect(rect),
      iconOnly: true,
      label,
      semanticAction: item.semanticAction,
      setActive: (value: boolean) => { active = value; },
      text: item.label,
      updateFrame,
      destroy: () => {
        plate.destroy();
        iconGraphics?.destroy();
        background.destroy();
        label.destroy();
      }
    };
  }

  private createScrim(input: MenuDropdownBuildInput<TId>, layout: LegacyMenuDropdownLayout<TId>): MenuDropdownUiButton {
    const { scene } = this.host;
    const { width, height } = input.viewport;
    const background = scene.add.rectangle(width / 2, height / 2, width, height, HIT_ZONE_FILL, HIT_ZONE_ALPHA);
    background.setDepth(MENU_DROPDOWN_SCRIM_DEPTH);
    if (this.state.open) {
      background.setInteractive();
    }
    background.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (!this.state.open) {
        return;
      }
      const tap = resolveLegacyMenuDropdownTap<TId>(layout, { x: pointer.worldX, y: pointer.worldY });
      if (tap.kind === 'row') {
        this.pick(tap.id);
      } else if (tap.kind !== 'panel') {
        // The X, or anywhere outside the panel: close, and nothing else happens (no run starts).
        this.dismiss();
      }
    });
    const panelGraphics = scene.add.graphics().setDepth(MENU_DROPDOWN_PANEL_DEPTH);
    const label = scene.add.text(0, 0, '', { fontFamily: this.host.fontFamily, fontSize: '1px' }).setVisible(false);
    // A hairline above one row: between the row groups, never a new row.
    const dividerId = input.quick?.dividerBeforeId;
    const dividerIndex = dividerId === undefined ? -1 : layout.rows.findIndex((row) => row.item.id === dividerId);
    let drawnKey = '';
    const updateFrame = (): void => {
      if (!this.state.open && background.input?.enabled) {
        background.disableInteractive();
      }
      const progress = this.progress();
      const offset = resolveLegacyMenuDropdownSlideOffset(progress);
      const key = `${progress.toFixed(3)}|${offset}|${this.highlightIndex}`;
      if (key === drawnKey) {
        return;
      }
      drawnKey = key;
      panelGraphics.clear();
      drawMenuDropdownPanel(panelGraphics, layout.panel, layout.rows.map((row) => row.rect), progress, offset, this.highlightIndex);
      if (dividerIndex > 0) {
        const rowRect = layout.rows[dividerIndex]!.rect;
        panelGraphics.lineStyle(1, MENU_DROPDOWN_ACCENT, 0.24 * progress);
        panelGraphics.lineBetween(rowRect.left + 14, rowRect.top + offset + 0.5, rowRect.left + rowRect.width - 14, rowRect.top + offset + 0.5);
      }
    };
    updateFrame();
    return {
      background,
      bounds: hitRect({ height, left: 0, top: 0, width }),
      iconOnly: true,
      label,
      semanticAction: 'Close menu',
      setActive: () => undefined,
      text: 'Close menu',
      updateFrame,
      destroy: () => {
        panelGraphics.destroy();
        background.destroy();
        label.destroy();
      }
    };
  }

  private createRow(layout: LegacyMenuDropdownLayout<TId>, index: number): MenuDropdownUiButton {
    const { scene } = this.host;
    const row = layout.rows[index]!;
    const rect = row.rect;
    const disabled = row.item.disabled === true;
    // An info row (a status line; none today, the "<n> online" row moved to the Leaderboard header 2026-12-08) is full
    // brightness but never interactive; it shows the live dot in the icon slot instead of an icon.
    const info = row.item.info === true;
    const inert = disabled || info;
    const dotGraphics = info ? scene.add.graphics().setDepth(MENU_DROPDOWN_ROW_DEPTH) : null;
    // MAZER-PWA-009: the "Update ready" notice row (A1 gold look). Its tint is created first so it sits under the glyph
    // and words at the same depth; it paints its own gold refresh glyph instead of the host's row icon.
    const notice = row.item.notice === true;
    // MAZER-MSG-003: the Mail row paints its own tone and envelope the same way.
    const mailMark = row.item.mail ?? null;
    const ownArt = notice || mailMark !== null;
    const toneGraphics = ownArt ? scene.add.graphics().setDepth(MENU_DROPDOWN_ROW_DEPTH) : null;
    const noticeIconGraphics = ownArt ? scene.add.graphics().setDepth(MENU_DROPDOWN_ROW_DEPTH) : null;
    const background = scene.add.rectangle(
      rect.left + (rect.width / 2),
      rect.top + (rect.height / 2),
      rect.width,
      rect.height,
      HIT_ZONE_FILL,
      HIT_ZONE_ALPHA
    );
    background.setDepth(MENU_DROPDOWN_ROW_DEPTH);
    if (this.state.open && !inert) {
      background.setInteractive({ useHandCursor: true });
    }
    const iconKey = ownArt ? null : this.host.textureKey(row.item.id);
    const iconFrame = this.host.textureFrame?.(row.item.id);
    // MAZER-UI-097: the lit row shows the icon's pressed bake (C: cyan ink), when one exists (whole textures only).
    const litIconKey = iconKey === null || iconFrame !== undefined ? null : resolveButtonIconPressedTextureKey(iconKey);
    const icon = iconKey === null
      ? null
      : scene.add.image(0, 0, iconKey, iconFrame)
        .setOrigin(0.5, 0.5)
        .setDepth(MENU_DROPDOWN_ROW_DEPTH)
        .setVisible(false);
    const iconGraphics = this.host.drawIcon === undefined || ownArt ? null : scene.add.graphics().setDepth(MENU_DROPDOWN_ROW_DEPTH);
    const label = scene.add.text(row.labelLeft, row.centerY, row.item.label, {
      color: toCyberArcadeCssHex(MENU_DROPDOWN_FOREGROUND),
      fontFamily: this.host.fontFamily,
      fontSize: `${LEGACY_MENU_DROPDOWN_LABEL_FONT_PX}px`
    }).setOrigin(0, 0.5).setDepth(MENU_DROPDOWN_ROW_DEPTH);
    this.host.prepareText(label);
    const stateText = row.item.stateText ?? null;
    const state = stateText === null
      ? null
      : scene.add.text(row.stateRight, row.centerY, stateText, {
        color: toCyberArcadeCssHex(MENU_DROPDOWN_ACCENT),
        fontFamily: this.host.fontFamily,
        fontSize: `${LEGACY_MENU_DROPDOWN_LABEL_FONT_PX - 2}px`
      }).setOrigin(1, 0.5).setDepth(MENU_DROPDOWN_ROW_DEPTH);
    if (state !== null) {
      this.host.prepareText(state);
    }
    const setHighlight = (on: boolean): void => {
      if (on && this.state.open && !inert) {
        this.highlightIndex = index;
      } else if (!on && this.highlightIndex === index) {
        this.highlightIndex = null;
      }
    };
    background.on('pointerover', () => setHighlight(true));
    background.on('pointerout', () => setHighlight(false));
    background.on('pointerdown', () => {
      if (this.state.open && !inert) {
        this.pick(row.item.id);
      }
    });
    let drawnKey = '';
    const updateFrame = (): void => {
      if (!this.state.open && background.input?.enabled) {
        background.disableInteractive();
      }
      const progress = this.progress();
      const offset = resolveLegacyMenuDropdownSlideOffset(progress);
      const alpha = resolveLegacyMenuDropdownRowAlpha(progress, index, layout.rows.length) * (disabled ? LEGACY_MENU_DROPDOWN_DISABLED_ALPHA : 1);
      const lit = this.highlightIndex === index;
      const dotAlpha = info ? resolveLegacyPresenceDotAlpha(true, this.host.now(), this.host.reducedMotion()) : 1;
      const key = `${alpha.toFixed(3)}|${offset}|${lit}|${dotAlpha.toFixed(2)}`;
      if (key === drawnKey) {
        return;
      }
      drawnKey = key;
      label.setPosition(row.labelLeft, row.centerY + offset)
        // An info row is a status line, not a button: the same teal as a state word like "On".
        // The update notice keeps its gold words lit or not (its tint already marks it).
        .setColor(toCyberArcadeCssHex(notice
          ? UPDATE_READY_ACCENT
          : (lit || info || mailMark?.unread === true ? MENU_DROPDOWN_ACCENT : MENU_DROPDOWN_FOREGROUND)))
        .setAlpha(alpha)
        .setVisible(alpha > 0.01);
      state?.setPosition(row.stateRight, row.centerY + offset).setAlpha(alpha).setVisible(alpha > 0.01);
      if (icon !== null && iconKey !== null) {
        const wantKey = lit && litIconKey !== null && scene.textures.exists(litIconKey) ? litIconKey : iconKey;
        if (icon.texture.key !== wantKey) {
          icon.setTexture(wantKey, iconFrame);
        }
        this.host.placeIcon(icon, row.item.id, row.iconCenterX, row.centerY + offset, LEGACY_MENU_DROPDOWN_ICON_SIZE_PX, alpha);
      }
      if (iconGraphics !== null) {
        iconGraphics.clear();
        if (!info) {
          this.host.drawIcon?.(iconGraphics, row.item.id, row.iconCenterX, row.centerY + offset, LEGACY_MENU_DROPDOWN_ICON_SIZE_PX, alpha, lit);
        }
      }
      if (toneGraphics !== null) {
        if (mailMark !== null) {
          drawMailRowTone(toneGraphics, rect, offset, mailMark.unread ? alpha : 0);
        } else {
          drawUpdateReadyRowTone(toneGraphics, rect, offset, alpha);
        }
      }
      if (noticeIconGraphics !== null) {
        noticeIconGraphics.clear();
        if (mailMark !== null) {
          const ink = (lit || mailMark.unread) ? MAIL_ACCENT : MENU_DROPDOWN_FOREGROUND;
          drawMailRowIcon(noticeIconGraphics, row.iconCenterX, row.centerY + offset, LEGACY_MENU_DROPDOWN_ICON_SIZE_PX, alpha, themeIconColor(ink), themeIconColor(ink));
        } else {
          drawUpdateReadyRefreshIcon(noticeIconGraphics, row.iconCenterX, row.centerY + offset, LEGACY_MENU_DROPDOWN_ICON_SIZE_PX, alpha);
        }
      }
      if (dotGraphics !== null) {
        dotGraphics.clear();
        const radius = LEGACY_PRESENCE_DOT_DIAMETER_PX / 2;
        drawPresenceDot(dotGraphics, this.host.presenceDotColor ?? MENU_DROPDOWN_ACCENT, row.iconCenterX, row.centerY + offset, radius, alpha * dotAlpha, true);
      }
    };
    updateFrame();
    return {
      background,
      bounds: hitRect(rect),
      label,
      semanticAction: row.item.semanticAction,
      setActive: setHighlight,
      text: row.item.label,
      updateFrame,
      destroy: () => {
        icon?.destroy();
        iconGraphics?.destroy();
        dotGraphics?.destroy();
        toneGraphics?.destroy();
        noticeIconGraphics?.destroy();
        state?.destroy();
        background.destroy();
        label.destroy();
      }
    };
  }

  private pick(id: TId): void {
    if (this.host.keepOpenOnSelect?.(id) === true) {
      this.host.select(id);
      return;
    }
    this.close(true);
    this.host.select(id);
  }
}
