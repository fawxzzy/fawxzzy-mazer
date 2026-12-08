/**
 * When the maze's icons appear while a level builds (Zac 2026-12-08: the Switch plate appeared very early in the build
 * while its arrows only came with the player, "this seems off"; he picked option C of the icon-reveal lab).
 *
 * One small registry decides it for every icon at once. At the player-spawn instant (the beam landing, when the player
 * pops and input unlocks) an edge star fires a beam at each icon, the nearest free star first, queued in waves of eight
 * when there are more icons than stars, and the icon appears on contact with a ripple, the way the player does. Until
 * then the goal, the keys and the Switch (plate and arrows) stay hidden, so the board builds first and the icons arrive
 * afterwards. The start marker is the player's own tile: it is already there at the landing.
 *
 * A future icon only has to (1) add a line to the scene's `collectLegacyMazeIcons` and (2) multiply its own alpha by
 * `alpha(group)`; it then gets a beam and a ripple like the rest. The Switch plate is baked into the board tile bake, so
 * the scene asks `plateHidden` for it and re-bakes at the moment of contact (the arrows ride the dynamic layer).
 *
 * Reduced motion (and a maze with no intro): nothing runs, the icons appear with the board exactly as before, no beams.
 *
 * Cost: `tick` and `alpha` are loops over a handful of icons with no allocation; each airborne beam is one
 * drawBeamPulse (a fixed group of strokes) plus a ripple on contact. It only runs in the ~1 s after the landing.
 */
import { drawBeamPulse, drawContactRipple, type ArtGraphics, type BeamPulseDraw } from './edgeBeamArt';
import { EDGE_BEAM_RETRACT_MS, EDGE_DIAMOND_REST_SCALE } from './edgeBeamTimeline';
import { resolveEdgeInnerTip, type EdgeStation } from './edgeMarkers';
import { resolveIntroLaserEndMs } from './introTimeline';
import type { MazeRevealClock } from './mazeRevealDriver';

/** Who asks for an alpha. A new icon picks its own group name; 'start' is the player's own tile. */
export type MazeIconGroup = 'start' | 'goal' | 'key' | 'switch' | (string & {});

export interface MazeIcon {
  readonly group: MazeIconGroup;
  readonly cell: { readonly x: number; readonly y: number };
}

export interface MazeIconSet {
  readonly icons: readonly MazeIcon[];
  readonly cols: number;
  readonly rows: number;
}

/** Beam flight from the star to the icon. */
export const ICON_REVEAL_FLIGHT_MS = 420;
/** Gap between two beams leaving in the same wave. */
export const ICON_REVEAL_STAGGER_MS = 90;
/** The icon's own pop-in after contact (also the contact ripple's length). */
export const ICON_REVEAL_POP_MS = 220;
/** One beam per edge star at a time. */
export const ICON_REVEAL_BEAMS_PER_WAVE = 8;

interface PlanItem {
  readonly group: MazeIconGroup;
  readonly cell: { readonly x: number; readonly y: number };
  /** Ms after the landing at which the icon starts to appear (on contact). */
  readonly appearAt: number;
  /** Ms after the landing at which its beam leaves the star (-1: no beam, the icon is simply there). */
  readonly launchAt: number;
  station: EdgeStation | null;
  tailX: number;
  tailY: number;
}

export interface IconRevealPlan {
  readonly items: readonly PlanItem[];
  /** Ms after the landing when the last icon is fully in and the last beam is gone. */
  readonly endMs: number;
}

const smooth = (value: number): number => {
  const t = value <= 0 ? 0 : value >= 1 ? 1 : value;
  return t * t * (3 - (2 * t));
};

/**
 * Pure: the order and the times of one maze's icons. Beams go out in order of the angle around the maze centre (so
 * neighbouring icons never cross), eight to a wave; the next wave leaves once the previous wave's beams are gone.
 */
export const planIconReveal = (set: MazeIconSet): IconRevealPlan => {
  const centreX = set.cols / 2;
  const centreY = set.rows / 2;
  const beamed = set.icons
    .filter((icon) => icon.group !== 'start')
    .map((icon) => ({ icon, angle: Math.atan2(icon.cell.y + 0.5 - centreY, icon.cell.x + 0.5 - centreX) }))
    .sort((a, b) => a.angle - b.angle);
  const rank = new Map<MazeIcon, number>();
  beamed.forEach((entry, index) => rank.set(entry.icon, index));
  let endMs = 0;
  const items = set.icons.map((icon): PlanItem => {
    let appearAt = 0;
    let launchAt = -1;
    if (icon.group !== 'start') {
      const order = rank.get(icon) ?? 0;
      launchAt = (Math.floor(order / ICON_REVEAL_BEAMS_PER_WAVE) * (ICON_REVEAL_FLIGHT_MS + EDGE_BEAM_RETRACT_MS))
        + ((order % ICON_REVEAL_BEAMS_PER_WAVE) * ICON_REVEAL_STAGGER_MS);
      appearAt = launchAt + ICON_REVEAL_FLIGHT_MS;
      endMs = Math.max(endMs, appearAt + ICON_REVEAL_POP_MS + EDGE_BEAM_RETRACT_MS);
    }
    return { group: icon.group, cell: icon.cell, appearAt, launchAt, station: null, tailX: 0, tailY: 0 };
  });
  return { items, endMs };
};

/** Pure: alpha of one icon `sinceLandingMs` after the landing under a plan. */
export const resolveIconPlanAlpha = (item: Pick<PlanItem, 'appearAt'>, sinceLandingMs: number): number => (
  sinceLandingMs < item.appearAt ? 0 : smooth((sinceLandingMs - item.appearAt) / ICON_REVEAL_POP_MS)
);

export interface IconRevealTick {
  /** The dynamic board must redraw this frame (an icon is fading or a beam is in flight). */
  redraw: boolean;
  /** The Switch plate changed between hidden and shown: the board bake must be redrawn. */
  rebake: boolean;
}

interface ZoomLike {
  readonly x: number;
  readonly y: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

export class MazeIconReveal {
  private anchorMs: number | null = null;
  private landingMs = 0;
  private plan: IconRevealPlan | null = null;
  private running = false;
  private plateHiddenNow = false;
  private sinceMs = 0;
  private readonly result: IconRevealTick = { redraw: false, rebake: false };
  private readonly firing = new Set<number>();
  private readonly taken = new Set<number>();
  private readonly head = { x: 0, y: 0 };
  private readonly tail = { x: 0, y: 0 };
  private readonly contact = { x: 0, y: 0 };
  private readonly beamArgs: { -readonly [K in keyof BeamPulseDraw]: BeamPulseDraw[K] } = {
    tailPoint: this.tail, headPoint: this.head, clockMs: 0, devicePixelRatio: 1, tailPort: false, colour: 0
  };

  /** True while the Switch plate must stay out of the board bake (its beam has not landed yet). */
  get plateHidden(): boolean {
    return this.plateHiddenNow;
  }

  /** True while beams may be in flight (the scene only builds the edge-station list then). */
  get effectsActive(): boolean {
    return this.running && this.plan !== null && this.sinceMs >= 0;
  }

  /**
   * Once per frame, next to the soft-reveal driver. `supply` is called once per maze, at the landing, so the icons
   * (keys included) are all placed by then.
   */
  tick(clock: MazeRevealClock, time: number, supply: () => MazeIconSet | null): IconRevealTick {
    const out = this.result;
    out.redraw = false;
    out.rebake = false;
    const wasHidden = this.plateHiddenNow;
    if (clock.reducedMotion || (clock.phase !== 'building' && !this.running) || clock.phase === 'deconstructing') {
      this.running = false;
      this.anchorMs = null;
      this.plan = null;
    } else if (clock.phase === 'building' && clock.introStartedAtMs !== null && clock.introStartedAtMs !== this.anchorMs) {
      this.anchorMs = clock.introStartedAtMs;
      this.landingMs = clock.introStartedAtMs + resolveIntroLaserEndMs(clock.tileCount);
      this.plan = null;
      this.taken.clear();
      this.running = true;
    }
    if (this.running) {
      this.sinceMs = time - this.landingMs;
      if (this.sinceMs >= 0 && this.plan === null) {
        const set = supply();
        this.plan = set === null ? null : planIconReveal(set);
        if (this.plan === null) {
          this.running = false;
        }
      }
      if (this.plan !== null && this.sinceMs > this.plan.endMs) {
        this.running = false;
        this.plan = null;
      }
    }
    this.plateHiddenNow = this.running && this.alpha('switch') <= 0;
    out.redraw = this.running && this.sinceMs >= 0;
    out.rebake = wasHidden !== this.plateHiddenNow;
    return out;
  }

  /** Multiplier for an icon group's alpha: 1 in reduced motion / when the group has no icon / once the reveal is over. */
  alpha(group: MazeIconGroup): number {
    if (!this.running) {
      return 1;
    }
    if (this.sinceMs < 0 || this.plan === null) {
      return 0;
    }
    let best = -1;
    for (const item of this.plan.items) {
      if (item.group === group) {
        best = Math.max(best, resolveIconPlanAlpha(item, this.sinceMs));
      }
    }
    return best < 0 ? 1 : best;
  }

  /**
   * The beams, drawn into the scene's spawn-laser graphics (screen space). Returns the edge stars that are firing
   * (the scene lights them like the spawn beams); an empty set when nothing is in flight.
   */
  drawEffects(
    graphics: ArtGraphics,
    stations: ReadonlyArray<EdgeStation>,
    mazeLeft: number,
    mazeTop: number,
    tileSize: number,
    zoom: ZoomLike,
    devicePixelRatio: number,
    colour: number
  ): ReadonlySet<number> {
    this.firing.clear();
    const plan = this.plan;
    if (!this.running || plan === null || this.sinceMs < 0) {
      return this.firing;
    }
    const since = this.sinceMs;
    const screenX = (cellX: number): number => zoom.x + ((mazeLeft + ((cellX + 0.5) * tileSize)) * zoom.scaleX);
    const screenY = (cellY: number): number => zoom.y + ((mazeTop + ((cellY + 0.5) * tileSize)) * zoom.scaleY);
    // Each icon's beam leaves the nearest star that no earlier beam of its wave took.
    const taken = this.taken;
    for (const item of plan.items) {
      if (item.launchAt < 0) {
        continue;
      }
      const into = since - item.launchAt;
      if (item.station === null) {
        const wave = Math.floor(item.launchAt / (ICON_REVEAL_FLIGHT_MS + EDGE_BEAM_RETRACT_MS + 1));
        let bestStation: EdgeStation | null = null;
        let bestDist = Number.POSITIVE_INFINITY;
        const tx = screenX(item.cell.x);
        const ty = screenY(item.cell.y);
        for (const station of stations) {
          const key = (wave * 16) + station.id;
          if (taken.has(key)) {
            continue;
          }
          const dist = Math.hypot(station.x - tx, station.y - ty);
          if (dist < bestDist) {
            bestDist = dist;
            bestStation = station;
          }
        }
        if (bestStation === null) {
          bestStation = stations[0] ?? null;
        }
        if (bestStation !== null) {
          taken.add((wave * 16) + bestStation.id);
          const tip = resolveEdgeInnerTip(bestStation, Math.min(EDGE_DIAMOND_REST_SCALE, bestStation.maxScale ?? 1));
          item.station = bestStation;
          item.tailX = tip.x;
          item.tailY = tip.y;
        }
      }
      if (item.station === null || into < 0 || into > ICON_REVEAL_FLIGHT_MS + EDGE_BEAM_RETRACT_MS) {
        continue;
      }
      this.firing.add(item.station.id);
      const targetX = screenX(item.cell.x);
      const targetY = screenY(item.cell.y);
      const head = smooth(into / ICON_REVEAL_FLIGHT_MS);
      const tailT = smooth((into - ICON_REVEAL_FLIGHT_MS) / EDGE_BEAM_RETRACT_MS);
      this.head.x = item.tailX + ((targetX - item.tailX) * head);
      this.head.y = item.tailY + ((targetY - item.tailY) * head);
      this.tail.x = item.tailX + ((targetX - item.tailX) * tailT);
      this.tail.y = item.tailY + ((targetY - item.tailY) * tailT);
      const args = this.beamArgs;
      args.clockMs = into;
      args.devicePixelRatio = devicePixelRatio;
      args.tailPort = into < ICON_REVEAL_FLIGHT_MS;
      args.colour = colour;
      drawBeamPulse(graphics, args);
      const ripple = (into - ICON_REVEAL_FLIGHT_MS) / ICON_REVEAL_POP_MS;
      if (ripple > 0 && ripple < 1) {
        this.contact.x = targetX;
        this.contact.y = targetY;
        drawContactRipple(graphics, this.contact, ripple, devicePixelRatio, colour);
      }
    }
    return this.firing;
  }
}
