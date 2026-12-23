/**
 * Plans how to paint a small drawing with as little effort as a practised person would:
 * large areas with a thick brush or outlined and flooded, later colours over earlier ones,
 * and straight runs instead of going over every pixel. It only plans; the driver carries
 * the plan out with the real mouse, and the editor decides what gets painted.
 */
import { aim } from './person.mjs';

/** Pixels around the drawing where the eraser may stray. */
const PAD = 8;
/** Longest straight run considered, in pixels of the drawing. */
const REACH = 12;
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const NEAR = [...SIDES, [1, 1], [1, -1], [-1, 1], [-1, -1]];
/** Seconds that a change of brush or tool takes on top of the strokes. */
const CHANGE = 1.8;
const WAYS = [[1], [2, 1], [3, 1], [4, 1], [5, 1], [5, 3, 1], [8, 3, 1]];

/** The round brush, as in brush.helper.ts. */
const stamp = (size) => {
  const [start, middle, reach] = [-Math.floor(size / 2), (size - 1) / 2, size === 3 ? 1 : (size / 2) ** 2];
  const cells = [];
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) if ((i - middle) ** 2 + (j - middle) ** 2 <= reach) cells.push([start + i, start + j]);
  return cells;
};

const run = (x, y, toX, toY) => {
  const steps = Math.max(Math.abs(toX - x), Math.abs(toY - y));
  return Array.from({ length: steps + 1 }, (_, i) => [Math.round(x + (toX - x) * (steps ? i / steps : 0)), Math.round(y + (toY - y) * (steps ? i / steps : 0))]);
};

/**
 * `rows` is the drawing wanted and `from` what the layer holds, as rows of colour keys.
 * Returns the steps for each colour (null erases): sizes, strokes and floods.
 */
export function planPaint(rows, from, zoom) {
  const height = Math.max(rows.length, from.length) + PAD * 2;
  const width = Math.max(...rows.map((r) => r.length), ...from.map((r) => r.length)) + PAD * 2;
  const read = (map) => Array.from({ length: width * height }, (_, i) => {
    const key = map[Math.floor(i / width) - PAD]?.[(i % width) - PAD];
    return !key || key === '.' ? null : key;
  });
  const [wanted, board] = [read(rows), read(from)];
  const amount = new Map();
  wanted.forEach((key, i) => { if (key !== board[i]) amount.set(key, (amount.get(key) || 0) + 1); });
  const order = [...amount.keys()].sort((a, b) => (a === null ? -1 : b === null ? 1 : amount.get(b) - amount.get(a)));
  const travel = (cells) => aim((cells * zoom * Math.max(6, zoom)) / zoom, Math.max(6, zoom));
  const inside = (x, y) => x >= 0 && y >= 0 && x < width && y < height;

  /** Greedy strokes of one size over the cells still `left`. */
  const strokes = (left, allowed, size, enough) => {
    const brush = stamp(size);
    const fits = new Map();
    const fit = (x, y) => {
      const at = y * width + x;
      if (!fits.has(at)) fits.set(at, inside(x, y) && brush.every(([i, j]) => inside(x + i, y + j) && allowed[(y + j) * width + x + i]));
      return fits.get(at);
    };
    const covered = (x, y) => brush.map(([i, j]) => (y + j) * width + x + i).filter((at) => left.has(at));
    const paths = [];
    let seconds = 0;
    let hand = null;
    for (;;) {
      let start = null;
      let best = -Infinity;
      for (const cell of left) {
        const [cx, cy] = [cell % width, Math.floor(cell / width)];
        for (const [i, j] of brush) {
          const [x, y] = [cx - i, cy - j];
          if (!fit(x, y)) continue;
          // Line ends first, so that nothing is left behind, and close to the hand.
          const crowd = NEAR.filter(([a, b]) => left.has((y + b) * width + x + a)).length;
          const value = covered(x, y).length * 4 - crowd - (hand ? Math.hypot(x - hand[0], y - hand[1]) / 8 : 0);
          if (value > best) [best, start] = [value, [x, y]];
        }
      }
      if (!start || covered(...start).length < enough) break;
      const path = [start];
      seconds += 0.1 + travel(hand ? Math.hypot(start[0] - hand[0], start[1] - hand[1]) : 20);
      for (const at of covered(...start)) left.delete(at);
      for (;;) {
        const [x, y] = path.at(-1);
        let next = null;
        let rate = 0;
        for (let toY = y - REACH; toY <= y + REACH; toY++) {
          for (let toX = x - REACH; toX <= x + REACH; toX++) {
            if ((toX === x && toY === y) || !fit(toX, toY)) continue;
            const cells = run(x, y, toX, toY);
            if (!cells.every(([a, b]) => fit(a, b))) continue;
            const gain = new Set(cells.flatMap(([a, b]) => covered(a, b))).size;
            const value = gain >= enough ? gain / travel(Math.hypot(toX - x, toY - y)) : 0;
            if (value > rate) [rate, next] = [value, cells];
          }
        }
        if (!next) break;
        seconds += travel(Math.hypot(next.at(-1)[0] - x, next.at(-1)[1] - y));
        for (const [a, b] of next) for (const at of covered(a, b)) left.delete(at);
        path.push(next.at(-1));
      }
      hand = path.at(-1);
      paths.push(path);
    }
    return { paths, seconds };
  };

  const byBrush = (must, allowed, sizes) => {
    const left = new Set(must);
    const steps = [];
    let seconds = sizes.length > 1 ? CHANGE * sizes.length : 0;
    for (const size of sizes) {
      const { paths, seconds: spent } = strokes(left, allowed, size, size === 1 ? 1 : size);
      if (!paths.length) continue;
      seconds += spent;
      steps.push({ size }, ...paths.map((stroke) => ({ stroke })));
    }
    return { steps, seconds, left };
  };

  /** Outlines `edge` if there is one, then clicks inside with the paint bucket. */
  const byFlood = (must, allowed, edge, color) => {
    const now = [...board];
    const plan = edge.size ? byBrush(edge, allowed, [1]) : { steps: [], seconds: 0 };
    for (const { stroke } of plan.steps) {
      stroke?.forEach((point, i) => { for (const [x, y] of run(...(stroke[i - 1] || point), ...point)) now[y * width + x] = color; });
    }
    let seconds = plan.seconds + CHANGE * 2;
    const floods = [];
    const rest = new Set();
    for (const first of must) {
      if (now[first] === color || rest.has(first)) continue;
      const old = now[first];
      const area = new Set([first]);
      let closed = true;
      for (const at of area) {
        const [x, y] = [at % width, Math.floor(at / width)];
        if (!allowed[at] || x === 0 || y === 0 || x === width - 1 || y === height - 1) { closed = false; break; }
        for (const [i, j] of SIDES) if (now[(y + j) * width + x + i] === old) area.add((y + j) * width + x + i);
      }
      if (!closed || area.size < 4) { rest.add(first); continue; }
      for (const at of area) now[at] = color;
      seconds += 0.6;
      floods.push({ flood: [first % width, Math.floor(first / width)] });
    }
    if (!floods.length) return null;
    const last = byBrush([...rest].filter((at) => now[at] !== color), allowed, [1]);
    return { steps: [...plan.steps, ...floods, ...last.steps], seconds: seconds + last.seconds };
  };

  return order.map((color, turn) => {
    const later = new Set(order.slice(turn + 1));
    const allowed = wanted.map((key, i) => key === color || (key !== board[i] && later.has(key)));
    const todo = new Set(wanted.flatMap((key, i) => (key === color && board[i] !== color ? [i] : [])));
    const steps = [];
    while (todo.size) {
      // Everything reachable without stepping on finished pixels is one piece of work.
      const piece = new Set([todo.values().next().value]);
      for (const at of piece) {
        const [x, y] = [at % width, Math.floor(at / width)];
        for (const [i, j] of NEAR) {
          const next = (y + j) * width + x + i;
          if (inside(x + i, y + j) && allowed[next] && (board[next] !== color)) piece.add(next);
        }
      }
      const must = [...piece].filter((at) => todo.has(at));
      for (const at of must) todo.delete(at);
      const own = new Set(must);
      const edgeOf = (cells) => new Set([...cells].filter((at) => SIDES.some(([i, j]) => !cells.has(at + j * width + i))));
      const plans = WAYS.filter(([size]) => size === 1 || must.length >= size * size * 2).map((sizes) => byBrush(must, allowed, sizes)).filter((plan) => !plan.left.size);
      if (must.length >= 12) plans.push(...[new Set(), edgeOf(piece), edgeOf(own)].map((edge) => byFlood(must, allowed, edge, color)).filter(Boolean));
      const best = plans.reduce((a, b) => (b.seconds < a.seconds ? b : a));
      steps.push(...best.steps);
      // Later choices see what this one leaves on the layer.
      const paint = (x, y, size) => { for (const [i, j] of stamp(size)) if (inside(x + i, y + j)) board[(y + j) * width + x + i] = color; };
      let size = 1;
      for (const step of best.steps) {
        if (step.size) size = step.size;
        step.stroke?.forEach((point, i) => { for (const [x, y] of run(...(step.stroke[i - 1] || point), ...point)) paint(x, y, size); });
        if (step.flood) {
          const area = new Set([step.flood[1] * width + step.flood[0]]);
          const old = board[[...area][0]];
          for (const at of area) for (const d of [1, -1, width, -width]) if (board[at + d] === old) area.add(at + d);
          for (const at of area) board[at] = color;
        }
      }
    }
    if (!steps.some((step) => step.flood)) {
      // Everything with the thick brush first: nobody changes it back and forth.
      let size = 1;
      const strokesBySize = steps.flatMap((step) => { size = step.size || size; return step.stroke ? [{ size, stroke: step.stroke }] : []; });
      steps.length = 0;
      for (const at of [...new Set(strokesBySize.map((step) => step.size))].sort((x, y) => y - x)) {
        steps.push({ size: at }, ...strokesBySize.filter((step) => step.size === at).map(({ stroke }) => ({ stroke })));
      }
    }
    const back = ([x, y]) => [x - PAD, y - PAD];
    return { color, steps: steps.map(({ size, stroke, flood }) => (size ? { size } : stroke ? { stroke: stroke.map(back) } : { flood: back(flood) })) };
  });
}
