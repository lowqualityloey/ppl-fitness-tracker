import { describe, expect, it } from 'vitest';
import { formatDrainLabel, measureDrain } from '../../e2e/latency-helpers.js';

/**
 * G-M3-4's drain clock: the page-side `online`/`drained` delta is the measurement, but a missing
 * marker falls back to the Node-side wall clock. The fallback must be visible in the printed
 * label; otherwise a harness delay can be read as a real `online→empty` drain.
 */
describe('G-M3-4 drain clock', () => {
  it('uses the page clock and prints no fallback when both markers exist', () => {
    const measured = measureDrain({ online: 1_000, drained: 1_350 }, 1_900);
    expect(measured).toEqual({ drainMs: 350, usedFallback: false });
    expect(formatDrainLabel(measured.drainMs, measured.usedFallback)).toBe('online→empty=350ms');
  });

  it('uses wall time and labels the fallback when the drained marker is missing', () => {
    const measured = measureDrain({ online: 1_000 }, 1_900);
    expect(measured).toEqual({ drainMs: 1_900, usedFallback: true });
    expect(formatDrainLabel(measured.drainMs, measured.usedFallback)).toBe(
      'online→empty=1900ms (wall-clock fallback; page markers missing)',
    );
  });

  it('uses wall time and labels the fallback when the online marker is missing', () => {
    const measured = measureDrain({ drained: 1_350 }, 1_900);
    expect(measured).toEqual({ drainMs: 1_900, usedFallback: true });
    expect(formatDrainLabel(measured.drainMs, measured.usedFallback)).toBe(
      'online→empty=1900ms (wall-clock fallback; page markers missing)',
    );
  });

  it('uses wall time and labels the fallback when neither marker exists', () => {
    const measured = measureDrain({}, 1_900);
    expect(measured).toEqual({ drainMs: 1_900, usedFallback: true });
    expect(formatDrainLabel(measured.drainMs, measured.usedFallback)).toBe(
      'online→empty=1900ms (wall-clock fallback; page markers missing)',
    );
  });
});
