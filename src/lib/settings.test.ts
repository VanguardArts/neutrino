import { describe, expect, it } from 'vitest';
import { clampEqGain, clampPreamp, restoreSettings } from './settings';

describe('restoreSettings', () => {
  it('fills defaults for an empty blob', () => {
    expect(restoreSettings({})).toEqual({
      folders: [],
      mode: 'normal',
      theme: 'dark',
      accent: 'violet',
      seekStepSecs: 5,
      volume: 0.9,
      eq: null,
      replayGainMode: 'off',
      replayGainPreamp: 0,
      autoUpdateCheck: true,
      panel: { nowPlaying: true, details: true, split: 0.6 },
      sort: { key: 'artist', descending: false },
      browse: 'tracks',
    });
  });

  it('keeps valid values', () => {
    const r = restoreSettings({
      folders: ['/m'],
      mode: 'shuffle',
      theme: 'light',
      accent: 'rose',
      seekStepSecs: 0.5,
      volume: 0,
      eqGains: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      eqEnabled: true,
      replayGainMode: 'album',
      replayGainPreamp: -3,
    });
    expect(r.folders).toEqual(['/m']);
    expect(r.volume).toBe(0); // muted is a valid saved volume
    expect(r.seekStepSecs).toBe(0.5);
    expect(r.eq).toEqual({ gains: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], enabled: true });
    expect(r.replayGainMode).toBe('album');
    expect(r.accent).toBe('rose');
    expect(restoreSettings({ autoUpdateCheck: false }).autoUpdateCheck).toBe(false);
  });

  it('rejects malformed fields individually', () => {
    const r = restoreSettings({
      seekStepSecs: -1,
      eqGains: [1, 2],
      replayGainMode: 'loud' as never,
      accent: 'chartreuse' as never,
      volume: 'x' as never,
    });
    expect(r.seekStepSecs).toBe(5);
    expect(r.eq).toBeNull();
    expect(r.replayGainMode).toBe('off');
    expect(r.accent).toBe('violet');
    expect(r.volume).toBe(0.9);
  });
});

describe('clamps', () => {
  it('bounds EQ gains and pre-amp', () => {
    expect(clampEqGain(20)).toBe(12);
    expect(clampEqGain(-20)).toBe(-12);
    expect(clampEqGain(3)).toBe(3);
    expect(clampPreamp(25)).toBe(20);
    expect(clampPreamp(-25)).toBe(-20);
  });
});
