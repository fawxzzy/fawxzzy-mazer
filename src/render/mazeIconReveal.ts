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
 * Each icon appears on ITS OWN contact, never on another's: nothing shows before its own beam lands. Keys, the goal's
 * padlock and each Switch therefore ask per cell (`alphaAt`); the start and goal tiles, one icon each, ask per group
 * (`alpha`). A Switch's plate and arrows appear together: the plate is baked into the board tile bake, so the scene
 * leaves it out while `plateHidden(x, y)` and re-bakes when `tick` reports `rebake`; the arrows ride the dynamic layer
 * and pop in from the same instant.
 *
 * A future icon only has to (1) add a line to the scene's `collectLegacyMazeIcons` and (2) multiply its own alpha by
 * `alphaAt(x, y)` (or `alpha(group)` when it is the only one of its kind); it then gets a beam and a ripple like the rest.
 *
 * Reduced motion (and a maze with no intro): nothing runs, the icons appear with the board exactly as before, no beams.
 *
 * Beams draw on the scene's own icon-reveal graphics layer, after the player's spawn beams. They never touch the spawn
 * beams' firing set (`edgeBeamFiringIds` stays spawn-only), the stars are not lit, and each tail stays at the star's rest
 * position.
 *
 * Cost: `tick`, `alpha`, `alphaAt` and `plateHidden` are loops over a handful of icons with no allocation; the stars are
 * chosen once per maze; each airborne beam is one drawBeamPulse (a fixed group of strokes) plus a ripple on contact. It
 * only runs in the ~1 s after the landing (about 1.5 s for nine or more icons).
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
  /** Which wave of beams this icon belongs to (-1: no beam, the icon is simply there). */
  readonly wave: number;
  /** Ms after the landing at which the icon starts to appear (on contact). */
  readonly appearAt: number;
  /** Ms after the landing at which its beam leaves the star (-1: no beam, the icon is simply there). */
  readonly launchAt: number;
  /** The edge star its beam leaves from (set once, at the first frame the stars are known). */
  station: EdgeStation | null;
  tailX: number;
  tailY: number;
}

export interface IconRevealPlan {
  /** Every icon, in the order the scene supplied them. */
  readonly items: readonly PlanItem[];
  /** The icons that get a beam, in the order their beams leave. */
  readonly beams: readonly PlanItem[];
  /** How many of the icons are Switches (their plates are baked into the board, see `plateHidden`). */
  readonly switchTotal: number;
  /** Ms after the landing when the last icon is fully in and the last beam is gone. */
  readonly endMs: number;
}

/**
 * Ms between the first beam of one wave and the first beam of the next: the LAST beam of a wave leaves at
 * (BEAMS_PER_WAVE - 1) * STAGGER, flies FLIGHT and retracts RETRACT, and only then do the stars fire again.
 */
export const ICON_REVEAL_WAVE_SPAN_MS = ((ICON_REVEAL_BEAMS_PER_WAVE - 1) * ICON_REVEAL_STAGGER_MS)
  + ICON_REVEAL_FLIGHT_MS + EDGE_BEAM_RETRACT_MS;

const smooth = (value: number): number => {
  const t = value <= 0 ? 0 : value >= 1 ? 1 : value;
  return t * t * (3 - (2 * t));
};

/**
 * Pure: the order and the times of one maze's icons. Beams go out in order of the angle around the maze centre (so
 * neighbouring icons never cross), eight to a wave; the next wave leaves only once the last beam of the previous wave
 * is gone (ICON_REVEAL_WAVE_SPAN_MS), so a star never fires twice at once and at most eight beams are ever in flight.
 */
export const planIconReveal = (set: MazeIconSet): IconRevealPlan => {
  const centreX = set.cols / 2;
  const centreY = set.rows / 2;
  const ranked = set.icons
    .filter((icon) => icon.group !== 'start')
    .map((icon) => ({ icon, angle: Math.atan2(icon.cell.y + 0.5 - centreY, icon.cell.x + 0.5 - centreX) }))
    .sort((a, b) => a.angle - b.angle);
  const rank = new Map<MazeIcon, number>();
  ranked.forEach((entry, index) => rank.set(entry.icon, index));
  let endMs = 0;
  let switchTotal = 0;
  const items = set.icons.map((icon): PlanItem => {
    if (icon.group === 'switch') {
      switchTotal += 1;
    }
    if (icon.group === 'start') {
      return { group: icon.group, cell: icon.cell, wave: -1, appearAt: 0, launchAt: -1, station: null, tailX: 0, tailY: 0 };
    }
    const order = rank.get(icon) ?? 0;
    const wave = Math.floor(order / ICON_REVEAL_BEAMS_PER_WAVE);
    const launchAt = (wave * ICON_REVEAL_WAVE_SPAN_MS) + ((order % ICON_REVEAL_BEAMS_PER_WAVE) * ICON_REVEAL_STAGGER_MS);
    const appearAt = launchAt + ICON_REVEAL_FLIGHT_MS;
    endMs = Math.max(endMs, appearAt + ICON_REVEAL_POP_MS + EDGE_BEAM_RETRACT_MS);
    return { group: icon.group, cell: icon.cell, wave, appearAt, launchAt, station: null, tailX: 0, tailY: 0 };
  });
  const beams = items.filter((item) => item.launchAt >= 0).sort((a, b) => a.launchAt - b.launchAt);
  return { items, beams, switchTotal, endMs };
};

/** Pure: alpha of one icon `sinceLandingMs` after the landing under a plan. */
export const resolveIconPlanAlpha = (item: Pick<PlanItem, 'appearAt'>, sinceLandingMs: number): number => (
  sinceLandingMs < item.appearAt ? 0 : smooth((sinceLandingMs - item.appearAt) / ICON_REVEAL_POP_MS)
);

export interface IconRevealTick {
  /** The dynamic board must redraw this frame (an icon is fading or a beam is in flight). */
  redraw: boolean;
  /** A Switch plate changed between hidden and shown: the board bake must be redrawn (only matters on a maze with a Switch). */
  rebake: boolean;
}

interface ZoomLike {
  readonly x: number;
  readonly y: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

/** Edge-star ids are small (a ring of eight); a wave's taken stars are keyed wave * this + id. */
const STATION_ID_SPAN = 16;

export class MazeIconReveal {
  private anchorMs: number | null = null;
  private landingMs = 0;
  private plan: IconRevealPlan | null = null;
  private running = false;
  /** Switch plates still hidden: -1 = all of them (the plan is not made yet), 0 = none (the bake is whole). */
  private hiddenSwitches = 0;
  private starsAssigned = false;
  private sinceMs = 0;
  private readonly result: IconRevealTick = { redraw: false, rebake: false };
  private readonly firing = new Set<number>();
  private readonly head = { x: 0, y: 0 };
  private readonly tail = { x: 0, y: 0 };
  private readonly contact = { x: 0, y: 0 };
  private readonly beamArgs: { -readonly [K in keyof BeamPulseDraw]: BeamPulseDraw[K] } = {
    tailPoint: this.tail, headPoint: this.head, clockMs: 0, devicePixelRatio: 1, tailPort: false, colour: 0
  };

  /** True while beams may be in flight (the scene only draws them then). */
  get effectsActive(): boolean {
    return this.running && this.plan !== null && this.sinceMs >= 0;
  }

  /**
   * Once per frame, next to the soft-reveal driver. `supply` is called once per maze, at the landing, so the icons
   * (keys included) are all placed by then. Pass the same function every frame (bind it once): nothing here allocates.
   */
  tick(clock: MazeRevealClock, time: number, supply: () => MazeIconSet | null): IconRevealTick {
    const out = this.result;
    out.redraw = false;
    out.rebake = false;
    if (clock.reducedMotion || (clock.phase !== 'building' && !this.running) || clock.phase === 'deconstructing') {
      this.running = false;
      this.anchorMs = null;
      this.plan = null;
    } else if (clock.phase === 'building' && clock.introStartedAtMs !== null && clock.introStartedAtMs !== this.anchorMs) {
      this.anchorMs = clock.introStartedAtMs;
      this.landingMs = clock.introStartedAtMs + resolveIntroLaserEndMs(clock.tileCount);
      this.plan = null;
      this.starsAssigned = false;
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
    const before = this.hiddenSwitches;
    let after = 0;
    if (this.running) {
      after = this.plan === null ? -1 : this.countHiddenSwitches(this.plan);
    }
    // Before the landing every plate is hidden; the landing frame with all Switches still hidden changes nothing.
    out.rebake = before !== after && !(before === -1 && this.plan !== null && after === this.plan.switchTotal);
    this.hiddenSwitches = after;
    out.redraw = this.running && this.sinceMs >= 0;
    return out;
  }

  private countHiddenSwitches(plan: IconRevealPlan): number {
    let hidden = 0;
    for (const item of plan.items) {
      if (item.group === 'switch' && this.sinceMs < item.appearAt) {
        hidden += 1;
      }
    }
    return hidden;
  }

  /**
   * Multiplier for a whole icon group: the LEADING icon's alpha (the first of the group to appear), 1 in reduced motion /
   * when the group has no icon / once the reveal is over. For things that are drawn once per group (the start and goal
   * tiles, which have one icon each). Anything drawn per icon asks `alphaAt` instead, so no icon shows before its own beam.
   */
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
   * Multiplier for the icon on one cell: 0 until its OWN beam lands, then its pop-in. 1 when nothing runs (reduced motion,
   * the reveal is over) or when the cell holds no beamed icon. Before the landing the icons are not known yet, so 0.
   */
  alphaAt(x: number, y: number): number {
    if (!this.running) {
      return 1;
    }
    if (this.sinceMs < 0 || this.plan === null) {
      return 0;
    }
    for (const item of this.plan.items) {
      if (item.launchAt >= 0 && item.cell.x === x && item.cell.y === y) {
        return resolveIconPlanAlpha(item, this.sinceMs);
      }
    }
    return 1;
  }

  /**
   * True while the Switch plate on (x, y) must stay out of the board bake (its own beam has not landed yet). A plate
   * appears with its arrows: the scene re-bakes when `tick` reports `rebake`, and the arrows pop in from the same instant.
   */
  plateHidden(x: number, y: number): boolean {
    if (!this.running) {
      return false;
    }
    if (this.plan === null) {
      return true;
    }
    for (const item of this.plan.items) {
      if (item.group === 'switch' && item.cell.x === x && item.cell.y === y) {
        return this.sinceMs < item.appearAt;
      }
    }
    return false;
  }

  /**
   * The beams, drawn into the scene's own icon-reveal graphics layer (screen space; the spawn beams keep theirs and
   * `edgeBeamFiringIds` stays spawn-only). Returns the edge stars that are firing, for the scene's bookkeeping only: the
   * stars themselves are not lit, and each tail stays at the star's rest position. An empty set when nothing is in flight.
   * `getStations` is called once per maze (at the first frame, to give each beam its star), never per frame.
   */
  drawEffects(
    graphics: ArtGraphics,
    getStations: () => ReadonlyArray<EdgeStation>,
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
    if (!this.starsAssigned) {
      this.starsAssigned = true;
      this.assignStars(plan, getStations(), mazeLeft, mazeTop, tileSize, zoom);
    }
    const since = this.sinceMs;
    const beams = plan.beams;
    for (let index = 0; index < beams.length; index += 1) {
      const item = beams[index]!;
      const into = since - item.launchAt;
      if (item.station === null || into < 0 || into >= ICON_REVEAL_FLIGHT_MS + EDGE_BEAM_RETRACT_MS) {
        continue;
      }
      this.firing.add(item.station.id);
      const targetX = zoom.x + ((mazeLeft + ((item.cell.x + 0.5) * tileSize)) * zoom.scaleX);
      const targetY = zoom.y + ((mazeTop + ((item.cell.y + 0.5) * tileSize)) * zoom.scaleY);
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

  /**
   * Once per maze: in the order the beams leave, each beam takes the nearest star that no other beam of its wave took.
   * Waves never overlap in time (ICON_REVEAL_WAVE_SPAN_MS), so a star is never asked to fire twice at once.
   */
  private assignStars(
    plan: IconRevealPlan,
    stations: ReadonlyArray<EdgeStation>,
    mazeLeft: number,
    mazeTop: number,
    tileSize: number,
    zoom: ZoomLike
  ): void {
    const taken = new Set<number>();
    for (const item of plan.beams) {
      const tx = zoom.x + ((mazeLeft + ((item.cell.x + 0.5) * tileSize)) * zoom.scaleX);
      const ty = zoom.y + ((mazeTop + ((item.cell.y + 0.5) * tileSize)) * zoom.scaleY);
      let best: EdgeStation | null = null;
      let bestDist = Number.POSITIVE_INFINITY;
      let nearest: EdgeStation | null = null;
      let nearestDist = Number.POSITIVE_INFINITY;
      for (const station of stations) {
        const dist = Math.hypot(station.x - tx, station.y - ty);
        if (dist < nearestDist) {
          nearestDist = dist;
          nearest = station;
        }
        if (!taken.has((item.wave * STATION_ID_SPAN) + station.id) && dist < bestDist) {
          bestDist = dist;
          best = station;
        }
      }
      // Fewer stars than beams in a wave (never the case with the ring of eight): the nearest one fires again.
      const station = best ?? nearest;
      if (station === null) {
        continue;
      }
      taken.add((item.wave * STATION_ID_SPAN) + station.id);
      const tip = resolveEdgeInnerTip(station, Math.min(EDGE_DIAMOND_REST_SCALE, station.maxScale ?? 1));
      item.station = station;
      item.tailX = tip.x;
      item.tailY = tip.y;
    }
  }
}
