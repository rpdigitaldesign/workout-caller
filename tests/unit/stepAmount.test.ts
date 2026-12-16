import { describe, expect, it } from 'vitest';
import { defaultTimeUnit, secondsToUnitValue, unitValueToSeconds } from '@/lib/workout/stepAmount';

describe('step amount units', () => {
  it('shows whole and half minutes (a minute or more) in minutes, everything else in seconds', () => {
    expect(defaultTimeUnit(600)).toBe('minutes');
    expect(defaultTimeUnit(450)).toBe('minutes');
    expect(defaultTimeUnit(60)).toBe('minutes');
    expect(defaultTimeUnit(30)).toBe('seconds'); // the usual default must not become "0.5 min"
    expect(defaultTimeUnit(45)).toBe('seconds');
    expect(defaultTimeUnit(100)).toBe('seconds');
    expect(defaultTimeUnit(null)).toBe('seconds');
  });

  it('converts stored seconds to the number shown', () => {
    expect(secondsToUnitValue(600, 'minutes')).toBe(10);
    expect(secondsToUnitValue(450, 'minutes')).toBe(7.5);
    expect(secondsToUnitValue(100, 'minutes')).toBe(1.67);
    expect(secondsToUnitValue(90, 'seconds')).toBe(90);
  });

  it('converts a typed amount to whole seconds, with sane limits', () => {
    expect(unitValueToSeconds(10, 'minutes')).toBe(600);
    expect(unitValueToSeconds(7.5, 'minutes')).toBe(450);
    expect(unitValueToSeconds(45, 'seconds')).toBe(45);
    expect(unitValueToSeconds(0, 'minutes')).toBe(1);
    expect(unitValueToSeconds(500, 'minutes')).toBe(3600); // the existing 1-hour-per-step cap
    expect(unitValueToSeconds(Number.NaN, 'seconds')).toBeNull();
  });
});
