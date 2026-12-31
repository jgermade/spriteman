import { $reactive, $toRaw, ReactiveDeepData } from 'jq79';
import { decodeCel, decodeDrawing, encodeCel, encodeDrawing, EncodedCel } from '../helpers/cel.helper';
import { unchangedCels } from '../helpers/unchanged.helper';
import { parseHexColor } from '../helpers/canvas.helper';
import { lockAxis } from '../helpers/modifier.helper';
import { fillGaps, lassoFilter } from '../helpers/split.helper';
import { MAX_FRAMES, type ImportPlan } from '../helpers/image.helper';
import { createMorph } from '../helpers/morph.helper';
import {
  aimDelta,
  applyMatrix,
  bakeDrawing,
  computeSway,
  ease,
  invert,
  LayerRig,
  oppositeName,
  otherSideName,
  Point,
  Pose,
  PoseEasing,
  PoseKey,
  REST_POSE,
  RigContext,
  rigParent,
  rigSubtree,
  samplePose,
  currentBend,
  jointCentre,
  limbBend,
  limbTip,
  reachByChain,
  reachChain,
  solveReach,
  SwayTable,
  unbakeEdit,
  worldMatrix,
} from '../helpers/rig.helper';
import { composeArc, composeTrail, SweepSample } from '../helpers/trail.helper';
import { feetPoint, movePixels, pixelBounds, resizeShift, shiftPixels } from '../helpers/bounds.helper';
import { darkenColor, parseColors, PIXEL_ART_PALETTE } from '../helpers/palette.helper';
/**
 * Project document state management service.
 */

export interface ProjectMeta {
  name: string;
  fps: number;
  total_frames: number;
  canvas_width: number;
  canvas_height: number;
  /**
   * The point a game places the character by, in canvas coordinates (pixel edges). Shared
   * by every clip. Bottom centre when absent.
   */
  anchor?: { x: number; y: number };
}

const blendPixelColor = (background: string | undefined, foreground: string, opacity: number): string => {
  // Opaque pixel art is the common case and needs no arithmetic at all.
  if (opacity >= 1 && foreground.length === 7) return foreground;
  const source = parseHexColor(foreground);
  if (!source || opacity >= 1 && source[3] === 255) return foreground;

  const destination = background ? parseHexColor(background) : null;
  const sourceAlpha = (source[3] / 255) * opacity;
  const destinationAlpha = destination ? destination[3] / 255 : 0;
  const outputAlpha = sourceAlpha + destinationAlpha * (1 - sourceAlpha);
  if (outputAlpha <= 0) return '#00000000';

  const channel = (index: number) => Math.round(
    (source[index] * sourceAlpha + (destination?.[index] ?? 0) * destinationAlpha * (1 - sourceAlpha)) / outputAlpha
  );
  const hex = (value: number) => value.toString(16).padStart(2, '0');
  return `#${hex(channel(0))}${hex(channel(1))}${hex(channel(2))}${hex(Math.round(outputAlpha * 255))}`;
};

export interface LayerFrameGroup {
  id: string;
  layer_id: string;
  start_frame: number;
  end_frame: number;
  name?: string;
  pivot?: { x: number; y: number };
  reference_points?: Array<{
    id: string;
    start: { x: number; y: number };
    end: { x: number; y: number };
  }>;
}

export interface AnimationClipData {
  id: string;
  name: string;
  fps: number;
  total_frames: number;
  /**
   * The clip's artwork, and the only place it lives: layer id -> frame index -> pixels.
   * The active clip's cels are mirrored into `layers[].frame_pixels` while it is being
   * edited, and written back here whenever the clip is left or the document serialized.
   */
  cels: Record<string, Record<number, Record<string, string>>>;
  layer_groups?: Record<string, LayerFrameGroup[]>;
  /** Pose keys of the rigged layers, by layer id. Mirrored into `layers[].poses`. */
  poses?: Record<string, PoseKey[]>;
  /** Whether the last pose key blends back into the first one. */
  loop?: boolean;
}

export interface LayerData {
  id: string;
  name: string;
  parent_id: string | null;
  z_index: number;
  visible: boolean;
  sheet_id?: string;
  default_frame?: string;
  color?: string;
  default_transform?: {
    x: number;
    y: number;
    rotation: number;
    scale_x: number;
    scale_y: number;
    opacity: number;
    pivot?: { x: number; y: number };
  };
  pivot?: { x: number; y: number };
  relative_to_parent?: boolean;
  groups?: LayerFrameGroup[];
  frame_pixels?: Record<number, Record<string, string>>;
  /** Present on cut-out parts: their cels are baked from `rig.drawings` and `poses`. */
  rig?: LayerRig;
  /** Pose keys of the active clip, sorted by frame. */
  poses?: PoseKey[];
  tracks?: {
    position?: Array<{ frame: number; value: [number, number]; easing?: string }>;
    rotation?: Array<{ frame: number; value: number; easing?: string }>;
    scale?: Array<{ frame: number; value: [number, number]; easing?: string }>;
    opacity?: Array<{ frame: number; value: number; easing?: string }>;
    sprite_frame?: Array<{ frame: number; value: string; easing?: string }>;
  };
}

export interface ProjectState {
  meta: ProjectMeta;
  sheets?: any[];
  layers: LayerData[];
  selectedLayerId: string | null;
  frame_pixels: Record<number, Record<string, string>>;
  animations: AnimationClipData[];
  activeAnimationId: string;
  /** The project's own colours, shown after the standard palette. */
  colors: string[];
  rawJson: string;
}

export interface DuplicateOptions {
  name: string;
  dx: number;
  dy: number;
  /** From 0, the same colours, to 1, black. */
  darken: number;
  /** Behind the layer and what it hangs from, or in front of them. */
  behind: boolean;
  /** Copies what hangs from it too. */
  children: boolean;
}

type ProjectListener = (state: ProjectState) => void;

/**
 * A single undoable step. Pixel edits — by far the most frequent — store only the
 * affected layer frame maps; everything structural falls back to a document snapshot.
 */
type PixelChange = { layerId: string; frame: number; before: PixelMap; after: PixelMap };
type HistoryEntry =
  | { kind: 'snapshot'; json: string }
  | { kind: 'pixels'; changes: PixelChange[] };

export type PixelMap = Record<string, string>;

/**
 * Encodings already computed, keyed by the cel they came from. Cels are replaced rather
 * than mutated, so an unchanged cel keeps its identity and a save re-encodes only what
 * the user actually touched.
 */
const encodedCels = new WeakMap<PixelMap, { width: number; height: number; encoded: EncodedCel | null }>();

export type PoseTool = 'rotate' | 'move' | 'reach';

export interface RigView {
  rigged: boolean;
  parentId: string | null;
  pose: Pose;
  hasKey: boolean;
  easing: PoseEasing;
  drawings: number;
  /** There are frames to fill between the drawing shown and the next one. */
  canInbetween: boolean;
  /** The same, anywhere in the clip. */
  canInbetweenAll: boolean;
  /** There is something here to leave a trail, and a later frame to show it on. */
  canTrail: boolean;
  sway: number;
  keepSize: boolean;
  keepAngle: boolean;
  bend: 1 | -1;
  /** Name of the part on the other side, when there is one. */
  opposite: string | null;
  symmetric: boolean;
  loop: boolean;
  joints: Array<{ id: string; parentId: string | null; x: number; y: number }>;
  activeKeys: number[];
  anyKeys: number[];
}

/** A pose gesture in progress: everything is recomputed from its starting state. */
interface PoseEdit {
  layerId: string;
  frame: number;
  tool: PoseTool;
  start: Point;
  last: Point;
  /** Grabbed point in the bind space of the part. */
  grabbed: Point;
  initial: Map<string, PoseKey[]>;
  subtree: Set<string>;
  turned: number;
  touched: boolean;
}

/** Without listing every pixel, as this runs over the whole clip after each stroke. */
const isEmpty = (map: object | null | undefined): boolean => {
  for (const _ in $toRaw(map ?? {})) return false;
  return true;
};

const darkenPixels = (map: PixelMap, amount: number): PixelMap =>
  (amount > 0 ? Object.fromEntries(Object.entries(map).map(([key, color]) => [key, darkenColor(color, amount)])) : map);

const samePixels = (a: PixelMap, b: PixelMap): boolean => {
  let count = 0;
  for (const key in a) {
    if (a[key] !== b[key]) return false;
    count++;
  }
  for (const _ in b) count--;
  return count === 0;
};

/** Shared empty map so an absent frame keeps a stable identity between reads. */
const EMPTY_PIXELS: PixelMap = {};

/** Format written by this build. v1 documents are migrated when they are opened. */
export const DOCUMENT_VERSION = '2.0.0';

class ProjectService {
  public readonly state: ReactiveDeepData<ProjectState>;

  constructor() {
    this.state = $reactive<ProjectState>({
      meta: {
        name: 'pixel_sprite_anim',
        fps: 12,
        total_frames: 4,
        canvas_width: 64,
        canvas_height: 64,
      },
      sheets: [],
      colors: [],
      layers: [],
      selectedLayerId: null,
      frame_pixels: {},
      animations: [
        {
          id: 'anim_idle',
          name: 'idle',
          fps: 12,
          total_frames: 4,
          cels: {},
          layer_groups: {},
        },
      ],
      activeAnimationId: 'anim_idle',
      rawJson: '',
    });


  }
  private listeners: Set<ProjectListener> = new Set();
  private undoStack: HistoryEntry[] = [];
  /** Set while several operations are carried out as one. */
  private muted = false;
  private redoStack: HistoryEntry[] = [];
  private readonly maxHistoryLength = 50;
  /** Serialization is lazy: mutations only mark the cached JSON stale. */
  private jsonDirty: boolean = true;
  private engineJsonCache: string = '';
  private engineJsonDirty: boolean = true;
  /** Per-frame counters so thumbnails can be cached by content instead of by guesswork. */
  private frameRevisions: Record<number, number> = {};
  private framesEpoch: number = 0;
  private pendingPixelEdit: PixelChange[] | null = null;
  /** Document before an edit that touches a rigged part; those undo as snapshots. */
  private riggedEditJson: string | null = null;
  private sway: SwayTable = new Map();
  private poseEdit: PoseEdit | null = null;
  private poseClipboard: Map<string, Pose> | null = null;
  private symmetric = false;
  private lastHistoryStructural: boolean = true;
  private pixelDragBaseline: Record<string, string> | null = null;
  private draggedPixelInitial: { x: number; y: number; color: string } | null = null;
  private opacityEditLayerId: string | null = null;
  private referenceEditKey: string | null = null;
  private referenceEditSnapshotPending: boolean = false;

  public getCompositeFramePixels(frameIndex: number): Record<string, string> {
    const composite: Record<string, string> = {};
    const sortedLayers = [...this.state.layers].sort((a, b) => (a.z_index ?? 0) - (b.z_index ?? 0));
    for (const layer of sortedLayers) {
      if (layer.visible === false) continue;
      const opacity = Math.max(0, Math.min(1, layer.default_transform?.opacity ?? 1));
      if (opacity === 0) continue;
      const lPixels = $toRaw(layer.frame_pixels?.[frameIndex]) as PixelMap | undefined;
      if (lPixels && Object.keys(lPixels).length > 0) {
        for (const [coordinate, color] of Object.entries(lPixels)) {
          composite[coordinate] = blendPixelColor(composite[coordinate], color, opacity);
        }
      }
    }
    return composite;
  }

  public getLayerFramePixels(layerId: string, frameIndex: number): Record<string, string> {
    const layer = this.state.layers.find((l) => l.id === layerId);
    return layer?.frame_pixels?.[frameIndex] || {};
  }

  private layerDragBaselines: Map<string, Record<string, string>> | null = null;
  private layerDragParsedBaselines: Map<string, Array<{ x: number; y: number; color: string }>> | null = null;
  private layerDragCumulativeDelta: { x: number; y: number } = { x: 0, y: 0 };
  private layerDragTargetId: string | null = null;
  private layerDragInitialFrame: number | null = null;
  private layerDragInitialTransform: any = null;
  private layerDragInitialPivots: Map<string, { x: number; y: number }> | null = null;
  private layerDragInitialTracks: any = null;

  public startLayerTranslation(layerId: string, frameIndex?: number): void {
    const targetLayer = this.state.layers.find((l) => l.id === layerId);
    if (!targetLayer) return;
    if (targetLayer.rig) {
      this.beginPoseEdit(layerId, frameIndex ?? 0, 'move', { x: 0, y: 0 });
      return;
    }

    this.pushUndoSnapshot();

    const fIdx = typeof frameIndex === "number" ? frameIndex : 0;
    this.layerDragTargetId = layerId;
    this.layerDragInitialFrame = fIdx;
    this.layerDragCumulativeDelta = { x: 0, y: 0 };
    this.layerDragBaselines = new Map();
    this.layerDragInitialPivots = new Map();

    const getLinkedDescendants = (parentId: string): LayerData[] => {
      const children = this.state.layers.filter(
        // Rigged parts are drawn from their poses, so moving their pixels would not last.
        (l) => l.parent_id === parentId && l.relative_to_parent !== false && !l.rig
      );
      let all = [...children];
      for (const ch of children) {
        all = all.concat(getLinkedDescendants(ch.id));
      }
      return all;
    };

    this.layerDragParsedBaselines = new Map();
    const movingLayers = [targetLayer, ...getLinkedDescendants(targetLayer.id)];
    for (const l of movingLayers) {
      if (!l.frame_pixels) l.frame_pixels = {};
      if (!l.frame_pixels[fIdx] && this.state.frame_pixels[fIdx] && l.id === targetLayer.id) {
        l.frame_pixels[fIdx] = { ...this.state.frame_pixels[fIdx] };
      }
      const baseMap = { ...(l.frame_pixels[fIdx] || {}) };
      this.layerDragBaselines.set(l.id, baseMap);

      const parsed: Array<{ x: number; y: number; color: string }> = [];
      for (const key in baseMap) {
        const comma = key.indexOf(",");
        if (comma === -1) continue;
        parsed.push({
          x: parseInt(key.slice(0, comma), 10),
          y: parseInt(key.slice(comma + 1), 10),
          color: baseMap[key],
        });
      }
      this.layerDragParsedBaselines.set(l.id, parsed);

      if (l.pivot) {
        this.layerDragInitialPivots.set(l.id, { ...l.pivot });
      }
    }

    if (targetLayer.default_transform) {
      this.layerDragInitialTransform = { ...targetLayer.default_transform };
    }
    if (targetLayer.tracks?.position) {
      this.layerDragInitialTracks = JSON.parse(JSON.stringify(targetLayer.tracks.position));
    }
  }

  public clearHistory(): void {
    // Another project: its layers can have the same ids, but they are not the same parts.
    this.poseClipboard = null;
    this.dropGestures();
    this.undoStack = [];
    this.redoStack = [];
  }

  private pushUndoSnapshot(json = this.getRawJson()): void {
    this.undoStack.push({ kind: 'snapshot', json });
    if (this.undoStack.length > this.maxHistoryLength) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  /**
   * Starts recording a pixel-only edit. Only the affected layer frame maps are captured,
   * so a brush stroke never serializes the document.
   */
  private beginPixelEdit(targets: Array<{ layerId: string; frame: number }>): void {
    const changes: PixelChange[] = [];
    for (const target of targets) {
      const layer = this.state.layers.find((l) => l.id === target.layerId);
      if (!layer) continue;
      if (!layer.frame_pixels) layer.frame_pixels = {};
      changes.push({
        layerId: target.layerId,
        frame: target.frame,
        before: { ...(layer.frame_pixels[target.frame] || {}) },
        after: {},
      });
    }
    this.pendingPixelEdit = changes.length > 0 ? changes : null;
    this.riggedEditJson = targets.some(({ layerId }) => this.state.layers.find((l) => l.id === layerId)?.rig)
      ? this.getRawJson()
      : null;
  }

  /** Closes the recording opened by `beginPixelEdit` and pushes it onto the undo stack. */
  private commitPixelEdit(): void {
    const changes = this.pendingPixelEdit;
    this.pendingPixelEdit = null;
    if (!changes) return;

    if (this.commitRiggedEdit(changes)) return;

    let touched = false;
    for (const change of changes) {
      const layer = this.state.layers.find((l) => l.id === change.layerId);
      change.after = { ...(layer?.frame_pixels?.[change.frame] || {}) };
      const beforeKeys = Object.keys(change.before);
      const afterKeys = Object.keys(change.after);
      if (beforeKeys.length !== afterKeys.length) {
        touched = true;
        continue;
      }
      for (const key of afterKeys) {
        if (change.before[key] !== change.after[key]) {
          touched = true;
          break;
        }
      }
    }
    if (!touched) return;

    this.undoStack.push({ kind: 'pixels', changes });
    if (this.undoStack.length > this.maxHistoryLength) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  private applyPixelChanges(changes: PixelChange[], direction: 'before' | 'after'): void {
    const frames = new Set<number>();
    for (const change of changes) {
      const layer = this.state.layers.find((l) => l.id === change.layerId);
      if (!layer) continue;
      if (!layer.frame_pixels) layer.frame_pixels = {};
      layer.frame_pixels[change.frame] = { ...change[direction] };
      frames.add(change.frame);
    }
    for (const frame of frames) {
      this.recomposeFrame(frame);
    }
    this.updateJson();
    this.notify();
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** The drag in progress belongs to a document that is about to be replaced. */
  private dropGestures(): void {
    this.poseEdit = null;
    this.layerDragBaselines = null;
  }

  public undo(): boolean {
    this.dropGestures();
    const entry = this.undoStack.pop();
    if (!entry) return false;

    if (entry.kind === 'pixels') {
      this.redoStack.push(entry);
      this.lastHistoryStructural = false;
      this.applyPixelChanges(entry.changes, 'before');
      return true;
    }

    this.redoStack.push({ kind: 'snapshot', json: this.getRawJson() });
    this.lastHistoryStructural = true;
    this.setProjectJson(entry.json);
    return true;
  }

  /**
   * Whether the last undo/redo changed anything the WASM engine cares about. Pixel-only
   * steps never do, so the caller can skip reloading the engine.
   */
  public didLastHistoryChangeStructure(): boolean {
    return this.lastHistoryStructural;
  }

  public redo(): boolean {
    this.dropGestures();
    const entry = this.redoStack.pop();
    if (!entry) return false;

    if (entry.kind === 'pixels') {
      this.undoStack.push(entry);
      this.lastHistoryStructural = false;
      this.applyPixelChanges(entry.changes, 'after');
      return true;
    }

    this.undoStack.push({ kind: 'snapshot', json: this.getRawJson() });
    this.lastHistoryStructural = true;
    this.setProjectJson(entry.json);
    return true;
  }

  public async loadFromUrl(url: string): Promise<string> {
    const res = await fetch(url);
    const text = await res.text();
    this.clearHistory();
    this.setProjectJson(text);
    return text;
  }

  /**
   * Creates a brand new animation project with a single initial frame (total_frames: 1).
   */
  public createNewProject(name: string, width: number, height: number, fps: number = 12): string {
    this.clearHistory();
    const project = {
      version: DOCUMENT_VERSION,
      meta: {
        name: name.trim() || 'untitled_sprite',
        fps: fps,
        total_frames: 1, // Exactly 1 initial frame as requested
        canvas_width: width,
        canvas_height: height,
      },
      sheets: [],
      selectedLayerId: 'layer_base',
      animations: [
        {
          id: 'anim_default',
          name: 'idle',
          fps,
          total_frames: 1,
          layer_groups: {},
          cels: {},
        },
      ],
      activeAnimationId: 'anim_default',
      layers: [
        {
          id: 'layer_base',
          name: 'Base Layer',
          parent_id: null,
          z_index: 0,
          visible: true,
          default_transform: {
            x: Math.round(width / 2),
            y: Math.round(height / 2),
            rotation: 0,
            scale_x: 1,
            scale_y: 1,
            opacity: 1,
            pivot: { x: 0.5, y: 0.5 },
          },
          tracks: {
            position: [
              {
                frame: 0,
                value: [Math.round(width / 2), Math.round(height / 2)],
                easing: 'linear',
              },
            ],
            rotation: [
              {
                frame: 0,
                value: 0,
                easing: 'linear',
              },
            ],
            scale: [],
            opacity: [],
            sprite_frame: [],
          },
        },
      ],
    };

    const json = JSON.stringify(project);
    this.setProjectJson(json);
    return json;
  }

  /**
   * Loads a document. v2 arrives with per-clip cels; v1 is migrated on the way in, so
   * existing projects and exported files keep opening.
   */
  public setProjectJson(json: string): void {
    try {
      const parsed = JSON.parse(json);
      this.state.rawJson = json;

      if (parsed.meta) {
        this.state.meta = {
          name: parsed.meta.name ?? 'sprite_anim',
          fps: parsed.meta.fps ?? 12,
          total_frames: parsed.meta.total_frames ?? 4,
          canvas_width: parsed.meta.canvas_width ?? 64,
          canvas_height: parsed.meta.canvas_height ?? 64,
        };
        const { anchor } = parsed.meta;
        if (Number.isFinite(anchor?.x) && Number.isFinite(anchor?.y)) {
          this.state.meta.anchor = { x: anchor.x, y: anchor.y };
        }
      }

      // Read the clips before touching the layers: a v1 migration recovers artwork from
      // `parsed.layers[].frame_pixels`, and the layers below are the very same objects.
      const clips = this.isVersion2(parsed) ? this.readClipsV2(parsed) : this.migrateClipsV1(parsed);

      this.state.layers = parsed.layers || [];
      this.state.sheets = parsed.sheets || [];
      // Validated: these end up in style attributes and the file can come from anywhere.
      this.state.colors = Array.isArray(parsed.colors) ? parseColors(parsed.colors.join(' ')) : [];
      for (const layer of this.state.layers) {
        if (layer.visible === undefined) layer.visible = true;
        layer.frame_pixels = {};
        if (layer.rig) layer.rig = this.decodeRig(layer.rig);
      }
      this.state.animations = clips;
      this.state.activeAnimationId =
        clips.find((clip) => clip.id === parsed.activeAnimationId)?.id ?? clips[0].id;

      const activeClip = clips.find((clip) => clip.id === this.state.activeAnimationId)!;
      this.state.meta.total_frames = activeClip.total_frames ?? this.state.meta.total_frames;
      this.state.meta.fps = activeClip.fps ?? this.state.meta.fps;
      this.state.frame_pixels = {};
      this.adoptClipCels(activeClip);
      this.invalidateAllFrames();

      // The document just changed shape, so the cached serializations are stale.
      this.jsonDirty = true;
      this.engineJsonDirty = true;

      const validSelected = this.state.layers.some((l) => l.id === this.state.selectedLayerId);
      if (!validSelected && this.state.layers.length > 0) {
        this.state.selectedLayerId = this.state.layers[0].id;
      }
      this.notify();
    } catch (err) {
      console.error('Failed to parse project JSON:', err);
    }
  }

  private isVersion2(parsed: any): boolean {
    if (typeof parsed?.version === 'string' && parsed.version.startsWith('2.')) return true;
    // Be forgiving about a missing version: cels are unambiguous on their own.
    return Array.isArray(parsed?.animations) && parsed.animations.some((clip: any) => clip && clip.cels);
  }

  private readClipsV2(parsed: any): AnimationClipData[] {
    const width = this.state.meta.canvas_width;
    const height = this.state.meta.canvas_height;

    const clips: AnimationClipData[] = (parsed.animations || []).map((clip: any) => {
      const cels: Record<string, Record<number, PixelMap>> = {};
      for (const [layerId, frames] of Object.entries(clip.cels || {})) {
        const decoded: Record<number, PixelMap> = {};
        for (const [frameKey, encoded] of Object.entries(frames as Record<string, EncodedCel>)) {
          const pixels = decodeCel(encoded, width, height);
          if (Object.keys(pixels).length > 0) decoded[Number(frameKey)] = pixels;
        }
        if (Object.keys(decoded).length > 0) cels[layerId] = decoded;
      }
      return {
        id: clip.id,
        name: clip.name,
        fps: clip.fps ?? this.state.meta.fps,
        total_frames: clip.total_frames ?? this.state.meta.total_frames,
        cels,
        layer_groups: clip.layer_groups || {},
        poses: clip.poses || {},
        loop: clip.loop === true,
      };
    });

    return clips.length > 0 ? clips : [this.createEmptyClip()];
  }

  /**
   * Migrates a v1 document.
   *
   * v1 kept one set of layer pixels shared by every clip, plus a flattened composite per
   * clip. The active clip's artwork can be recovered per layer; for the others only the
   * composite survives, so it is placed on the bottom-most layer, which is where a
   * flattened image belongs.
   */
  private migrateClipsV1(parsed: any): AnimationClipData[] {
    const layerPixels: Record<string, Record<number, PixelMap>> = {};
    for (const layer of parsed.layers || []) {
      if (layer?.frame_pixels && Object.keys(layer.frame_pixels).length > 0) {
        layerPixels[layer.id] = layer.frame_pixels;
      }
    }

    const bottomLayerId = [...(parsed.layers || [])].sort(
      (a: any, b: any) => (a.z_index ?? 0) - (b.z_index ?? 0)
    )[0]?.id;

    const flatten = (composite: Record<number, PixelMap> | undefined): Record<string, Record<number, PixelMap>> => {
      if (!bottomLayerId || !composite) return {};
      const frames: Record<number, PixelMap> = {};
      for (const [frameKey, map] of Object.entries(composite)) {
        if (map && Object.keys(map).length > 0) frames[Number(frameKey)] = map;
      }
      return Object.keys(frames).length > 0 ? { [bottomLayerId]: frames } : {};
    };

    const legacyClips: any[] = Array.isArray(parsed.animations) && parsed.animations.length > 0 ? parsed.animations : [];
    if (legacyClips.length === 0) {
      const name = (this.state.meta.name || 'idle').replace(/^sample_character_anim$/, 'walk');
      const layerGroups: Record<string, LayerFrameGroup[]> = {};
      for (const layer of parsed.layers || []) {
        if (layer?.groups) layerGroups[layer.id] = [...layer.groups];
      }
      return [
        {
          id: 'anim_default',
          name,
          fps: this.state.meta.fps,
          total_frames: this.state.meta.total_frames,
          cels: Object.keys(layerPixels).length > 0 ? layerPixels : flatten(parsed.frame_pixels),
          layer_groups: layerGroups,
        },
      ];
    }

    const activeId = parsed.activeAnimationId || legacyClips[0].id;
    return legacyClips.map((clip: any) => ({
      id: clip.id,
      name: clip.name,
      fps: clip.fps ?? this.state.meta.fps,
      total_frames: clip.total_frames ?? this.state.meta.total_frames,
      cels:
        clip.id === activeId && Object.keys(layerPixels).length > 0
          ? layerPixels
          : flatten(clip.frame_pixels),
      layer_groups: clip.layer_groups || {},
    }));
  }

  private createEmptyClip(): AnimationClipData {
    return {
      id: 'anim_default',
      name: 'idle',
      fps: this.state.meta.fps,
      total_frames: this.state.meta.total_frames,
      cels: {},
      layer_groups: {},
    };
  }

  public selectLayer(layerId: string | null): void {
    if (this.state.layers.length === 0) {
      this.state.selectedLayerId = null;
    } else {
      const found = this.state.layers.find((l) => l.id === layerId);
      this.state.selectedLayerId = found ? found.id : this.state.layers[0].id;
    }
    this.notify();
  }

  public getAnchor(): { x: number; y: number } {
    const { anchor, canvas_width: width, canvas_height: height } = this.state.meta;
    return anchor ? { ...anchor } : { x: Math.round(width / 2), y: height };
  }

  public setAnchor(x: number, y: number): void {
    const { canvas_width: width, canvas_height: height } = this.state.meta;
    const next = { x: Math.max(0, Math.min(width, Math.round(x))), y: Math.max(0, Math.min(height, Math.round(y))) };
    const current = this.getAnchor();
    if (next.x === current.x && next.y === current.y) return;
    this.pushUndoSnapshot();
    this.state.meta.anchor = next;
    this.updateJson();
    this.notify();
  }

  /** Puts the anchor where the figure stands in the given frame. */
  public anchorToFeet(frame: number): void {
    const feet = feetPoint(this.getFrameComposite(frame));
    if (feet) this.setAnchor(feet.x, feet.y);
  }

  /** The box the active clip needs, which is what its export is trimmed to. */
  public getClipBounds() {
    return pixelBounds(Object.values($toRaw(this.state.frame_pixels) as Record<number, PixelMap>));
  }

  /**
   * How the artwork would move in a canvas of another size, and the names of the clips
   * that would lose pixels.
   */
  public planCanvasResize(width: number, height: number): { dx: number; dy: number; cropped: string[] } {
    this.refreshAllClips();
    const art = new Map<string, PixelMap[]>();
    for (const clip of this.state.animations) {
      art.set(clip.name, Object.values(clip.cels || {}).flatMap((frames) => Object.values($toRaw(frames) as Record<number, PixelMap>)));
    }
    const anchor = this.getAnchor();
    const { canvas_width: oldWidth, canvas_height: oldHeight } = this.state.meta;
    // Drawings of parts keep what falls outside, so they only count for how far to move.
    const drawings = this.state.layers.flatMap((layer) => (layer.rig?.drawings ?? []).map((drawing) =>
      shiftPixels($toRaw(drawing) as PixelMap, 0, 0, oldWidth, oldHeight)));
    const all = pixelBounds([...[...art.values()].flat(), ...drawings]);
    const dx = resizeShift(anchor.x, oldWidth, width, all?.left ?? 0, all?.right ?? 0);
    const dy = resizeShift(anchor.y, oldHeight, height, all?.top ?? 0, all?.bottom ?? 0);
    const cropped = [...art].filter(([, maps]) => {
      const box = pixelBounds(maps);
      return box && (box.left + dx < 0 || box.top + dy < 0 || box.right + dx > width || box.bottom + dy > height);
    }).map(([name]) => name);
    return { dx, dy, cropped: [...new Set(cropped)] };
  }

  /** Resizes the canvas around the anchor, moving the artwork of every clip with it. */
  public setCanvasSize(width: number, height: number): void {
    this.pushUndoSnapshot();
    const { dx, dy } = this.planCanvasResize(width, height);
    const anchor = this.getAnchor();
    const move = <T extends { x: number; y: number }>(point: T): T => ({ ...point, x: point.x + dx, y: point.y + dy });
    const shift = (map: PixelMap) => shiftPixels($toRaw(map) as PixelMap, dx, dy, width, height);

    for (const clip of this.state.animations) {
      for (const frames of Object.values(clip.cels || {})) {
        for (const frame of Object.keys(frames)) frames[Number(frame)] = shift(frames[Number(frame)]);
      }
      for (const [layerId, groups] of Object.entries(clip.layer_groups || {})) {
        clip.layer_groups![layerId] = groups.map((group) => ({
          ...group,
          pivot: group.pivot && move(group.pivot),
          reference_points: group.reference_points?.map((ref) => ({ ...ref, start: move(ref.start), end: move(ref.end) })),
        }));
      }
    }
    for (const layer of this.state.layers) {
      if (layer.rig) layer.rig = { ...layer.rig, joint: move(layer.rig.joint), drawings: layer.rig.drawings.map((map) => movePixels($toRaw(map) as PixelMap, dx, dy)) };
      if (layer.pivot) {
        layer.pivot = move(layer.pivot);
        if (layer.default_transform?.pivot) layer.default_transform.pivot = { ...layer.pivot };
      }
      // Attached layers are placed relative to their parent, which already moves.
      if (layer.parent_id && layer.relative_to_parent !== false) continue;
      if (layer.default_transform) layer.default_transform = move(layer.default_transform);
      layer.tracks?.position?.forEach((key) => { key.value = [key.value[0] + dx, key.value[1] + dy]; });
    }

    this.state.meta.canvas_width = width;
    this.state.meta.canvas_height = height;
    this.state.meta.anchor = move(anchor);
    this.loadClip(this.state.animations.find((clip) => clip.id === this.state.activeAnimationId)!);
    this.updateJson();
    this.notify();
  }

  private loadClip(clip: AnimationClipData): void {
    this.state.activeAnimationId = clip.id;
    this.state.meta.total_frames = clip.total_frames;
    this.state.meta.fps = clip.fps;
    this.state.frame_pixels = {};
    this.adoptClipCels(clip);
  }

  /**
   * Brings the stored cels of every clip up to date. Sprites are shared, so editing one
   * leaves the clips that are not open with cels baked from the previous artwork.
   */
  public refreshAllClips(): void {
    this.syncActiveAnimation();
    if (!this.state.layers.some((layer) => layer.rig)) return;
    const active = this.state.animations.find((clip) => clip.id === this.state.activeAnimationId);
    if (!active) return;
    for (const clip of this.state.animations) {
      if (clip === active) continue;
      this.loadClip(clip);
      this.syncActiveAnimation();
    }
    this.loadClip(active);
    this.updateJson();
  }

  public setFps(fps: number): void {
    this.pushUndoSnapshot();
    this.state.meta.fps = fps;
    this.updateJson();
    this.notify();
  }

  /** Adds colours to the project palette, skipping the ones it already has. */
  public addColors(colors: string[]): void {
    const fresh = colors.filter((color) => !this.state.colors.includes(color));
    if (!fresh.length) return;
    this.pushUndoSnapshot();
    this.state.colors = [...this.state.colors, ...fresh];
    this.updateJson();
    this.notify();
  }

  /** Takes a colour out of the project palette. Pixels painted with it stay as they are. */
  public removeColor(color: string): void {
    if (!this.state.colors.includes(color)) return;
    this.pushUndoSnapshot();
    this.state.colors = this.state.colors.filter((c) => c !== color);
    this.updateJson();
    this.notify();
  }

  public setLayerColor(layerId: string, color: string): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (layer) {
      this.pushUndoSnapshot();
      layer.color = color;
      this.updateJson();
      this.notify();
    }
  }

  /**
   * Inserts a new frame at targetIndex, shifting subsequent keyframes by +1,
   * and copying the preceding frame's content/keyframes by default.
   */
  public insertFrame(targetIndex: number, copyPrevious = true, recordHistory = true, notify = true): number {
    if (recordHistory) this.pushUndoSnapshot();
    this.invalidateAllFrames();
    const currentTotal = this.state.meta.total_frames;
    const insertIndex = Math.max(0, Math.min(targetIndex, currentTotal));

    this.remapPoses((frame) => (frame >= insertIndex ? frame + 1 : frame));

    // Shift keyframes at or beyond insertIndex
    this.state.layers.forEach((layer) => {
      if (!layer.tracks) return;
      if (layer.tracks.position) {
        layer.tracks.position = layer.tracks.position.map((k) =>
          k.frame >= insertIndex ? { ...k, frame: k.frame + 1 } : k
        );
      }
      if (layer.tracks.rotation) {
        layer.tracks.rotation = layer.tracks.rotation.map((k) =>
          k.frame >= insertIndex ? { ...k, frame: k.frame + 1 } : k
        );
      }
      if (layer.tracks.scale) {
        layer.tracks.scale = layer.tracks.scale.map((k) =>
          k.frame >= insertIndex ? { ...k, frame: k.frame + 1 } : k
        );
      }
      if (layer.tracks.opacity) {
        layer.tracks.opacity = layer.tracks.opacity.map((k) =>
          k.frame >= insertIndex ? { ...k, frame: k.frame + 1 } : k
        );
      }
      if (layer.tracks.sprite_frame) {
        layer.tracks.sprite_frame = layer.tracks.sprite_frame.map((k) =>
          k.frame >= insertIndex ? { ...k, frame: k.frame + 1 } : k
        );
      }

      if (layer.groups) {
        layer.groups.forEach((g) => {
          if (g.start_frame >= insertIndex) g.start_frame += 1;
          if (g.end_frame >= insertIndex) g.end_frame += 1;
        });
      }
    });

    this.state.meta.total_frames = currentTotal + 1;

    if (copyPrevious) {
      // Find source keyframe: immediately preceding frame if available, otherwise shifted frame
      const sourceFrameIndex = insertIndex > 0 ? insertIndex - 1 : (currentTotal > 0 ? 1 : 0);
      this.state.layers.forEach((layer) => {
        if (!layer.tracks) layer.tracks = {};

        // Copy position
        if (layer.tracks.position && layer.tracks.position.length > 0) {
          const sourcePos =
            layer.tracks.position.find((k) => k.frame === sourceFrameIndex) ||
            layer.tracks.position[0];
          if (sourcePos) {
            layer.tracks.position.push({
              frame: insertIndex,
              value: [...sourcePos.value],
              easing: 'linear',
            });
            layer.tracks.position.sort((a, b) => a.frame - b.frame);
          }
        }

        // Copy rotation
        if (layer.tracks.rotation && layer.tracks.rotation.length > 0) {
          const sourceRot =
            layer.tracks.rotation.find((k) => k.frame === sourceFrameIndex) ||
            layer.tracks.rotation[0];
          if (sourceRot) {
            layer.tracks.rotation.push({
              frame: insertIndex,
              value: sourceRot.value,
              easing: 'linear',
            });
            layer.tracks.rotation.sort((a, b) => a.frame - b.frame);
          }
        }

        // Copy scale
        if (layer.tracks.scale && layer.tracks.scale.length > 0) {
          const sourceScale =
            layer.tracks.scale.find((k) => k.frame === sourceFrameIndex) ||
            layer.tracks.scale[0];
          if (sourceScale) {
            layer.tracks.scale.push({
              frame: insertIndex,
              value: [...sourceScale.value],
              easing: 'linear',
            });
            layer.tracks.scale.sort((a, b) => a.frame - b.frame);
          }
        }

        // Copy opacity
        if (layer.tracks.opacity && layer.tracks.opacity.length > 0) {
          const sourceOpacity =
            layer.tracks.opacity.find((k) => k.frame === sourceFrameIndex) ||
            layer.tracks.opacity[0];
          if (sourceOpacity) {
            layer.tracks.opacity.push({
              frame: insertIndex,
              value: sourceOpacity.value,
              easing: 'linear',
            });
            layer.tracks.opacity.sort((a, b) => a.frame - b.frame);
          }
        }

        // Copy sprite_frame
        if (layer.tracks.sprite_frame && layer.tracks.sprite_frame.length > 0) {
          const sourceSprite =
            layer.tracks.sprite_frame.find((k) => k.frame === sourceFrameIndex) ||
            layer.tracks.sprite_frame[0];
          if (sourceSprite) {
            layer.tracks.sprite_frame.push({
              frame: insertIndex,
              value: sourceSprite.value,
              easing: 'step',
            });
            layer.tracks.sprite_frame.sort((a, b) => a.frame - b.frame);
          }
        }
      });
    }

    // Shift frame_pixels keys at or after insertIndex
    const nextPixels: Record<number, Record<string, string>> = {};
    for (const [kStr, map] of Object.entries(this.state.frame_pixels)) {
      const k = parseInt(kStr, 10);
      if (k < insertIndex) {
        nextPixels[k] = map;
      } else {
        nextPixels[k + 1] = map;
      }
    }
    if (copyPrevious) {
      const sourceFrameIndex = insertIndex > 0 ? insertIndex - 1 : (currentTotal > 0 ? 1 : 0);
      nextPixels[insertIndex] = { ...(this.state.frame_pixels[sourceFrameIndex] || {}) };
    } else {
      nextPixels[insertIndex] = {};
    }
    this.state.layers.forEach((layer) => {
      if (layer.frame_pixels) {
        const nextLayerPixels: Record<number, Record<string, string>> = {};
        for (const [kStr, map] of Object.entries(layer.frame_pixels)) {
          const k = parseInt(kStr, 10);
          if (k < insertIndex) {
            nextLayerPixels[k] = map;
          } else {
            nextLayerPixels[k + 1] = map;
          }
        }
        if (copyPrevious) {
          const sourceFrameIndex = insertIndex > 0 ? insertIndex - 1 : (currentTotal > 0 ? 1 : 0);
          nextLayerPixels[insertIndex] = { ...(layer.frame_pixels[sourceFrameIndex] || {}) };
        } else {
          nextLayerPixels[insertIndex] = {};
        }
        layer.frame_pixels = nextLayerPixels;
      }
    });
    this.state.frame_pixels = nextPixels;
    this.rebakeAllFrames();

    this.updateJson();
    if (notify) this.notify();
    return insertIndex;
  }

  /**
   * Adds a new frame at the end, by default copying previous frame's content/keyframes.
   */
  public addFrame(copyPrevious = true): number {
    return this.insertFrame(this.state.meta.total_frames, copyPrevious);
  }

  /** Whether there is a next frame, and the two are not already filled in as linked frames. */
  public canInsertUnchangedFrame(frameIndex: number): boolean {
    return frameIndex >= 0 && frameIndex < this.state.meta.total_frames - 1 && !this.state.layers.some((layer) =>
      layer.groups?.some((group) => frameIndex >= group.start_frame && frameIndex < group.end_frame)
    );
  }

  /**
   * Inserts a frame between this one and the next with only the pixels that are the same in
   * both, so what moves is all that is left to draw. Rig parts are posed halfway instead.
   */
  public insertUnchangedFrame(frameIndex: number): number | null {
    if (!this.canInsertUnchangedFrame(frameIndex)) return null;
    const layers = [...this.state.layers].sort((a, b) => (a.z_index ?? 0) - (b.z_index ?? 0));
    const cels = (index: number) => layers.map((layer) => ({
      pixels: ($toRaw(layer.frame_pixels?.[index]) as PixelMap | undefined) ?? EMPTY_PIXELS,
      visible: layer.visible !== false,
      painted: !layer.rig,
    }));
    const unchanged = unchangedCels(cels(frameIndex), cels(frameIndex + 1));

    const inserted = this.insertFrame(frameIndex + 1, false, true, false);
    layers.forEach((layer, i) => {
      if (layer.rig) return;
      if (!layer.frame_pixels) layer.frame_pixels = {};
      layer.frame_pixels[inserted] = unchanged[i];
    });
    this.recomposeFrame(inserted);
    this.updateJson();
    this.notify();
    return inserted;
  }

  /**
   * Duplicates the specified frame into a new frame.
   */
  public duplicateFrame(frameIndex: number): number {
    this.pushUndoSnapshot();
    this.invalidateAllFrames();
    const newFrameIndex = this.state.meta.total_frames;
    for (const layer of this.state.layers) {
      if (layer.rig && layer.poses?.length) {
        // The frames before the copy keep their pose instead of moving towards it.
        this.pinPose(layer, newFrameIndex - 1);
        layer.poses = [...layer.poses, { ...this.poseAt(layer, frameIndex), frame: newFrameIndex, easing: 'linear' }];
      }
    }
    this.state.meta.total_frames += 1;

    this.state.layers.forEach((layer) => {
      if (!layer.tracks) return;
      if (layer.tracks.position) {
        const k = layer.tracks.position.find((p) => p.frame === frameIndex);
        if (k) layer.tracks.position.push({ frame: newFrameIndex, value: [...k.value], easing: 'linear' });
      }
      if (layer.tracks.rotation) {
        const k = layer.tracks.rotation.find((r) => r.frame === frameIndex);
        if (k) layer.tracks.rotation.push({ frame: newFrameIndex, value: k.value, easing: 'linear' });
      }
    });

    this.state.layers.forEach((layer) => {
      if (layer.frame_pixels && layer.frame_pixels[frameIndex]) {
        layer.frame_pixels[newFrameIndex] = { ...layer.frame_pixels[frameIndex] };
      }
    });
    this.state.frame_pixels[newFrameIndex] = { ...(this.state.frame_pixels[frameIndex] || {}) };
    this.rebakeAllFrames();

    this.updateJson();
    this.notify();
    return newFrameIndex;
  }

  /**
   * Deletes the given frame.
   */
  public deleteFrame(frameIndex: number, recordHistory = true, notify = true): void {
    if (this.state.meta.total_frames <= 1) return;
    if (recordHistory) this.pushUndoSnapshot();
    this.invalidateAllFrames();
    const last = this.state.meta.total_frames - 1;
    for (const layer of this.state.layers) {
      // The frames that stay go on looking the same without the key that goes away.
      if (layer.poses?.some((key) => key.frame === frameIndex)) this.pinPose(layer, frameIndex < last ? frameIndex + 1 : last - 1);
    }
    this.remapPoses((frame) => (frame === frameIndex ? null : frame > frameIndex ? frame - 1 : frame));

    this.state.layers.forEach((layer) => {
      if (!layer.tracks) return;
      if (layer.tracks.position) {
        layer.tracks.position = layer.tracks.position
          .filter((k) => k.frame !== frameIndex)
          .map((k) => (k.frame > frameIndex ? { ...k, frame: k.frame - 1 } : k));
      }
      if (layer.tracks.rotation) {
        layer.tracks.rotation = layer.tracks.rotation
          .filter((k) => k.frame !== frameIndex)
          .map((k) => (k.frame > frameIndex ? { ...k, frame: k.frame - 1 } : k));
      }

      if (layer.groups) {
        layer.groups = layer.groups
          .map((g) => {
            let start = g.start_frame;
            let end = g.end_frame;
            if (start > frameIndex) start = Math.max(0, start - 1);
            if (end >= frameIndex) end = Math.max(0, end - 1);
            return { ...g, start_frame: start, end_frame: end };
          })
          .filter((g) => g.end_frame >= g.start_frame);
      }
    });

    const nextPixels: Record<number, Record<string, string>> = {};
    for (const [kStr, map] of Object.entries(this.state.frame_pixels)) {
      const k = parseInt(kStr, 10);
      if (k < frameIndex) {
        nextPixels[k] = map;
      } else if (k > frameIndex) {
        nextPixels[k - 1] = map;
      }
    }
    this.state.layers.forEach((layer) => {
      if (layer.frame_pixels) {
        const nextLayerPixels: Record<number, Record<string, string>> = {};
        for (const [kStr, map] of Object.entries(layer.frame_pixels)) {
          const k = parseInt(kStr, 10);
          if (k < frameIndex) {
            nextLayerPixels[k] = map;
          } else if (k > frameIndex) {
            nextLayerPixels[k - 1] = map;
          }
        }
        layer.frame_pixels = nextLayerPixels;
      }
    });
    this.state.frame_pixels = nextPixels;

    this.state.meta.total_frames -= 1;
    this.rebakeAllFrames();
    this.updateJson();
    if (notify) this.notify();
  }

  /**
   * Adds a new layer to the project.
   */
  public addLayer(name?: string, parentId: string | null = null): string {
    this.pushUndoSnapshot();
    const layerIndex = this.state.layers.length + 1;
    const id = `layer_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const layerName = name || `Layer ${layerIndex}`;
    const width = this.state.meta.canvas_width;
    const height = this.state.meta.canvas_height;

    const newLayer: LayerData = {
      id,
      name: layerName,
      frame_pixels: {},
      parent_id: parentId,
      z_index: this.state.layers.length,
      visible: true,
      default_transform: {
        x: Math.round(width / 2),
        y: Math.round(height / 2),
        rotation: 0,
        scale_x: 1,
        scale_y: 1,
        opacity: 1,
        pivot: { x: Math.round(width / 2), y: Math.round(height / 2) },
      },
      pivot: { x: Math.round(width / 2), y: Math.round(height / 2) },
      tracks: {
        position: [
          {
            frame: 0,
            value: [Math.round(width / 2), Math.round(height / 2)],
            easing: 'linear',
          },
        ],
        rotation: [
          {
            frame: 0,
            value: 0,
            easing: 'linear',
          },
        ],
        scale: [],
        opacity: [],
        sprite_frame: [],
      },
    };

    this.state.layers.push(newLayer);
    this.state.selectedLayerId = id;
    this.updateJson();
    this.notify();
    return id;
  }

  /**
   * Moves what an outline encloses to another layer, a new one when `target` is null, on
   * one frame or, when `frame` is null, on all of them. Returns the destination, or null if
   * nothing was there. Rigged layers are left alone: their frames are drawn from shared art.
   */
  public splitToLayer(
    sourceId: string, outline: Point[],
    { target, color, frame, fill }: { target: string | null; color: string | null; frame: number | null; fill: boolean }
  ): string | null {
    const source = this.state.layers.find((l) => l.id === sourceId);
    const existing = target ? this.state.layers.find((l) => l.id === target) : null;
    if (!source || source.rig || existing?.rig || target === sourceId || (target && !existing)) return null;

    const inside = lassoFilter(outline);
    // A gap painted over a destination that is behind would hide what was just moved there.
    const inFront = !existing || (existing.z_index ?? 0) > (source.z_index ?? 0);
    const total = Math.max(1, this.state.meta.total_frames || 1);
    const moves = (frame === null ? Array.from({ length: total }, (_, i) => i) : [frame]).flatMap((at) => {
      const cel = ($toRaw(source.frame_pixels?.[at]) || {}) as PixelMap;
      const taken: PixelMap = {};
      const rest: PixelMap = {};
      for (const key in cel) {
        const comma = key.indexOf(',');
        const picked = (!color || cel[key] === color) && inside(Number(key.slice(0, comma)), Number(key.slice(comma + 1)));
        (picked ? taken : rest)[key] = cel[key];
      }
      return Object.keys(taken).length ? [{ at, taken, rest: fill && inFront ? fillGaps(rest, taken) : rest }] : [];
    });
    if (!moves.length) return null;

    const before = this.getRawJson();
    const history = [...this.undoStack];
    this.muted = true;
    let id = target;
    try {
      if (!id) {
        id = this.addLayer();
        this.state.selectedLayerId = sourceId;
      }
      const destination = this.state.layers.find((l) => l.id === id)!;
      const from = this.state.layers.find((l) => l.id === sourceId)!;
      for (const { at, taken, rest } of moves) {
        from.frame_pixels[at] = rest;
        // Where both have a pixel, the one that was in sight stays.
        const own = destination.frame_pixels[at] || {};
        destination.frame_pixels[at] = inFront ? { ...taken, ...own } : { ...own, ...taken };
        this.recomposeFrame(at);
      }
      this.updateJson();
    } finally {
      this.muted = false;
      this.undoStack = history;
    }
    this.pushUndoSnapshot(before);
    this.notify();
    return id;
  }

  /**
   * Adds imported pictures as layers, in one undo step. Animated ones start on `frame` and
   * lengthen the clip if needed; still ones are shown on every frame.
   */
  public importLayers(plan: ImportPlan, frame: number): void {
    if (!plan.layers.length) return;
    const before = this.getRawJson();
    const history = [...this.undoStack];
    this.muted = true;
    try {
      const { canvas_width: width, canvas_height: height } = this.state.meta;
      if (plan.width !== width || plan.height !== height) this.setCanvasSize(plan.width, plan.height);
      const room = MAX_FRAMES - frame;
      if (plan.frames > 1) this.setTotalFrames(Math.max(this.state.meta.total_frames, frame + plan.frames));

      // The empty layer a new project comes with takes the first picture.
      const [only] = this.state.layers;
      const blank = this.state.layers.length === 1 && !only.rig && this.state.animations.every((clip) =>
        [clip.cels[only.id], clip.id === this.state.activeAnimationId ? only.frame_pixels : null].every((cels) =>
          Object.values(cels || {}).every((cel) => !cel || !Object.keys(cel).length)));
      const total = this.state.meta.total_frames;
      plan.layers.forEach(({ name, frames }, index) => {
        const id = index === 0 && blank ? only.id : this.addLayer(name);
        const layer = this.state.layers.find((l) => l.id === id)!;
        layer.name = name;
        const cels: Record<number, PixelMap> = {};
        if (frames.length === 1) for (let at = 0; at < total; at++) cels[at] = frames[0];
        else frames.slice(0, room).forEach((cel, i) => { cels[frame + i] = cel; });
        layer.frame_pixels = cels;
      });
      const fresh = plan.colors.filter((color) => !this.state.colors.includes(color));
      this.state.colors = [...this.state.colors, ...fresh];
      for (let at = 0; at < total; at++) this.recomposeFrame(at);
      this.updateJson();
    } finally {
      this.muted = false;
      this.undoStack = history;
    }
    this.pushUndoSnapshot(before);
    this.notify();
  }

  /**
   * Deletes a layer by id. Re-parents orphan child layers to the deleted layer's parent.
   */
  public deleteLayer(layerId: string): boolean {
    if (this.state.layers.length <= 1) return false;
    const idx = this.state.layers.findIndex((l) => l.id === layerId);
    if (idx === -1) return false;

    this.pushUndoSnapshot();
    const deleted = this.state.layers[idx];
    this.state.layers.forEach((l) => {
      if (l.parent_id === layerId) {
        l.parent_id = deleted.parent_id;
      }
    });

    this.state.layers.splice(idx, 1);
    this.state.layers.forEach((l, i) => {
      l.z_index = i;
    });
    this.rebakeAllFrames(true);

    if (this.state.selectedLayerId === layerId || !this.state.layers.some((l) => l.id === this.state.selectedLayerId)) {
      const nextLayer = this.state.layers[Math.min(idx, this.state.layers.length - 1)] || this.state.layers[0];
      this.state.selectedLayerId = nextLayer ? nextLayer.id : null;
    }

    this.updateJson();
    this.notify();
    return true;
  }

  /** The layers a copy takes, from back to front. */
  private layersToDuplicate(layerId: string, children: boolean): LayerData[] {
    const ids = children ? rigSubtree(this.rigContext().layers, layerId) : new Set([layerId]);
    return this.state.layers.filter((l) => ids.has(l.id));
  }

  /** Where the copy goes in the list: next to the layer and to the one it hangs from. */
  private duplicatePlace(layerId: string, copied: LayerData[], behind: boolean): number {
    const parentId = this.state.layers.find((l) => l.id === layerId)?.parent_id;
    const places = this.state.layers.flatMap((l, i) => (l.id === parentId || copied.includes(l) ? [i] : []));
    return behind ? Math.min(...places) : Math.max(...places) + 1;
  }

  /** The name of the other side if there is one and it is free, or else the same one with a number. */
  private duplicateName(name: string, taken: Set<string>): string {
    const other = otherSideName(name);
    if (other && !taken.has(other.toLowerCase())) return other;
    const stem = name.replace(/[ _]\d+$/, '');
    const joint = name.includes(' ') || !name.includes('_') ? ' ' : '_';
    for (let i = 2; ; i++) if (!taken.has(`${stem}${joint}${i}`.toLowerCase())) return `${stem}${joint}${i}`;
  }

  private takenNames(): Set<string> {
    return new Set(this.state.layers.map((l) => l.name.toLowerCase()));
  }

  /** What to offer for a copy of a layer: its name and how many layers hang from it. */
  public planDuplicate(layerId: string): { name: string; children: number; otherSide: boolean } | null {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (!layer) return null;
    const name = this.duplicateName(layer.name, this.takenNames());
    return { name, children: this.layersToDuplicate(layerId, true).length - 1, otherSide: name === otherSideName(layer.name) };
  }

  /** The frame as it would look with the copy, without making it. */
  public previewDuplicate(layerId: string, frame: number, options: DuplicateOptions): PixelMap {
    const context = this.rigContext();
    const { canvas_width: width, canvas_height: height } = this.state.meta;
    const copied = this.layersToDuplicate(layerId, options.children);
    const source = context.layers.find((l) => l.id === layerId);
    const parent = source?.rig && rigParent(context, source);
    let { dx, dy } = options;
    if (parent) {
      // The offset turns with what the layer hangs from.
      const matrix = worldMatrix(context, parent, frame);
      const [from, to] = [applyMatrix(matrix, { x: 0, y: 0 }), applyMatrix(matrix, { x: dx, y: dy })];
      [dx, dy] = [Math.round(to.x - from.x), Math.round(to.y - from.y)];
    }
    const shown = (l: LayerData) => (l.visible === false ? {} : $toRaw(l.frame_pixels?.[frame] ?? {}) as PixelMap);
    const cels = this.state.layers.map(shown);
    cels.splice(this.duplicatePlace(layerId, copied, options.behind), 0,
      ...copied.map((l) => darkenPixels(shiftPixels(shown(l), dx, dy, width, height), options.darken)));
    return Object.assign({}, ...cels);
  }

  /**
   * Copies a layer and what hangs from it, joints and poses of every clip included, for the
   * other arm or leg. Returns the id of the copy.
   */
  public duplicateLayer(layerId: string, options: DuplicateOptions): string | null {
    const copied = this.layersToDuplicate(layerId, options.children);
    if (!copied.length) return null;
    this.pushUndoSnapshot();
    this.syncActiveAnimation();
    const { dx, dy } = options;
    const { canvas_width: width, canvas_height: height } = this.state.meta;
    const move = <T extends { x: number; y: number }>(point: T): T => ({ ...point, x: point.x + dx, y: point.y + dy });
    const redraw = (map: PixelMap) => darkenPixels(shiftPixels($toRaw(map) as PixelMap, dx, dy, width, height), options.darken);
    const newId = (kind: string) => `${kind}_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    const ids = new Map(copied.map((l) => [l.id, newId('layer')]));
    const taken = this.takenNames();
    const place = this.duplicatePlace(layerId, copied, options.behind);
    const colors = new Set<string>();

    const root = copied.find((l) => l.id === layerId)!;
    const names = new Map([root, ...copied.filter((l) => l !== root)].map((layer) => {
      const name = (layer === root && options.name.trim()) || this.duplicateName(layer.name, taken);
      taken.add(name.toLowerCase());
      return [layer.id, name];
    }));
    const copies = copied.map((layer) => {
      const { frame_pixels: _cels, poses: _poses, groups: _groups, rig, ...rest } = $toRaw(layer) as LayerData;
      const copy: LayerData = { ...JSON.parse(JSON.stringify(rest)), id: ids.get(layer.id)!, name: names.get(layer.id)!, frame_pixels: {} };
      copy.parent_id = ids.get(layer.parent_id ?? '') ?? layer.parent_id;
      if (rig) copy.rig = { ...rig, joint: move(rig.joint), drawings: rig.drawings.map((map) => darkenPixels(movePixels($toRaw(map) as PixelMap, dx, dy), options.darken)) };
      if (copy.pivot) copy.pivot = move(copy.pivot);
      if (copy.default_transform?.pivot) copy.default_transform.pivot = move(copy.default_transform.pivot);
      // The rest of the copy is placed relative to its first layer, which already moves.
      if (layer === root) {
        if (copy.default_transform) copy.default_transform = move(copy.default_transform);
        copy.tracks?.position?.forEach((key) => { key.value = [key.value[0] + dx, key.value[1] + dy]; });
      }
      copy.rig?.drawings.forEach((drawing) => Object.values(drawing).forEach((color) => colors.add(color)));
      return copy;
    });

    for (const clip of this.state.animations) {
      for (const layer of copied) {
        const id = ids.get(layer.id)!;
        const poses = clip.poses?.[layer.id];
        if (poses) clip.poses![id] = poses.map((key) => ({ ...key }));
        if (!layer.rig && clip.cels[layer.id]) {
          clip.cels[id] = Object.fromEntries(Object.entries(clip.cels[layer.id]).map(([frame, cel]) => [frame, redraw(cel)]));
          Object.values(clip.cels[id]).forEach((cel) => Object.values(cel).forEach((color) => colors.add(color)));
        }
        const groups = clip.layer_groups?.[layer.id];
        if (groups) {
          clip.layer_groups![id] = groups.map((group) => ({
            ...group,
            id: newId('group'),
            layer_id: id,
            pivot: group.pivot && move(group.pivot),
            reference_points: group.reference_points?.map((ref) => ({ ...ref, start: move(ref.start), end: move(ref.end) })),
          }));
        }
      }
    }

    // Darker colours are new ones, and somebody will want to go on painting with them.
    if (options.darken > 0) {
      const fresh = [...colors].filter((color) => !PIXEL_ART_PALETTE.includes(color) && !this.state.colors.includes(color));
      if (fresh.length) this.state.colors = [...this.state.colors, ...fresh];
    }
    const layers = [...this.state.layers];
    layers.splice(place, 0, ...copies);
    layers.forEach((l, i) => { l.z_index = i; });
    this.state.layers = layers;
    this.state.selectedLayerId = ids.get(layerId)!;
    this.loadClip(this.state.animations.find((clip) => clip.id === this.state.activeAnimationId)!);
    this.updateJson();
    this.notify();
    return this.state.selectedLayerId;
  }

  /**
   * Renames a layer.
   */
  public renameLayer(layerId: string, name: string): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    const trimmed = name.trim();
    if (layer && trimmed && layer.name !== trimmed) {
      this.pushUndoSnapshot();
      layer.name = trimmed;
      this.updateJson();
      this.notify();
    }
  }

  /**
   * Toggles visibility of a layer (show / hide).
   */
  public toggleLayerVisibility(layerId: string): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (layer) {
      this.pushUndoSnapshot();
      layer.visible = layer.visible === false ? true : false;
      this.state.layers = [...this.state.layers];
      const total = this.state.meta.total_frames || Object.keys(this.state.frame_pixels).length || 1;
      for (let fIdx = 0; fIdx < total; fIdx++) {
        this.recomposeFrame(fIdx);
      }
      this.updateJson();
      this.notify();
    }
  }

  public setLayerOpacity(layerId: string, opacity: number): void {
    const layer = this.state.layers.find((candidate) => candidate.id === layerId);
    if (!layer?.default_transform) return;

    const nextOpacity = Math.max(0, Math.min(1, opacity));
    if (layer.default_transform.opacity === nextOpacity) return;

    if (this.opacityEditLayerId !== layerId) {
      this.pushUndoSnapshot();
    }
    layer.default_transform.opacity = nextOpacity;
    this.state.layers = [...this.state.layers];
    const total = this.state.meta.total_frames || Object.keys(this.state.frame_pixels).length || 1;
    for (let frameIndex = 0; frameIndex < total; frameIndex++) {
      this.recomposeFrame(frameIndex);
    }
    this.updateJson();
    this.notify();
  }

  public previewLayerOpacity(layerId: string, opacity: number, frameIndices: number[]): void {
    const layer = this.state.layers.find((candidate) => candidate.id === layerId);
    if (!layer?.default_transform) return;

    const nextOpacity = Math.max(0, Math.min(1, opacity));
    if (layer.default_transform.opacity === nextOpacity) return;

    layer.default_transform.opacity = nextOpacity;
    this.state.layers = [...this.state.layers];
    const total = Math.max(1, this.state.meta.total_frames || 1);
    const visibleFrames = new Set(
      frameIndices.filter((frameIndex) => Number.isInteger(frameIndex) && frameIndex >= 0 && frameIndex < total)
    );
    for (const frameIndex of visibleFrames) {
      this.recomposeFrame(frameIndex);
    }
    this.updateJson();
    this.notify();
  }

  public beginLayerOpacityEdit(layerId: string): void {
    if (this.opacityEditLayerId === layerId) return;
    this.pushUndoSnapshot();
    this.opacityEditLayerId = layerId;
  }

  public finishLayerOpacityEdit(): void {
    if (!this.opacityEditLayerId) return;
    this.opacityEditLayerId = null;
    const total = this.state.meta.total_frames || Object.keys(this.state.frame_pixels).length || 1;
    for (let frameIndex = 0; frameIndex < total; frameIndex++) {
      this.recomposeFrame(frameIndex);
    }
    this.updateJson();
    this.notify();
  }

  /**
   * Reorders a layer to targetIndex, optionally updating its parent_id.
   * Prevents circular hierarchy dependencies and updates all layer z_index values.
   */
  public reorderLayer(layerId: string, targetIndex: number, newParentId: string | null = null): void {
    const currentIndex = this.state.layers.findIndex((l) => l.id === layerId);
    if (currentIndex === -1) return;

    // Check if newParentId is invalid (e.g. self or descendant)
    if (newParentId === layerId) return;
    if (newParentId) {
      let curr: string | null = newParentId;
      while (curr) {
        if (curr === layerId) return; // Prevent cyclic hierarchy
        const pLayer = this.state.layers.find((l) => l.id === curr);
        curr = pLayer ? pLayer.parent_id : null;
      }
    }

    this.pushUndoSnapshot();
    const [movedLayer] = this.state.layers.splice(currentIndex, 1);
    movedLayer.parent_id = newParentId;

    const clampedIndex = Math.max(0, Math.min(this.state.layers.length, targetIndex));
    this.state.layers.splice(clampedIndex, 0, movedLayer);

    // Normalize z_index across all layers
    this.state.layers.forEach((l, idx) => {
      l.z_index = idx;
    });

    this.state.layers = [...this.state.layers];
    this.bakeRigged();
    const total = this.state.meta.total_frames || Object.keys(this.state.frame_pixels).length || 1;
    for (let fIdx = 0; fIdx < total; fIdx++) {
      this.recomposeFrame(fIdx);
    }
    this.updateJson();
    this.notify();
  }

  public moveLayerUp(layerId: string): void {
    const idx = this.state.layers.findIndex((l) => l.id === layerId);
    if (idx < this.state.layers.length - 1) {
      this.reorderLayer(layerId, idx + 1);
    }
  }

  public moveLayerDown(layerId: string): void {
    const idx = this.state.layers.findIndex((l) => l.id === layerId);
    if (idx > 0) {
      this.reorderLayer(layerId, idx - 1);
    }
  }

  /**
   * Updates the rotation axis (pivot) of a specific layer in canvas/sprite coordinates.
   */
  public setLayerPivot(layerId: string, pivotX: number, pivotY: number): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (layer) {
      this.pushUndoSnapshot();
      if (!layer.default_transform) {
        layer.default_transform = {
          x: Math.round(this.state.meta.canvas_width / 2),
          y: Math.round(this.state.meta.canvas_height / 2),
          rotation: 0,
          scale_x: 1,
          scale_y: 1,
          opacity: 1,
          pivot: { x: pivotX, y: pivotY },
        };
      } else {
        layer.default_transform.pivot = { x: pivotX, y: pivotY };
      }
      layer.pivot = { x: pivotX, y: pivotY };
      this.updateJson();
      this.notify();
    }
  }

  /**
   * Toggles whether a child layer's transform is relative to its parent layer.
   */
  public toggleLayerRelative(layerId: string): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (layer && layer.parent_id) {
      this.pushUndoSnapshot();
      layer.relative_to_parent = layer.relative_to_parent === false ? true : false;
      this.rebakeAllFrames();
      this.updateJson();
      this.notify();
    }
  }

  /**
   * Translates a layer by (deltaX, deltaY) pixels.
   * Modifies the default_transform and any keyframes on the current frame.
   */
  public translateLayer(
    layerId: string,
    deltaX: number,
    deltaY: number,
    frameIndex?: number,
    isFinal: boolean = true
  ): void {
    const targetLayer = this.state.layers.find((l) => l.id === layerId);
    if (!targetLayer) return;

    if (this.poseEdit) {
      this.nudgePoseEdit(deltaX, deltaY);
      if (isFinal) this.finishPoseEdit();
      return;
    }

    const fIdx = typeof frameIndex === "number" ? frameIndex : (this.layerDragInitialFrame ?? 0);

    if (!this.layerDragBaselines || this.layerDragTargetId !== layerId) {
      this.startLayerTranslation(layerId, fIdx);
      if (this.poseEdit) {
        this.nudgePoseEdit(deltaX, deltaY);
        if (isFinal) this.finishPoseEdit();
        return;
      }
    }

    this.layerDragCumulativeDelta.x += deltaX;
    this.layerDragCumulativeDelta.y += deltaY;

    const totalDx = this.layerDragCumulativeDelta.x;
    const totalDy = this.layerDragCumulativeDelta.y;
    const w = this.state.meta.canvas_width;
    const h = this.state.meta.canvas_height;

    // Shift pixels from pre-parsed baseline (zero string parsing/splitting, zero cumulative clipping or drift)
    const parsedMap = this.layerDragParsedBaselines || new Map();
    for (const [lId, parsed] of parsedMap) {
      const l = this.state.layers.find((lyr) => lyr.id === lId);
      if (!l) continue;
      const newMap: Record<string, string> = {};
      for (let i = 0; i < parsed.length; i++) {
        const p = parsed[i];
        const nx = p.x + totalDx;
        const ny = p.y + totalDy;
        if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
          newMap[`${nx},${ny}`] = p.color;
        }
      }
      if (!l.frame_pixels) l.frame_pixels = {};
      l.frame_pixels[fIdx] = newMap;

      const initPivot = this.layerDragInitialPivots?.get(lId);
      if (initPivot && l.pivot) {
        l.pivot.x = initPivot.x + totalDx;
        l.pivot.y = initPivot.y + totalDy;
      }
    }

    // Recompute composite for the current frame
    this.recomposeFrame(fIdx);

    if (isFinal) {
      if (this.layerDragInitialTransform) {
        targetLayer.default_transform.x = this.layerDragInitialTransform.x + totalDx;
        targetLayer.default_transform.y = this.layerDragInitialTransform.y + totalDy;
      }
      if (this.layerDragInitialTracks && targetLayer.tracks?.position) {
        targetLayer.tracks.position = JSON.parse(JSON.stringify(this.layerDragInitialTracks));
        const kf = targetLayer.tracks.position.find((k: any) => Math.round(k.frame) === Math.round(fIdx));
        if (kf) {
          kf.value = [kf.value[0] + totalDx, kf.value[1] + totalDy];
        } else if (targetLayer.default_transform) {
          targetLayer.tracks.position.push({
            frame: fIdx,
            value: [targetLayer.default_transform.x, targetLayer.default_transform.y],
            easing: "linear",
          });
          targetLayer.tracks.position.sort((a: any, b: any) => a.frame - b.frame);
        }
      }

      this.autoRecalculateGroupsForFrame(fIdx);
      this.updateJson();
      this.layerDragBaselines = null;
      this.layerDragParsedBaselines = null;
      this.layerDragTargetId = null;
      this.layerDragInitialPivots = null;
      this.layerDragInitialTransform = null;
      this.layerDragInitialTracks = null;

      this.notify();
    }
  }

  public startPixelMove(layerId: string, frameIndex: number, x: number, y: number): void {
    const targetLayer = this.state.layers.find((l) => l.id === layerId) ||
      this.state.layers.find((l) => l.id === this.state.selectedLayerId) ||
      this.state.layers[0];
    if (!targetLayer) return;

    if (!targetLayer.frame_pixels) targetLayer.frame_pixels = {};
    if (!targetLayer.frame_pixels[frameIndex] && this.state.frame_pixels[frameIndex]) {
      targetLayer.frame_pixels[frameIndex] = { ...this.state.frame_pixels[frameIndex] };
    }
    if (!targetLayer.frame_pixels[frameIndex]) {
      targetLayer.frame_pixels[frameIndex] = {};
    }

    this.beginPixelEdit([{ layerId: targetLayer.id, frame: frameIndex }]);
    this.pixelDragBaseline = { ...targetLayer.frame_pixels[frameIndex] };
    const color = this.pixelDragBaseline[`${x},${y}`] || "";
    this.draggedPixelInitial = { x, y, color };
  }

  public movePixel(
    layerId: string,
    frameIndex: number,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    isFinal: boolean = true
  ): void {
    const targetLayer = this.state.layers.find((l) => l.id === layerId) ||
      this.state.layers.find((l) => l.id === this.state.selectedLayerId) ||
      this.state.layers[0];
    if (!targetLayer || !this.pixelDragBaseline || !this.draggedPixelInitial) return;

    const w = this.state.meta.canvas_width;
    const h = this.state.meta.canvas_height;
    const clampedToX = Math.max(0, Math.min(w - 1, toX));
    const clampedToY = Math.max(0, Math.min(h - 1, toY));

    const map: Record<string, string> = { ...this.pixelDragBaseline };
    delete map[`${fromX},${fromY}`];
    if (this.draggedPixelInitial.color) {
      map[`${clampedToX},${clampedToY}`] = this.draggedPixelInitial.color;
    }

    targetLayer.frame_pixels[frameIndex] = map;
    this.recomposeFrame(frameIndex);

    if (isFinal) {
      this.pixelDragBaseline = null;
      this.draggedPixelInitial = null;
      this.commitPixelEdit();
      this.autoRecalculateGroupsForFrame(frameIndex);
      this.updateJson();
    }
    this.notify();
  }

  public cancelPixelMove(layerId: string, frameIndex: number): void {
    if (!this.pixelDragBaseline) return;
    const targetLayer = this.state.layers.find((l) => l.id === layerId) ||
      this.state.layers.find((l) => l.id === this.state.selectedLayerId) ||
      this.state.layers[0];
    if (targetLayer) {
      targetLayer.frame_pixels[frameIndex] = { ...this.pixelDragBaseline };
      this.recomposeFrame(frameIndex);
    }
    this.pixelDragBaseline = null;
    this.draggedPixelInitial = null;
    this.notify();
  }

  /**
   * Reorders a frame from fromIndex to toIndex.
   * Updates frame_pixels and layer track keyframe indices.
   */
  public reorderFrame(fromIndex: number, toIndex: number): void {
    const total = this.state.meta.total_frames;
    if (fromIndex === toIndex || fromIndex < 0 || fromIndex >= total || toIndex < 0 || toIndex >= total) {
      return;
    }
    this.pushUndoSnapshot();
    this.invalidateAllFrames();

    // Reorder frame_pixels
    const framesArray: Array<Record<string, string>> = [];
    for (let i = 0; i < total; i++) {
      framesArray.push({ ...(this.state.frame_pixels[i] || {}) });
    }
    const [movedPixels] = framesArray.splice(fromIndex, 1);
    framesArray.splice(toIndex, 0, movedPixels);

    const nextPixels: Record<number, Record<string, string>> = {};
    framesArray.forEach((pxMap, idx) => {
      nextPixels[idx] = pxMap;
    });
    this.state.layers.forEach((layer) => {
      if (layer.frame_pixels) {
        const framesArray: Array<Record<string, string>> = [];
        for (let i = 0; i < total; i++) {
          framesArray.push({ ...(layer.frame_pixels[i] || {}) });
        }
        const [movedPixels] = framesArray.splice(fromIndex, 1);
        framesArray.splice(toIndex, 0, movedPixels);
        const nextLayerPixels: Record<number, Record<string, string>> = {};
        framesArray.forEach((pxMap, idx) => {
          nextLayerPixels[idx] = pxMap;
        });
        layer.frame_pixels = nextLayerPixels;
      }
    });
    this.state.frame_pixels = nextPixels;

    // Shift keyframes in tracks
    const remap = (f: number): number => {
      if (f === fromIndex) return toIndex;
      if (fromIndex < toIndex) {
        if (f > fromIndex && f <= toIndex) return f - 1;
      } else {
        if (f >= toIndex && f < fromIndex) return f + 1;
      }
      return f;
    };
    this.remapPoses(remap);

    this.state.layers.forEach((layer) => {
      if (!layer.tracks) return;
      if (layer.tracks.position) {
        layer.tracks.position = layer.tracks.position.map((k) => ({ ...k, frame: remap(k.frame) }));
        layer.tracks.position.sort((a, b) => a.frame - b.frame);
      }
      if (layer.tracks.rotation) {
        layer.tracks.rotation = layer.tracks.rotation.map((k) => ({ ...k, frame: remap(k.frame) }));
        layer.tracks.rotation.sort((a, b) => a.frame - b.frame);
      }
      if (layer.tracks.scale) {
        layer.tracks.scale = layer.tracks.scale.map((k) => ({ ...k, frame: remap(k.frame) }));
        layer.tracks.scale.sort((a, b) => a.frame - b.frame);
      }
      if (layer.tracks.opacity) {
        layer.tracks.opacity = layer.tracks.opacity.map((k) => ({ ...k, frame: remap(k.frame) }));
        layer.tracks.opacity.sort((a, b) => a.frame - b.frame);
      }
      if (layer.tracks.sprite_frame) {
        layer.tracks.sprite_frame = layer.tracks.sprite_frame.map((k) => ({ ...k, frame: remap(k.frame) }));
        layer.tracks.sprite_frame.sort((a, b) => a.frame - b.frame);
      }
    });
    this.rebakeAllFrames();

    this.updateJson();
    this.notify();
  }

  /**
   * Interpolates pixel motion across intermediate frames between startFrame and endFrame.
   * Replaces intermediate frames' pixel content with interpolated positions.
   */
  /**
   * Fills the frames between two keyframes by translating the artwork along the centroid
   * path. The in-betweens are written into the owning layer, not just into the composite,
   * so they survive a save and a reload.
   */
  public interpolateMotion(
    startFrame: number,
    endFrame: number,
    layerId?: string | null,
    referencePoints?: LayerFrameGroup['reference_points']
  ): void {
    if (endFrame - startFrame < 2) return;

    const targetLayer =
      (layerId && this.state.layers.find((l) => l.id === layerId)) ||
      this.state.layers.find((l) => l.id === this.state.selectedLayerId) ||
      this.state.layers[0];
    if (!targetLayer || targetLayer.rig) return;
    if (!targetLayer.frame_pixels) targetLayer.frame_pixels = {};

    const startPixels = targetLayer.frame_pixels[startFrame] || {};
    const endPixels = targetLayer.frame_pixels[endFrame] || {};

    // Helper to calculate pixel centroid
    const getCentroid = (pixels: Record<string, string>): { cx: number; cy: number; count: number } => {
      let sumX = 0;
      let sumY = 0;
      let count = 0;
      for (const key of Object.keys(pixels)) {
        const [x, y] = key.split(',').map(Number);
        sumX += x;
        sumY += y;
        count++;
      }
      return count > 0 ? { cx: sumX / count, cy: sumY / count, count } : { cx: 0, cy: 0, count: 0 };
    };

    const startCentroid = getCentroid(startPixels);
    const endCentroid = getCentroid(endPixels);

    const deltaX = endCentroid.count > 0 && startCentroid.count > 0 ? endCentroid.cx - startCentroid.cx : 0;
    const deltaY = endCentroid.count > 0 && startCentroid.count > 0 ? endCentroid.cy - startCentroid.cy : 0;

    const totalSteps = endFrame - startFrame;

    const warpPixel = (x: number, y: number, t: number, fromEnd: boolean): { x: number; y: number } => {
      if (!referencePoints?.length) {
        return fromEnd
          ? { x: x + deltaX * (t - 1), y: y + deltaY * (t - 1) }
          : { x: x + deltaX * t, y: y + deltaY * t };
      }

      let weightedX = 0;
      let weightedY = 0;
      let totalWeight = 0;
      for (const point of referencePoints) {
        const anchor = fromEnd ? point.end : point.start;
        const distanceSquared = (x - anchor.x) ** 2 + (y - anchor.y) ** 2;
        const weight = 1 / Math.max(0.01, distanceSquared);
        const factor = fromEnd ? t - 1 : t;
        weightedX += (point.end.x - point.start.x) * factor * weight;
        weightedY += (point.end.y - point.start.y) * factor * weight;
        totalWeight += weight;
      }
      return { x: x + weightedX / totalWeight, y: y + weightedY / totalWeight };
    };

    for (let f = startFrame + 1; f < endFrame; f++) {
      const t = (f - startFrame) / totalSteps;

      const interpolated: Record<string, string> = {};

      // If progress is <= 0.5, translate from start pixels; otherwise translate from end pixels
      if (t <= 0.5 || endCentroid.count === 0) {
        for (const [key, color] of Object.entries(startPixels)) {
          const [x, y] = key.split(',').map(Number);
          const warped = warpPixel(x, y, t, false);
          const nx = Math.max(0, Math.min(this.state.meta.canvas_width - 1, Math.round(warped.x)));
          const ny = Math.max(0, Math.min(this.state.meta.canvas_height - 1, Math.round(warped.y)));
          interpolated[`${nx},${ny}`] = color;
        }
      } else {
        for (const [key, color] of Object.entries(endPixels)) {
          const [x, y] = key.split(',').map(Number);
          const warped = warpPixel(x, y, t, true);
          const nx = Math.max(0, Math.min(this.state.meta.canvas_width - 1, Math.round(warped.x)));
          const ny = Math.max(0, Math.min(this.state.meta.canvas_height - 1, Math.round(warped.y)));
          interpolated[`${nx},${ny}`] = color;
        }
      }

      targetLayer.frame_pixels[f] = interpolated;
      this.recomposeFrame(f);
    }

    this.updateJson();
    this.notify();
  }

  /**
   * The already-composed pixel map for a frame. Unlike `getFramePixels` this never
   * recomposes: the composite is maintained on edit, so the render path can read it
   * straight through. Its identity changes exactly when the frame content changes.
   */
  public getFrameComposite(frameIndex: number): PixelMap {
    return ($toRaw(this.state.frame_pixels[frameIndex]) as PixelMap) || EMPTY_PIXELS;
  }

  public getFramePixels(frameIndex: number, layerId?: string | null): Record<string, string> {
    if (layerId) {
      return this.getLayerFramePixels(layerId, frameIndex);
    }
    return this.getCompositeFramePixels(frameIndex);
  }

  public getActiveLayerMovingPixels(frameIndex: number): Record<string, string> {
    const targetLayer = this.state.layers.find((l) => l.id === this.state.selectedLayerId) || this.state.layers[0];
    if (!targetLayer) return {};

    const getLinkedDescendants = (parentId: string): LayerData[] => {
      const children = this.state.layers.filter(
        // Rigged parts are drawn from their poses, so moving their pixels would not last.
        (l) => l.parent_id === parentId && l.relative_to_parent !== false && !l.rig
      );
      let all = [...children];
      for (const ch of children) {
        all = all.concat(getLinkedDescendants(ch.id));
      }
      return all;
    };

    const movingLayers = [targetLayer, ...getLinkedDescendants(targetLayer.id)];
    const movingPixels: Record<string, string> = {};

    for (const l of movingLayers) {
      if (l.visible === false) continue;
      const map = l.frame_pixels?.[frameIndex];
      if (map && Object.keys(map).length > 0) {
        Object.assign(movingPixels, map);
      } else if (l.id === targetLayer.id && this.state.frame_pixels?.[frameIndex] && Object.keys(movingPixels).length === 0) {
        Object.assign(movingPixels, this.state.frame_pixels[frameIndex]);
      }
    }

    return movingPixels;
  }

  private autoRecalculateGroupsForFrame(frameIndex: number): void {
    for (const layer of this.state.layers) {
      if (!layer.groups) continue;
      for (const grp of layer.groups) {
        if (grp.start_frame === frameIndex || grp.end_frame === frameIndex) {
          this.interpolateMotion(grp.start_frame, grp.end_frame, layer.id, grp.reference_points);
        }
      }
    }
  }

  public setPixel(frameIndex: number, x: number, y: number, color: string, layerId?: string): void {
    const targetLayer = (layerId && this.state.layers.find((l) => l.id === layerId)) ||
      this.state.layers.find((l) => l.id === this.state.selectedLayerId) ||
      this.state.layers[0];
    if (targetLayer) this.beginPixelEdit([{ layerId: targetLayer.id, frame: frameIndex }]);
    if (targetLayer) {
      if (!targetLayer.frame_pixels) targetLayer.frame_pixels = {};
      // Cels are replaced rather than mutated, so an unchanged cel keeps its identity and
      // with it its cached encoding.
      targetLayer.frame_pixels[frameIndex] = { ...(targetLayer.frame_pixels[frameIndex] || {}), [`${x},${y}`]: color };
    }
    this.commitPixelEdit();
    this.recomposeFrame(frameIndex);
    this.autoRecalculateGroupsForFrame(frameIndex);
    this.updateJson();
    this.notify();
  }

  public setPixels(frameIndex: number, pixels: Array<{ x: number; y: number }>, color: string, layerId?: string): void {
    const targetLayer = (layerId && this.state.layers.find((l) => l.id === layerId)) ||
      this.state.layers.find((l) => l.id === this.state.selectedLayerId) ||
      this.state.layers[0];
    if (targetLayer) this.beginPixelEdit([{ layerId: targetLayer.id, frame: frameIndex }]);
    if (targetLayer) {
      if (!targetLayer.frame_pixels) targetLayer.frame_pixels = {};
      const map = { ...(targetLayer.frame_pixels[frameIndex] || {}) };
      for (const p of pixels) {
        map[`${p.x},${p.y}`] = color;
      }
      targetLayer.frame_pixels[frameIndex] = map;
    }
    this.commitPixelEdit();
    this.recomposeFrame(frameIndex);
    this.autoRecalculateGroupsForFrame(frameIndex);
    this.updateJson();
    this.notify();
  }

  public erasePixel(frameIndex: number, x: number, y: number, layerId?: string): void {
    const targetLayer = (layerId && this.state.layers.find((l) => l.id === layerId)) ||
      this.state.layers.find((l) => l.id === this.state.selectedLayerId) ||
      this.state.layers[0];
    if (targetLayer && targetLayer.frame_pixels?.[frameIndex]) {
      this.beginPixelEdit([{ layerId: targetLayer.id, frame: frameIndex }]);
      const map = { ...targetLayer.frame_pixels[frameIndex] };
      delete map[`${x},${y}`];
      targetLayer.frame_pixels[frameIndex] = map;
      this.commitPixelEdit();
      this.recomposeFrame(frameIndex);
      this.autoRecalculateGroupsForFrame(frameIndex);
      this.updateJson();
      this.notify();
    }
  }

  public erasePixels(frameIndex: number, pixels: Array<{ x: number; y: number }>, layerId?: string): void {
    const targetLayer = (layerId && this.state.layers.find((l) => l.id === layerId)) ||
      this.state.layers.find((l) => l.id === this.state.selectedLayerId) ||
      this.state.layers[0];
    if (targetLayer && targetLayer.frame_pixels?.[frameIndex]) {
      this.beginPixelEdit([{ layerId: targetLayer.id, frame: frameIndex }]);
      const map = { ...targetLayer.frame_pixels[frameIndex] };
      for (const p of pixels) {
        delete map[`${p.x},${p.y}`];
      }
      targetLayer.frame_pixels[frameIndex] = map;
      this.commitPixelEdit();
      this.recomposeFrame(frameIndex);
      this.autoRecalculateGroupsForFrame(frameIndex);
      this.updateJson();
      this.notify();
    }
  }

  public transformFramePixels(
    frameIndex: number,
    scope: 'active' | 'all',
    transform: (pixels: Record<string, string>) => Record<string, string>
  ): boolean {
    const layers = scope === 'all'
      ? this.state.layers
      : this.state.layers.filter((layer) => layer.id === this.state.selectedLayerId);
    if (!layers.length) return false;
    if (layers.some((layer) => layer.groups?.some((group) =>
      frameIndex > group.start_frame && frameIndex < group.end_frame))) return false;
    const updates = layers.map((layer) => ({
      layer,
      pixels: transform({ ...(layer.frame_pixels?.[frameIndex] || {}) }),
    })).filter(({ layer, pixels }) => {
      const current = layer.frame_pixels?.[frameIndex] || {};
      return Object.keys(current).length !== Object.keys(pixels).length ||
        Object.keys(pixels).some((key) => current[key] !== pixels[key]);
    });
    if (!updates.length) return false;
    this.beginPixelEdit(updates.map(({ layer }) => ({ layerId: layer.id, frame: frameIndex })));
    for (const { layer, pixels } of updates) {
      if (!layer.frame_pixels) layer.frame_pixels = {};
      layer.frame_pixels[frameIndex] = pixels;
    }
    this.commitPixelEdit();
    this.recomposeFrame(frameIndex);
    this.autoRecalculateGroupsForFrame(frameIndex);
    this.updateJson();
    this.notify();
    return true;
  }

  // --- Cut-out rig ---
  private isLooping(): boolean {
    return this.state.animations.find((clip) => clip.id === this.state.activeAnimationId)?.loop === true;
  }

  private rigContext(): RigContext {
    return {
      // Raw layers: the solver walks the hierarchy per frame and must not pay for proxies.
      layers: this.state.layers.map((layer) => $toRaw(layer) as LayerData),
      total: Math.max(1, this.state.meta.total_frames || 1),
      loop: this.isLooping(),
      sway: this.sway,
    };
  }

  private poseAt(layer: LayerData, frame: number): Pose {
    return samplePose(layer.poses, frame, Math.max(1, this.state.meta.total_frames || 1), this.isLooping());
  }

  /**
   * Bakes rigged cels. Without `frames` the whole clip is redone, follow-through included.
   * Returns the frames that look different; equal cels keep their identity, and with it
   * their cached encoding and thumbnail.
   */
  private bakeRigged(frames?: number[], only?: Set<string>): Set<number> {
    const changed = new Set<number>();
    if (!this.state.layers.some((layer) => layer.rig)) return changed;
    if (!frames) this.sway = computeSway(this.rigContext());
    const context = this.rigContext();
    const targets = frames ?? Array.from({ length: context.total }, (_, frame) => frame);
    const { canvas_width: width, canvas_height: height } = this.state.meta;

    context.layers.forEach((raw, index) => {
      if (!raw.rig || (only && !only.has(raw.id))) return;
      const layer = this.state.layers[index];
      const old = ($toRaw((raw as LayerData).frame_pixels) || {}) as Record<number, PixelMap>;
      const cels: Record<number, PixelMap> = frames ? { ...old } : {};
      for (const frame of targets) {
        const pose = samplePose(raw.poses, frame, context.total, context.loop);
        const drawing = $toRaw(raw.rig.drawings[pose.drawing] ?? raw.rig.drawings[0]) as PixelMap;
        const baked = bakeDrawing(drawing, worldMatrix(context, raw, frame), width, height);
        const before = $toRaw(old[frame]) as PixelMap | undefined;
        if (before && samePixels(before, baked)) {
          cels[frame] = before;
        } else {
          cels[frame] = baked;
          changed.add(frame);
        }
      }
      layer.frame_pixels = cels;
    });
    return changed;
  }

  private rebakeAllFrames(force = false, only?: Set<string>): void {
    if (!force && !this.state.layers.some((layer) => layer.rig)) return;
    const changed = this.bakeRigged(undefined, only);
    const total = Math.max(1, this.state.meta.total_frames || 1);
    for (let frame = 0; frame < total; frame++) {
      if (force || changed.has(frame)) this.recomposeFrame(frame);
    }
  }

  private finishRigChange(): void {
    this.rebakeAllFrames();
    this.updateJson();
    this.notify();
  }

  /** Makes a key of what a frame shows, unless it has one. */
  private pinPose(layer: LayerData, frame: number): void {
    const keys = layer.poses || [];
    if (!keys.length || keys.some((key) => key.frame === frame)) return;
    const easing = keys.filter((key) => key.frame < frame).at(-1)?.easing ?? 'linear';
    layer.poses = [...keys, { ...this.poseAt(layer, frame), frame, easing }].sort((a, b) => a.frame - b.frame);
  }

  /** Moves pose keys along with their frames; a null target drops the key. */
  private remapPoses(remap: (frame: number) => number | null): void {
    for (const layer of this.state.layers) {
      if (!layer.poses?.length) continue;
      const kept: PoseKey[] = [];
      for (const key of layer.poses) {
        const frame = remap(key.frame);
        if (frame !== null) kept.push({ ...key, frame });
      }
      // A part posed by a single key must not snap back to rest when that frame goes.
      if (!kept.length) kept.push({ ...layer.poses[0], frame: 0 });
      layer.poses = kept.sort((a, b) => a.frame - b.frame);
    }
  }

  /**
   * Turns a layer into a rig part. Existing frames are kept: every distinct cel becomes
   * a drawing, keyed on the frames that used it. A layer drawn on a single frame is a
   * part waiting to be animated, not a flash: its drawing is used on every frame.
   */
  private rigLayer(layer: LayerData, joint: Point): void {
    this.syncActiveAnimation();
    const painted = this.state.animations.flatMap((clip) =>
      Object.values(clip.cels[layer.id] || {}).filter((cel) => cel && Object.keys(cel).length));
    const single = painted.length === 1 ? painted[0] : null;
    const drawings: PixelMap[] = [];
    const known = new Map<string, number>();
    const drawingFor = (cel: PixelMap | undefined): number => {
      const signature = JSON.stringify(cel ? this.encodeCached(cel) : null);
      let index = known.get(signature);
      if (index === undefined) {
        index = drawings.length;
        drawings.push({ ...(cel || {}) });
        known.set(signature, index);
      }
      return index;
    };

    // The active clip goes first so that drawing 0 is what the user is looking at.
    const clips = [...this.state.animations].sort((a, b) =>
      Number(b.id === this.state.activeAnimationId) - Number(a.id === this.state.activeAnimationId));
    for (const clip of clips) {
      if (!clip.poses) clip.poses = {};
      const cels = clip.cels[layer.id];
      if (!cels) continue;
      const keys: PoseKey[] = [];
      for (let frame = 0; frame < clip.total_frames; frame++) {
        const drawing = drawingFor(single ?? cels[frame]);
        if (keys.at(-1)?.drawing !== drawing) keys.push({ ...REST_POSE, frame, drawing, easing: 'linear' });
      }
      // One unchanged drawing at rest needs no key at all.
      clip.poses[layer.id] = keys.length === 1 && keys[0].drawing === 0 ? [] : keys;
      if (clip.layer_groups) clip.layer_groups[layer.id] = [];
      if (clip.id === this.state.activeAnimationId) layer.poses = clip.poses[layer.id].map((key) => ({ ...key }));
    }
    if (!layer.poses) layer.poses = [];
    layer.groups = [];
    layer.rig = { joint, drawings: drawings.length ? drawings : [{}], sway: 0 };
  }

  /**
   * Places the joint of a part, rigging the layer on first use. `point` is on the posed
   * frame. A part without a parent is attached to the part found under the joint, so a
   * character is assembled with one click per part. Only existing parts qualify: the
   * torso, placed first, must not hang from an arm that happens to be drawn over it.
   */
  public placeJoint(layerId: string, frame: number, point: Point): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (!layer) return;
    this.pushUndoSnapshot();

    if (!layer.rig) {
      this.rigLayer(layer, { ...point });
      if (!layer.parent_id) {
        const own = rigSubtree(this.rigContext().layers, layerId);
        const under = [...this.state.layers]
          .sort((a, b) => (b.z_index ?? 0) - (a.z_index ?? 0))
          .find((l) => l.rig && !own.has(l.id) && l.visible !== false && l.frame_pixels?.[frame]?.[`${point.x},${point.y}`]);
        if (under) {
          layer.parent_id = under.id;
          layer.relative_to_parent = true;
        }
      }
    } else {
      const context = this.rigContext();
      const inverse = invert(worldMatrix(context, context.layers.find((l) => l.id === layerId)!, frame));
      if (inverse) {
        const bind = applyMatrix(inverse, { x: point.x + 0.5, y: point.y + 0.5 });
        layer.rig = { ...layer.rig, joint: { x: Math.floor(bind.x), y: Math.floor(bind.y) } };
      }
    }
    this.finishRigChange();
  }

  public setLayerParent(layerId: string, parentId: string | null): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (!layer || layer.parent_id === parentId) return;
    // Unlinked children count too: a cycle is a cycle whether or not it moves pixels.
    for (let at = parentId; at; at = this.state.layers.find((l) => l.id === at)?.parent_id ?? null) {
      if (at === layerId) return;
    }
    this.pushUndoSnapshot();
    layer.parent_id = parentId;
    this.finishRigChange();
  }

  public setRigOptions(layerId: string, options: { sway?: number; bend?: 1 | -1; keepSize?: boolean; keepAngle?: boolean }): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (!layer?.rig) return;
    this.pushUndoSnapshot();
    const { bend, ...own } = options;
    layer.rig = { ...layer.rig, ...own };
    if (bend) {
      // On a foot that keeps its angle, the knee is the one of its shin.
      const context = this.rigContext();
      const lower = reachChain(context, context.layers.find((l) => l.id === layerId)!)?.lower.id ?? layerId;
      const bent = this.state.layers.find((l) => l.id === lower)!;
      bent.rig = { ...bent.rig!, bend };
    }
    this.finishRigChange();
  }

  /** Writes a key at `frame`, starting from the pose already visible there. */
  private writeKey(layer: LayerData, frame: number, change: Partial<Pose> & { easing?: PoseEasing }): void {
    const keys = layer.poses || [];
    const current = keys.find((key) => key.frame === frame);
    const previous = keys.filter((key) => key.frame < frame).at(-1);
    const next: PoseKey = {
      ...this.poseAt(layer, frame),
      frame,
      easing: current?.easing ?? previous?.easing ?? 'easeInOut',
      ...change,
    };
    const kept = keys.filter((key) => key.frame !== frame);
    // The first key away from frame 0 would otherwise pose the whole clip.
    if (!kept.length && frame > 0 && !current) kept.push({ ...REST_POSE, frame: 0, easing: next.easing });
    layer.poses = [...kept, next].sort((a, b) => a.frame - b.frame);
  }

  /** The rigged part paired with this one by name (`arm_l` and `arm_r`). */
  private oppositePart(layer: LayerData): LayerData | undefined {
    const name = layer.rig && oppositeName(layer.name);
    return name ? this.state.layers.find((l) => l.rig && l.name.toLowerCase() === name) : undefined;
  }

  /**
   * Writes the same change as seen in a mirror. Only the values given are touched, and
   * never the drawing, which belongs to its own part.
   */
  private writeMirrored(layer: LayerData, frame: number, change: Partial<Pose> & { easing?: PoseEasing }): void {
    const { drawing: _drawing, ...mirrored } = change;
    if (mirrored.rotation) mirrored.rotation = -mirrored.rotation;
    if (mirrored.x) mirrored.x = -mirrored.x;
    if (Object.keys(mirrored).length) this.writeKey(layer, frame, mirrored);
  }

  /** Writes a key and, in symmetric mode, its reflection on the other side. */
  private writePose(layer: LayerData, frame: number, change: Partial<Pose> & { easing?: PoseEasing }): void {
    this.writeKey(layer, frame, change);
    const opposite = this.symmetric && this.oppositePart(layer);
    if (opposite) this.writeMirrored(opposite, frame, change);
  }

  /** While on, posing a part also poses the one on the other side. Not saved. */
  public setSymmetric(on: boolean): void {
    if (this.symmetric === on) return;
    this.symmetric = on;
    this.notify();
  }

  /** Copies the pose of the whole limb a part belongs to onto the other side. */
  public mirrorLimb(layerId: string, frame: number): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (!layer || !this.oppositePart(layer)) return;
    const context = this.rigContext();
    let top = context.layers.find((l) => l.id === layerId)!;
    for (let up = rigParent(context, top); up; up = rigParent(context, up)) {
      if (!this.oppositePart(this.state.layers.find((l) => l.id === up!.id)!)) break;
      top = up;
    }
    this.pushUndoSnapshot();
    for (const id of rigSubtree(context.layers, top.id)) {
      const part = this.state.layers.find((l) => l.id === id)!;
      const opposite = this.oppositePart(part);
      if (!opposite) continue;
      const held = part.poses?.filter((key) => key.frame <= frame).at(-1);
      this.writeMirrored(opposite, frame, { ...this.poseAt(part, frame), ...(held && { easing: held.easing }) });
    }
    this.finishRigChange();
  }

  public setPose(layerId: string, frame: number, change: Partial<Pose> & { easing?: PoseEasing }): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (!layer?.rig) return;
    this.pushUndoSnapshot();
    this.writePose(layer, frame, change);
    this.finishRigChange();
  }

  /** Keys every part as it is seen on `frame`, so later edits cannot disturb the pose. */
  public keyAllParts(frame: number, easing?: PoseEasing): void {
    this.pushUndoSnapshot();
    for (const layer of this.state.layers) {
      if (layer.rig) this.writeKey(layer, frame, easing ? { easing } : {});
    }
    this.finishRigChange();
  }

  /** Removes the key of one part, or of every part when `layerId` is null. */
  public deletePoseKey(layerId: string | null, frame: number): void {
    const selected = this.state.layers.find((layer) => layer.id === layerId);
    const opposite = this.symmetric && selected ? this.oppositePart(selected)?.id : undefined;
    const layers = this.state.layers.filter((layer) =>
      (layerId === null || layer.id === layerId || layer.id === opposite) && layer.poses?.some((key) => key.frame === frame));
    if (!layers.length) return;
    this.pushUndoSnapshot();
    for (const layer of layers) layer.poses = layer.poses!.filter((key) => key.frame !== frame);
    this.finishRigChange();
  }

  public copyPose(frame: number): void {
    this.poseClipboard = new Map(
      this.state.layers.filter((layer) => layer.rig).map((layer) => [layer.id, this.poseAt(layer, frame)])
    );
  }

  public hasCopiedPose(): boolean {
    return !!this.poseClipboard?.size;
  }

  /**
   * Pastes the copied pose as keys. `swapSides` exchanges paired limbs (front/back,
   * left/right...), which turns one half of a walk or run cycle into the other. That
   * copies angles, which suits limbs that swing; with `keepHolds`, hands and feet go to where
   * the other one was instead, even if their limbs start at different places.
   */
  public pastePose(frame: number, swapSides = false, keepHolds = false): void {
    if (!this.poseClipboard?.size) return;
    this.pushUndoSnapshot();
    const holds = swapSides && keepHolds ? this.findHolds(frame) : [];
    for (const layer of this.state.layers) {
      if (!layer.rig) continue;
      const opposite = swapSides ? oppositeName(layer.name) : null;
      const source = opposite && this.state.layers.find((l) => l.rig && l.name.toLowerCase() === opposite);
      const copied = this.poseClipboard.get(source ? source.id : layer.id);
      if (!copied) continue;
      // The drawing may be gone since then, for example by undoing it.
      const pose = copied.drawing < layer.rig.drawings.length ? copied : { ...copied, drawing: this.poseAt(layer, frame).drawing };
      // Drawings belong to their own part, so a swapped limb keeps the one it shows.
      this.writeKey(layer, frame, source ? { ...pose, drawing: this.poseAt(layer, frame).drawing } : pose);
    }
    for (const { id, grabbed, target } of holds) {
      const context = this.rigContext();
      const limb = reachByChain(context, context.layers.find((l) => l.id === id)!, frame, grabbed, target);
      if (!limb) continue;
      const bend = currentBend(context, limb.lower, frame, limb.grabbed);
      this.reachFor(id, frame, grabbed, target, bend);
    }
    this.finishRigChange();
  }

  /**
   * Where each paired hand or foot of the copied pose has to take the other one. `grabbed` is
   * the same place of the limb on the part that will go there.
   */
  private findHolds(frame: number): Array<{ id: string; grabbed: Point; target: Point }> {
    // The pose as it was copied, before any limb changes sides.
    const context = this.rigContext();
    context.layers = context.layers.map((layer) => {
      const pose = this.poseClipboard?.get(layer.id);
      return pose ? { ...layer, poses: [{ ...pose, frame, easing: 'linear' as PoseEasing }] } : layer;
    });
    return context.layers.flatMap((layer) => {
      const opposite = this.oppositePart(layer as LayerData);
      const other = context.layers.find((l) => l.id === opposite?.id);
      // The same chains that Reach can move, one on each side.
      const [chain, otherChain] = [reachChain(context, layer), other && reachChain(context, other)];
      if (!layer.rig || !other?.rig || !chain || !otherChain || chain.upper === otherChain.upper) return [];
      // A foot that keeps its angle is what its limb has to take somewhere, not the shin.
      if ([layer, other].some((part) => context.layers.some((l) => l.rig?.keepAngle && reachChain(context, l)?.lower === part))) return [];
      const tip = limbTip(layer.rig, this.poseClipboard?.get(layer.id)?.drawing ?? 0);
      const { joint } = layer.rig;
      return [{
        id: other.id,
        grabbed: { x: tip.x - joint.x + other.rig.joint.x, y: tip.y - joint.y + other.rig.joint.y },
        target: applyMatrix(worldMatrix(context, layer, frame), tip),
      }];
    });
  }

  /**
   * Bends the limb that ends in a part so that a point of it gets to `target`. With `bend`,
   * to that side and leaving the other limb alone even in symmetric mode.
   */
  private reachFor(layerId: string, frame: number, grabbed: Point, target: Point, bend?: 1 | -1): void {
    const context = this.rigContext();
    const asked = reachByChain(context, context.layers.find((l) => l.id === layerId)!, frame, grabbed, target);
    if (!asked) return;
    const raw = asked.lower;
    const layer = this.state.layers.find((l) => l.id === raw.id)!;
    const upper = this.state.layers.find((l) => l.id === layer.parent_id);
    const turn = solveReach(context, bend ? { ...raw, rig: { ...raw.rig!, bend } } : raw, frame, asked.grabbed, asked.target);
    if (!turn || !upper) return;
    // Tenths of a degree: whole degrees make a planted foot tremble.
    const round = (angle: number) => Math.round(angle * 10) / 10;
    for (const [part, by] of [[upper, turn.upper], [layer, turn.lower]] as const) {
      const change = { rotation: round(this.poseAt(part, frame).rotation + by) };
      if (bend) this.writeKey(part, frame, change);
      else this.writePose(part, frame, change);
    }
  }

  /**
   * Leaves afterimages of a sprite, and of everything that hangs from it, on their own layer
   * right behind. `count` frames from `frame` on leave one, and each lasts one frame per
   * colour. Doing it again from the same frame replaces what was there. With `arc`, it is the
   * area swept by the movement instead, which goes away in that many frames.
   */
  public addTrail(layerId: string, frame: number, count: number, colors: string[], arc = 0): string | null {
    const source = this.state.layers.find((l) => l.id === layerId);
    const total = Math.max(1, this.state.meta.total_frames || 1);
    const loop = this.isLooping();
    if (!source || !colors.length || count < 1) return null;
    const parts = this.state.layers.filter((l) => l.visible !== false && rigSubtree(this.rigContext().layers, layerId).has(l.id));
    const images = Array.from({ length: Math.min(count, total) }, (_, i) => frame + i)
      .filter((at) => loop || at < total)
      .map((at) => ({ frame: at % total, pixels: Object.assign({}, ...parts.map((l) => this.getLayerFramePixels(l.id, at % total))) as PixelMap }));
    const added = arc
      ? composeArc(this.sweep(layerId, parts, frame, loop ? Math.min(count, total) : Math.min(count, total - 1 - frame)), colors, arc, this.state.meta.canvas_width, total, loop)
      : composeTrail(images, colors.slice(0, total), total, loop);
    if (![...added.values()].some((cel) => Object.keys(cel).length)) return null;

    const before = this.getRawJson();
    const history = [...this.undoStack];
    const name = `${source.name}_trail`;
    this.muted = true;
    let id: string;
    try {
      const existing = this.state.layers.find((l) => l.rig && !l.parent_id && l.name === name);
      id = existing?.id ?? this.addLayer(name);
      if (!existing) {
        const layer = this.state.layers.pop()!;
        this.rigLayer(layer, feetPoint(images[0].pixels) ?? { x: 0, y: 0 });
        this.state.layers.splice(Math.min(...parts.map((l) => this.state.layers.indexOf(l))), 0, layer);
        this.state.layers.forEach((l, i) => { l.z_index = i; });
        this.state.selectedLayerId = layerId;
      }
      this.writeTrail(this.state.layers.find((l) => l.id === id)!, (frame + 1) % total, added);
    } finally {
      this.muted = false;
      this.undoStack = history;
    }
    this.pushUndoSnapshot(before);
    this.rebakeAllFrames(true);
    this.updateJson();
    this.notify();
    return id;
  }

  /** The places a sprite goes through from `frame` on, less than a pixel apart. */
  private sweep(layerId: string, parts: LayerData[], frame: number, count: number): SweepSample[] {
    const context = this.rigContext();
    const { canvas_width: width, canvas_height: height } = this.state.meta;
    const source = context.layers.find((l) => l.id === layerId)!;
    const moving = context.layers.filter((l) => l.rig && parts.some((part) => part.id === l.id));
    if (!source.rig || !moving.length) return [];
    const points = moving.map(({ rig }) => rig!.drawings.map((drawing) => Object.keys(drawing).flatMap((key) => {
      const [x, y] = key.split(',').map(Number);
      // Four points for each pixel, so that a turned one leaves no holes.
      return [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([dx, dy]) => ({ x: x + dx, y: y + dy }));
    })));
    const joint = jointCentre(source.rig);
    const place = (time: number) => {
      const at = time % context.total;
      return {
        joint: applyMatrix(worldMatrix(context, source, at), joint),
        points: moving.flatMap((layer, i) => {
          const matrix = worldMatrix(context, layer, at);
          const { drawing } = samplePose(layer.poses, at, context.total, context.loop);
          return (points[i][drawing] ?? points[i][0]).map((point) => applyMatrix(matrix, point));
        }),
      };
    };
    const samples: SweepSample[] = [];
    let time = frame;
    let step = 1 / 16;
    let previous = place(time);
    while (time < frame + count) {
      // The step follows the speed of the fastest point.
      let next = place(Math.min(time + step, frame + count));
      const moved = () => next.points.reduce((most, point, i) => {
        const from = previous.points[i] ?? point;
        return Math.max(most, Math.abs(point.x - from.x), Math.abs(point.y - from.y));
      }, 0);
      while (moved() > 0.7 && step > 1 / 512) {
        step /= 2;
        next = place(Math.min(time + step, frame + count));
      }
      time = Math.min(time + step, frame + count);
      if (moved() < 0.3) step = Math.min(step * 2, 1 / 16);
      previous = next;
      const cells = new Map<number, number>();
      const far = next.points.map((point) => Math.hypot(point.x - next.joint.x, point.y - next.joint.y));
      const farthest = far.reduce((most, distance) => Math.max(most, distance), 1);
      next.points.forEach((point, i) => {
        const [x, y] = [Math.floor(point.x), Math.floor(point.y)];
        if (x < 0 || y < 0 || x >= width || y >= height) return;
        cells.set(y * width + x, Math.max(cells.get(y * width + x) ?? 0, far[i] / farthest));
      });
      samples.push({ time, cells: Int32Array.from(cells.keys()), reach: Float32Array.from(cells.values()) });
    }
    return samples;
  }

  /** Shows the drawings of a trail on their frames, over any other trail of the same sprite. */
  private writeTrail(layer: LayerData, start: number, added: Map<number, PixelMap>): void {
    const total = Math.max(1, this.state.meta.total_frames || 1);
    const poses = Array.from({ length: total }, (_, at) => this.poseAt(layer, at));
    const shown = poses.map((pose) => pose.drawing);
    if (shown[start] && !(start > 0 && shown[start - 1])) {
      for (let at = start; at < total && shown[at]; at++) shown[at] = 0;
    }
    // Drawings nothing uses any more, in this clip or another, give way to the new ones.
    const drawings = [...($toRaw(layer.rig!.drawings) as PixelMap[])];
    const used = new Set([0, ...shown]);
    for (const clip of this.state.animations) {
      if (clip.id !== this.state.activeAnimationId) clip.poses?.[layer.id]?.forEach((key) => used.add(key.drawing));
    }
    for (const [at, cel] of added) {
      const under = shown[at] ? drawings[shown[at]] : {};
      let index = 1;
      while (used.has(index)) index++;
      used.add(index);
      drawings[index] = { ...under, ...cel };
      shown[at] = index;
    }
    layer.rig = { ...layer.rig!, drawings };
    const keyed = new Set((layer.poses || []).map((key) => key.frame));
    layer.poses = poses.flatMap((pose, at): PoseKey[] => (
      at === 0 || keyed.has(at) || shown[at] !== shown[at - 1]
        ? [{ ...pose, frame: at, easing: 'linear', drawing: shown[at] }] : []));
  }

  /** Adds an alternative drawing, starting as a copy, and shows it from `frame` on. */
  public addDrawing(layerId: string, frame: number): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (!layer?.rig) return;
    this.pushUndoSnapshot();
    const current = this.poseAt(layer, frame).drawing;
    layer.rig = { ...layer.rig, drawings: [...layer.rig.drawings, { ...layer.rig.drawings[current] }] };
    this.writeKey(layer, frame, { drawing: layer.rig.drawings.length - 1 });
    this.finishRigChange();
  }

  /**
   * The change of drawing `frame` is on the way to: the key it comes from, the drawing it
   * goes to and the frames in between. Null when there is nothing to fill.
   */
  private findDrawingGap(layer: LayerData, frame: number): { from: PoseKey; to: number; frames: number[]; span: number } | null {
    const keys = layer.poses || [];
    if (!layer.rig || keys.length < 2) return null;
    const total = Math.max(1, this.state.meta.total_frames || 1);
    const loop = this.isLooping();
    const from = keys.filter((key) => key.frame <= frame).at(-1) ?? (loop ? keys.at(-1) : undefined);
    if (!from) return null;
    const start = keys.indexOf(from);
    for (let i = 1; i < keys.length; i++) {
      if (start + i >= keys.length && !loop) return null;
      const next = keys[(start + i) % keys.length];
      if (next.drawing === from.drawing) continue;
      const span = (next.frame - from.frame + total) % total;
      if (span < 2) return null;
      const [a, b] = [layer.rig.drawings[from.drawing], layer.rig.drawings[next.drawing]];
      if (!a || !b || !Object.keys(a).length || !Object.keys(b).length) return null;
      return { from, to: next.drawing, span, frames: Array.from({ length: span - 1 }, (_, n) => (from.frame + n + 1) % total) };
    }
    return null;
  }

  /**
   * Fills the way from the drawing shown on `frame` to the next one with new drawings, one
   * per frame, whose shape changes gradually. The movement of the part is left as it was.
   */
  public inbetweenDrawings(layerId: string, frame: number): boolean {
    const layer = this.state.layers.find((l) => l.id === layerId);
    const before = this.getRawJson();
    if (!layer || !this.fillGap(layer, frame)) return false;
    this.pushUndoSnapshot(before);
    this.finishRigChange();
    return true;
  }

  /** The same for every change of drawing in the clip, as a single step. */
  public inbetweenClip(layerId: string): boolean {
    const layer = this.state.layers.find((l) => l.id === layerId);
    const before = this.getRawJson();
    // Filling adds keys, so the frames to start from are listed first.
    const filled = [...(layer?.poses || [])].map((key) => this.fillGap(layer!, key.frame));
    if (!filled.includes(true)) return false;
    this.pushUndoSnapshot(before);
    this.finishRigChange();
    return true;
  }

  private fillGap(layer: LayerData, frame: number): boolean {
    const gap = this.findDrawingGap(layer, frame);
    if (!layer.rig || !gap) return false;
    const { drawings } = layer.rig;
    const morph = createMorph($toRaw(drawings[gap.from.drawing]) as PixelMap, $toRaw(drawings[gap.to]) as PixelMap);
    if (!morph) return false;

    const easing = gap.from.easing === 'step' ? 'linear' : gap.from.easing;
    // Every pose is read before any key is written, as each key changes the ones around it.
    const added = gap.frames.map((at, i): PoseKey => ({
      ...this.poseAt(layer, at), frame: at, easing: 'linear', drawing: drawings.length + i,
    }));
    layer.rig = { ...layer.rig, drawings: [...drawings, ...added.map((_, i) => morph(ease(easing, (i + 1) / gap.span)))] };
    const filled = new Set(gap.frames);
    layer.poses = [...layer.poses!.filter((key) => !filled.has(key.frame)), ...added].sort((a, b) => a.frame - b.frame);
    return true;
  }

  public setClipLoop(loop: boolean): void {
    const clip = this.state.animations.find((c) => c.id === this.state.activeAnimationId);
    if (!clip || (clip.loop === true) === loop) return;
    this.pushUndoSnapshot();
    this.state.animations.find((c) => c.id === this.state.activeAnimationId)!.loop = loop;
    this.finishRigChange();
  }

  /** Sets the clip length in one step instead of adding or deleting frames one by one. */
  public setTotalFrames(count: number): void {
    const next = Math.max(1, Math.min(MAX_FRAMES, Math.floor(count) || 1));
    if (next === this.state.meta.total_frames) return;
    this.pushUndoSnapshot();
    while (this.state.meta.total_frames < next) {
      this.insertFrame(this.state.meta.total_frames, true, false, false);
    }
    while (this.state.meta.total_frames > next) {
      this.deleteFrame(this.state.meta.total_frames - 1, false, false);
    }
    this.updateJson();
    this.notify();
  }

  /**
   * Sets the frames of the clip `step` apart, holding each one, which makes room for
   * in-betweens. A looping clip also gets room between its last frame and the first.
   */
  public spreadFrames(step: number): void {
    const total = this.state.meta.total_frames;
    const next = this.isLooping() ? total * step : (total - 1) * step + 1;
    if (step < 2 || next === total || next > MAX_FRAMES) return;
    const before = this.getRawJson();
    for (let at = this.isLooping() ? total : total - 1; at > 0; at--) {
      for (let i = 1; i < step; i++) this.insertFrame(at, true, false, false);
    }
    this.pushUndoSnapshot(before);
    this.finishRigChange();
  }

  /** The part under a point: the active one if it is there, otherwise the topmost. */
  public pickPart(frame: number, point: Point): string | null {
    const key = `${point.x},${point.y}`;
    const hit = this.state.layers.filter((layer) =>
      layer.rig && layer.visible !== false && layer.frame_pixels?.[frame]?.[key]);
    if (hit.some((layer) => layer.id === this.state.selectedLayerId)) return this.state.selectedLayerId;
    return hit.sort((a, b) => (b.z_index ?? 0) - (a.z_index ?? 0))[0]?.id ?? null;
  }

  /**
   * The visible layer painted under a point. The active one if it is there; with `next`,
   * the one below it, or the topmost when there is none.
   */
  public layerUnder(frame: number, point: Point, next = false): string | null {
    const key = `${point.x},${point.y}`;
    const hit = this.state.layers
      .filter((layer) => layer.visible !== false && this.getLayerFramePixels(layer.id, frame)?.[key])
      .sort((a, b) => (b.z_index ?? 0) - (a.z_index ?? 0));
    const current = hit.findIndex((layer) => layer.id === this.state.selectedLayerId);
    return hit[next ? (current + 1) % hit.length : Math.max(0, current)]?.id ?? null;
  }

  public beginPoseEdit(layerId: string, frame: number, tool: PoseTool, start: Point): boolean {
    const context = this.rigContext();
    const layer = context.layers.find((l) => l.id === layerId);
    if (!layer?.rig) return false;
    const chain = tool === 'reach' ? reachChain(context, layer) : null;
    const inverse = invert(worldMatrix(context, layer, frame));
    if (!inverse) return false;
    const posed = chain ? [chain.lower.id, chain.upper.id] : [layer.id];
    const mirrored = this.symmetric
      ? posed.flatMap((id) => this.oppositePart(this.state.layers.find((l) => l.id === id)!)?.id ?? [])
      : [];
    const moved = [...posed, ...mirrored];
    this.poseEdit = {
      layerId,
      frame,
      tool: tool === 'reach' && !chain ? 'rotate' : tool,
      start,
      last: start,
      grabbed: applyMatrix(inverse, start),
      initial: new Map(moved.map((id) => {
        const keys = this.state.layers.find((l) => l.id === id)?.poses || [];
        return [id, keys.map((key) => ({ ...key }))];
      })),
      subtree: new Set(moved.flatMap((id) => [...rigSubtree(context.layers, id)])),
      turned: 0,
      touched: false,
    };
    return true;
  }

  /** True while a pose gesture is being dragged and only the visible frame is current. */
  public isPosing(): boolean {
    return this.poseEdit?.touched === true;
  }

  private nudgePoseEdit(dx: number, dy: number): void {
    if (this.poseEdit && (dx || dy)) {
      this.updatePoseEdit({ x: this.poseEdit.last.x + dx, y: this.poseEdit.last.y + dy });
    }
  }

  /** Follows the pointer. Only the visible frame is baked until the gesture ends. */
  /** `constrain` turns by steps of 15 degrees, or moves along one axis. */
  public updatePoseEdit(point: Point, constrain = false): void {
    const edit = this.poseEdit;
    if (!edit || (point.x === edit.last.x && point.y === edit.last.y)) return;
    if (!edit.touched) {
      this.pushUndoSnapshot();
      edit.touched = true;
    }
    const layer = this.state.layers.find((l) => l.id === edit.layerId)!;

    if (edit.tool === 'rotate') {
      // Accumulated step by step, so dragging past half a turn keeps winding.
      const context = this.rigContext();
      edit.turned += aimDelta(context, context.layers.find((l) => l.id === edit.layerId)!, edit.frame, edit.last, point);
    }
    edit.last = point;
    for (const [id, keys] of edit.initial) {
      this.state.layers.find((l) => l.id === id)!.poses = keys.map((key) => ({ ...key }));
    }

    const pose = this.poseAt(layer, edit.frame);
    if (edit.tool === 'rotate') {
      this.writePose(layer, edit.frame, { rotation: constrain ? Math.round((pose.rotation + edit.turned) / 15) * 15 : Math.round(pose.rotation + edit.turned) });
    } else if (edit.tool === 'move') {
      const context = this.rigContext();
      const parent = rigParent(context, context.layers.find((l) => l.id === edit.layerId)!);
      const inverse = parent ? invert(worldMatrix(context, parent, edit.frame)) : null;
      let dx = point.x - edit.start.x;
      let dy = point.y - edit.start.y;
      if (constrain) [dx, dy] = lockAxis(dx, dy);
      this.writePose(layer, edit.frame, {
        x: Math.round(pose.x + (inverse ? inverse[0] * dx + inverse[2] * dy : dx)),
        y: Math.round(pose.y + (inverse ? inverse[1] * dx + inverse[3] * dy : dy)),
      });
    } else {
      this.reachFor(edit.layerId, edit.frame, edit.grabbed, point);
    }

    this.bakeRigged([edit.frame], edit.subtree);
    this.recomposeFrame(edit.frame);
    this.updateJson();
    this.notify();
  }

  /** Ends the gesture and bakes the whole clip. Returns whether anything moved. */
  public finishPoseEdit(): boolean {
    const edit = this.poseEdit;
    this.poseEdit = null;
    if (!edit?.touched) return false;
    this.finishRigChange();
    return true;
  }

  /**
   * Redirects a finished pixel edit into the drawings of the rigged parts it touched.
   * Returns false when no part is involved and the ordinary cel history applies.
   */
  private commitRiggedEdit(changes: PixelChange[]): boolean {
    const json = this.riggedEditJson;
    this.riggedEditJson = null;
    if (json === null) return false;

    const context = this.rigContext();
    const { canvas_width: width, canvas_height: height } = this.state.meta;
    let touched = false;
    const edited = new Set<string>();
    let swaying = false;
    for (const change of changes) {
      const layer = this.state.layers.find((l) => l.id === change.layerId);
      if (!layer) continue;
      const after = layer.frame_pixels?.[change.frame] || {};
      if (!layer.rig) {
        touched = touched || JSON.stringify(after) !== JSON.stringify(change.before);
        continue;
      }
      edited.add(layer.id);
      swaying ||= (layer.rig.sway ?? 0) > 0;
      const raw = context.layers.find((l) => l.id === layer.id)!;
      const index = this.poseAt(layer, change.frame).drawing;
      const drawing = $toRaw(layer.rig.drawings[index] ?? layer.rig.drawings[0]) as PixelMap;
      const next = unbakeEdit(drawing, worldMatrix(context, raw, change.frame), change.before, after, width, height);
      if (!next) continue;
      layer.rig = { ...layer.rig, drawings: layer.rig.drawings.map((d, i) => (i === index ? next : d)) };
      touched = true;
    }
    if (touched) this.pushUndoSnapshot(json);
    // Painting on a sprite changes no other, unless it sways: then its shape sets the pace.
    this.rebakeAllFrames(false, swaying ? undefined : edited);
    return true;
  }

  public getPoseAt(layerId: string, frame: number): Pose | null {
    const layer = this.state.layers.find((l) => l.id === layerId);
    return layer?.rig ? this.poseAt(layer, frame) : null;
  }

  /** Everything the rig panel and the canvas overlay need about the active part. */
  public getRigView(frame: number): RigView {
    const context = this.rigContext();
    const layer = this.state.layers.find((l) => l.id === this.state.selectedLayerId);
    const joints = context.layers.filter((l) => l.rig).map((l) => {
      const at = applyMatrix(worldMatrix(context, l, frame), { x: l.rig!.joint.x + 0.5, y: l.rig!.joint.y + 0.5 });
      return { id: l.id, parentId: rigParent(context, l)?.id ?? null, x: at.x, y: at.y };
    });
    const pose = layer?.rig ? this.poseAt(layer, frame) : { ...REST_POSE };
    const key = layer?.poses?.find((k) => k.frame === frame);
    const held = layer?.poses?.filter((k) => k.frame <= frame).at(-1);
    return {
      rigged: !!layer?.rig,
      parentId: layer?.parent_id ?? null,
      pose,
      hasKey: !!key,
      easing: (key ?? held)?.easing ?? 'easeInOut',
      drawings: layer?.rig?.drawings.length ?? 0,
      canInbetween: !!layer && !!this.findDrawingGap(layer, frame),
      canInbetweenAll: !!layer?.poses?.some((k) => this.findDrawingGap(layer, k.frame)),
      canTrail: !!layer && (this.isLooping() ? context.total > 1 : frame < context.total - 1)
        && [...rigSubtree(context.layers, layer.id)].some((id) => Object.keys(this.getLayerFramePixels(id, frame) || {}).length > 0),
      sway: layer?.rig?.sway ?? 0,
      keepSize: !!layer?.rig?.keepSize,
      keepAngle: !!layer?.rig?.keepAngle,
      bend: layer ? limbBend(context, reachChain(context, layer)?.lower ?? layer) : 1,
      opposite: (layer && this.oppositePart(layer)?.name) ?? null,
      symmetric: this.symmetric,
      loop: this.isLooping(),
      joints,
      activeKeys: layer?.rig ? (layer.poses || []).map((k) => k.frame) : [],
      anyKeys: [...new Set(this.state.layers.flatMap((l) => (l.rig ? (l.poses || []).map((k) => k.frame) : [])))],
    };
  }

  // --- Layer Frame Groups ---
  public createFrameGroup(
    layerId: string,
    startFrame: number,
    endFrame: number,
    name?: string,
    recordHistory = true
  ): LayerFrameGroup | null {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (!layer) return null;
    if (recordHistory) this.pushUndoSnapshot();
    if (!layer.groups) layer.groups = [];

    const start = Math.min(startFrame, endFrame);
    const end = Math.max(startFrame, endFrame);
    const groupName = name || `Grupo ${start + 1}..${end + 1}`;

    const newGroup: LayerFrameGroup = {
      id: `grp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      layer_id: layerId,
      start_frame: start,
      end_frame: end,
      name: groupName,
      pivot: undefined,
      reference_points: [],
    };

    layer.groups.push(newGroup);
    layer.groups.sort((a, b) => a.start_frame - b.start_frame);

    // Automatically calculate interpolation across the newly created group!
    this.interpolateMotion(start, end, layerId);

    this.updateJson();
    this.notify();
    return newGroup;
  }

  public linkFrames(layerId: string, startFrame: number): LayerFrameGroup | null {
    const layer = this.state.layers.find((candidate) => candidate.id === layerId);
    const total = this.state.meta.total_frames;
    if (!layer || layer.rig || startFrame < 0 || startFrame >= total - 1) return null;
    if (layer.groups?.some((group) =>
      startFrame >= group.start_frame && startFrame <= group.end_frame ||
      startFrame + 1 >= group.start_frame && startFrame + 1 <= group.end_frame
    )) return null;

    this.pushUndoSnapshot();
    this.insertFrame(startFrame + 1, true, false, false);
    return this.createFrameGroup(layerId, startFrame, startFrame + 2, undefined, false);
  }

  public setFrameGroupIntermediateCount(layerId: string, groupId: string, count: number): void {
    const layer = this.state.layers.find((candidate) => candidate.id === layerId);
    let group = layer?.groups?.find((candidate) => candidate.id === groupId);
    if (!layer || !group) return;

    const nextCount = Math.max(1, Math.floor(count));
    let currentCount = group.end_frame - group.start_frame - 1;
    if (currentCount === nextCount) return;
    const hasGeneratedName = /^Grupo \d+\.\.\d+$/.test(group.name || '');

    this.pushUndoSnapshot();
    while (currentCount < nextCount) {
      this.insertFrame(group.end_frame, true, false, false);
      group = layer.groups?.find((candidate) => candidate.id === groupId);
      if (!group) return;
      currentCount++;
    }
    while (currentCount > nextCount) {
      this.deleteFrame(group.end_frame - 1, false, false);
      group = layer.groups?.find((candidate) => candidate.id === groupId);
      if (!group) return;
      currentCount--;
    }

    if (hasGeneratedName) {
      group.name = `Grupo ${group.start_frame + 1}..${group.end_frame + 1}`;
    }
    this.interpolateMotion(group.start_frame, group.end_frame, layerId, group.reference_points);
    this.updateJson();
    this.notify();
  }

  public deleteFrameGroup(layerId: string, groupId: string): number | null {
    const layer = this.state.layers.find((l) => l.id === layerId);
    const group = layer?.groups?.find((candidate) => candidate.id === groupId);
    if (!layer || !layer.groups || !group) return null;

    const startFrame = group.start_frame;
    const endFrame = group.end_frame;
    this.pushUndoSnapshot();
    layer.groups = layer.groups.filter((g) => g.id !== groupId);

    for (let frameIndex = endFrame - 1; frameIndex > startFrame; frameIndex--) {
      this.deleteFrame(frameIndex, false, false);
    }

    this.updateJson();
    this.notify();
    return startFrame;
  }

  public addGroupReferencePoint(layerId: string, groupId: string, x: number, y: number): string | null {
    const layer = this.state.layers.find((candidate) => candidate.id === layerId);
    const group = layer?.groups?.find((candidate) => candidate.id === groupId);
    if (!group) return null;

    this.pushUndoSnapshot();
    const id = `ref_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    this.referenceEditKey = `${layerId}:${groupId}:${id}`;
    this.referenceEditSnapshotPending = false;
    group.reference_points = [...(group.reference_points || []), { id, start: { x, y }, end: { x, y } }];
    group.pivot = undefined;
    this.interpolateMotion(group.start_frame, group.end_frame, layerId, group.reference_points);
    this.updateJson();
    this.notify();
    return id;
  }

  public beginGroupReferenceEdit(layerId: string, groupId: string, referenceId: string): boolean {
    const layer = this.state.layers.find((candidate) => candidate.id === layerId);
    const point = layer?.groups
      ?.find((candidate) => candidate.id === groupId)
      ?.reference_points?.find((candidate) => candidate.id === referenceId);
    if (!point) return false;

    const key = `${layerId}:${groupId}:${referenceId}`;
    if (this.referenceEditKey !== key) {
      this.referenceEditKey = key;
      this.referenceEditSnapshotPending = true;
    }
    return true;
  }

  public setGroupReferencePoint(
    layerId: string,
    groupId: string,
    referenceId: string,
    endpoint: 'start' | 'end',
    x: number,
    y: number
  ): void {
    const layer = this.state.layers.find((candidate) => candidate.id === layerId);
    const group = layer?.groups?.find((candidate) => candidate.id === groupId);
    const point = group?.reference_points?.find((candidate) => candidate.id === referenceId);
    if (!group || !point) return;

    const next = { x, y };
    if (point[endpoint].x === next.x && point[endpoint].y === next.y) return;

    if (this.referenceEditKey !== `${layerId}:${groupId}:${referenceId}` || this.referenceEditSnapshotPending) {
      this.pushUndoSnapshot();
      this.referenceEditSnapshotPending = false;
    }
    point[endpoint] = next;
    this.interpolateMotion(group.start_frame, group.end_frame, layerId, group.reference_points);
    this.updateJson();
    this.notify();
  }

  public finishGroupReferenceEdit(): void {
    this.referenceEditKey = null;
    this.referenceEditSnapshotPending = false;
  }

  public removeGroupReferencePoint(layerId: string, groupId: string, referenceId: string): void {
    const layer = this.state.layers.find((candidate) => candidate.id === layerId);
    const group = layer?.groups?.find((candidate) => candidate.id === groupId);
    if (!group?.reference_points?.some((point) => point.id === referenceId)) return;

    this.pushUndoSnapshot();
    group.reference_points = group.reference_points.filter((point) => point.id !== referenceId);
    this.interpolateMotion(group.start_frame, group.end_frame, layerId, group.reference_points);
    this.updateJson();
    this.notify();
  }

  public getGroupForFrame(layerId: string, frameIndex: number): LayerFrameGroup | null {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (!layer || !layer.groups) return null;
    return layer.groups.find((g) => frameIndex >= g.start_frame && frameIndex <= g.end_frame) || null;
  }

  public getActiveLayerGroupForFrame(frameIndex: number): LayerFrameGroup | null {
    if (!this.state.selectedLayerId) return null;
    return this.getGroupForFrame(this.state.selectedLayerId, frameIndex);
  }

  public interpolateGroupMotion(layerId: string, groupId: string): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (!layer || !layer.groups) return;
    const grp = layer.groups.find((g) => g.id === groupId);
    if (!grp) return;
    const legacyReferencePoints = !grp.reference_points?.length && grp.pivot
      ? [{ id: 'legacy-pivot', start: { ...grp.pivot }, end: { ...grp.pivot } }]
      : grp.reference_points;
    this.interpolateMotion(grp.start_frame, grp.end_frame, layerId, legacyReferencePoints);
  }

  // --- Multi-Animation Management ---
  /**
   * Writes the working set back into the active clip. Artwork is stored per layer, so
   * clips no longer share one set of layer pixels — painting in one cannot leak into
   * another.
   */
  public syncActiveAnimation(): void {
    const activeClip = this.state.animations.find((a) => a.id === this.state.activeAnimationId);
    if (!activeClip) return;

    activeClip.total_frames = this.state.meta.total_frames;
    activeClip.fps = this.state.meta.fps;
    if (!activeClip.layer_groups) activeClip.layer_groups = {};
    const poses: Record<string, PoseKey[]> = {};

    const cels: Record<string, Record<number, PixelMap>> = {};
    this.state.layers.forEach((layer) => {
      activeClip.layer_groups![layer.id] = layer.groups ? [...layer.groups] : [];
      if (layer.rig && layer.poses?.length) poses[layer.id] = layer.poses.map((key) => ({ ...key }));
      const frames = layer.frame_pixels || {};
      const kept: Record<number, PixelMap> = {};
      for (const [frameKey, map] of Object.entries(frames)) {
        if (!isEmpty(map)) kept[Number(frameKey)] = map as PixelMap;
      }
      if (Object.keys(kept).length > 0) cels[layer.id] = kept;
    });
    activeClip.cels = cels;
    activeClip.poses = poses;
  }

  /** Loads a clip's cels into the layers, replacing whatever the previous clip left. */
  private adoptClipCels(clip: AnimationClipData): void {
    this.state.layers.forEach((layer) => {
      const cels = clip.cels?.[layer.id];
      layer.frame_pixels = cels ? { ...cels } : {};
      layer.groups = clip.layer_groups?.[layer.id] ? [...clip.layer_groups[layer.id]] : [];
      layer.poses = clip.poses?.[layer.id] ? clip.poses[layer.id].map((key) => ({ ...key })) : [];
    });
    // Drawings are shared between clips, so stored cels may predate the latest artwork.
    this.bakeRigged();
    this.invalidateAllFrames();
    const total = Math.max(1, this.state.meta.total_frames || 1);
    for (let i = 0; i < total; i++) {
      this.recomposeFrame(i);
    }
  }

  public addAnimation(name?: string): string {
    this.pushUndoSnapshot();
    this.syncActiveAnimation();
    const count = this.state.animations.length + 1;
    const id = `anim_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const animName = name || `anim_${count}`;
    const newClip: AnimationClipData = {
      id,
      name: animName,
      fps: this.state.meta.fps,
      total_frames: 1,
      cels: {},
      layer_groups: {},
      poses: {},
    };
    this.state.animations.push(newClip);
    this.state.animations = [...this.state.animations];
    this.selectAnimation(id);
    return id;
  }

  public selectAnimation(animId: string): void {
    if (this.state.activeAnimationId === animId) return;
    this.syncActiveAnimation();

    const target = this.state.animations.find((a) => a.id === animId);
    if (!target) return;

    this.loadClip(target);
    this.updateJson();
    this.notify();
  }

  public renameAnimation(animId: string, name: string): void {
    const clip = this.state.animations.find((a) => a.id === animId);
    if (clip) {
      this.pushUndoSnapshot();
      clip.name = name.trim() || clip.name;
      this.state.animations = [...this.state.animations];
      this.updateJson();
      this.notify();
    }
  }

  public deleteAnimation(animId: string): void {
    if (this.state.animations.length <= 1) return;
    const idx = this.state.animations.findIndex((a) => a.id === animId);
    if (idx === -1) return;

    this.pushUndoSnapshot();
    this.state.animations.splice(idx, 1);
    if (this.state.activeAnimationId === animId) {
      const nextClip = this.state.animations[Math.max(0, idx - 1)];
      this.selectAnimation(nextClip.id);
    } else {
      this.updateJson();
      this.notify();
    }
  }

  /**
   * Marks the serialized document stale. Serializing a full project costs tens of
   * milliseconds and grows with the sprite, so it happens on demand (save, export,
   * snapshot) rather than on every edit.
   */
  private updateJson(): void {
    this.syncActiveClipMeta();
    this.jsonDirty = true;
    this.engineJsonDirty = true;
  }

  /** Cheap half of the clip sync, kept eager so animation tabs never show stale counts. */
  private syncActiveClipMeta(): void {
    const activeClip = this.state.animations.find((a) => a.id === this.state.activeAnimationId);
    if (!activeClip) return;
    if (activeClip.total_frames !== this.state.meta.total_frames) {
      activeClip.total_frames = this.state.meta.total_frames;
    }
    if (activeClip.fps !== this.state.meta.fps) {
      activeClip.fps = this.state.meta.fps;
    }
  }

  private encodeCached(pixels: PixelMap, isDrawing = false): EncodedCel | null {
    const cel = $toRaw(pixels) as PixelMap;
    const { canvas_width: width, canvas_height: height } = this.state.meta;
    let cached = encodedCels.get(cel);
    // The canvas size is part of the encoding, so a resize invalidates the cache.
    if (!cached || cached.width !== width || cached.height !== height) {
      cached = { width, height, encoded: (isDrawing ? encodeDrawing : encodeCel)(cel, width, height) };
      encodedCels.set(cel, cached);
    }
    return cached.encoded;
  }

  private encodeRig(rig: LayerRig): object {
    return { ...rig, joint: { ...rig.joint }, drawings: rig.drawings.map((drawing) => this.encodeCached(drawing, true)) };
  }

  private decodeRig(rig: any): LayerRig {
    const { canvas_width: width, canvas_height: height } = this.state.meta;
    const drawings = (rig.drawings || []).map((cel: EncodedCel | null) => decodeDrawing(cel, width, height));
    return {
      joint: { x: rig.joint?.x ?? Math.floor(width / 2), y: rig.joint?.y ?? Math.floor(height / 2) },
      drawings: drawings.length ? drawings : [{}],
      ...(Math.abs(rig.bend) === 1 && { bend: rig.bend }),
      sway: Math.max(0, Math.min(1, rig.sway ?? 0)),
      ...(rig.keepSize === true && { keepSize: true }),
      ...(rig.keepAngle === true && { keepAngle: true }),
    };
  }

  /**
   * Serializes the document in the v2 format: layers carry the skeleton, each animation
   * clip owns its artwork as run-length encoded cels, and the composite is left out
   * because it is derived from the cels on load.
   */
  private buildJson(): string {
    this.syncActiveAnimation();

    const layers = this.state.layers.map((layer) => ({
      id: layer.id,
      name: layer.name,
      parent_id: layer.parent_id ?? null,
      z_index: layer.z_index ?? 0,
      visible: layer.visible !== false,
      sheet_id: layer.sheet_id,
      default_frame: layer.default_frame,
      color: layer.color,
      default_transform: layer.default_transform,
      pivot: layer.pivot,
      relative_to_parent: layer.relative_to_parent !== false,
      tracks: layer.tracks,
      rig: layer.rig ? this.encodeRig(layer.rig) : undefined,
    }));

    const animations = this.state.animations.map((clip) => {
      const cels: Record<string, Record<number, EncodedCel>> = {};
      for (const [layerId, frames] of Object.entries(clip.cels || {})) {
        const encodedFrames: Record<number, EncodedCel> = {};
        for (const [frameKey, map] of Object.entries(frames)) {
          const encoded = this.encodeCached(map as PixelMap);
          if (encoded) encodedFrames[Number(frameKey)] = encoded;
        }
        if (Object.keys(encodedFrames).length > 0) cels[layerId] = encodedFrames;
      }
      return {
        id: clip.id,
        name: clip.name,
        fps: clip.fps,
        total_frames: clip.total_frames,
        layer_groups: clip.layer_groups || {},
        poses: clip.poses || {},
        loop: clip.loop === true,
        cels,
      };
    });

    return JSON.stringify({
      version: DOCUMENT_VERSION,
      meta: this.state.meta,
      sheets: this.state.sheets || [],
      colors: this.state.colors.length ? this.state.colors : undefined,
      layers,
      animations,
      activeAnimationId: this.state.activeAnimationId,
    });
  }

  /** The full document, including pixels. Built on demand and cached until the next edit. */
  public getRawJson(): string {
    if (this.jsonDirty || !this.state.rawJson) {
      this.state.rawJson = this.buildJson();
      this.jsonDirty = false;
    }
    return this.state.rawJson;
  }

  /**
   * The document as the WASM engine actually consumes it: metadata, sheets and layer
   * transforms/tracks. `frame_pixels` is deliberately left out because the Rust `Layer`
   * struct does not declare it — shipping pixels means parsing megabytes to discard them.
   */
  public getEngineJson(): string {
    if (!this.engineJsonDirty && this.engineJsonCache) return this.engineJsonCache;
    const layers = this.state.layers.map((layer) => ({
      id: layer.id,
      name: layer.name,
      parent_id: layer.parent_id ?? null,
      z_index: layer.z_index ?? 0,
      visible: layer.visible !== false,
      sheet_id: layer.sheet_id,
      default_frame: layer.default_frame,
      default_transform: layer.default_transform,
      relative_to_parent: layer.relative_to_parent !== false,
      tracks: layer.tracks,
    }));
    this.engineJsonCache = JSON.stringify({
      version: '1.0.0',
      meta: this.state.meta,
      sheets: this.state.sheets || [],
      layers,
    });
    this.engineJsonDirty = false;
    return this.engineJsonCache;
  }

  /**
   * Recomposes one frame from its layers and stamps it so thumbnail caches invalidate
   * exactly when the content changed.
   */
  private recomposeFrame(frameIndex: number): void {
    this.state.frame_pixels[frameIndex] = this.getCompositeFramePixels(frameIndex);
    this.frameRevisions[frameIndex] = (this.frameRevisions[frameIndex] || 0) + 1;
  }

  /** Invalidates every frame stamp; used when frames are inserted, removed or reordered. */
  private invalidateAllFrames(): void {
    this.framesEpoch++;
    this.frameRevisions = {};
  }

  /** Per-frame content stamps, used as thumbnail cache keys. */
  public getFrameRevisions(): number[] {
    const total = Math.max(1, this.state.meta.total_frames || 1);
    const revisions: number[] = new Array(total);
    for (let i = 0; i < total; i++) {
      revisions[i] = this.frameRevisions[i] || 0;
    }
    return revisions;
  }

  /** Structural generation used to isolate thumbnail cache entries. */
  public getFramesEpoch(): number {
    return this.framesEpoch;
  }

  /**
   * Cheap signature of everything the layer tree renders, so the tree is only rebuilt
   * when one of those properties actually changed.
   */
  public getLayersStamp(): string {
    return this.state.layers
      .map(
        (l) =>
          `${l.id}|${l.name}|${l.parent_id ?? ''}|${l.z_index ?? 0}|${l.visible !== false ? 1 : 0}` +
          `|${l.relative_to_parent !== false ? 1 : 0}|${l.rig ? 1 : 0}|${l.default_transform?.opacity ?? 1}|${l.groups?.length ?? 0}`
      )
      .join(';');
  }

  /** Compact signature of all frame stamps, cheap to compare between updates. */
  public getFramesStamp(): string {
    return `${this.framesEpoch}:${this.getFrameRevisions().join(',')}`;
  }

  public getState(): ProjectState {
    return { ...this.state, layers: [...this.state.layers] };
  }

  public subscribe(listener: ProjectListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    if (this.muted) return;
    const s = this.getState();
    this.listeners.forEach((l) => l(s));
  }
}

export const projectService = new ProjectService();
