/**
 * Cut-out rigging math: pose sampling, hierarchical transforms, two-bone reach,
 * procedural follow-through and pixel-art-friendly rotation.
 *
 * Everything here is pure. A rigged layer stores its artwork once, in the *bind* space
 * (canvas coordinates of the unposed drawing), and every frame is baked from that source.
 * Rotating a limb twenty times therefore costs no quality: pixels are never resampled
 * from an already rotated frame.
 */
import type { PixelMap } from './cel.helper';

export type PoseEasing = 'linear' | 'step' | 'easeIn' | 'easeOut' | 'easeInOut';

export interface Point {
  x: number;
  y: number;
}

/** Local transform of a part around its joint, relative to its parent. */
export interface Pose {
  /** Degrees, clockwise on screen. Not wrapped, so 0 -> 360 is a full spin. */
  rotation: number;
  x: number;
  y: number;
  scale_x: number;
  scale_y: number;
  /** Index into the part's drawings. Held until the next key, never interpolated. */
  drawing: number;
}

export interface PoseKey extends Pose {
  frame: number;
  /** Curve used from this key to the next one. */
  easing: PoseEasing;
}

export interface LayerRig {
  joint: Point;
  drawings: PixelMap[];
  /** Side a two-bone chain ending in this part bends towards. Left out, the one it is drawn with. */
  bend?: 1 | -1;
  /** 0 is rigid; 1 trails loosely behind the motion of the joint. */
  sway?: number;
  /** Follows its parent, turns and flips included, without being narrowed or squashed by it. */
  keepSize?: boolean;
  /** Goes where its parent takes it without turning with it: a foot that stays flat. */
  keepAngle?: boolean;
}

/** The parts of a layer the solver needs. */
export interface RigLayer {
  id: string;
  parent_id: string | null;
  relative_to_parent?: boolean;
  rig?: LayerRig;
  poses?: PoseKey[];
}

/** `[a, b, c, d, e, f]`: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export type Matrix = [number, number, number, number, number, number];

export const REST_POSE: Readonly<Pose> = { rotation: 0, x: 0, y: 0, scale_x: 1, scale_y: 1, drawing: 0 };
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** A scale of exactly zero cannot be inverted, so nothing gets flatter than this. */
const MIN_SCALE = 0.05;
/** Narrowest a flip gets on its way through, relative to its ends. */
const TURN_WIDTH = 0.45;
const MAX_SWAY_DEGREES = 80;
const DEG = Math.PI / 180;

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function invert(m: Matrix): Matrix | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-9) return null;
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

export function applyMatrix(m: Matrix, p: Point): Point {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

const orientation = (m: Matrix): 1 | -1 => (m[0] * m[3] - m[1] * m[2] < 0 ? -1 : 1);

/** Wraps an angle into (-180, 180]. */
export function wrapDegrees(angle: number): number {
  const wrapped = ((angle % 360) + 360) % 360;
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

export function ease(easing: PoseEasing, t: number): number {
  switch (easing) {
    case 'step': return t >= 1 ? 1 : 0;
    case 'easeIn': return t * t;
    case 'easeOut': return t * (2 - t);
    case 'easeInOut': return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
    default: return t;
  }
}

const poseOf = (key: PoseKey): Pose => ({
  rotation: key.rotation, x: key.x, y: key.y, scale_x: key.scale_x, scale_y: key.scale_y, drawing: key.drawing,
});

/**
 * Resolves the pose at a frame. Outside the keyed range the nearest key is held, unless
 * the clip loops, in which case the last key blends back into the first one.
 */
export function samplePose(keys: PoseKey[] | undefined, frame: number, total: number, loop = false): Pose {
  if (!keys?.length) return { ...REST_POSE };
  const first = keys[0];
  const last = keys[keys.length - 1];

  let from: PoseKey;
  let to: PoseKey;
  let span: number;
  let elapsed: number;
  if (frame < first.frame || frame >= last.frame) {
    if (!loop || keys.length < 2 || frame === last.frame) return poseOf(frame < first.frame ? first : last);
    from = last;
    to = first;
    span = total - last.frame + first.frame;
    elapsed = frame < first.frame ? frame + total - last.frame : frame - last.frame;
  } else {
    const next = keys.findIndex((key) => key.frame > frame);
    from = keys[next - 1];
    to = keys[next];
    span = to.frame - from.frame;
    elapsed = frame - from.frame;
  }

  const t = span > 0 ? ease(from.easing, elapsed / span) : 0;
  // Closing a loop after a full spin must not unwind it: take the short way home.
  const turn = from === last && to === first
    ? wrapDegrees(to.rotation - from.rotation)
    : to.rotation - from.rotation;
  const mix = (a: number, b: number) => a + (b - a) * t;
  // A flip passes through edge-on, where a flat sprite is an unreadable sliver. Skipping
  // that part of the way reads as a body turning.
  const mixScale = (a: number, b: number) => {
    const scale = mix(a, b);
    if (a * b >= 0) return scale;
    const narrowest = Math.min(Math.abs(a), Math.abs(b)) * TURN_WIDTH;
    return Math.abs(scale) >= narrowest ? scale : (t < 0.5 ? Math.sign(a) : Math.sign(b)) * narrowest;
  };
  return {
    rotation: from.rotation + turn * t,
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    scale_x: mixScale(from.scale_x, to.scale_x),
    scale_y: mixScale(from.scale_y, to.scale_y),
    drawing: from.drawing,
  };
}

const visibleScale = (scale: number): number =>
  Math.abs(scale) >= MIN_SCALE ? scale : scale < 0 ? -MIN_SCALE : MIN_SCALE;

/** Centre of the joint pixel, which is what a part turns around. */
export const jointCentre = (rig: LayerRig): Point => ({ x: rig.joint.x + 0.5, y: rig.joint.y + 0.5 });

export function localMatrix(rig: LayerRig, pose: Pose, extraDegrees = 0): Matrix {
  const angle = (pose.rotation + extraDegrees) * DEG;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const sx = visibleScale(pose.scale_x);
  const sy = visibleScale(pose.scale_y);
  const pivot = jointCentre(rig);
  const linear: Matrix = [cos * sx, sin * sx, -sin * sy, cos * sy, 0, 0];
  const moved = applyMatrix(linear, pivot);
  linear[4] = pivot.x + pose.x - moved.x;
  linear[5] = pivot.y + pose.y - moved.y;
  return linear;
}

/** Extra rotation per layer and frame produced by follow-through. */
export type SwayTable = Map<string, number[]>;

export interface RigContext {
  layers: RigLayer[];
  total: number;
  loop: boolean;
  sway?: SwayTable;
}

const findLayer = (context: RigContext, id: string | null): RigLayer | undefined =>
  id === null ? undefined : context.layers.find((layer) => layer.id === id);

/** The rigged layer that carries this one, if any. */
export function rigParent(context: RigContext, layer: RigLayer): RigLayer | undefined {
  if (layer.relative_to_parent === false) return undefined;
  const parent = findLayer(context, layer.parent_id);
  return parent?.rig ? parent : undefined;
}

/** Between two frames, which only trails ask for, the turn is somewhere in between too. */
function swayAt(context: RigContext, id: string, frame: number): number {
  const angles = context.sway?.get(id);
  if (!angles) return 0;
  const before = Math.floor(frame);
  if (before === frame) return angles[frame] ?? 0;
  const after = context.loop ? (before + 1) % context.total : Math.min(before + 1, context.total - 1);
  return (angles[before] ?? 0) + ((angles[after] ?? 0) - (angles[before] ?? 0)) * (frame - before);
}

/** The same turn and flip at natural size, with `anchor` still taken to the same place. */
function withoutScale(m: Matrix, anchor: Point): Matrix {
  // Upright axis: what stands on a narrowed body leans exactly as the body does.
  const length = Math.hypot(m[2], m[3]) || 1;
  const [c, d] = [m[2] / length, m[3] / length];
  const side = orientation(m);
  const [a, b] = [d * side, -c * side];
  const to = applyMatrix(m, anchor);
  return [a, b, c, d, to.x - a * anchor.x - c * anchor.y, to.y - b * anchor.x - d * anchor.y];
}

/** The same place for `at` and the same size and side, without the turn. */
function withoutTurn(matrix: Matrix, at: Point): Matrix {
  const width = Math.hypot(matrix[0], matrix[1]);
  const height = Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]) / (width || 1);
  const across = width * orientation(matrix);
  const place = applyMatrix(matrix, at);
  return [across, 0, 0, height, place.x - across * at.x, place.y - height * at.y];
}

export function worldMatrix(context: RigContext, layer: RigLayer, frame: number, depth = 0): Matrix {
  if (!layer.rig) return IDENTITY;
  const pose = samplePose(layer.poses, frame, context.total, context.loop);
  const local = localMatrix(layer.rig, pose, swayAt(context, layer.id, frame));
  const parent = depth < 64 ? rigParent(context, layer) : undefined;
  if (!parent) return local;
  const carried = worldMatrix(context, parent, frame, depth + 1);
  const joint = jointCentre(layer.rig);
  const held = { x: joint.x + pose.x, y: joint.y + pose.y };
  const sized = layer.rig.keepSize ? withoutScale(carried, held) : carried;
  return multiply(layer.rig.keepAngle ? withoutTurn(sized, held) : sized, local);
}

const parentMatrix = (context: RigContext, layer: RigLayer, frame: number): Matrix => {
  const parent = rigParent(context, layer);
  return parent ? worldMatrix(context, parent, frame) : IDENTITY;
};

/** Layer id plus every linked rigged descendant. */
export function rigSubtree(layers: RigLayer[], layerId: string): Set<string> {
  const ids = new Set([layerId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const layer of layers) {
      if (!ids.has(layer.id) && layer.parent_id && ids.has(layer.parent_id) && layer.relative_to_parent !== false) {
        ids.add(layer.id);
        grew = true;
      }
    }
  }
  return ids;
}

function centroid(pixels: PixelMap | undefined): Point | null {
  let x = 0;
  let y = 0;
  let count = 0;
  for (const key in pixels) {
    const comma = key.indexOf(',');
    x += Number(key.slice(0, comma)) + 0.5;
    y += Number(key.slice(comma + 1)) + 0.5;
    count++;
  }
  return count ? { x: x / count, y: y / count } : null;
}

/**
 * Follow-through for hair, capes and scarves. Each swaying part is a damped spring that
 * chases where its rigid pose would put its tip, so it lags, overshoots and settles.
 * Parents are solved first, which makes chained parts whip. The result only depends on
 * the keys: the same clip always bakes the same frames.
 */
export function computeSway(context: RigContext): SwayTable {
  const table: SwayTable = new Map();
  const solved: RigContext = { ...context, sway: table };
  const depthOf = (layer: RigLayer): number => {
    let depth = 0;
    for (let at = rigParent(context, layer); at && depth < 64; at = rigParent(context, at)) depth++;
    return depth;
  };
  const swaying = context.layers
    .filter((layer) => (layer.rig?.sway ?? 0) > 0)
    .sort((a, b) => depthOf(a) - depthOf(b));

  for (const layer of swaying) {
    const rig = layer.rig!;
    const strength = Math.min(1, rig.sway!);
    const joint = jointCentre(rig);
    const restTip = centroid(rig.drawings[0]);
    if (!restTip || Math.hypot(restTip.x - joint.x, restTip.y - joint.y) < 1) continue;

    const anchors: Point[] = [];
    const targets: Point[] = [];
    const sides: number[] = [];
    for (let frame = 0; frame < context.total; frame++) {
      const world = worldMatrix(solved, layer, frame);
      anchors.push(applyMatrix(world, joint));
      targets.push(applyMatrix(world, restTip));
      sides.push(orientation(parentMatrix(solved, layer, frame)));
    }

    const stiffness = 1 - 0.8 * strength;
    const momentum = 0.65 * strength;
    let tip = { ...targets[0] };
    let previous = { ...tip };
    const angles: number[] = new Array(context.total).fill(0);
    // A loop is simulated until its end flows into its start.
    const laps = context.loop ? 4 : 1;
    for (let lap = 0; lap < laps; lap++) {
      for (let frame = 0; frame < context.total; frame++) {
        const target = targets[frame];
        const next = {
          x: tip.x + (tip.x - previous.x) * momentum + (target.x - tip.x) * stiffness,
          y: tip.y + (tip.y - previous.y) * momentum + (target.y - tip.y) * stiffness,
        };
        previous = tip;
        tip = next;
        const anchor = anchors[frame];
        const lag = wrapDegrees(
          (Math.atan2(tip.y - anchor.y, tip.x - anchor.x) - Math.atan2(target.y - anchor.y, target.x - anchor.x)) / DEG
        );
        angles[frame] = sides[frame] * Math.max(-MAX_SWAY_DEGREES, Math.min(MAX_SWAY_DEGREES, lag));
      }
    }
    table.set(layer.id, angles);
  }
  return table;
}

/** Change of local rotation that turns `layer` so that `from` points at `to`. */
export function aimDelta(context: RigContext, layer: RigLayer, frame: number, from: Point, to: Point): number {
  const pivot = applyMatrix(worldMatrix(context, layer, frame), jointCentre(layer.rig!));
  if (Math.hypot(to.x - pivot.x, to.y - pivot.y) < 0.75) return 0;
  const delta = Math.atan2(to.y - pivot.y, to.x - pivot.x) - Math.atan2(from.y - pivot.y, from.x - pivot.x);
  return wrapDegrees(delta / DEG) * orientation(parentMatrix(context, layer, frame));
}

/**
 * Two-bone inverse kinematics: rotates `layer` and its parent so that the grabbed bind
 * point lands on `target`. Out-of-reach targets stretch the chain straight towards them.
 */
export function solveReach(
  context: RigContext, layer: RigLayer, frame: number, grabbed: Point, target: Point
): { upper: number; lower: number } | null {
  const upper = rigParent(context, layer);
  if (!layer.rig || !upper?.rig) return null;

  const lowerWorld = worldMatrix(context, layer, frame);
  const upperWorld = worldMatrix(context, upper, frame);
  const root = applyMatrix(upperWorld, jointCentre(upper.rig));
  const middle = applyMatrix(lowerWorld, jointCentre(layer.rig));
  const end = applyMatrix(lowerWorld, grabbed);
  const l1 = Math.hypot(middle.x - root.x, middle.y - root.y);
  const l2 = Math.hypot(end.x - middle.x, end.y - middle.y);
  if (l1 < 0.5 || l2 < 0.5) return null;

  const reach = Math.hypot(target.x - root.x, target.y - root.y);
  const distance = Math.max(Math.abs(l1 - l2) + 1e-4, Math.min(l1 + l2 - 1e-4, reach));
  const heading = reach > 1e-3
    ? Math.atan2(target.y - root.y, target.x - root.x)
    : Math.atan2(end.y - root.y, end.x - root.x);

  const outerSide = orientation(parentMatrix(context, upper, frame));
  const innerSide = orientation(upperWorld);
  const bend = limbBend(context, layer) * innerSide;
  const cosine = (l1 * l1 + distance * distance - l2 * l2) / (2 * l1 * distance);
  const upperAngle = heading - bend * Math.acos(Math.max(-1, Math.min(1, cosine)));
  const knee = { x: root.x + Math.cos(upperAngle) * l1, y: root.y + Math.sin(upperAngle) * l1 };
  const tip = { x: root.x + Math.cos(heading) * distance, y: root.y + Math.sin(heading) * distance };
  const lowerAngle = Math.atan2(tip.y - knee.y, tip.x - knee.x);

  const upperTurn = wrapDegrees((upperAngle - Math.atan2(middle.y - root.y, middle.x - root.x)) / DEG);
  const lowerTurn = wrapDegrees((lowerAngle - Math.atan2(end.y - middle.y, end.x - middle.x)) / DEG);
  // The parent's turn already carries the lower bone, in the direction the parent faces.
  return {
    upper: upperTurn * outerSide,
    lower: wrapDegrees(lowerTurn - upperTurn) * innerSide,
  };
}

/**
 * The side a limb bends towards: the chosen one or, failing that, the one its drawing already
 * bends to, which tells the front leg of an animal from the back one. A straight one gets 1.
 */
export function limbBend(context: RigContext, layer: RigLayer): 1 | -1 {
  if (layer.rig?.bend) return layer.rig.bend;
  const upper = rigParent(context, layer);
  // The middle of the drawing and not its tip: toes point forward whatever the knee does.
  const end = centroid(layer.rig?.drawings[0]);
  if (!layer.rig || !upper?.rig || !end) return 1;
  const root = jointCentre(upper.rig);
  const middle = jointCentre(layer.rig);
  const side = (end.y - root.y) * (middle.x - root.x) - (end.x - root.x) * (middle.y - root.y);
  // Off the straight line by more than a tenth of the length.
  return side < -0.1 * ((end.x - root.x) ** 2 + (end.y - root.y) ** 2) ? -1 : 1;
}

/**
 * The two bones that move when a part is taken somewhere: the part and the one it hangs from,
 * or the two above it if it keeps its angle, as a foot does. Null unless they hang from a third
 * one: a part that hangs from the body just turns.
 */
export function reachChain(context: RigContext, layer: RigLayer): { lower: RigLayer; upper: RigLayer } | null {
  const lower = layer.rig?.keepAngle ? rigParent(context, layer) : layer;
  const upper = lower && rigParent(context, lower);
  return lower && upper && rigParent(context, upper) ? { lower, upper } : null;
}

/** The same request made to the lower bone of the chain, which holds the part by its joint. */
export function reachByChain(
  context: RigContext, layer: RigLayer, frame: number, grabbed: Point, target: Point
): { lower: RigLayer; grabbed: Point; target: Point } | null {
  const chain = reachChain(context, layer);
  if (!chain || chain.lower === layer) return chain && { lower: layer, grabbed, target };
  const pose = samplePose(layer.poses, frame, context.total, context.loop);
  const joint = jointCentre(layer.rig!);
  const world = worldMatrix(context, layer, frame);
  const [from, to] = [applyMatrix(world, joint), applyMatrix(world, grabbed)];
  return {
    lower: chain.lower,
    grabbed: { x: joint.x + pose.x, y: joint.y + pose.y },
    target: { x: target.x - to.x + from.x, y: target.y - to.y + from.y },
  };
}

/** The side a two-bone chain holding `grabbed` bends towards as posed, which may not be the one of its rig. */
export function currentBend(context: RigContext, layer: RigLayer, frame: number, grabbed: Point): 1 | -1 {
  const rest = limbBend(context, layer);
  const upper = rigParent(context, layer);
  if (!layer.rig || !upper?.rig) return rest;
  const upperWorld = worldMatrix(context, upper, frame);
  const lowerWorld = worldMatrix(context, layer, frame);
  const root = applyMatrix(upperWorld, jointCentre(upper.rig));
  const middle = applyMatrix(lowerWorld, jointCentre(layer.rig));
  const end = applyMatrix(lowerWorld, grabbed);
  const side = ((end.x - root.x) * (middle.y - root.y) - (end.y - root.y) * (middle.x - root.x)) * -orientation(upperWorld);
  return Math.abs(side) < 1 ? rest : side > 0 ? 1 : -1;
}

/** The painted point of a drawing farthest from the joint, in bind space: a toe, a fingertip. */
export function limbTip(rig: LayerRig, drawing: number): Point {
  const joint = jointCentre(rig);
  let tip = joint;
  let longest = 0;
  for (const key in rig.drawings[drawing] ?? rig.drawings[0]) {
    const [x, y] = key.split(',').map(Number);
    const length = Math.hypot(x + 0.5 - joint.x, y + 0.5 - joint.y);
    if (length > longest) [longest, tip] = [length, { x: x + 0.5, y: y + 0.5 }];
  }
  return tip;
}

/** Drawing upscaled 8x with Scale2x, so rotated edges stay clean (the RotSprite idea). */
interface UpscaledDrawing {
  left: number;
  top: number;
  width: number;
  height: number;
  cells: Uint16Array;
  palette: string[];
}

const UPSCALE = 8;
const upscaled = new WeakMap<PixelMap, UpscaledDrawing | null>();

function scale2x(source: Uint16Array, width: number, height: number): Uint16Array {
  const out = new Uint16Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const centre = source[at];
      const up = y > 0 ? source[at - width] : 0;
      const down = y < height - 1 ? source[at + width] : 0;
      const left = x > 0 ? source[at - 1] : 0;
      const right = x < width - 1 ? source[at + 1] : 0;
      const to = y * 2 * width * 2 + x * 2;
      const corners = up !== down && left !== right;
      out[to] = corners && left === up ? up : centre;
      out[to + 1] = corners && up === right ? right : centre;
      out[to + width * 2] = corners && left === down ? left : centre;
      out[to + width * 2 + 1] = corners && down === right ? right : centre;
    }
  }
  return out;
}

function upscale(drawing: PixelMap): UpscaledDrawing | null {
  const cached = upscaled.get(drawing);
  if (cached !== undefined) return cached;

  const points: Array<[number, number, string]> = [];
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const key in drawing) {
    const comma = key.indexOf(',');
    const x = Number(key.slice(0, comma));
    const y = Number(key.slice(comma + 1));
    points.push([x, y, drawing[key]]);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  if (!points.length) {
    upscaled.set(drawing, null);
    return null;
  }

  let width = right - left + 1;
  let height = bottom - top + 1;
  let cells = new Uint16Array(width * height);
  const palette = [''];
  const indices = new Map<string, number>();
  for (const [x, y, color] of points) {
    let index = indices.get(color);
    if (index === undefined) {
      index = palette.length;
      palette.push(color);
      indices.set(color, index);
    }
    cells[(y - top) * width + x - left] = index;
  }
  for (let factor = 1; factor < UPSCALE; factor *= 2) {
    cells = scale2x(cells, width, height) as Uint16Array<ArrayBuffer>;
    width *= 2;
    height *= 2;
  }
  const result = { left, top, width, height, cells, palette };
  upscaled.set(drawing, result);
  return result;
}

/** Draws a part through its world matrix. Whole-pixel moves are copied losslessly. */
export function bakeDrawing(drawing: PixelMap | undefined, matrix: Matrix, width: number, height: number): PixelMap {
  const out: PixelMap = {};
  if (!drawing) return out;

  const upright = Math.abs(matrix[0] - 1) + Math.abs(matrix[1]) + Math.abs(matrix[2]) + Math.abs(matrix[3] - 1) < 1e-6;
  if (upright) {
    // Snapping keeps slow drifts from dissolving the artwork between two pixels.
    const dx = Math.round(matrix[4]);
    const dy = Math.round(matrix[5]);
    for (const key in drawing) {
      const comma = key.indexOf(',');
      const x = Number(key.slice(0, comma)) + dx;
      const y = Number(key.slice(comma + 1)) + dy;
      if (x >= 0 && y >= 0 && x < width && y < height) out[`${x},${y}`] = drawing[key];
    }
    return out;
  }

  const source = upscale(drawing);
  const inverse = invert(matrix);
  if (!source || !inverse) return out;

  const right = source.left + source.width / UPSCALE;
  const bottom = source.top + source.height / UPSCALE;
  const corners = [
    { x: source.left, y: source.top }, { x: right, y: source.top },
    { x: source.left, y: bottom }, { x: right, y: bottom },
  ].map((corner) => applyMatrix(matrix, corner));
  const minX = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.x))));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(...corners.map((c) => c.x))));
  const minY = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.y))));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(...corners.map((c) => c.y))));

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const bind = applyMatrix(inverse, { x: x + 0.5, y: y + 0.5 });
      const u = Math.floor((bind.x - source.left) * UPSCALE);
      const v = Math.floor((bind.y - source.top) * UPSCALE);
      if (u < 0 || v < 0 || u >= source.width || v >= source.height) continue;
      const index = source.cells[v * source.width + u];
      if (index) out[`${x},${y}`] = source.palette[index];
    }
  }
  return out;
}

/**
 * Carries an edit made on a posed frame back to the bind drawing, so painting on any
 * frame retouches the part everywhere it is used. Returns null when nothing changed.
 */
export function unbakeEdit(
  drawing: PixelMap, matrix: Matrix, before: PixelMap, after: PixelMap, width: number, height: number
): PixelMap | null {
  const changed = new Set<string>();
  for (const key in after) if (after[key] !== before[key]) changed.add(key);
  for (const key in before) if (after[key] === undefined) changed.add(key);
  const inverse = invert(matrix);
  if (!changed.size || !inverse) return null;

  const next = { ...drawing };
  const write = (x: number, y: number, color: string | undefined) => {
    // Where the part was drawn may be off the canvas even if this frame shows it. One canvas
    // more on each side covers any move and keeps stray points from growing the drawing.
    if (x < -width || y < -height || x >= width * 2 || y >= height * 2) return;
    if (color === undefined) delete next[`${x},${y}`];
    else next[`${x},${y}`] = color;
  };
  for (const key of changed) {
    const [x, y] = key.split(',').map(Number);
    const bind = applyMatrix(inverse, { x: x + 0.5, y: y + 0.5 });
    const bx = Math.floor(bind.x);
    const by = Math.floor(bind.y);
    write(bx, by, after[key]);
    // Neighbours whose centre also lands on this pixel would otherwise leave pinholes.
    for (let ny = by - 1; ny <= by + 1; ny++) {
      for (let nx = bx - 1; nx <= bx + 1; nx++) {
        const landed = applyMatrix(matrix, { x: nx + 0.5, y: ny + 0.5 });
        if (Math.floor(landed.x) === x && Math.floor(landed.y) === y) write(nx, ny, after[key]);
      }
    }
  }

  // Smoothing rounds the corners of thin diagonals, which could leave gaps in the stroke
  // as painted. Thicken it just where the baked result misses a pixel.
  for (let pass = 0; pass < 2; pass++) {
    const baked = bakeDrawing(next, matrix, width, height);
    const missing = [...changed].filter((key) => after[key] !== undefined && baked[key] !== after[key]);
    if (!missing.length) break;
    upscaled.delete(next);
    for (const key of missing) {
      const [x, y] = key.split(',').map(Number);
      const bind = applyMatrix(inverse, { x: x + 0.5, y: y + 0.5 });
      const bx = Math.floor(bind.x);
      const by = Math.floor(bind.y);
      write(bx, by, after[key]);
      write(bx + (bind.x - bx < 0.5 ? -1 : 1), by, after[key]);
      if (pass) write(bx, by + (bind.y - by < 0.5 ? -1 : 1), after[key]);
    }
  }
  upscaled.delete(next);
  return next;
}

/**
 * The first that a name has is the one that changes. Front and back go last: on four legs they
 * tell one pair from the other, and `leg_front_near` is the opposite of `leg_front_far`.
 */
const SIDES: Array<[string, string]> = [
  ['near', 'far'], ['left', 'right'], ['l', 'r'],
  ['izquierdo', 'derecho'], ['izquierda', 'derecha'], ['izq', 'der'],
  ['front', 'back'], ['delante', 'detras'], ['delantero', 'trasero'], ['delantera', 'trasera'],
];

/** `arm_front` -> `arm_back`. Null when the name carries no side. */
export function oppositeName(name: string): string | null {
  return otherSideName(name)?.toLowerCase() ?? null;
}

/** The same, keeping the capitals: `Pierna Izq` -> `Pierna Der`. */
export function otherSideName(name: string): string | null {
  const words = name.split(/([\s_.-]+)/);
  for (const [a, b] of SIDES) {
    const at = words.findIndex((word) => [a, b].includes(word.toLowerCase()));
    if (at === -1) continue;
    const word = words[at];
    const other = word.toLowerCase() === a ? b : a;
    if (word !== word.toLowerCase()) {
      words[at] = word.length > 1 && word === word.toUpperCase() ? other.toUpperCase() : other[0].toUpperCase() + other.slice(1);
    } else words[at] = other;
    return words.join('');
  }
  return null;
}
