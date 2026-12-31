/** What two frames have in common, as the start of the drawing that goes between them. */
import type { PixelMap } from './cel.helper';

export interface LayerCel {
  pixels: PixelMap;
  visible: boolean;
  /** False for rig parts: their pixels come from a pose and cannot be painted. */
  painted: boolean;
}

/** For each pixel in sight, the layer it is seen on. `cels` go from the bottom to the top. */
function topLayers(cels: LayerCel[]): Map<string, number> {
  const top = new Map<string, number>();
  cels.forEach((cel, i) => {
    if (cel.visible) for (const key of Object.keys(cel.pixels)) top.set(key, i);
  });
  return top;
}

/**
 * The pixels of each layer that are the same in both frames. A pixel that looks the same but
 * is on another layer in the second frame counts too, and stays on the layer of the first.
 */
export function unchangedCels(before: LayerCel[], after: LayerCel[]): PixelMap[] {
  const result = before.map((cel, i) => {
    const kept: PixelMap = {};
    if (cel.painted) {
      for (const [key, color] of Object.entries(cel.pixels)) if (after[i].pixels[key] === color) kept[key] = color;
    }
    return kept;
  });

  const topAfter = topLayers(after);
  for (const [key, i] of topLayers(before)) {
    const j = topAfter.get(key);
    const color = before[i].pixels[key];
    if (j !== undefined && before[i].painted && after[j].painted && after[j].pixels[key] === color) result[i][key] = color;
  }
  return result;
}
