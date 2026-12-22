/**
 * Plays the animated logo from the sheets our own PNG + JSON export writes
 * (`examples/logo.spritemotion.json`). Frames are placed by their anchor.
 */
import type { SheetData } from './export.helper';
import sheets from '../assets/logo/logo.json';
import idle from '../assets/logo/idle.png';
import intro from '../assets/logo/intro.png';
import jacks from '../assets/logo/jacks.png';
import wave from '../assets/logo/wave.png';
import wheel from '../assets/logo/wheel.png';

const IMAGES: Record<string, string> = { idle, intro, jacks, wave, wheel };
const ANIMATIONS = sheets.animations as SheetData['animations'];
/** Where the anchor goes in the 32x32 tile, which is the middle of the 48x48 canvas. */
const FEET = { x: 16, y: 40 };
const TRICKS = ['wheel', 'jacks', 'wave'];
const IDLES_BEFORE_WAVE = 4;

/** What plays when a clip ends without anybody asking: idle, with a wave now and then. */
export function nextClip(played: string[]): string {
  const recent = played.slice(-IDLES_BEFORE_WAVE);
  return recent.length === IDLES_BEFORE_WAVE && recent.every((name) => name === 'idle') ? 'wave' : 'idle';
}

export interface LogoPlayer {
  /** Plays the next trick right away. */
  trick(): void;
  stop(): void;
}

export async function playLogo(canvas: HTMLCanvasElement): Promise<LogoPlayer> {
  const context = canvas.getContext('2d')!;
  const images: Record<string, HTMLImageElement> = {};
  await Promise.all(Object.entries(IMAGES).map(async ([name, src]) => {
    images[name] = new Image();
    images[name].src = src;
    await images[name].decode();
  }));

  const draw = (name: string, frame: number) => {
    const { frame_width: width, frame_height: height, columns, anchor } = ANIMATIONS[name];
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(images[name], (frame % columns) * width, Math.floor(frame / columns) * height, width, height,
      FEET.x - anchor.x, FEET.y - anchor.y, width, height);
  };

  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  let timer = 0;
  let played: string[] = [];
  let tricks = 0;

  const play = (name: string) => {
    clearTimeout(timer);
    played = [...played, name].slice(-IDLES_BEFORE_WAVE);
    let frame = 0;
    const step = () => {
      draw(name, frame++);
      timer = window.setTimeout(frame < ANIMATIONS[name].frames ? step : rest, 1000 / ANIMATIONS[name].fps);
    };
    step();
  };
  /** With reduced motion the logo only moves when it is pressed. */
  const rest = () => { if (calm.matches) draw('idle', 0); else play(nextClip(played)); };

  // The welcome screen stays mounted while a project is open: the intro plays each time it
  // comes back, and nothing runs while it is hidden.
  const observer = new IntersectionObserver(([entry]) => {
    clearTimeout(timer);
    if (!entry.isIntersecting) return;
    if (calm.matches) rest(); else play('intro');
  });
  observer.observe(canvas);

  return {
    trick: () => play(TRICKS[tricks++ % TRICKS.length]),
    stop: () => { observer.disconnect(); clearTimeout(timer); },
  };
}
