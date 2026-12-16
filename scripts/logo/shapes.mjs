// devcoach's logo: a graduation cap with a terminal prompt cut into it. One drawing per place it
// is seen in, because a small icon is redrawn, not shrunk: fewer units, thicker strokes, edges on
// the pixel grid. No imports: the lesson card and the tests load this file as it is.
// A drawing is a list of shapes on a 100-unit square, in painting order. A shape is a path, or
// [x, y, width, height, corner]; then its colour, or [top, bottom, from y, to y] for a gradient.
// assets/app/index.html carries the four `desktop` drawings and `small` (tests/logo.test.ts
// compares them); build.mjs writes the files.

const n = (value) => String(Math.round(value * 100) / 100);
const at = (x, y) => `${n(x)} ${n(y)}`;

/** The cap's board: a diamond with its corners just softened. */
function board(cx, cy, halfWidth, halfHeight) {
  const [a, h, k] = [halfWidth, halfHeight, 0.08];
  const p = (x, y) => at(cx + x * a, cy + y * h);
  return `M${p(-k, k - 1)} Q${p(0, -1)} ${p(k, k - 1)} L${p(1 - k, -k)} Q${p(1, 0)} ${p(1 - k, k)} L${p(k, 1 - k)} Q${p(0, 1)} ${p(-k, 1 - k)} L${p(k - 1, k)} Q${p(-1, 0)} ${p(k - 1, -k)} Z`;
}

/** The cap under the board, square like a terminal window: its top edge follows the board's. */
function body(left, right, top, bottom, corner) {
  const [cx, drop] = [(left + right) / 2, (right - left) / 4];
  return `M${at(left, top)} L${at(cx, top + drop)} L${at(right, top)} V${n(bottom - corner)} Q${at(right, bottom)} ${at(right - corner, bottom)} H${n(left + corner)} Q${at(left, bottom)} ${at(left, bottom - corner)} Z`;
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

const TILE =
  "M33.6 9.77 H66.4 C82.03 9.77 90.23 17.97 90.23 33.6 V66.4 C90.23 82.03 82.03 90.23 66.4 90.23 H33.6 C17.97 90.23 9.77 82.03 9.77 66.4 V33.6 C9.77 17.97 17.97 9.77 33.6 9.77 Z";
const [WHITE, MINT, AQUA] = ["#ffffff", "#ccfbf1", "#5eead4"];

/** On its own tile, edge to edge: the extension's icon, 48 px and up. */
export const large = [
  [
    [0, 0, 100, 100, 23],
    ["#12a696", "#0c6a62", 0, 100],
  ],
  [[81.6, 36, 4.4, 20, 0], AQUA],
  [[78.5, 55, 10.6, 16, 1.7], AQUA],
  [board(50, 36, 39.5, 19.4), WHITE],
  [
    `${body(26.5, 73.5, 50, 84, 5)} ${prompt({ x: 35.2, top: 63.5, bottom: 76.3, reach: 7.6, width: 5.4, line: [49.5, 73.6, 16, 5.4] })}`,
    MINT,
  ],
];

/**
 * The same for 16 to 40 px: the browser's tab, page headers, the lesson card. 16 pixels: one is
 * 6.25 units, and the prompt runs through the pixels' centres.
 */
export const small = [
  [
    [0, 0, 100, 100, 22],
    ["#12a696", "#0c6a62", 0, 100],
  ],
  [[81.25, 29, 6.25, 20, 0], AQUA],
  [[78.12, 47.75, 12.5, 18.75, 1.5], AQUA],
  [board(43.75, 29, 40.5, 19.5), WHITE],
  [
    `${body(18.75, 68.75, 45, 87.5, 5)} ${prompt({ x: 28.13, top: 59.38, bottom: 78.13, reach: 9.38, width: 7.6, line: [43.75, 75, 15.63, 6.25], square: true })}`,
    MINT,
  ],
];

/** The installed app: the Mac's Dock and menu bar, the Windows taskbar and notification area. */
export const desktop = {
  // The tile keeps the margin of the system's own icons.
  macApp: [
    [TILE, ["#12a696", "#0c6a62", 9.77, 90.23]],
    [[75.4, 38.5, 3.5, 16, 0], AQUA],
    [[72.9, 53.7, 8.5, 12.9, 1.4], AQUA],
    [board(50, 38.5, 31.8, 15.6), WHITE],
    [
      `${body(31, 69, 49.8, 77.2, 4)} ${prompt({ x: 38.1, top: 60.7, bottom: 71, reach: 6.1, width: 4.4, line: [49.6, 68.8, 12.8, 4.4] })}`,
      MINT,
    ],
  ],
  // Black on nothing, the system gives it its colour. 18 points: one is 5.56 units.
  macBar: [
    [[83.33, 30, 5.56, 17, 0], "#000000"],
    [[77.78, 44.44, 16.67, 22.22, 1.2], "#000000"],
    [board(44.44, 27.78, 44.44, 22.2), "#000000"],
    [
      `${body(16.67, 66.67, 43.5, 91.67, 5)} ${prompt({ x: 25, top: 61.11, bottom: 80.56, reach: 9.72, width: 7.4, line: [44.44, 77.78, 13.89, 5.56], square: true })}`,
      "#000000",
    ],
  ],
  // No tile, as Windows icons go. 48 steps: one is 2.08 units.
  windowsApp: [
    [[89.58, 30, 4.17, 17, 0], "#14b8a6"],
    [[85.42, 45.83, 12.5, 20.84, 1.5], "#14b8a6"],
    [board(50, 29.2, 48, 23.4), ["#14b0a0", "#0d8a7e", 5.8, 52.6]],
    [body(20.83, 79.17, 45.2, 91.67, 6), "#0e7a70"],
    [
      prompt({
        x: 32.5,
        top: 62.5,
        bottom: 79.17,
        reach: 9.4,
        width: 8,
        line: [50, 75, 18.75, 8.33],
      }),
      WHITE,
    ],
  ],
  // On a light bar or a dark one. 16 pixels: one is 6.25 units.
  windowsBar: [
    [[81.25, 30, 6.25, 16, 0], "#14b8a6"],
    [[78.13, 43.75, 12.5, 25, 1.2], "#14b8a6"],
    [board(43.75, 28.1, 43.75, 21.9), "#0d9488"],
    [body(18.75, 68.75, 45, 87.5, 5), "#0d9488"],
    [
      prompt({
        x: 28.13,
        top: 59.38,
        bottom: 78.13,
        reach: 9.38,
        width: 7.6,
        line: [43.75, 75, 15.63, 6.25],
        square: true,
      }),
      WHITE,
    ],
  ],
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
