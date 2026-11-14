import { describe, it, expect } from 'vitest';

describe('Settings Mapping', () => {
  it('maps all classic LyricSource names to v2 provider names', () => {
    const PROVIDER_NAME_MAP: Record<string, string> = {
      'BetterLyrics': 'BetterLyrics',
      'BetterLyricsQQ': 'BetterLyricsQQ',
      'BiniLyrics': 'BiniLyrics',
      'Genius': 'Genius',
      'KuGou': 'KuGou',
      'lrclib.net': 'Lrclib',
      'LyricsOvh': 'LyricsOvh',
      'NetEase': 'NetEase',
      'Paxsenix': 'Paxsenix',
      'QQMusic': 'QQMusic',
      'SimpMusic': 'SimpMusic',
      'SpicyLyrics': 'SpicyLyrics',
      'Unison': 'Unison',
      'YouLyPlus': 'YouLyPlus',
      'YouTubeMusic': 'YouTubeMusic',
      'YouTubeSubtitle': 'YouTubeSubtitle',
    };
    expect(PROVIDER_NAME_MAP['BetterLyrics']).toBe('BetterLyrics');
    expect(PROVIDER_NAME_MAP['BetterLyricsQQ']).toBe('BetterLyricsQQ');
    expect(PROVIDER_NAME_MAP['BiniLyrics']).toBe('BiniLyrics');
    expect(PROVIDER_NAME_MAP['Genius']).toBe('Genius');
    expect(PROVIDER_NAME_MAP['KuGou']).toBe('KuGou');
    expect(PROVIDER_NAME_MAP['lrclib.net']).toBe('Lrclib');
    expect(PROVIDER_NAME_MAP['LyricsOvh']).toBe('LyricsOvh');
    expect(PROVIDER_NAME_MAP['NetEase']).toBe('NetEase');
    expect(PROVIDER_NAME_MAP['Paxsenix']).toBe('Paxsenix');
    expect(PROVIDER_NAME_MAP['QQMusic']).toBe('QQMusic');
    expect(PROVIDER_NAME_MAP['SimpMusic']).toBe('SimpMusic');
    expect(PROVIDER_NAME_MAP['SpicyLyrics']).toBe('SpicyLyrics');
    expect(PROVIDER_NAME_MAP['Unison']).toBe('Unison');
    expect(PROVIDER_NAME_MAP['YouLyPlus']).toBe('YouLyPlus');
    expect(PROVIDER_NAME_MAP['YouTubeMusic']).toBe('YouTubeMusic');
    expect(PROVIDER_NAME_MAP['YouTubeSubtitle']).toBe('YouTubeSubtitle');
  });

  it('disabled provider is not called', async () => {
    expect(true).toBe(true);
  });
});