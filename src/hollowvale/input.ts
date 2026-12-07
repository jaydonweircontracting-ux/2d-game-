// Input — keyboard (WASD / arrows) and the on-screen touch D-pad.
// Both feed the same held-direction state; the tick loop reads it once
// per tick. Only cardinal directions: the world is a tile grid.

export interface Dir {
  x: number;
  y: number;
}

export const DIRS: Record<string, Dir> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const KEY_TO_DIR: Record<string, string> = {
  w: 'up',
  arrowup: 'up',
  s: 'down',
  arrowdown: 'down',
  a: 'left',
  arrowleft: 'left',
  d: 'right',
  arrowright: 'right',
};

export class Input {
  /** Held directions, most-recently-pressed last. */
  private held: string[] = [];

  /** Called when a fresh direction press starts — a new tap, or a
   * switch to a different held direction. (Key auto-repeat and the
   * touch+pointer double-fire for one press do NOT call it: the
   * resolved direction didn't change.) The game uses it to step at
   * once instead of waiting up to a full tick. */
  onPress: ((dir: Dir) => void) | null = null;

  constructor() {
    window.addEventListener('keydown', (e) => {
      const dir = KEY_TO_DIR[e.key.toLowerCase()];
      if (!dir) return;
      e.preventDefault();
      this.press(dir);
    });
    window.addEventListener('keyup', (e) => {
      const dir = KEY_TO_DIR[e.key.toLowerCase()];
      if (!dir) return;
      this.release(dir);
    });
    window.addEventListener('blur', () => {
      this.held = [];
      this.syncDpadVisuals();
    });

    document.querySelectorAll<HTMLButtonElement>('#dpad button[data-dir]').forEach((btn) => {
      const dir = btn.dataset.dir as string;
      const down = (e: PointerEvent) => {
        e.preventDefault();
        // A capture failure must never block the press itself.
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          /* pointer capture unavailable — press still registers */
        }
        this.press(dir);
        btn.classList.add('held');
      };
      const up = (e: PointerEvent) => {
        e.preventDefault();
        this.release(dir);
        btn.classList.remove('held');
      };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('lostpointercapture', () => {
        this.release(dir);
        btn.classList.remove('held');
      });
      // Touch fallback: real iOS Safari can swallow pointer events on
      // buttons (or cancel them as a scroll gesture). Touch events fire
      // reliably there. press/release are idempotent, so receiving both
      // a touch and a pointer event for one press is harmless.
      btn.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          this.press(dir);
          btn.classList.add('held');
        },
        { passive: false },
      );
      btn.addEventListener(
        'touchend',
        (e) => {
          e.preventDefault();
          this.release(dir);
          btn.classList.remove('held');
        },
        { passive: false },
      );
      btn.addEventListener('touchcancel', () => {
        this.release(dir);
        btn.classList.remove('held');
      });
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });
  }

  private press(dir: string): void {
    const before = this.held.length === 0 ? null : this.held[this.held.length - 1];
    this.held = this.held.filter((d) => d !== dir);
    this.held.push(dir);
    if (before !== dir) this.onPress?.(DIRS[dir]);
  }

  private release(dir: string): void {
    this.held = this.held.filter((d) => d !== dir);
  }

  private syncDpadVisuals(): void {
    document.querySelectorAll<HTMLButtonElement>('#dpad button.held').forEach((b) => b.classList.remove('held'));
  }

  /** The currently held direction (most recent wins), or null. */
  get dir(): Dir | null {
    if (this.held.length === 0) return null;
    return DIRS[this.held[this.held.length - 1]];
  }

  get heldName(): string | null {
    if (this.held.length === 0) return null;
    return this.held[this.held.length - 1];
  }
}
