import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAYBACK_SPEEDS } from '../helpers/palette.helper';

/** An engine with a clip of 100 frames at 12 per second. */
vi.mock('../wasm/index', () => ({
  ensureWasmInitialized: async () => {},
  readFrameBuffer: () => new Float32Array(0),
  SpritemotionWasm: class {
    total_frames = () => 100;
    fps = () => 12;
    item_stride = () => 10;
    layers_json = () => '[]';
    evaluate_frame = () => 0;
    load_project = () => {};
  },
}));

describe('playback speed', () => {
  let tick: (now: number) => void = () => {};

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => { tick = callback; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.spyOn(performance, 'now').mockReturnValue(0);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('offers slower and faster ones, and the usual one', () => {
    expect(PLAYBACK_SPEEDS).toContain(1);
    expect(PLAYBACK_SPEEDS.some((speed) => speed < 1) && PLAYBACK_SPEEDS.some((speed) => speed > 1)).toBe(true);
  });

  it('changes how fast it plays and not the speed of the project', async () => {
    const { animationService } = await import('../services/animation.service');
    await animationService.init('{}');
    animationService.play();
    tick(1000);
    expect(animationService.getState().currentFrame).toBeCloseTo(12);

    animationService.setSpeedMultiplier(0.25);
    tick(2000);
    expect(animationService.getState().currentFrame).toBeCloseTo(15);

    // It stays with another project, and what is saved is as it was.
    await animationService.reloadProject('{ }');
    expect(animationService.getState()).toMatchObject({ fps: 12, speedMultiplier: 0.25, isPlaying: true });
    animationService.pause();
  });
});
