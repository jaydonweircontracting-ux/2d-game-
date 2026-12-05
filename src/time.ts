// time.ts — The Long Run clock: sun, moon, light and shadows.
//
// A 24-hour day. The sun rises at 06:00 in the east and sets at
// 18:00 in the west; the moon does the opposite shift (rises
// 18:00, sets 06:00). Everything here is a pure function of the
// time of day — no world data, no seed — so the clock can never
// change terrain, deposits, rivers or biomes.

export const MINUTES_PER_DAY = 1440;
export const SUNRISE = 6 * 60; // 06:00
export const SUNSET = 18 * 60; // 18:00
export const DAYS_PER_SEASON = 30;

/** The calendar, derived from the one world clock (the day
 * count) — no second counter anywhere. A season is 30 days;
 * a year is 4 seasons = 120 days. Day 1 is Summer, day 1 of
 * Year 1; the season the world renders tracks this exactly
 * (see seasonOfDay in sim.ts) until the player taps the
 * season in the top bar to change it — after a manual tap
 * the rendered season keeps auto-advancing from the tapped
 * season, and the bar always shows the rendered season, so
 * bar and world can never disagree. */
export const SEASONS_PER_YEAR = 4;
export const DAYS_PER_YEAR = DAYS_PER_SEASON * SEASONS_PER_YEAR; // 120

/** Year N, 1-based: days 1–120 are Year 1, 121–240 Year 2. */
export function yearOfDay(day: number): number {
  return Math.floor((day - 1) / DAYS_PER_YEAR) + 1;
}

/** Day within the year, 1-based: 1–120. */
export function dayOfYear(day: number): number {
  return ((day - 1) % DAYS_PER_YEAR) + 1;
}

/** Day within the current season, 1-based: 1–30. */
export function seasonDay(day: number): number {
  return ((day - 1) % DAYS_PER_SEASON) + 1;
}

export type Phase = 'night' | 'dawn' | 'day' | 'dusk';

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Smoothstep 0..1 between edges. */
export function smoothstep(a: number, b: number, v: number): number {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Minutes of day -> 0..1 day fraction. */
export function dayFraction(minutes: number): number {
  return ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY / MINUTES_PER_DAY;
}

/**
 * Sun elevation, -1 (midnight, far below the horizon) .. 1 (noon,
 * directly overhead). sin curve: 0 at 06:00 and 18:00, 1 at noon.
 */
export function sunElevation(minutes: number): number {
  const t = dayFraction(minutes);
  return Math.sin(Math.PI * (t * 24 - SUNRISE / 60) / 12);
}

/** Moon elevation: same curve, shifted 12 hours. */
export function moonElevation(minutes: number): number {
  return sunElevation(minutes + MINUTES_PER_DAY / 2);
}

/** Which body is up, and the named phase of the day. */
export function phaseAt(minutes: number): Phase {
  const e = sunElevation(minutes);
  if (e > 0.55) return 'day';
  if (e > 0) return minutes < 12 * 60 ? 'dawn' : 'dusk';
  return 'night';
}

/**
 * Ambient light level, 0..1. Full 1.0 from late morning to
 * mid-afternoon, a warm dim at dawn/dusk, and a 0.14 moonlight
 * floor at night. Smooth — no hard flips anywhere.
 */
export function lightLevel(minutes: number): number {
  const e = sunElevation(minutes);
  // Sunlight ramps in as the sun climbs; moonlight is a low floor.
  const sun = 0.86 * smoothstep(-0.06, 0.45, e);
  const moon = 0.1 * clamp01(moonElevation(minutes));
  return clamp01(0.14 + sun + moon);
}

/** 0..1: how much of the light is the warm dawn/dusk glow. */
export function warmFactor(minutes: number): number {
  const e = sunElevation(minutes);
  if (e <= 0 || e >= 0.55) return 0;
  return Math.sin((Math.PI * e) / 0.55);
}

/** 0..1: how night it is (drives stars and the dark overlay). */
export function nightFactor(minutes: number): number {
  return clamp01(1 - lightLevel(minutes) / 0.55);
}

export interface BodyPos {
  /** 0..1 along the daily arc: 0 = west (left), 1 = east (right).
   * An arc position, not a screen position — the renderer hangs
   * it in sky space with parallax against the camera. */
  x: number;
  /** 0..1 down the arc: 0 = top, 1 = lower arc. */
  y: number;
  /** -1..1, how high the body is. */
  elevation: number;
  visible: boolean;
}

/**
 * The sun's arc position: rises in the east (right), arcs
 * over the top at noon, sets in the west (left). y is an arc:
 * high at noon, low near the horizon at dawn/dusk.
 */
export function sunPosition(minutes: number): BodyPos {
  const e = sunElevation(minutes);
  const progress = clamp01((minutes - SUNRISE) / (SUNSET - SUNRISE)); // 0 dawn -> 1 dusk
  return {
    x: 0.88 - progress * 0.76,
    y: 0.08 + (1 - Math.max(0, e)) * 0.55,
    elevation: e,
    visible: e > -0.08,
  };
}

/** The moon, on the same arc, twelve hours shifted. */
export function moonPosition(minutes: number): BodyPos {
  const p = sunPosition(minutes + MINUTES_PER_DAY / 2);
  return { ...p, elevation: moonElevation(minutes), visible: moonElevation(minutes) > -0.08 };
}

export interface Shadow {
  /** Screen-space shadow offset in pixels, from the object's base. */
  dx: number;
  dy: number;
  /** 0..1: how long/dark the shadow is (sun low = long). */
  strength: number;
}

/**
 * The shadow cast by a tall object. Direction is away from the
 * body that is up: at dawn the sun is in the east, so shadows
 * point west (left, -x) and run long; at noon the sun is
 * overhead, so shadows are short and point north (up, -y).
 * At night the moon casts a fainter version of the same.
 */
export function shadowAt(minutes: number): Shadow {
  const sunUp = sunElevation(minutes) > -0.05;
  const e = sunUp ? sunElevation(minutes) : moonElevation(minutes);
  const body = sunUp ? sunPosition(minutes) : moonPosition(minutes);
  // Shadow points away from the body: sun east (x ~0.88) -> shadow west (dx < 0).
  const dirX = 0.5 - body.x; // + at dawn (sun east), - at dusk
  const low = clamp01(1 - Math.max(0, e)); // 1 at horizon, 0 overhead
  const len = 5 + low * 15; // 5px at noon, 20px at dawn/dusk
  return {
    dx: dirX * len * 1.6,
    dy: -(3 + low * 4),
    strength: sunUp ? 0.2 + low * 0.35 : 0.12 + low * 0.1,
  };
}

/** "Day 3 · 14:05" — the HUD clock string. */
export function clockString(day: number, minutes: number): string {
  const m = ((Math.floor(minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `Day ${day} · ${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** Deterministic star field: index -> fixed 0..1 screen position. */
export function starAt(i: number): { x: number; y: number; twinkle: number } {
  const frac = (v: number): number => v - Math.floor(v);
  const x = frac(Math.sin(i * 127.1 + 311.7) * 43758.5453);
  const y = frac(Math.sin(i * 269.5 + 183.3) * 28001.8384);
  const twinkle = 0.35 + 0.65 * frac(Math.sin(i * 12.9898 + 78.233) * 12543.1234);
  return { x, y, twinkle };
}
