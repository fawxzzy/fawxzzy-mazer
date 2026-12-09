/**
 * Phaser view of the Leaderboard sheet's header block (owner correction 2026-12-09 on the 2026-12-08 picks 1B + 2B):
 *
 *                 ● 12 online
 *        ------------ ENDLESS ------------
 *              Highest level reached
 *
 * Everything is horizontally CENTRED on the card. The mode name is a letter-spaced uppercase mint eyebrow (bold 12 px,
 * letter-spacing 2) with a hairline on each side (same 1 px stroke, colour and alpha as the pinned column header's
 * rule, equal lengths); the muted 12 px line sits under it. Plain text and lines only: no pill, chip or underline, so
 * nothing looks tappable. The ONE online counter (dot, bold number, "online") is centred in its own row ABOVE the
 * eyebrow. Geometry comes from the plan (legacyLeaderboardOverlayPlan.ts), the rule geometry (legacyLeaderboardHeaderRule.ts)
 * and the counter's pure layout (legacyLeaderboardOnlineCounter.ts); this module only creates and repaints the objects.
 *
 * The counter repaints IN PLACE from the presence tick (`refresh`); the scene never rebuilds the sheet for a count step.
 */
import type Phaser from 'phaser';
import {
  LEGACY_LEADERBOARD_ONLINE_NAME,
  LEGACY_LEADERBOARD_ONLINE_WORD,
  layoutLegacyLeaderboardOnlineCounter,
  resolveLegacyLeaderboardOnlineDisplay
} from '../legacy-runtime/legacyLeaderboardOnlineCounter';
import type { LegacyLeaderboardOverlayPlan } from '../legacy-runtime/legacyLeaderboardOverlayPlan';
import { resolveLegacyPresenceDotAlpha } from '../legacy-runtime/legacyPresenceCounterLayout';
import { layoutLegacyLeaderboardHeaderRule, titleCenterShift } from '../legacy-runtime/legacyLeaderboardHeaderRule';
import type { PresenceDisplayFrame } from '../legacy-runtime/legacyPresenceDisplay';
import { drawPresenceDot } from './presenceCounterView';

export interface LeaderboardSheetHeaderHost {
  /**
   * One sheet text cell (the scene's leaderboard text helper): `x` is the VISIBLE glyph edge for the origin, the text
   * carries `textPadX` of padding on each side, and it is torn down with the rest of the sheet on rebuild.
   */
  readonly addText: (
    x: number,
    y: number,
    text: string,
    color: number,
    fontSize: number,
    originX: number,
    maxWidth: number,
    options?: { bold?: boolean }
  ) => Phaser.GameObjects.Text;
  /** A Graphics owned by the sheet (destroyed on rebuild). */
  readonly addGraphics: () => Phaser.GameObjects.Graphics;
  /** Horizontal padding each text carries (the compact UI text pad). */
  readonly textPadX: number;
}

export interface LeaderboardSheetHeaderColors {
  readonly eyebrow: number;
  readonly caption: number;
  readonly number: number;
  readonly word: number;
  readonly dot: number;
  /** The sheet's hairline colour (LEGACY_CYBER_PANEL_STROKE_ALT, as the column header rule) and its alpha. */
  readonly rule: number;
  readonly ruleAlpha: number;
}

/** Paints the centred eyebrow with a rule on each side and its meaning line (display-only). */
export const paintLeaderboardModeHeader = (
  host: LeaderboardSheetHeaderHost,
  header: NonNullable<LegacyLeaderboardOverlayPlan['modeHeader']>,
  colors: LeaderboardSheetHeaderColors
): { caption: Phaser.GameObjects.Text; eyebrow: Phaser.GameObjects.Text; rules: Phaser.GameObjects.Graphics } => {
  const { eyebrow: e, caption: c, rule: r } = header;
  // Phaser adds a letter-spacing step after the last glyph too: shift the text right by half of it so the GLYPHS are centred.
  const eyebrow = host.addText(e.centerX + titleCenterShift(e.letterSpacing), e.centerY, e.text, colors.eyebrow, e.fontSize, 0.5, e.maxWidth, { bold: true });
  eyebrow.setLetterSpacing(e.letterSpacing);
  eyebrow.setName('leaderboard-mode-eyebrow');
  const caption = host.addText(c.centerX, c.centerY, c.text, colors.caption, c.fontSize, 0.5, c.maxWidth);
  caption.setName('leaderboard-mode-caption');
  // Measure after letter-spacing (and any fit-to-width shrink) so the rules hug the real glyphs.
  const glyphWidth = Math.max(0, eyebrow.width - (host.textPadX * 2) - e.letterSpacing);
  const layout = layoutLegacyLeaderboardHeaderRule({
    glyphWidth,
    gap: r.gap,
    left: r.left,
    minLength: r.minLength,
    right: r.right
  });
  const rules = host.addGraphics().setName('leaderboard-mode-rules');
  rules.lineStyle(1, colors.rule, colors.ruleAlpha);
  for (const line of [layout.leftRule, layout.rightRule]) {
    if (line !== null) {
      rules.lineBetween(line.x1, r.centerY, line.x2, r.centerY);
    }
  }
  rules.setData('rules', { left: layout.leftRule, right: layout.rightRule, y: r.centerY });
  return { caption, eyebrow, rules };
};

/** The one "● 12 online" counter on the sheet. Create once per sheet build; call `refresh` every presence tick. */
export class LeaderboardOnlineCounterView {
  private drawnKey = '';

  private constructor(
    private readonly slot: NonNullable<LegacyLeaderboardOverlayPlan['online']>,
    private readonly dot: Phaser.GameObjects.Graphics,
    private readonly number: Phaser.GameObjects.Text,
    private readonly word: Phaser.GameObjects.Text,
    private readonly textPadX: number,
    private readonly dotColor: number
  ) {}

  public static create(
    host: LeaderboardSheetHeaderHost,
    slot: NonNullable<LegacyLeaderboardOverlayPlan['online']>,
    colors: LeaderboardSheetHeaderColors
  ): LeaderboardOnlineCounterView {
    const dot = host.addGraphics().setName(`${LEGACY_LEADERBOARD_ONLINE_NAME}-dot`);
    // Placeholders: positions and the number are set on the first refresh; nothing shows until a count is known.
    const number = host.addText(slot.centerX, slot.centerY, '0', colors.number, slot.fontSize, 0, slot.maxWidth, { bold: true })
      .setName(`${LEGACY_LEADERBOARD_ONLINE_NAME}-number`)
      .setVisible(false);
    const word = host.addText(slot.centerX, slot.centerY, LEGACY_LEADERBOARD_ONLINE_WORD, colors.word, slot.fontSize, 0, slot.maxWidth)
      .setName(`${LEGACY_LEADERBOARD_ONLINE_NAME}-word`)
      .setVisible(false);
    return new LeaderboardOnlineCounterView(slot, dot, number, word, host.textPadX, colors.dot);
  }

  /** False once the sheet was torn down (the caller drops its reference). */
  public isAlive(): boolean {
    return this.dot.active && this.number.active && this.word.active;
  }

  /** Repaints only when the text, fade or pulse changed. Returns false when the objects are gone. */
  public refresh(frame: Pick<PresenceDisplayFrame, 'alpha' | 'value' | 'visible'>, timeMs: number, reducedMotion: boolean): boolean {
    if (!this.isAlive()) {
      return false;
    }
    const display = resolveLegacyLeaderboardOnlineDisplay(frame);
    const dotAlpha = display.visible ? resolveLegacyPresenceDotAlpha(true, timeMs, reducedMotion) * display.alpha : 0;
    const key = `${display.countText ?? ''}|${display.alpha.toFixed(2)}|${dotAlpha.toFixed(2)}`;
    if (key === this.drawnKey) {
      return true;
    }
    this.drawnKey = key;
    this.dot.clear();
    if (!display.visible || display.countText === null) {
      this.number.setVisible(false);
      this.word.setVisible(false);
      return true;
    }
    if (this.number.text !== display.countText) {
      this.number.setText(display.countText);
    }
    const pad = this.textPadX;
    const layout = layoutLegacyLeaderboardOnlineCounter({
      centerY: this.slot.centerY,
      maxWidth: this.slot.maxWidth,
      numberWidth: Math.max(0, this.number.width - (pad * 2)),
      centerX: this.slot.centerX,
      wordWidth: Math.max(0, this.word.width - (pad * 2))
    });
    drawPresenceDot(this.dot, this.dotColor, layout.dot.centerX, layout.dot.centerY, layout.dot.radius, dotAlpha, true);
    this.number.setPosition(layout.numberLeft - pad, this.slot.centerY).setAlpha(display.alpha).setVisible(true);
    if (layout.wordLeft === null) {
      this.word.setVisible(false);
    } else {
      this.word.setPosition(layout.wordLeft - pad, this.slot.centerY).setAlpha(display.alpha).setVisible(true);
    }
    return true;
  }
}
