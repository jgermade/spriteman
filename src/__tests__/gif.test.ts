import { describe, expect, it } from 'vitest';
import { buildGif, gifScales, lzw } from '../helpers/gif.helper';

/** Independent reader, so the writer is not checked against itself. */
function unlzw(data: Uint8Array, at = 0): { indices: number[]; end: number } {
  const codeSize = data[at++];
  const bytes: number[] = [];
  while (data[at]) {
    bytes.push(...data.subarray(at + 1, at + 1 + data[at]));
    at += data[at] + 1;
  }
  const clear = 1 << codeSize;
  let bits = codeSize + 1;
  let table: number[][] = [];
  let previous: number[] | null = null;
  let position = 0;
  const indices: number[] = [];
  const reset = () => { table = Array.from({ length: clear + 2 }, (_, i) => [i]); bits = codeSize + 1; previous = null; };
  for (;;) {
    let code = 0;
    for (let i = 0; i < bits; i++, position++) code |= ((bytes[position >> 3] >> (position & 7)) & 1) << i;
    if (code === clear) { reset(); continue; }
    if (code === clear + 1) return { indices, end: at + 1 };
    const run: number[] = table[code] ?? [...previous!, previous![0]];
    for (const index of run) indices.push(index);
    if (previous && table.length < 4096) table.push([...previous, run[0]]);
    if (table.length === 1 << bits && bits < 12) bits++;
    previous = run;
  }
}

function read(gif: Uint8Array) {
  const u16 = (i: number) => gif[i] | (gif[i + 1] << 8);
  const width = u16(6);
  const height = u16(8);
  const size = 2 << (gif[10] & 7);
  const color = (i: number) => '#' + [0, 1, 2].map((c) => gif[13 + i * 3 + c].toString(16).padStart(2, '0')).join('');
  let at = 13 + size * 3;
  let loop = false;
  let control = { dispose: 0, delay: 0, transparent: 0 };
  let screen: Array<string | null> = Array(width * height).fill(null);
  const frames: Array<{ delay: number; box: number[]; screen: Array<string | null> }> = [];
  while (gif[at] !== 0x3b) {
    if (gif[at] === 0x21 && gif[at + 1] === 0xff) { loop = true; at += 19; continue; }
    if (gif[at] === 0x21) { control = { dispose: gif[at + 3] >> 2, delay: u16(at + 4), transparent: gif[at + 6] }; at += 8; continue; }
    const box = [u16(at + 1), u16(at + 3), u16(at + 5), u16(at + 7)];
    const { indices, end } = unlzw(gif, at + 10);
    expect(indices).toHaveLength(box[2] * box[3]);
    const shown = [...screen];
    indices.forEach((index, i) => {
      if (index !== control.transparent) shown[(box[1] + Math.floor(i / box[2])) * width + box[0] + (i % box[2])] = color(index);
    });
    frames.push({ delay: control.delay, box, screen: shown });
    screen = control.dispose === 2 ? Array(width * height).fill(null) : shown;
    at = end;
  }
  return { width, height, loop, frames };
}

const clip = (frames: Array<Record<string, string>>, fps = 12, size = 4) => ({ name: 'x', width: size, height: size, fps, frames });

describe('gif', () => {
  it('compresses and restores any data, past the point where the table fills up', () => {
    let seed = 7;
    const noise = Uint8Array.from({ length: 40000 }, () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16 & 15);
    expect(unlzw(lzw(noise, 4)).indices).toEqual([...noise]);
    // Every length, so that every change of code width is crossed right at the end too.
    for (let length = 1; length < 300; length++) {
      const part = noise.subarray(0, length).map((v) => v & 3);
      expect(unlzw(lzw(part, 2)).indices).toEqual([...part]);
    }
  });

  it('keeps colours, transparency and scale, wiping each frame', () => {
    const gif = read(buildGif(clip([{ '0,0': '#aa272c' }, { '3,2': '#00ff00', '1,1': '#0000ff40' }]), { scale: 2, background: null, loop: true }));
    expect([gif.width, gif.height, gif.loop]).toEqual([8, 8, true]);
    expect(gif.frames[0].screen.filter(Boolean)).toEqual(Array(4).fill('#aa272c'));
    expect(gif.frames[1].screen.map((c, i) => (c ? [i % 8, Math.floor(i / 8), c] : 0)).filter(Boolean))
      .toEqual([[6, 4, '#00ff00'], [7, 4, '#00ff00'], [6, 5, '#00ff00'], [7, 5, '#00ff00']]);
  });

  it('blends over a background and stores only what changes', () => {
    const gif = read(buildGif(clip([{ '0,0': '#000000' }, { '1,1': '#00000080' }]), { scale: 1, background: '#ffffff', loop: false }));
    expect(gif.loop).toBe(false);
    expect(gif.frames[1].box).toEqual([0, 0, 2, 2]);
    expect(gif.frames[1].screen[0]).toBe('#ffffff');
    expect(gif.frames[1].screen[5]).toBe('#7f7f7f');
  });

  it('keeps time without drift and merges repeated frames', () => {
    const still = { '0,0': '#ffffff' };
    const frames = Array.from({ length: 12 }, (_, i) => (i < 6 ? still : { [`${i % 4},1`]: '#ff0000' }));
    const gif = read(buildGif(clip([...frames, {}]), { scale: 1, background: null, loop: true }));
    expect(gif.frames).toHaveLength(8);
    expect(gif.frames[0].delay).toBe(50);
    expect(gif.frames.slice(0, 7).reduce((sum, f) => sum + f.delay, 0)).toBe(100);
    expect(gif.frames[7].screen.every((c) => c === null)).toBe(true);
  });

  it('fits more colours than a gif can hold', () => {
    const pixels: Record<string, string> = {};
    for (let i = 0; i < 400; i++) pixels[`${i % 20},${Math.floor(i / 20)}`] = `#${(i * 40000).toString(16).padStart(6, '0')}`;
    const { screen } = read(buildGif(clip([pixels], 12, 20), { scale: 1, background: null, loop: true })).frames[0];
    expect(screen.every(Boolean)).toBe(true);
    expect(new Set(screen).size).toBe(255);
  });

  it('suggests a scale that is easy to see', () => {
    expect(gifScales(16, 16).best).toBe(16);
    expect(gifScales(64, 64).best).toBe(8);
    expect(gifScales(128, 128)).toEqual({ scales: [1, 2, 3, 4, 6, 8], best: 4 });
  });
});
