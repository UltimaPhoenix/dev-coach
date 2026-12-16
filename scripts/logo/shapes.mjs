// devcoach's logo: a graduation cap on a terminal. Next to the name it stands alone, in the name's
// two colours; on its own (a browser tab, the Dock, the extension) it sits on a tile, because the
// colour underneath is not ours. One drawing per size it is seen at: a small icon is redrawn, not
// shrunk, with its edges on the pixel grid. No imports: the lesson card and the tests load this file as it is.
// A drawing is a list of shapes on a 100-unit square, in painting order. A shape is a path, or
// [x, y, width, height, corner]; then its colour, or [top, bottom, from y, to y] for a gradient.
// build.mjs writes every file that shows them (npm run logo); tests/logo.test.ts compares.

const n = (value) => String(Math.round(value * 100) / 100);
const at = (x, y) => `${n(x)} ${n(y)}`;

/** The cap's board: a diamond with its corners just softened. */
function board(cx, cy, halfWidth, halfHeight) {
  const [a, h, k] = [halfWidth, halfHeight, 0.08];
  const p = (x, y) => at(cx + x * a, cy + y * h);
  return `M${p(-k, k - 1)} Q${p(0, -1)} ${p(k, k - 1)} L${p(1 - k, -k)} Q${p(1, 0)} ${p(1 - k, k)} L${p(k, 1 - k)} Q${p(0, 1)} ${p(-k, 1 - k)} L${p(k - 1, k)} Q${p(-1, 0)} ${p(k - 1, -k)} Z`;
}

/** The terminal under the board: its top edge follows the board's, its bottom corners are round. */
function body(left, right, top, bottom, corner) {
  const [cx, drop, r] = [(left + right) / 2, (right - left) / 4, n(corner)];
  return `M${at(left, top)} L${at(cx, top + drop)} L${at(right, top)} V${n(bottom - corner)} A${r} ${r} 0 0 1 ${at(right - corner, bottom)} H${n(left + corner)} A${r} ${r} 0 0 1 ${at(left, bottom - corner)} Z`;
}

/**
 * The prompt, `>` and `_`, wound against the body: on the same path it is a hole in it. `line` is
 * the `_`: [x, y, width, height], with round ends unless it has to fill whole pixels.
 */
function prompt({ x, top, bottom, reach, width, line, square = false }) {
  const h = width / 2;
  const [from, y, run, thick] = line;
  const end = square ? 0 : thick / 2;
  const middle = (top + bottom) / 2;
  const length = Math.hypot(reach, middle - top);
  const [nx, ny] = [((middle - top) / length) * h, (reach / length) * h]; // across the stroke
  const tip = x + reach;
  const inner = tip - (h * h) / nx;
  const cap = (r, px, py) => (r ? `A${n(r)} ${n(r)} 0 0 0 ${at(px, py)}` : `L${at(px, py)}`);
  const arc = (px, py) => cap(h, px, py);
  return [
    `M${at(x + nx, top - ny)} ${arc(x - nx, top + ny)} L${at(inner, middle)} L${at(x - nx, bottom - ny)} ${arc(x + nx, bottom + ny)} L${at(tip + nx, middle + ny)} ${arc(tip + nx, middle - ny)} Z`,
    `M${at(from + end, y)} ${cap(end, from + end, y + thick)} H${n(from + run - end)} ${cap(end, from + run - end, y)} Z`,
  ].join(" ");
}

/** The logo's two colours, cap then terminal: the ones of "coach" and "dev" beside it. */
export const COLOURS = { light: ["#0d9488", "#111827"], dark: ["#5eead4", "#eceef1"] };

const TERMINAL = body(22.92, 77.08, 47.9, 95.83, 15);
const PROMPT = prompt({
  x: 34.3,
  top: 64.4,
  bottom: 83.2,
  reach: 10,
  width: 7.8,
  line: [51, 79.4, 18, 7.29],
});
const CAP = {
  cord: [87.5, 33.4, 4.17, 21, 0],
  tassel: [83.33, 53.4, 12.5, 20.83, 3.1],
  board: board(50, 32.57, 48, 22.9),
};

/**
 * The logo: no tile, 20 px and up, wherever the page is ours. The prompt is a hole, so it has the
 * colour of the page. The colours may be CSS values: that is how a page's theme reaches it.
 */
export const mark = (cap, terminal) => [
  [CAP.cord, cap],
  [CAP.tassel, cap],
  [CAP.board, cap],
  [`${TERMINAL} ${PROMPT}`, terminal],
];

// The same for 16 px: every edge on a whole pixel (6.25 units), `>` through the pixels' centres.
const TERMINAL_16 = body(25, 75, 45.31, 93.75, 9.38);
const PROMPT_16 = prompt({
  x: 34.38,
  top: 59.38,
  bottom: 84.38,
  reach: 12.5,
  width: 7.6,
  line: [50, 81.25, 18.75, 6.25],
  square: true,
});
const CAP_16 = {
  cord: [81.25, 26.56, 6.25, 18.75, 0],
  tassel: [81.25, 43.75, 12.5, 18.75, 1.2],
  board: board(50, 26.56, 43.75, 21.88),
};

/** The logo at 16 px. */
export const mark16 = (cap, terminal) => [
  [CAP_16.cord, cap],
  [CAP_16.tassel, cap],
  [CAP_16.board, cap],
  [`${TERMINAL_16} ${PROMPT_16}`, terminal],
];

/** The tile behind the logo where the colour underneath is not ours, top to bottom. */
const TILE = { dark: ["#2b2d30", "#17181b"], light: ["#ffffff", "#e9edf0"] };

/** The 24 px drawing made `k` times its size and centred on the square. */
function centred(k, [cap, terminal]) {
  const x = (value) => 50 + (value - 50) * k;
  const y = (value) => 50 + (value - 52.75) * k;
  const size = (...values) => values.map((value) => Number(n(value * k)));
  const place = (left, top) => [Number(n(x(left))), Number(n(y(top)))];
  const [lineX, lineY] = place(51, 79.4);
  return [
    [[...place(87.5, 33.4), ...size(4.17, 21), 0], cap],
    [[...place(83.33, 53.4), ...size(12.5, 20.83, 3.1)], cap],
    [board(50, y(32.57), 48 * k, 22.9 * k), cap],
    [
      `${body(x(22.92), x(77.08), y(47.9), y(95.83), 15 * k)} ${prompt({ x: x(34.3), top: y(64.4), bottom: y(83.2), reach: 10 * k, width: 7.8 * k, line: [lineX, lineY, 18 * k, 7.29 * k] })}`,
      terminal,
    ],
  ];
}

/** The logo on its own: the extension's icon, an avatar; 48 px and up. */
export const icon = (theme) => [
  [
    [0, 0, 100, 100, 23],
    [...TILE[theme], 0, 100],
  ],
  ...centred(0.88, COLOURS[theme]),
];

/** The same for the browser's tab, 16 and 32 px: the drawing for 16 px, which fills the tile. */
export const iconSmall = (theme) => [
  [
    [0, 0, 100, 100, 22],
    [...TILE[theme], 0, 100],
  ],
  ...mark16(...COLOURS[theme]),
];

/** The Mac's Dock: the tile keeps the margin and the corners of the system's own icons. */
const macIcon = (theme) => [
  [
    "M33.6 9.77 H66.4 C82.03 9.77 90.23 17.97 90.23 33.6 V66.4 C90.23 82.03 82.03 90.23 66.4 90.23 H33.6 C17.97 90.23 9.77 82.03 9.77 66.4 V33.6 C9.77 17.97 17.97 9.77 33.6 9.77 Z",
    [...TILE[theme], 9.77, 90.23],
  ],
  ...centred(0.7, COLOURS[theme]),
];

/**
 * Windows icons go without a tile. The prompt is filled with the other theme's colour, not a hole:
 * the taskbar's theme may differ from the apps', and there it is what still reads.
 */
const windowsIcon = (theme, cap, terminal, line) => {
  const [coach, dev] = COLOURS[theme];
  const [, other] = COLOURS[theme === "dark" ? "light" : "dark"];
  return [
    [cap.cord, coach],
    [cap.tassel, coach],
    [cap.board, coach],
    [terminal, dev],
    [line, other],
  ];
};

/**
 * The installed app. Its icon is one picture, so there is one for each theme and the app changes
 * it: the Mac's Dock and menu bar, the Windows taskbar and notification area.
 */
export const desktop = {
  macDark: macIcon("dark"),
  macLight: macIcon("light"),
  // Black on nothing, the system gives it its colour. 18 points: one is 5.56 units. In one colour
  // only the gap holds the cap and the terminal apart, so it is wider here.
  macBar: [
    [[83.33, 30.56, 5.56, 22.22, 0], "#000000"],
    [[83.33, 50, 11.11, 19.44, 1.4], "#000000"],
    [board(50, 30.56, 44.44, 22.22), "#000000"],
    [
      `${body(22.22, 77.78, 47.22, 94.44, 13.33)} ${prompt({ x: 30.56, top: 63.89, bottom: 86.11, reach: 11.11, width: 7.2, line: [50, 83.33, 16.67, 5.56], square: true })}`,
      "#000000",
    ],
  ],
  windowsDark: windowsIcon("dark", CAP, TERMINAL, PROMPT),
  windowsLight: windowsIcon("light", CAP, TERMINAL, PROMPT),
  windowsBarDark: windowsIcon("dark", CAP_16, TERMINAL_16, PROMPT_16),
  windowsBarLight: windowsIcon("light", CAP_16, TERMINAL_16, PROMPT_16),
};

/** A drawing as an SVG document: `attributes` go on the root (a size, a class, aria). */
export function svg(shapes, attributes = "", title = "") {
  const defs = [];
  const paint = (colour) => {
    if (typeof colour === "string") return colour;
    const [top, bottom, from, to] = colour;
    const id = `devcoach-${defs.length + 1}`;
    defs.push(
      `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="${from}" x2="0" y2="${to}"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`,
    );
    return `url(#${id})`;
  };
  const drawn = shapes.map(([shape, colour]) => {
    const fill = `fill="${paint(colour)}"`;
    if (typeof shape === "string") return `<path d="${shape}" ${fill}/>`;
    const [x, y, width, height, corner] = shape;
    return `<rect x="${x}" y="${y}" width="${width}" height="${height}"${corner ? ` rx="${corner}"` : ""} ${fill}/>`;
  });
  const head = defs.length ? `<defs>${defs.join("")}</defs>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"${attributes ? ` ${attributes}` : ""}>${title ? `<title>${title}</title>` : ""}${head}${drawn.join("")}</svg>`;
}
