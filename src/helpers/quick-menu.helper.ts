/** With fewer colours than this there is room for the ones of the palette too. */
const ENOUGH = 11;

/**
 * Colours offered next to the pointer: the ones of the drawing and the project, always in the
 * order of the palette so that each stays in its place. The base palette completes a short list.
 */
export function quickColors(used: Iterable<string>, base: string[], own: string[]): string[] {
  const seen = new Set([...used].map((color) => color.toLowerCase()));
  const known = [...new Set([...base, ...own].map((color) => color.toLowerCase()))];
  const mine = new Set(own.map((color) => color.toLowerCase()));
  const list = [...known.filter((color) => seen.has(color) || mine.has(color)), ...[...seen].filter((color) => !known.includes(color)).sort()];
  return [...list, ...known.filter((color) => !list.includes(color)).slice(0, Math.max(0, ENOUGH - list.length))];
}
