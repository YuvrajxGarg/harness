/**
 * Every pixel animation VZN draws. A frame is a 7×7 grid of shades: 0 empty, 1 faint, 2 mid,
 * 3 full, 4 highlight. To add one, add an entry to PIXEL_ANIMATIONS and point an activity at it in
 * pixelActivities.ts; the tests check the rest.
 */
export const GRID = 7;

export type PixelHue =
  | "violet"
  | "blue"
  | "teal"
  | "green"
  | "gold"
  | "amber"
  | "coral"
  | "pink"
  | "slate";

export type PixelFrame = Uint8Array;

interface PixelSource {
  readonly hue: PixelHue;
  /** Clock ticks (see PIXEL_TICK_MS) each frame stays up. */
  readonly every: number;
  readonly frames: number;
  /** The frame shown when motion is off; pick the one that reads best. */
  readonly still: number;
  readonly draw: (pen: Pen, frame: number) => void;
}

class Pen {
  readonly cells = new Uint8Array(GRID * GRID);

  dot(x: number, y: number, shade: number) {
    const column = Math.round(x);
    const row = Math.round(y);
    if (column < 0 || row < 0 || column >= GRID || row >= GRID) return;
    this.cells[row * GRID + column] = shade;
  }

  rect(x: number, y: number, width: number, height: number, shade: number) {
    for (let row = y; row < y + height; row += 1)
      for (let column = x; column < x + width; column += 1) this.dot(column, row, shade);
  }

  /** Cells every point in `path` to one shade. */
  path(points: ReadonlyArray<readonly [number, number]>, shade: number) {
    for (const [x, y] of points) this.dot(x, y, shade);
  }

  /** Stamps rows of digits; "." leaves a cell alone. */
  art(rows: string, dx = 0, dy = 0) {
    rows.split("/").forEach((row, y) => {
      for (let x = 0; x < row.length; x += 1) {
        const cell = row[x]!;
        if (cell !== ".") this.dot(x + dx, y + dy, Number(cell));
      }
    });
  }

  each(shade: (x: number, y: number) => number) {
    for (let y = 0; y < GRID; y += 1)
      for (let x = 0; x < GRID; x += 1) this.cells[y * GRID + x] = shade(x, y);
  }
}

/** Frames drawn by hand, one string per frame with rows split by "/". */
function art(...frames: ReadonlyArray<string>): Pick<PixelSource, "frames" | "draw"> {
  return { frames: frames.length, draw: (pen, frame) => pen.art(frames[frame]!) };
}

const RING: ReadonlyArray<readonly [number, number]> = [
  [2, 0],
  [3, 0],
  [4, 0],
  [5, 1],
  [6, 2],
  [6, 3],
  [6, 4],
  [5, 5],
  [4, 6],
  [3, 6],
  [2, 6],
  [1, 5],
  [0, 4],
  [0, 3],
  [0, 2],
  [1, 1],
];

const BORDER: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [1, 0],
  [2, 0],
  [3, 0],
  [4, 0],
  [5, 0],
  [6, 0],
  [6, 1],
  [6, 2],
  [6, 3],
  [6, 4],
  [6, 5],
  [6, 6],
  [5, 6],
  [4, 6],
  [3, 6],
  [2, 6],
  [1, 6],
  [0, 6],
  [0, 5],
  [0, 4],
  [0, 3],
  [0, 2],
  [0, 1],
];

const CHECK: ReadonlyArray<readonly [number, number]> = [
  [0, 3],
  [1, 4],
  [2, 5],
  [3, 4],
  [4, 3],
  [5, 2],
  [6, 1],
];

/** 3×5 numerals. */
const DIGITS = [
  "444/4.4/4.4/4.4/444",
  ".4./44./.4./.4./444",
  "444/..4/444/4../444",
  "444/..4/.44/..4/444",
  "4.4/4.4/444/..4/..4",
  "444/4../444/..4/444",
  "444/4../444/4.4/444",
  "444/..4/..4/..4/..4",
];

const wrap = (value: number, size: number) => ((value % size) + size) % size;
const pingPong = (frame: number, reach: number) => {
  const at = wrap(frame, reach * 2);
  return at <= reach ? at : reach * 2 - at;
};

const PIXEL_ANIMATIONS = {
  // Thinking, in several moods.
  bubble: {
    hue: "violet",
    every: 2,
    frames: 6,
    still: 2,
    draw: (pen, f) => {
      pen.art(".22222./2222222/2222222/2222222/.22222./.2...../2......");
      for (let dot = 0; dot < 3; dot += 1)
        pen.dot(1 + dot * 2, 2, f % 6 === dot || f % 6 === dot + 1 ? 4 : 0);
    },
  },
  orbit: {
    hue: "violet",
    every: 1,
    frames: 16,
    still: 2,
    draw: (pen, f) => {
      pen.path(RING, 1);
      for (const turn of [0, 8]) {
        pen.path([RING[wrap(f + turn - 2, 16)]!], 2);
        pen.path([RING[wrap(f + turn - 1, 16)]!], 3);
        pen.path([RING[wrap(f + turn, 16)]!], 4);
      }
      pen.rect(3, 3, 1, 1, 3);
    },
  },
  ripple: {
    hue: "violet",
    every: 1,
    frames: 8,
    still: 3,
    draw: (pen, f) =>
      pen.each((x, y) => {
        const age = wrap(f - (Math.abs(x - 3) + Math.abs(y - 3)), 8);
        return Math.abs(x - 3) + Math.abs(y - 3) > 5 ? 0 : ([4, 3, 2, 1][age] ?? 0);
      }),
  },
  snake: {
    hue: "violet",
    every: 1,
    frames: 24,
    still: 8,
    draw: (pen, f) => {
      for (let tail = 9; tail >= 0; tail -= 1)
        pen.path([BORDER[wrap(f - tail, 24)]!], tail === 0 ? 4 : tail < 4 ? 3 : tail < 7 ? 2 : 1);
      pen.rect(2, 2, 3, 3, 2);
      pen.dot(3, 3, f % 8 < 4 ? 3 : 4);
    },
  },
  helix: {
    hue: "violet",
    every: 2,
    frames: 6,
    still: 1,
    draw: (pen, f) => {
      for (let y = 0; y < GRID; y += 1) {
        const swing = [3, 2, 0, -3, -2, 0][wrap(f + y, 6)]!;
        pen.dot(3 + swing, y, 4);
        pen.dot(3 - swing, y, 2);
      }
    },
  },
  breathe: {
    hue: "violet",
    every: 2,
    frames: 6,
    still: 3,
    draw: (pen, f) => {
      const reach = pingPong(f, 3);
      pen.each((x, y) => {
        const away = Math.abs(x - 3) + Math.abs(y - 3);
        return away > reach + 1 ? 0 : away === reach + 1 ? 2 : away === 0 ? 4 : 3;
      });
    },
  },
  diagonal: {
    hue: "violet",
    every: 1,
    frames: 10,
    still: 6,
    draw: (pen, f) =>
      pen.each((x, y) => {
        if ((x + y) % 2 === 1) return 0;
        const age = wrap(f - (x + y) / 2, 10);
        return age <= 1 ? 4 : age === 2 ? 3 : age === 3 ? 2 : 1;
      }),
  },
  figureEight: {
    hue: "violet",
    every: 1,
    frames: 16,
    still: 5,
    draw: (pen, f) => {
      const at = (step: number): readonly [number, number] => {
        const turn = (step / 16) * Math.PI * 2;
        return [3 + 3 * Math.sin(turn), 3 + 2 * Math.sin(turn * 2)];
      };
      for (let step = 0; step < 32; step += 1) pen.path([at(step / 2)], 2);
      [4, 3, 2, 1, 0].forEach((tail) => pen.path([at(f - tail * 0.8)], tail < 2 ? 4 : 3));
    },
  },
  spiral: {
    hue: "violet",
    every: 1,
    frames: 26,
    still: 16,
    draw: (pen, f) => {
      const path: ReadonlyArray<readonly [number, number]> = [
        [3, 3],
        [4, 3],
        [4, 2],
        [3, 2],
        [2, 2],
        [2, 3],
        [2, 4],
        [3, 4],
        [4, 4],
        [5, 4],
        [6, 4],
        [6, 3],
        [6, 2],
        [6, 1],
        [6, 0],
        [5, 0],
        [4, 0],
        [3, 0],
        [2, 0],
        [1, 0],
        [0, 0],
        [0, 1],
        [0, 2],
      ];
      path.forEach((point, step) => {
        if (step <= f && step > f - 14) pen.path([point], step === f ? 4 : step > f - 5 ? 3 : 2);
      });
      pen.dot(3, 3, 3);
    },
  },
  bulb: {
    hue: "gold",
    every: 2,
    frames: 8,
    still: 5,
    draw: (pen, f) => {
      const lit = f >= 3 && f !== 4;
      pen.art(
        lit
          ? "..333../.34443./.34443./.34443./..333../..222../...2..."
          : "..222../.2...2./.2...2./.2...2./..222../..222../...2...",
      );
      if (lit && f >= 5)
        pen.path(
          f % 2 === 1
            ? [
                [0, 0],
                [6, 0],
              ]
            : [
                [0, 2],
                [6, 2],
              ],
          3,
        );
    },
  },

  // Ideas and planning.
  scatter: {
    hue: "violet",
    every: 1,
    frames: 12,
    still: 4,
    draw: (pen, f) => {
      for (const [dx, dy, delay] of [
        [-1, -1, 0],
        [1, -0.6, 1],
        [0.5, 1, 2],
        [-0.8, 0.7, 4],
        [0.1, -1, 6],
        [1, 0.4, 8],
        [-1, 0, 9],
      ] as const) {
        const age = wrap(f - delay, 12) / 2;
        if (age < 4) pen.dot(3 + dx * age, 3 + dy * age, age < 1.5 ? 4 : age < 2.5 ? 3 : 2);
      }
      pen.dot(3, 3, 4);
    },
  },
  route: {
    hue: "teal",
    every: 2,
    frames: 12,
    still: 9,
    draw: (pen, f) => {
      const path: ReadonlyArray<readonly [number, number]> = [
        [0, 6],
        [1, 6],
        [2, 6],
        [3, 5],
        [2, 4],
        [1, 3],
        [2, 2],
        [3, 2],
        [4, 2],
      ];
      path.forEach((point, step) => pen.path([point], step > f ? 1 : step === f ? 4 : 3));
      pen.art(f >= 8 ? "44./444/4../4.." : "22./222/2../2..", 5, 0);
    },
  },
  checklist: {
    hue: "teal",
    every: 2,
    frames: 9,
    still: 6,
    draw: (pen, f) => {
      for (let row = 0; row < 3; row += 1) {
        const y = row * 3;
        const done = f > row * 2 + 1;
        const now = f === row * 2 + 1;
        pen.rect(0, y, 2, 1, done ? 3 : now ? 4 : 2);
        pen.rect(3, y, 4 - row, 1, done ? 3 : now ? 4 : 1);
      }
    },
  },
  blueprint: {
    hue: "blue",
    every: 1,
    frames: 20,
    still: 14,
    draw: (pen, f) => {
      for (let y = 0; y < GRID; y += 2) for (let x = 0; x < GRID; x += 2) pen.dot(x, y, 1);
      const path: ReadonlyArray<readonly [number, number]> = [
        [1, 6],
        [1, 5],
        [1, 4],
        [1, 3],
        [2, 2],
        [3, 1],
        [4, 2],
        [5, 3],
        [5, 4],
        [5, 5],
        [5, 6],
        [4, 6],
        [3, 6],
        [2, 6],
      ];
      path.forEach((point, step) => step <= f && pen.path([point], step === f ? 4 : 3));
    },
  },

  // Reading and looking.
  globe: {
    hue: "blue",
    every: 1,
    frames: 8,
    still: 0,
    draw: (pen, f) =>
      pen.each((x, y) => {
        const dx = x - 3;
        const dy = y - 3;
        if (dx * dx + dy * dy > 10.5) return 0;
        const edge = Math.sqrt(Math.max(0.2, 10.5 - dy * dy));
        const meridian = wrap(
          Math.round((Math.asin(Math.max(-1, Math.min(1, dx / edge))) / Math.PI) * 8) - f,
          4,
        );
        if (meridian === 0) return 4;
        return y === 3 ? 3 : 2;
      }),
  },
  pageLines: {
    hue: "blue",
    every: 1,
    frames: 18,
    still: 8,
    draw: (pen, f) => {
      const widths = [7, 6, 7, 4];
      widths.forEach((width, row) => {
        for (let x = 0; x < width; x += 1) {
          const at = row * 4 + x * 0.6;
          pen.dot(x, row * 2, f > at && f < at + 3 ? 4 : f >= at + 3 ? 3 : 1);
        }
      });
    },
  },
  book: {
    hue: "blue",
    every: 2,
    still: 0,
    ...art(
      "......./22...22/232.232/232.232/232.232/.22222./...2...",
      "...4.../22.4.22/232.432/232.432/232.432/.22222./...2...",
      "...4.../22.4.22/232.4.2/232.432/232.432/.22422./...2...",
      "..44.../2244.22/23.4232/23.4232/23.4232/.22222./...2...",
      ".4...../244..22/234.232/234.232/234.232/.22222./...2...",
      "......./22...22/432.232/432.232/432.232/.22222./...2...",
    ),
  },
  eye: {
    hue: "teal",
    every: 2,
    still: 0,
    ...art(
      "......./..333../.3...3./3..4..3/.3...3./..333../.......",
      "......./..333../.3...3./3.44..3/.3...3./..333../.......",
      "......./..333../.3...3./344...3/.3...3./..333../.......",
      "......./..333../.3...3./3.44..3/.3...3./..333../.......",
      "......./..333../.3...3./3..44.3/.3...3./..333../.......",
      "......./..333../.3...3./3...443/.3...3./..333../.......",
      "......./..333../.3...3./3..44.3/.3...3./..333../.......",
      "......./......./......./3333333/......./......./.......",
    ),
  },
  magnifier: {
    hue: "blue",
    every: 2,
    frames: 8,
    still: 0,
    draw: (pen, f) => {
      const [dx, dy] = (
        [
          [0, 0],
          [1, 0],
          [2, 0],
          [2, 1],
          [2, 2],
          [1, 2],
          [0, 2],
          [0, 1],
        ] as const
      )[f]!;
      pen.path(
        [
          [0, 5],
          [2, 3],
          [5, 0],
          [6, 4],
        ],
        1,
      );
      pen.art("333/3.3/333", dx, dy);
      pen.dot(dx + 1, dy + 1, f % 3 === 0 ? 4 : 1);
      pen.path(
        [
          [dx + 3, dy + 3],
          [dx + 4, dy + 4],
        ],
        4,
      );
    },
  },
  radar: {
    hue: "green",
    every: 1,
    frames: 16,
    still: 3,
    draw: (pen, f) => {
      pen.path(RING, 2);
      const turn = (f / 16) * Math.PI * 2;
      for (const [lag, shade] of [
        [0.75, 1],
        [0.4, 2],
        [0, 4],
      ] as const)
        for (let r = 1; r <= 2; r += 1)
          pen.dot(3 + Math.sin(turn - lag) * r, 3 - Math.cos(turn - lag) * r, shade);
      pen.dot(3, 3, 3);
      pen.path([RING[wrap(f + 1, 16)]!], 4);
    },
  },
  folder: {
    hue: "amber",
    every: 2,
    still: 2,
    ...art(
      "......./......./333..../3333333/3222223/3222223/3333333",
      "......./..444../333444./3333333/3222223/3222223/3333333",
      ".44444./.4...4./344444./3333333/3222223/3222223/3333333",
      ".44444./.4...4./344444./3333333/3222223/3222223/3333333",
      "......./..444../333444./3333333/3222223/3222223/3333333",
    ),
  },
  wave: {
    hue: "blue",
    every: 1,
    frames: 14,
    still: 2,
    draw: (pen, f) => {
      for (let x = 0; x < GRID; x += 1) {
        const top = Math.round(3 + 2 * Math.sin(((x - f) / 7) * Math.PI));
        for (let y = top; y < GRID; y += 1) pen.dot(x, y, y === top ? 4 : y === top + 1 ? 3 : 2);
      }
    },
  },
  graph: {
    hue: "blue",
    every: 1,
    frames: 12,
    still: 11,
    draw: (pen, f) => {
      pen.rect(0, 0, 1, 7, 2);
      pen.rect(0, 6, 7, 1, 2);
      [
        [1, 4],
        [2, 3],
        [3, 4],
        [4, 2],
        [5, 1],
        [6, 0],
      ].forEach(([x, y], step) => {
        if (step * 1.3 <= f) pen.dot(x!, y!, step === Math.floor(f / 1.3) ? 4 : 3);
      });
    },
  },
  bars: {
    hue: "violet",
    every: 1,
    frames: 12,
    still: 2,
    draw: (pen, f) => {
      const left = 1 + Math.round(2.5 + 2.5 * Math.sin((f / 12) * Math.PI * 2));
      const right = 8 - left;
      pen.rect(0, GRID - left, 3, left, 2);
      pen.rect(4, GRID - right, 3, right, 2);
      pen.rect(0, GRID - left, 3, 1, left > right ? 4 : 3);
      pen.rect(4, GRID - right, 3, 1, right >= left ? 4 : 3);
    },
  },
  scales: {
    hue: "violet",
    every: 2,
    still: 1,
    ...art(
      "...4.../3333333/2..3..2/2..3..2/444.444/...3.../..333..",
      "33.4.../2.333../2..3.33/444...2/...3.2./...3444/..333..",
      "...4.../3333333/2..3..2/2..3..2/444.444/...3.../..333..",
      "...4.33/..333.2/33.3..2/2...444/2..3.../4443.../..333..",
    ),
  },
  sortBars: {
    hue: "teal",
    every: 3,
    frames: 5,
    still: 4,
    draw: (pen, f) => {
      const order = [
        [5, 2, 7, 3],
        [2, 5, 7, 3],
        [2, 5, 3, 7],
        [2, 3, 5, 7],
        [2, 3, 5, 7],
      ][f]!;
      const moved = [[0, 1], [0, 1], [2, 3], [1, 2], []][f]!;
      order.forEach((height, slot) => {
        pen.rect(slot * 2, GRID - height, 1, height, f === 4 ? 3 : moved.includes(slot) ? 4 : 2);
      });
    },
  },
  count: {
    hue: "gold",
    every: 4,
    frames: 8,
    still: 2,
    draw: (pen, f) => {
      pen.art(DIGITS[f]!, 2, 1);
      pen.path(
        [
          [0, 0],
          [1, 0],
          [0, 1],
          [6, 6],
          [5, 6],
          [6, 5],
        ],
        2,
      );
    },
  },

  // Writing and drawing.
  typing: {
    hue: "green",
    every: 1,
    frames: 22,
    still: 17,
    draw: (pen, f) => {
      let left = f;
      for (const [row, width] of [
        [0, 6],
        [2, 7],
        [4, 4],
      ] as const) {
        const typed = Math.max(0, Math.min(width, left));
        pen.rect(0, row, typed, 1, 3);
        if (left >= 0 && left < width + 1) pen.rect(Math.min(6, typed), row, 1, 2, 4);
        left -= width + 1;
      }
    },
  },
  pencil: {
    hue: "gold",
    every: 1,
    frames: 10,
    still: 4,
    draw: (pen, f) => {
      const x = Math.min(f, 4) - 1;
      const lift = f < 5 ? f % 2 : 0;
      pen.rect(0, 6, Math.min(7, x + 2), 1, 2);
      pen.art("...34/..333/.333./433../43...", x + 1 - (f > 4 ? 1 : 0), 1 - lift);
    },
  },
  swapLine: {
    hue: "green",
    every: 1,
    frames: 18,
    still: 10,
    draw: (pen, f) => {
      pen.rect(0, 0, 5, 1, 2);
      pen.rect(0, 6, 4, 1, 2);
      const at = Math.min(6, Math.floor(f / 2));
      pen.rect(0, 3, 7, 1, 1);
      pen.rect(0, 3, at, 1, 3);
      pen.rect(at, 2, 1, 3, f >= 15 ? 0 : 4);
      if (f >= 15) pen.rect(0, 3, 7, 1, 4);
    },
  },
  brush: {
    hue: "pink",
    every: 1,
    frames: 14,
    still: 8,
    draw: (pen, f) => {
      const stroke: ReadonlyArray<readonly [number, number]> = [
        [0, 1],
        [1, 0],
        [2, 0],
        [3, 1],
        [3, 2],
        [2, 3],
        [1, 4],
        [1, 5],
        [2, 6],
        [3, 6],
        [4, 5],
        [5, 4],
        [6, 3],
      ];
      stroke.forEach(([x, y], step) => {
        if (step > f) return;
        pen.dot(x, y, step === f ? 4 : step > f - 4 ? 3 : 2);
        pen.dot(x, y + 1, step === f ? 4 : step > f - 4 ? 3 : 2);
      });
    },
  },
  picture: {
    hue: "pink",
    every: 2,
    frames: 8,
    still: 4,
    draw: (pen, f) => {
      pen.art("2222222/2.....2/2.....2/2.....2/2.3...2/2333332/2222222");
      pen.dot(4, Math.max(1, 5 - f), 4);
      pen.dot(5, Math.max(1, 5 - f), 4);
      pen.path(
        [
          [2, 3],
          [1, 4],
          [2, 4],
          [3, 4],
          [4, 4],
          [5, 4],
        ],
        3,
      );
    },
  },
  morph: {
    hue: "gold",
    every: 3,
    still: 2,
    ...art(
      "......./.33333./.34443./.34443./.34443./.33333./.......",
      "......./..333../.34443./.34443./.34443./..333../.......",
      "...3.../..343../.34443./3444443/.34443./..343../...3...",
      "......./.33.33./3443443/3444443/.34443./..343../...3...",
      "..333../..343../3344433/3444443/3344433/..343../..333..",
      "...3.../..333../3344433/.34443./..444../.33.33./.3...3.",
    ),
  },
  film: {
    hue: "pink",
    every: 2,
    frames: 4,
    still: 0,
    draw: (pen, f) => {
      for (let y = 0; y < GRID; y += 1) {
        const hole = wrap(y - f, 4) === 0;
        pen.dot(0, y, hole ? 0 : 3);
        pen.dot(6, y, hole ? 0 : 3);
        pen.rect(1, y, 5, 1, wrap(y - f, 4) === 2 ? 0 : wrap(y - f, 4) === 0 ? 4 : 2);
      }
    },
  },

  // Making and running.
  prompt: {
    hue: "green",
    every: 3,
    frames: 4,
    still: 0,
    draw: (pen, f) => {
      pen.path(
        [
          [0, 1],
          [1, 2],
          [2, 3],
          [1, 4],
          [0, 5],
        ],
        f === 3 ? 4 : 3,
      );
      if (f % 2 === 0) pen.rect(4, 5, 3, 1, 4);
    },
  },
  stack: {
    hue: "green",
    every: 1,
    frames: 22,
    still: 17,
    draw: (pen, f) => {
      const pieces = [
        { x: 0, w: 4, rest: 5, at: 0 },
        { x: 4, w: 3, rest: 5, at: 4 },
        { x: 1, w: 3, rest: 3, at: 8 },
        { x: 4, w: 2, rest: 3, at: 12 },
        { x: 2, w: 3, rest: 1, at: 15 },
      ];
      pieces.forEach(({ x, w, rest, at }, index) => {
        if (f < at) return;
        const y = Math.min(rest, (f - at) * 2 - 1);
        const landed = y === rest;
        pen.rect(x, y, w, 2, landed ? (index % 2 === 0 ? 2 : 3) : 4);
        if (landed && f === at + Math.ceil((rest + 1) / 2)) pen.rect(x, y, w, 1, 4);
      });
      if (f > 19) pen.each((x, y) => (pen.cells[y * GRID + x] ? 4 : 0));
    },
  },
  flask: {
    hue: "green",
    every: 2,
    frames: 6,
    still: 1,
    draw: (pen, f) => {
      pen.art("..3.3../..3.3../..3.3../.3...3./.32223./3222223/3333333");
      pen.dot(3, 5 - (f % 6), f > 2 ? 2 : 4);
      pen.dot(2 + ((f + 1) % 3), 4, 4);
      if (f % 3 === 0) pen.dot(3, 0, 4);
    },
  },
  box: {
    hue: "amber",
    every: 2,
    still: 2,
    ...art(
      "...4.../..444../......./3.....3/3.....3/3.....3/3333333",
      "......./...4.../..444../3.....3/3.....3/3.....3/3333333",
      "......./......./......./3..4..3/3.444.3/3.....3/3333333",
      "......./......./......./3.....3/3..4..3/3.444.3/3333333",
      "......./......./3333333/3222223/3222223/3222223/3333333",
      "......./......./4444444/3222223/3222223/3222223/3333333",
    ),
  },
  arrowDown: {
    hue: "blue",
    every: 1,
    frames: 8,
    still: 3,
    draw: (pen, f) => {
      if (f < 6) pen.art("..3../..3../44444/.444./..4..", 1, Math.min(f, 3) - 3);
      if (f >= 2 && f < 6) pen.art("..4..", 1, Math.min(f, 3) + 1);
      pen.rect(0, 5, 1, 2, 2);
      pen.rect(6, 5, 1, 2, 2);
      pen.rect(0, 6, 7, 1, f >= 5 ? 4 : 2);
    },
  },
  arrowUp: {
    hue: "teal",
    every: 1,
    frames: 8,
    still: 2,
    draw: (pen, f) => {
      if (f < 6) pen.art("..4../.444./44444/..3../..3..", 1, 2 - f);
      pen.rect(0, 5, 1, 2, 2);
      pen.rect(6, 5, 1, 2, 2);
      pen.rect(0, 6, 7, 1, f === 0 || f >= 6 ? 3 : 2);
    },
  },
  bug: {
    hue: "coral",
    every: 2,
    still: 0,
    ...art(
      ".2...2./..333../2.343.2/.33333./2.343.2/.33333./2.333.2",
      "..2.2../..333../.2343.2/233333./..343.2/233333./..333..",
      ".2...2./..333../2.343.2/.33333./2.343.2/.33333./2.333.2",
      "..2.2../..333../2.3432./.333332/2.343../.333332/..333..",
    ),
  },
  code: {
    hue: "teal",
    every: 2,
    still: 0,
    ...art(
      "......./..3.3../.3...3./3.....3/.3...3./..3.3../.......",
      "......./..3.3../.3...3./3..4..3/.3...3./..3.3../.......",
      "......./..3.3../.3..43./3..4..3/.34..3./..3.3../.......",
      "......./..3.4../.3..43./3..4..3/.34..3./..4.3../.......",
      "......./..3.3../.3..43./3..4..3/.34..3./..3.3../.......",
      "......./..3.3../.3...3./3..4..3/.3...3./..3.3../.......",
    ),
  },
  gear: {
    hue: "slate",
    every: 2,
    frames: 4,
    still: 0,
    draw: (pen, f) => {
      pen.art("..3.3../.33333./33...33/.3.3.3./33...33/.33333./..3.3..");
      const teeth = [
        [
          [2, 0],
          [4, 0],
        ],
        [
          [6, 2],
          [6, 4],
        ],
        [
          [2, 6],
          [4, 6],
        ],
        [
          [0, 2],
          [0, 4],
        ],
      ] as const;
      pen.path(teeth[f]!, 4);
      pen.dot(3, 3, f % 2 === 0 ? 4 : 2);
    },
  },
  broom: {
    hue: "teal",
    every: 1,
    frames: 14,
    still: 4,
    draw: (pen, f) => {
      const x = Math.min(f, 10) - 2;
      for (let dust = 1; dust < GRID; dust += 2) if (dust > x + 2) pen.dot(dust, 6, 3);
      for (let dust = 2; dust < GRID; dust += 2) if (dust > x + 2) pen.dot(dust, 5, 2);
      pen.path(
        [
          [x + 1, 0],
          [x + 1, 1],
          [x + 1, 2],
          [x + 1, 3],
        ],
        2,
      );
      pen.rect(x, 4, 3, 1, 3);
      pen.rect(x - (f % 2), 5, 3, 2, 4);
    },
  },
  shrink: {
    hue: "amber",
    every: 1,
    frames: 14,
    still: 0,
    draw: (pen, f) => {
      const inset = f < 8 ? Math.floor(f / 2) : f < 11 ? 3 : 14 - f;
      const size = GRID - inset * 2;
      pen.rect(inset, inset, size, size, 2);
      if (inset > 0 && f < 8)
        pen.path(
          [
            [0, 0],
            [6, 0],
            [0, 6],
            [6, 6],
          ],
          3,
        );
      if (size > 2) pen.rect(inset + 1, inset + 1, size - 2, size - 2, 3);
      else pen.rect(inset, inset, size, size, 4);
    },
  },
  sprout: {
    hue: "green",
    every: 2,
    still: 5,
    ...art(
      "......./......./......./......./......./...3.../2222222",
      "......./......./......./......./...3.../...3.../2222222",
      "......./......./......./..43.../...3.../...3.../2222222",
      "......./......./.44.4../...34../...3.../...3.../2222222",
      "......./.44.44./..434../...3.../.2.3.2./..232../2222222",
      ".44.44./4443444/..434../...3.../22.3.22/..232../2222222",
      ".44.44./4443444/..434../...3.../22.3.22/..232../2222222",
    ),
  },

  // Git and shipping.
  commit: {
    hue: "green",
    every: 1,
    frames: 14,
    still: 10,
    draw: (pen, f) => {
      pen.rect(0, 3, 7, 1, 1);
      const reach = Math.min(f, 3);
      pen.rect(0, 3, reach, 1, 3);
      if (f >= 3) pen.art(".333./3...3/3...3/3...3/.333.", 1, 1);
      if (f >= 6) pen.rect(2, 2, 3, 3, f < 9 ? 4 : 3);
      if (f >= 9) pen.rect(5, 3, 2, 1, 3);
      if (f >= 9) pen.dot(3, 3, 4);
    },
  },
  merge: {
    hue: "green",
    every: 1,
    frames: 12,
    still: 4,
    draw: (pen, f) => {
      const left = [
        [1, 0],
        [1, 1],
        [1, 2],
        [2, 3],
        [3, 4],
        [3, 5],
        [3, 6],
      ] as const;
      const right = [
        [5, 0],
        [5, 1],
        [5, 2],
        [4, 3],
        [3, 4],
        [3, 5],
        [3, 6],
      ] as const;
      for (const path of [left, right]) {
        pen.path(path, 2);
        path.forEach((point, step) => {
          if (step === f || step === f - 1) pen.path([point], 4);
          else if (step === f - 2) pen.path([point], 3);
        });
      }
      if (f >= 6 && f < 10) pen.rect(2, 5, 3, 2, f % 2 === 0 ? 4 : 3);
    },
  },
  pullRequest: {
    hue: "violet",
    every: 2,
    frames: 8,
    still: 5,
    draw: (pen, f) => {
      pen.rect(0, 0, 2, 2, 3);
      pen.rect(0, 5, 2, 2, 3);
      pen.rect(0, 2, 1, 3, 2);
      pen.rect(5, 5, 2, 2, f >= 6 ? 4 : 3);
      const path = [
        [3, 0],
        [4, 0],
        [5, 1],
        [5, 2],
        [5, 3],
        [5, 4],
      ] as const;
      path.forEach((point, step) => pen.path([point], step === f ? 4 : step < f ? 3 : 1));
    },
  },
  push: {
    hue: "blue",
    every: 1,
    frames: 10,
    still: 5,
    draw: (pen, f) => {
      const x = Math.min(f, 4) - 1;
      pen.rect(x - 2, 2, 1, 3, 3);
      pen.rect(x - 5, 3, 3, 1, 2);
      pen.rect(x, 1, 3, 5, f >= 4 && f < 7 ? 4 : 3);
      pen.rect(6, 0, 1, 7, 2);
    },
  },
  rocket: {
    hue: "coral",
    every: 1,
    frames: 8,
    still: 0,
    draw: (pen, f) => {
      pen.path(
        [
          [0, wrap(f, 7)],
          [6, wrap(f + 3, 7)],
          [1, wrap(f + 5, 7)],
          [5, wrap(f + 1, 7)],
        ],
        1,
      );
      pen.art("...3.../..333../..343../..343../..333../.22.22./.......");
      pen.dot(3, 5, 4);
      pen.path(
        f % 2 === 0
          ? [[3, 6]]
          : [
              [3, 6],
              [2, 6],
              [4, 6],
            ],
        f % 2 === 0 ? 4 : 3,
      );
    },
  },
  flag: {
    hue: "coral",
    every: 1,
    frames: 8,
    still: 1,
    draw: (pen, f) => {
      pen.rect(0, 0, 1, 7, 2);
      for (let x = 1; x < GRID; x += 1) {
        const lift = Math.round(0.9 * Math.sin(((x - f) / 4) * Math.PI));
        for (let y = 1; y < 4; y += 1) pen.dot(x, y + lift, (x + y) % 2 === 0 ? 3 : 4);
      }
    },
  },
  rewind: {
    hue: "amber",
    every: 1,
    frames: 6,
    still: 0,
    draw: (pen, f) => {
      for (const at of [0, 3]) {
        const shade = wrap(at / 3 + Math.floor(f / 2), 2) === 0 ? 4 : 2;
        pen.path(
          [
            [at + 2, 1],
            [at + 1, 2],
            [at, 3],
            [at + 1, 4],
            [at + 2, 5],
            [at + 2, 2],
            [at + 1, 3],
            [at + 2, 3],
            [at + 2, 4],
          ],
          shade,
        );
      }
      pen.rect(6, 1, 1, 5, 1);
    },
  },

  // Tools, teammates and devices.
  plug: {
    hue: "pink",
    every: 1,
    frames: 14,
    still: 5,
    draw: (pen, f) => {
      const gap = f < 6 ? 2 - Math.floor(f / 3) : f < 11 ? 0 : 2;
      pen.art("333/..3/..3/333", 4 + Math.ceil(gap / 2), 2);
      pen.rect(4 + Math.ceil(gap / 2), 1, 1, 5, 3);
      pen.rect(5, 3, 2, 1, 2);
      pen.rect(0, 3, 2, 1, 2);
      pen.rect(1 - Math.floor(gap / 2), 1, 2, 5, 3);
      pen.path(
        [
          [3 - Math.floor(gap / 2), 2],
          [3 - Math.floor(gap / 2), 4],
        ],
        gap === 0 ? 4 : 2,
      );
      if (gap === 0)
        pen.path(
          f % 2 === 0
            ? [
                [3, 0],
                [3, 6],
              ]
            : [
                [2, 0],
                [4, 0],
                [2, 6],
                [4, 6],
              ],
          4,
        );
    },
  },
  send: {
    hue: "pink",
    every: 1,
    frames: 12,
    still: 3,
    draw: (pen, f) => {
      pen.art(".3./343/.3.", 2, 2);
      for (const [dx, dy] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ] as const) {
        pen.dot(3 + dx * 3, 3 + dy * 3, f >= 4 && f < 8 ? 4 : 2);
        if (f >= 1 && f < 4) pen.dot(3 + dx * f, 3 + dy * f, 4);
        if (f >= 4 && f < 8)
          pen.path(
            [
              [3 + dx * 3, 3 + dy * 2],
              [3 + dx * 2, 3 + dy * 3],
            ],
            3,
          );
      }
      if (f === 0) pen.rect(2, 2, 3, 3, 4);
    },
  },
  plane: {
    hue: "blue",
    every: 1,
    frames: 10,
    still: 3,
    draw: (pen, f) => {
      const d = f < 6 ? (f % 3 === 1 ? 1 : 0) : (f - 5) * 2;
      pen.art(".....44/...4433/.443323/3332233/..323../..33.../..3....", d, -d);
      pen.path(
        [
          [0, 6],
          [1, 5],
        ],
        f % 2 === 0 ? 2 : 1,
      );
    },
  },
  inbox: {
    hue: "teal",
    every: 2,
    still: 2,
    ...art(
      "..444../......./......./2.....2/22...22/2222222/2222222",
      "......./..444../......./2.....2/22...22/2222222/2222222",
      "......./......./..444../2.....2/22...22/2222222/2222222",
      "......./......./......./2.444.2/22...22/2222222/2222222",
      "......./......./......./2.....2/2244422/2222222/2222222",
      "......./......./......./2.....2/33...33/3333333/3333333",
    ),
  },
  wifi: {
    hue: "blue",
    every: 2,
    frames: 5,
    still: 3,
    draw: (pen, f) => {
      pen.rect(3, 6, 1, 1, 4);
      pen.path(
        [
          [2, 4],
          [3, 4],
          [4, 4],
        ],
        f >= 1 ? 3 : 1,
      );
      pen.path(
        [
          [1, 3],
          [2, 2],
          [3, 2],
          [4, 2],
          [5, 3],
        ],
        f >= 2 ? 3 : 1,
      );
      pen.path(
        [
          [0, 2],
          [1, 1],
          [2, 0],
          [3, 0],
          [4, 0],
          [5, 1],
          [6, 2],
        ],
        f >= 3 ? 4 : 1,
      );
    },
  },
  link: {
    hue: "pink",
    every: 2,
    frames: 6,
    still: 2,
    draw: (pen, f) => {
      const gap = f < 2 ? 1 - f : f === 5 ? 1 : 0;
      pen.art(".333/3.../3.../.333", -gap, 1);
      pen.art("333./...3/...3/333.", 3 + gap, 2);
      pen.rect(2, 3, 3, 1, gap === 0 ? 4 : 0);
      if (gap === 0) pen.dot(3, 3, f % 2 === 0 ? 4 : 3);
    },
  },
  window: {
    hue: "blue",
    every: 1,
    frames: 10,
    still: 5,
    draw: (pen, f) => {
      pen.art("3333333/3.....3/3.....3/3.....3/3.....3/3.....3/3333333");
      pen.rect(1, 0, 5, 1, 2);
      pen.path([[1, 0]], 4);
      const [x, y] = (
        [
          [1, 4],
          [2, 4],
          [2, 3],
          [3, 3],
          [3, 2],
          [4, 2],
          [4, 2],
          [4, 2],
          [3, 3],
          [2, 4],
        ] as const
      )[f]!;
      pen.dot(x, y, 4);
      pen.dot(x, y + 1, 3);
      pen.dot(x + 1, y + 1, 3);
      if (f === 6)
        pen.path(
          [
            [3, 1],
            [5, 1],
            [3, 3],
          ],
          4,
        );
    },
  },
  cursor: {
    hue: "pink",
    every: 2,
    frames: 6,
    still: 0,
    draw: (pen, f) => {
      const d = f === 2 || f === 3 ? 1 : 0;
      pen.art("4..../43.../433../4333./43333/43.../4....", 2 - d, 0);
      if (f === 3 || f === 4)
        pen.path(
          [
            [0, 0],
            [0, 3],
            [5, 0],
          ],
          2,
        );
    },
  },
  phone: {
    hue: "slate",
    every: 2,
    frames: 8,
    still: 2,
    draw: (pen, f) => {
      pen.art(".33333./.3...3./.3...3./.3...3./.3...3./.33333./.33333.");
      pen.dot(3, 6, 4);
      pen.rect(2, 1 + pingPong(f, 3), 3, 1, 4);
      if (f % 4 === 2)
        pen.path(
          [
            [0, 2],
            [6, 2],
            [0, 4],
            [6, 4],
          ],
          2,
        );
    },
  },
  disk: {
    hue: "violet",
    every: 2,
    frames: 6,
    still: 0,
    draw: (pen, f) => {
      pen.art("333333./3.22.33/3.22.33/3333333/3.....3/3.....3/3333333");
      pen.rect(1, 4, Math.min(5, f + 1), 2, 4);
    },
  },
  equalizer: {
    hue: "pink",
    every: 1,
    frames: 12,
    still: 3,
    draw: (pen, f) => {
      for (let x = 0; x < GRID; x += 2) {
        const reach = Math.round(
          1.6 + 1.5 * Math.sin((f / 12) * Math.PI * 2 * (x === 2 ? 2 : 1) + x * 1.7),
        );
        pen.rect(x, 3 - reach, 1, reach * 2 + 1, 3);
        pen.dot(x, 3, 4);
      }
    },
  },
  mic: {
    hue: "pink",
    every: 2,
    frames: 4,
    still: 1,
    draw: (pen, f) => {
      pen.art("..333../..333../2.333.2/2.333.2/.22222./...2.../..222..");
      pen.rect(2, 3 - f, 3, f + 1, 4);
    },
  },
  shield: {
    hue: "green",
    every: 1,
    frames: 10,
    still: 4,
    draw: (pen, f) =>
      pen.each((x, y) => {
        const half = y < 4 ? 3 : 6 - y;
        if (Math.abs(x - 3) > half || (y === 0 && x !== 3 && Math.abs(x - 3) > 2)) return 0;
        const band = x + y - (f * 2 - 3);
        return band === 0 || band === 1 ? 4 : Math.abs(x - 3) === half || y === 0 ? 3 : 2;
      }),
  },
  key: {
    hue: "gold",
    every: 2,
    still: 0,
    ...art(
      "......./.33..../3..3.../3..4444/3..3.4./.33..4./.......",
      "......./.33..../3..3.../3..4444/3..3.4./.33..../.......",
      "......./.33..../3..3.../3..4444/3..3.../.33..../.......",
      "......./.33..4./3..3.4./3..4444/3..3.../.33..../.......",
      "......./.33..../3..3.../3..4444/3..3.../.33..../.......",
      "......./.33..../3..3.../3..4444/3..3.4./.33..../.......",
    ),
  },
  lock: {
    hue: "amber",
    every: 3,
    still: 0,
    ...art(
      "..333../.3...3./.3...3./3333333/3334333/3334333/3333333",
      "..333../.3...3./.3...3./3333333/3332333/3332333/3333333",
    ),
  },

  // Waiting and ending.
  question: {
    hue: "amber",
    every: 2,
    frames: 6,
    still: 0,
    draw: (pen, f) => {
      const lift = f === 1 || f === 2 ? -1 : 0;
      pen.art(".444./4...4/...4./..4../...../..4..", 1, 1 + lift);
    },
  },
  hand: {
    hue: "amber",
    every: 2,
    frames: 4,
    still: 0,
    draw: (pen, f) =>
      pen.art(
        "..3.3../..3.3.3/..3.3.3/3.33333/3333333/.33333./..333..",
        f === 1 ? 1 : f === 3 ? -1 : 0,
        0,
      ),
  },
  hourglass: {
    hue: "gold",
    every: 2,
    frames: 8,
    still: 3,
    draw: (pen, f) => {
      pen.art("3333333/.2...2./..2.2../...2.../..2.2../.2...2./3333333");
      if (f < 2) pen.rect(2, 1, 3, 1, 4);
      if (f < 4) pen.dot(3, 2, 4);
      if (f < 6) pen.dot(3, 3 + (f % 2), 4);
      if (f >= 2) pen.dot(3, 5, 4);
      if (f >= 4) pen.rect(2, 5, 3, 1, 4);
      if (f >= 6) pen.dot(3, 4, 4);
    },
  },
  clock: {
    hue: "slate",
    every: 2,
    frames: 8,
    still: 1,
    draw: (pen, f) => {
      pen.path(RING, 3);
      const [dx, dy] = (
        [
          [0, -1],
          [1, -1],
          [1, 0],
          [1, 1],
          [0, 1],
          [-1, 1],
          [-1, 0],
          [-1, -1],
        ] as const
      )[f]!;
      pen.path(
        [
          [3 + dx, 3 + dy],
          [3 + dx * 2, 3 + dy * 2],
        ],
        4,
      );
      pen.path(
        RING.filter((_, step) => step % 4 === 1),
        4,
      );
      pen.dot(3, 3, 4);
    },
  },
  queue: {
    hue: "slate",
    every: 2,
    frames: 6,
    still: 0,
    draw: (pen, f) => {
      pen.rect(0, 1, 1, 5, 2);
      for (let slot = 0; slot < 3; slot += 1) {
        const x = 2 + slot * 3 - Math.floor(f / 2);
        if (slot === 0 && f >= 4) continue;
        pen.rect(x, 2, 2, 3, slot === 0 ? 4 : 3);
      }
    },
  },
  sleep: {
    hue: "slate",
    every: 3,
    still: 2,
    ...art(
      "......./......./......./......./444..../.4...../444....",
      "......./......./...333./....3../...333./......./333....",
      "..4444./....4../...4.../..4444./......./22...../22.....",
      "...4444/.....4./....4../...4444/333..../.3...../333....",
      "....222/.....2./....222/.333.../..3..../.333.../.......",
    ),
  },
  bounce: {
    hue: "coral",
    every: 1,
    frames: 10,
    still: 3,
    draw: (pen, f) => {
      const height = [0, 2, 3, 4, 4, 4, 3, 2, 0, 0][f]!;
      const squash = f === 0 || f >= 8;
      pen.rect(0, 6, 7, 1, squash ? 3 : 1);
      if (squash) pen.rect(1, 4, 5, 2, 4);
      else {
        pen.rect(2, 4 - height, 3, 3, 3);
        pen.rect(2, 4 - height, 2, 1, 4);
      }
    },
  },
  retryArrow: {
    hue: "coral",
    every: 1,
    frames: 16,
    still: 0,
    draw: (pen, f) => {
      for (let step = 0; step < 13; step += 1)
        pen.path([RING[wrap(f - step, 16)]!], step === 0 ? 4 : step < 5 ? 3 : step < 9 ? 2 : 1);
      const [x, y] = RING[f]!;
      pen.dot(x + (x < 3 ? 1 : x > 3 ? -1 : 0), y + (y < 3 ? 1 : y > 3 ? -1 : 0), 4);
    },
  },
  check: {
    hue: "green",
    every: 1,
    frames: 14,
    still: 10,
    draw: (pen, f) =>
      CHECK.forEach(([x, y], step) => {
        if (step > f) return;
        const shine = f > 6 && step === f - 7;
        pen.dot(x, y, shine || step === f ? 4 : 3);
        pen.dot(x, y - 1, shine || step === f ? 4 : 2);
      }),
  },
  cross: {
    hue: "coral",
    every: 1,
    frames: 14,
    still: 0,
    draw: (pen, f) => {
      const shake = f < 6 ? [0, 1, -1, 1, -1, 0][f]! : 0;
      for (let at = 1; at < 6; at += 1) {
        pen.dot(at + shake, at, f < 6 ? 4 : 3);
        pen.dot(6 - at + shake, at, f < 6 ? 4 : 3);
      }
      pen.dot(3 + shake, 3, 4);
    },
  },
  stop: {
    hue: "slate",
    every: 4,
    frames: 2,
    still: 0,
    draw: (pen, f) => {
      pen.rect(1, 1, 5, 5, 3);
      pen.rect(2, 2, 3, 3, f === 0 ? 2 : 3);
    },
  },
  warning: {
    hue: "amber",
    every: 3,
    frames: 2,
    still: 0,
    draw: (pen, f) => {
      pen.art("...3.../..333../..343../.33433./.33333./3334333/3333333");
      if (f === 1)
        pen.path(
          [
            [3, 2],
            [3, 3],
            [3, 5],
          ],
          1,
        );
    },
  },
  party: {
    hue: "gold",
    every: 1,
    frames: 12,
    still: 4,
    draw: (pen, f) => {
      pen.path(
        [
          [0, 6],
          [1, 5],
          [2, 4],
          [1, 6],
          [2, 5],
          [3, 5],
          [2, 6],
          [1, 4],
        ],
        3,
      );
      pen.path(
        [
          [1, 3],
          [2, 3],
          [3, 4],
          [4, 5],
          [4, 6],
        ],
        2,
      );
      [
        [4, 3, 0],
        [5, 4, 1],
        [3, 2, 2],
        [6, 2, 3],
        [4, 1, 4],
        [5, 0, 5],
        [2, 0, 6],
        [6, 5, 7],
      ].forEach(([x, y, at]) => {
        const age = wrap(f - at!, 12);
        if (age < 6) pen.dot(x!, y!, age < 2 ? 4 : age < 4 ? 3 : 2);
      });
    },
  },

  // More moods of thinking.
  rain: {
    hue: "violet",
    every: 1,
    frames: 14,
    still: 4,
    draw: (pen, f) => {
      [0, 5, 9, 2, 11, 6, 3].forEach((delay, x) => {
        const y = wrap(f + delay, 14) - 1;
        pen.dot(x, y, 4);
        pen.dot(x, y - 1, 3);
        pen.dot(x, y - 2, 2);
      });
      pen.rect(0, 6, 7, 1, 2);
    },
  },
  pendulum: {
    hue: "violet",
    every: 1,
    frames: 12,
    still: 2,
    draw: (pen, f) => {
      const swing = [-2, -2, -1, 0, 1, 2, 2, 2, 1, 0, -1, -2][f]!;
      pen.rect(2, 0, 3, 1, 3);
      for (let y = 1; y < 4; y += 1) pen.dot(3 + (swing * y) / 5, y, 2);
      const lift = Math.abs(swing) === 2 ? 1 : 0;
      pen.rect(2 + swing, 4 - lift, 3, 3, 3);
      pen.dot(2 + swing, 4 - lift, 4);
      pen.dot(3 + swing, 4 - lift, 4);
    },
  },
  cradle: {
    hue: "violet",
    every: 1,
    frames: 12,
    still: 2,
    draw: (pen, f) => {
      pen.rect(0, 0, 7, 1, 2);
      pen.rect(3, 1, 1, 4, 1);
      pen.rect(2, 5, 3, 1, 3);
      pen.rect(2, 6, 3, 1, 2);
      const left = [0, 1, 2, 2, 1, 0][f] ?? 0;
      const right = f >= 6 ? [0, 1, 2, 2, 1, 0][f - 6]! : 0;
      pen.path(
        [
          [1 - Math.min(1, left), 5 - left],
          [1 - Math.min(1, left), 6 - left],
        ],
        left > 0 ? 4 : 3,
      );
      pen.path(
        [
          [5 + Math.min(1, right), 5 - right],
          [5 + Math.min(1, right), 6 - right],
        ],
        right > 0 ? 4 : 3,
      );
      pen.path(
        [
          [1, 1],
          [5, 1],
          [1, 2],
          [5, 2],
        ],
        1,
      );
    },
  },
  pinwheel: {
    hue: "violet",
    every: 1,
    frames: 4,
    still: 0,
    draw: (pen, f) => {
      const arms = [
        "...33../...33../...3.../3333333/...3.../..33.../..33...",
        ".....33/....33./...33../...3.../..33.../.33..../33.....",
        "3....../33..../.333.../...3.../...333./....33./.....3",
        "33...../.33..../..33.../...3.../...33../....33./.....33",
      ];
      pen.art(arms[f === 2 ? 3 : f]!);
      if (f === 0)
        pen.path(
          [
            [0, 2],
            [1, 2],
            [5, 4],
            [6, 4],
          ],
          3,
        );
      if (f === 2)
        pen.path(
          [
            [0, 1],
            [6, 5],
          ],
          4,
        );
      if (f === 3) {
        pen.cells.fill(0);
        pen.rect(3, 0, 1, 7, 3);
        pen.path(
          [
            [2, 0],
            [2, 1],
            [4, 5],
            [4, 6],
            [5, 2],
            [6, 2],
            [0, 4],
            [1, 4],
          ],
          4,
        );
        pen.rect(0, 3, 7, 1, 2);
      }
      pen.dot(3, 3, 4);
    },
  },
  dominoes: {
    hue: "violet",
    every: 1,
    frames: 12,
    still: 4,
    draw: (pen, f) => {
      pen.rect(0, 6, 7, 1, 2);
      for (let tile = 0; tile < 4; tile += 1) {
        const x = tile * 2;
        const age = f - tile * 2;
        if (age < 0 || f === 11) pen.rect(x, 1, 1, 5, 3);
        else if (age < 2)
          pen.path(
            [
              [x, 5],
              [x, 4],
              [x + 1, 3],
              [x + 1, 2],
            ],
            4,
          );
        else
          pen.path(
            [
              [x, 5],
              [x + 1, 4],
              [x + 2, 3],
              [x + 1, 5],
            ],
            2,
          );
      }
    },
  },
  lavaLamp: {
    hue: "violet",
    every: 2,
    frames: 10,
    still: 3,
    draw: (pen, f) => {
      pen.art(".2...2./.2...2./2.....2/2.....2/2.....2/.2...2./.22222.");
      pen.rect(2, 5, 3, 1, 3);
      const y = 5 - f;
      pen.rect(3, y, 2, 2, 4);
      pen.dot(2, y + 4 > 5 ? 4 : y + 4, 3);
      pen.dot(3, wrap(f * 2, 5), 3);
    },
  },
  candle: {
    hue: "gold",
    every: 2,
    frames: 4,
    still: 0,
    draw: (pen, f) => {
      pen.rect(2, 4, 3, 3, 2);
      pen.rect(2, 4, 1, 3, 3);
      pen.art(
        ["..4../.444./..3..", ".4.../.444./..3..", "..4../.44../..3..", "...4./.444./..3.."][f]!,
        1,
        1,
      );
      if (f % 2 === 0) pen.dot(3, 0, 3);
    },
  },
  constellation: {
    hue: "violet",
    every: 2,
    frames: 10,
    still: 7,
    draw: (pen, f) => {
      const stars = [
        [0, 4],
        [2, 1],
        [4, 3],
        [6, 0],
        [5, 6],
      ] as const;
      const lines = [
        [
          [1, 3],
          [1, 2],
        ],
        [[3, 2]],
        [
          [5, 2],
          [5, 1],
        ],
        [
          [4, 4],
          [5, 5],
        ],
      ] as const;
      lines.forEach((line, index) => f > index + 1 && pen.path(line, 2));
      stars.forEach((star, index) => pen.path([star], index <= f ? (f % 5 === index ? 4 : 3) : 1));
    },
  },
  kaleidoscope: {
    hue: "violet",
    every: 2,
    frames: 6,
    still: 2,
    draw: (pen, f) =>
      pen.each((x, y) => {
        const a = Math.abs(x - 3);
        const b = Math.abs(y - 3);
        const ring = wrap(a * 2 + b * 2 + a * b - f, 6);
        return ring === 0 ? 4 : ring === 1 ? 3 : ring === 3 ? 2 : 0;
      }),
  },
  maze: {
    hue: "violet",
    every: 1,
    frames: 18,
    still: 7,
    draw: (pen, f) => {
      pen.art("2222222/......2/222.2.2/2...2.2/2.222.2/2.....2/22222.2");
      const way: ReadonlyArray<readonly [number, number]> = [
        [0, 1],
        [1, 1],
        [2, 1],
        [3, 1],
        [3, 2],
        [3, 3],
        [2, 3],
        [1, 3],
        [1, 4],
        [1, 5],
        [2, 5],
        [3, 5],
        [4, 5],
        [5, 5],
        [5, 6],
      ];
      const at = Math.min(f, way.length - 1);
      for (const [lag, shade] of [
        [2, 1],
        [1, 3],
        [0, 4],
      ] as const) {
        const point = way[at - lag];
        if (point) pen.path([point], shade);
      }
    },
  },
  juggle: {
    hue: "violet",
    every: 1,
    frames: 12,
    still: 2,
    draw: (pen, f) => {
      const arc: ReadonlyArray<readonly [number, number]> = [
        [0, 4],
        [0, 2],
        [1, 1],
        [2, 0],
        [3, 0],
        [4, 1],
        [5, 2],
        [5, 4],
        [4, 4],
        [3, 4],
        [2, 4],
        [1, 4],
      ];
      for (const ball of [0, 4, 8]) {
        const [x, y] = arc[wrap(f + ball, 12)]!;
        pen.rect(x, y, 2, 1, ball === 0 ? 4 : 3);
        pen.rect(x, y + 1, 2, 1, ball === 0 ? 3 : 2);
      }
      pen.path(
        [
          [0, 6],
          [1, 6],
          [5, 6],
          [6, 6],
        ],
        3,
      );
    },
  },
  snowflake: {
    hue: "blue",
    every: 2,
    frames: 6,
    still: 4,
    draw: (pen, f) => {
      const reach = Math.min(f, 3);
      for (let away = 0; away <= reach; away += 1)
        pen.path(
          [
            [3 + away, 3],
            [3 - away, 3],
            [3, 3 + away],
            [3, 3 - away],
          ],
          away === reach ? 4 : 3,
        );
      if (f >= 2)
        pen.path(
          [
            [2, 2],
            [4, 2],
            [2, 4],
            [4, 4],
          ],
          2,
        );
      if (f >= 4)
        pen.path(
          [
            [2, 0],
            [4, 0],
            [2, 6],
            [4, 6],
            [0, 2],
            [0, 4],
            [6, 2],
            [6, 4],
          ],
          f === 5 ? 4 : 3,
        );
      if (f >= 3)
        pen.path(
          [
            [1, 1],
            [5, 1],
            [1, 5],
            [5, 5],
          ],
          1,
        );
    },
  },
  hops: {
    hue: "violet",
    every: 1,
    frames: 9,
    still: 1,
    draw: (pen, f) => {
      pen.rect(0, 6, 7, 1, 1);
      for (let dot = 0; dot < 3; dot += 1) {
        const lift = [0, 2, 3, 2][wrap(f - dot * 2, 9)] ?? 0;
        pen.rect(dot * 3 - (dot === 2 ? 1 : 0), 4 - lift, dot === 1 ? 1 : 2, 2, lift > 0 ? 4 : 3);
      }
    },
  },
  teacup: {
    hue: "amber",
    every: 2,
    frames: 4,
    still: 1,
    draw: (pen, f) => {
      pen.art("......./......./......./33333../33333.3/333333./.333...");
      pen.rect(1, 3, 3, 1, 4);
      const drift = [
        [
          [1, 2],
          [2, 1],
          [1, 0],
        ],
        [
          [2, 2],
          [1, 1],
          [2, 0],
        ],
        [
          [1, 1],
          [3, 2],
          [3, 0],
        ],
        [
          [3, 1],
          [1, 2],
          [2, 0],
        ],
      ] as const;
      pen.path(drift[f]!, 2);
    },
  },
  moon: {
    hue: "gold",
    every: 2,
    frames: 8,
    still: 2,
    draw: (pen, f) =>
      pen.each((x, y) => {
        const dx = x - 3;
        const dy = y - 3;
        if (dx * dx + dy * dy > 10.5) return 0;
        const shadow = dx - (f - 4) * 1.6;
        return shadow * shadow + dy * dy > 10.5 ? 4 : 1;
      }),
  },
  fish: {
    hue: "blue",
    every: 2,
    frames: 6,
    still: 1,
    draw: (pen, f) => {
      pen.art(
        f % 2 === 0
          ? "...33.2/..33332/.343332/..33332/...33.2"
          : "...33../..33322/.343333/..33322/...33..",
        0,
        1,
      );
      pen.dot(0, 3 - Math.floor(f / 2), 4);
      pen.dot(1, 6, f % 3 === 0 ? 2 : 0);
    },
  },
  butterfly: {
    hue: "pink",
    every: 2,
    frames: 4,
    still: 0,
    draw: (pen, f) =>
      pen.art(
        f % 2 === 0
          ? "33...33/343.343/.33433./...4.../.33433./.34.43./..3.3.."
          : "......./.3...3./.34.43./..343../..343../.33.33./.......",
        0,
        f === 1 ? -1 : 0,
      ),
  },

  // More ways to read, look and write.
  scroll: {
    hue: "blue",
    every: 1,
    frames: 8,
    still: 0,
    draw: (pen, f) => {
      pen.rect(0, 0, 7, 1, 3);
      pen.rect(0, 6, 7, 1, 3);
      for (let y = 1; y < 6; y += 1) {
        pen.dot(1, y, 2);
        pen.dot(5, y, 2);
        const line = wrap(y * 2 + f, 8);
        if (line < 3) pen.rect(2, y, line === 0 ? 3 : 2, 1, line === 0 ? 4 : 3);
      }
    },
  },
  glasses: {
    hue: "teal",
    every: 2,
    frames: 6,
    still: 1,
    draw: (pen, f) => {
      pen.art("2.....2/2.....2/333.333/3.3.3.3/3.333.3/333.333");
      pen.dot(1, 3 + (f % 2), f < 2 ? 4 : 0);
      pen.dot(5, 3 + (f % 2), f > 1 && f < 4 ? 4 : 0);
      pen.dot(1, 4, f >= 4 ? 4 : 0);
    },
  },
  torch: {
    hue: "amber",
    every: 2,
    frames: 8,
    still: 2,
    draw: (pen, f) => {
      const aim = pingPong(f, 4) - 2;
      for (let x = 3; x < GRID; x += 1)
        for (let y = 0; y < GRID; y += 1) {
          const off = y - 3 - (aim * (x - 2)) / 3;
          if (Math.abs(off) <= (x - 1) / 3) pen.dot(x, y, Math.abs(off) < 0.8 ? 4 : 2);
        }
      pen.rect(0, 3, 2, 1, 3);
      pen.rect(2, 2, 1, 3, 3);
    },
  },
  target: {
    hue: "coral",
    every: 1,
    frames: 12,
    still: 9,
    draw: (pen, f) => {
      const reach = f < 6 ? 3 - Math.floor(f / 3) : 2;
      const corner = [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ] as const;
      for (const [dx, dy] of corner) {
        pen.dot(3 + dx * reach, 3 + dy * reach, 3);
        pen.dot(3 + dx * (reach - 1), 3 + dy * reach, 3);
        pen.dot(3 + dx * reach, 3 + dy * (reach - 1), 3);
      }
      const drift =
        f < 6
          ? [
              [-1, 0],
              [0, 1],
              [1, 0],
              [1, -1],
              [0, 0],
              [0, 0],
            ][f]!
          : [0, 0];
      pen.dot(3 + drift[0]!, 3 + drift[1]!, f < 6 || f % 2 === 1 ? 4 : 2);
      if (f >= 6)
        pen.path(
          [
            [3, 0],
            [3, 6],
            [0, 3],
            [6, 3],
          ],
          f % 2 === 1 ? 4 : 2,
        );
    },
  },
  eraser: {
    hue: "pink",
    every: 1,
    frames: 10,
    still: 4,
    draw: (pen, f) => {
      const x = Math.min(f, 6);
      for (let cell = 0; cell < GRID; cell += 1) if (cell > x) pen.dot(cell, 5, 3);
      pen.rect(0, 6, 7, 1, 1);
      pen.art("..44/.444/333./33..", x - 1, 1 + (f % 2));
      if (f > 1) pen.dot(x - 2, 4, 2);
    },
  },
  scissors: {
    hue: "coral",
    every: 2,
    frames: 4,
    still: 0,
    draw: (pen, f) => {
      pen.art(
        f % 2 === 0
          ? "33....4/33...4./..334../...3.../..334../33...4./33....4"
          : "......./33...../33.4444/..33.../33.4444/33...../.......",
      );
      pen.dot(3, 3, 4);
      pen.path(f < 2 ? [[5, 3]] : [[6, 3]], 2);
    },
  },
  speech: {
    hue: "green",
    every: 1,
    frames: 12,
    still: 7,
    draw: (pen, f) => {
      pen.art("3333333/3.....3/3.....3/3.....3/3333333/..33.../..3....");
      pen.rect(1, 1, Math.min(5, f), 1, 4);
      pen.rect(1, 3, Math.max(0, Math.min(4, f - 5)), 1, 4);
    },
  },
  notebook: {
    hue: "gold",
    every: 1,
    frames: 12,
    still: 8,
    draw: (pen, f) => {
      pen.rect(1, 0, 6, 7, 1);
      for (let y = 0; y < GRID; y += 2) pen.rect(0, y, 2, 1, 3);
      for (let line = 0; line < 3; line += 1) {
        const length = Math.max(0, Math.min(4, f - line * 3));
        pen.rect(3, 1 + line * 2, length, 1, f - line * 3 < 4 ? 4 : 3);
      }
    },
  },

  // More ways to run, build and check.
  output: {
    hue: "green",
    every: 1,
    frames: 10,
    still: 3,
    draw: (pen, f) => {
      const widths = [5, 3, 6, 2, 4];
      pen.rect(0, 0, 7, 1, 2);
      pen.path(
        [
          [0, 0],
          [2, 0],
        ],
        4,
      );
      for (let row = 0; row < 3; row += 1) {
        const line = wrap(row + Math.floor(f / 2), 5);
        pen.rect(
          0,
          2 + row * 2,
          row === 2 && f % 2 === 0 ? 2 : widths[line]!,
          1,
          row === 2 ? 4 : row === 1 ? 3 : 2,
        );
      }
    },
  },
  bolt: {
    hue: "gold",
    every: 1,
    frames: 10,
    still: 2,
    draw: (pen, f) => {
      pen.art("...33../..33.../.33..../.33333./...33../..33.../.33....");
      const path = [
        [4, 0],
        [3, 1],
        [2, 2],
        [2, 3],
        [4, 3],
        [4, 4],
        [3, 5],
        [2, 6],
      ] as const;
      path.forEach((point, index) => (index === f || index === f - 1) && pen.path([point], 4));
      if (f > 7)
        pen.path(
          [
            [0, 1],
            [6, 2],
            [0, 5],
            [6, 5],
          ],
          2,
        );
    },
  },
  playHead: {
    hue: "green",
    every: 1,
    frames: 12,
    still: 4,
    draw: (pen, f) => {
      pen.art("33...../3333.../333333./3333.../33.....", 1, 0);
      const x = 1 + (f % 6);
      for (let y = 0; y < 5; y += 1) if (pen.cells[y * GRID + x]) pen.dot(x, y, 4);
      pen.rect(0, 6, 7, 1, 1);
      pen.rect(0, 6, Math.min(7, Math.ceil((f + 1) * 0.6)), 1, 4);
    },
  },
  wrench: {
    hue: "slate",
    every: 2,
    still: 0,
    ...art(
      "...3.3./...3.3./...333./....3../....3../....3../....3..",
      "....3.3/....333/....33./...3.../..3..../.3...../3......",
      "......./....3.3/.....33/4333333/.....33/....3.3/.......",
      "....3.3/....333/....33./...3.../..4..../.4...../4......",
    ),
  },
  gauge: {
    hue: "green",
    every: 1,
    frames: 12,
    still: 8,
    draw: (pen, f) => {
      pen.path(
        [
          [0, 5],
          [0, 4],
          [0, 3],
          [1, 2],
          [2, 1],
          [3, 1],
          [4, 1],
          [5, 2],
          [6, 3],
          [6, 4],
          [6, 5],
        ],
        2,
      );
      const swing = f < 9 ? f : [8, 7, 8][f - 9]!;
      const turn = Math.PI * (0.95 - (swing / 8) * 0.9);
      for (let r = 1; r < 4; r += 1)
        pen.dot(3 + Math.cos(turn) * r * 0.85, 5 - Math.sin(turn) * r, r === 3 ? 4 : 3);
      pen.rect(2, 6, 3, 1, 3);
      pen.dot(3, 5, 4);
    },
  },
  crane: {
    hue: "amber",
    every: 2,
    frames: 8,
    still: 4,
    draw: (pen, f) => {
      pen.rect(0, 0, 1, 7, 3);
      pen.rect(0, 0, 6, 1, 3);
      pen.dot(1, 1, 2);
      const drop = f < 5 ? Math.min(f, 3) : Math.max(0, 7 - f);
      pen.rect(5, 1, 1, drop + 1, 2);
      if (f < 5) pen.rect(4, 2 + drop, 3, 2, 4);
      else pen.rect(4, 5, 3, 2, 4);
      pen.rect(2, 6, 2, 1, 2);
    },
  },
  hammer: {
    hue: "amber",
    every: 2,
    still: 2,
    ...art(
      ".444.../.444.../...3.../....3../.....3./..2..../.222222",
      "......./444..../4443.../444.3../.....3./..2..../.222222",
      "......./......./......./4443333/444..../4442.../.222222",
      "......./......./4....../4443333/444..../4442.../2222222",
    ),
  },
  bricks: {
    hue: "coral",
    every: 1,
    frames: 16,
    still: 12,
    draw: (pen, f) => {
      const wall = [
        [0, 5, 3],
        [4, 5, 3],
        [0, 3, 1],
        [2, 3, 3],
        [6, 3, 1],
        [0, 1, 3],
        [4, 1, 3],
      ] as const;
      wall.forEach(([x, y, w], index) => {
        const age = f - index * 2;
        if (age < 0) return;
        pen.rect(x, age === 0 ? y - 1 : y, w, 1, age < 2 ? 4 : 3);
        pen.rect(x, (age === 0 ? y - 1 : y) + 1, w, 1, age < 2 ? 3 : 2);
      });
    },
  },
  compass: {
    hue: "teal",
    every: 1,
    frames: 12,
    still: 0,
    draw: (pen, f) => {
      pen.path(RING, 2);
      const sway = [0, 1, 2, 3, 2, 1, 0, 7, 6, 7, 0, 0][f]!;
      const ways = [
        [0, -1],
        [1, -1],
        [1, 0],
        [1, 1],
        [0, 1],
        [-1, 1],
        [-1, 0],
        [-1, -1],
      ] as const;
      const [dx, dy] = ways[sway]!;
      pen.path(
        [
          [3 + dx, 3 + dy],
          [3 + dx * 2, 3 + dy * 2],
        ],
        4,
      );
      pen.path(
        [
          [3 - dx, 3 - dy],
          [3 - dx * 2, 3 - dy * 2],
        ],
        2,
      );
      pen.dot(3, 3, 3);
    },
  },
  stamp: {
    hue: "green",
    every: 2,
    frames: 6,
    still: 4,
    draw: (pen, f) => {
      const y = [0, 0, 1, 1, 0, 0][f]!;
      pen.rect(3, y, 1, 2, 3);
      pen.rect(2, y, 3, 1, 3);
      pen.rect(1, y + 2, 5, 2, f === 2 || f === 3 ? 4 : 3);
      pen.rect(0, 6, 7, 1, 2);
      if (f >= 3) pen.rect(2, 5, 3, 1, 4);
    },
  },
  puzzle: {
    hue: "amber",
    every: 2,
    frames: 6,
    still: 2,
    draw: (pen, f) => {
      pen.art("3333333/3333333/33...33/3.....3/33...33/3333333/3333333");
      const y = Math.min(3, f) - 1;
      if (f < 5) pen.rect(2, y, 3, 3, 4);
      else pen.rect(2, 2, 3, 3, 3);
      if (f >= 3)
        pen.path(
          [
            [1, 3],
            [5, 3],
          ],
          4,
        );
    },
  },
  press: {
    hue: "amber",
    every: 1,
    frames: 12,
    still: 4,
    draw: (pen, f) => {
      const squeeze = Math.min(
        2,
        f < 6 ? Math.floor(f / 2) : Math.max(0, 4 - Math.floor((f - 4) / 2)),
      );
      pen.rect(0, squeeze, 7, 1, 3);
      pen.rect(0, 6 - squeeze, 7, 1, 3);
      pen.rect(3, 0, 1, squeeze, 2);
      pen.rect(3, 7 - squeeze, 1, squeeze, 2);
      pen.rect(
        2 - (squeeze > 1 ? 1 : 0),
        squeeze + 1,
        3 + (squeeze > 1 ? 2 : 0),
        5 - squeeze * 2,
        4,
      );
    },
  },
  piston: {
    hue: "slate",
    every: 1,
    frames: 8,
    still: 2,
    draw: (pen, f) => {
      const push = [0, 1, 2, 3, 3, 2, 1, 0][f]!;
      pen.rect(0, 0, 1, 7, 2);
      pen.rect(1, 3, push + 1, 1, 3);
      pen.rect(push + 1, 1, 2, 5, 4);
      pen.rect(1, 0, 5, 1, 2);
      pen.rect(1, 6, 5, 1, 2);
    },
  },
  conveyor: {
    hue: "slate",
    every: 1,
    frames: 8,
    still: 1,
    draw: (pen, f) => {
      for (const at of [0, 4]) pen.rect(wrap(f + at, 8) - 1, 2, 2, 2, at === 0 ? 4 : 3);
      pen.rect(0, 4, 7, 1, 3);
      for (let x = 0; x < GRID; x += 1) if (wrap(x - f, 4) === 0) pen.dot(x, 5, 2);
      pen.path(
        [
          [1, 6],
          [5, 6],
          [3, 6],
        ],
        2,
      );
    },
  },

  // More teamwork, places and things.
  treeOut: {
    hue: "pink",
    every: 2,
    frames: 6,
    still: 4,
    draw: (pen, f) => {
      pen.rect(3, 0, 1, 2, 4);
      if (f >= 1) pen.rect(1, 2, 5, 1, f === 1 ? 4 : 3);
      if (f >= 2)
        pen.path(
          [
            [1, 3],
            [5, 3],
          ],
          f === 2 ? 4 : 3,
        );
      if (f >= 3)
        pen.path(
          [
            [0, 4],
            [2, 4],
            [4, 4],
            [6, 4],
            [1, 4],
            [5, 4],
          ],
          f === 3 ? 4 : 2,
        );
      if (f >= 4) for (const x of [0, 2, 4, 6]) pen.rect(x, 5, 1, 2, f === 4 ? 4 : 3);
    },
  },
  snail: {
    hue: "gold",
    every: 3,
    frames: 8,
    still: 2,
    draw: (pen, f) => {
      const x = f - 2;
      pen.rect(0, 6, Math.max(0, x + 1), 1, 1);
      pen.art(
        f % 2 === 0
          ? "......4/.333.4./34433../343333./22222.."
          : "......4/.333..4/34333../333333./.22222.",
        x - 1,
        2,
      );
    },
  },
  branch: {
    hue: "teal",
    every: 1,
    frames: 10,
    still: 7,
    draw: (pen, f) => {
      pen.rect(1, 0, 1, 7, 2);
      const way = [
        [1, 5],
        [2, 4],
        [3, 3],
        [4, 2],
        [5, 1],
        [5, 0],
      ] as const;
      way.forEach((point, index) => index <= f && pen.path([point], index === f ? 4 : 3));
      pen.rect(0, 5, 3, 2, 3);
      if (f >= 5) pen.rect(4, 0, 3, 2, f < 8 ? 4 : 3);
      pen.dot(1, wrap(6 - f, 7), 4);
    },
  },
  database: {
    hue: "blue",
    every: 2,
    frames: 6,
    still: 1,
    draw: (pen, f) => {
      for (let disk = 0; disk < 3; disk += 1) {
        const on = f % 3 === disk;
        pen.rect(1, disk * 2, 5, 1, on ? 4 : 3);
        pen.rect(0, disk * 2 + 1, 7, 1, on ? 3 : 2);
      }
      pen.rect(1, 6, 5, 1, 3);
      pen.dot(5, (f % 3) * 2 + 1, 4);
    },
  },
  ship: {
    hue: "blue",
    every: 2,
    frames: 4,
    still: 0,
    draw: (pen, f) => {
      const bob = f % 2;
      pen.rect(1, 2 + bob, 2, 1, 4);
      pen.rect(4, 2 + bob, 2, 1, 4);
      pen.rect(1, 1 + bob, 2, 1, 3);
      pen.rect(0, 3 + bob, 7, 1, 3);
      pen.rect(1, 4 + bob, 5, 1, 3);
      for (let x = 0; x < GRID; x += 1) pen.dot(x, 6 - ((x + f) % 4 < 2 ? 1 : 0), 2);
      pen.rect(0, 6, 7, 1, 2);
    },
  },
  truck: {
    hue: "amber",
    every: 1,
    frames: 6,
    still: 0,
    draw: (pen, f) => {
      pen.art("......./3333.../333344./333343./3333333");
      pen.rect(0, 1, 4, 3, 2);
      pen.rect(4, 2, 2, 1, 4);
      pen.rect(0, 4, 7, 1, 3);
      for (const x of [1, 5]) pen.dot(x, 5, f % 2 === 0 ? 4 : 3);
      for (let x = 0; x < GRID; x += 1) if (wrap(x + f, 3) === 0) pen.dot(x, 6, 2);
    },
  },
  zip: {
    hue: "gold",
    every: 1,
    frames: 10,
    still: 4,
    draw: (pen, f) => {
      const y = Math.min(6, f);
      for (let row = 0; row < GRID; row += 1) {
        const open = row > y ? Math.min(2, row - y) : 0;
        pen.dot(2 - open + (row % 2), row, 3);
        pen.dot(4 + open - (row % 2), row, 3);
        pen.rect(0, row, Math.max(0, 2 - open), 1, 2);
        pen.rect(5 + open, row, 2, 1, 2);
      }
      pen.rect(3, y, 1, 2, 4);
    },
  },
  calendar: {
    hue: "coral",
    every: 1,
    frames: 12,
    still: 5,
    draw: (pen, f) => {
      pen.path(
        [
          [1, 0],
          [5, 0],
        ],
        4,
      );
      pen.rect(0, 1, 7, 1, 3);
      for (let day = 0; day < 9; day += 1) {
        const x = 1 + (day % 3) * 2;
        const y = 3 + Math.floor(day / 3) * 2 - (day > 5 ? 1 : 0);
        pen.dot(x, Math.min(6, y), day === f ? 4 : day < f ? 3 : 1);
      }
      pen.rect(0, 1, 1, 6, 2);
      pen.rect(6, 1, 1, 6, 2);
    },
  },
  cable: {
    hue: "blue",
    every: 1,
    frames: 8,
    still: 3,
    draw: (pen, f) => {
      pen.rect(0, 2, 2, 3, 3);
      pen.rect(5, 2, 2, 3, 3);
      pen.rect(2, 3, 3, 1, 1);
      pen.dot(2 + (f % 4 > 2 ? 0 : f % 4), 3, f % 4 === 3 ? 1 : 4);
      pen.dot(f < 4 ? 1 : 5, 3, 4);
      pen.path(
        [
          [f < 4 ? 0 : 6, 1],
          [f < 4 ? 0 : 6, 5],
        ],
        2,
      );
    },
  },
} as const satisfies Record<string, PixelSource>;

export type PixelAnimationId = keyof typeof PIXEL_ANIMATIONS;

export const PIXEL_ANIMATION_IDS = Object.keys(PIXEL_ANIMATIONS) as ReadonlyArray<PixelAnimationId>;

export interface PixelAnimation {
  readonly hue: PixelHue;
  readonly every: number;
  readonly still: number;
  readonly frames: ReadonlyArray<PixelFrame>;
}

const compiled = new Map<PixelAnimationId, PixelAnimation>();

/** Frames are drawn once, the first time an animation is shown. */
export function pixelAnimation(id: PixelAnimationId): PixelAnimation {
  const known = compiled.get(id);
  if (known) return known;
  const source: PixelSource = PIXEL_ANIMATIONS[id];
  const frames = Array.from({ length: source.frames }, (_, frame) => {
    const pen = new Pen();
    source.draw(pen, frame);
    return pen.cells;
  });
  const animation = { hue: source.hue, every: source.every, still: source.still, frames };
  compiled.set(id, animation);
  return animation;
}
