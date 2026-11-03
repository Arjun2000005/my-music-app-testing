export interface CleanedMetadata {
  rawTitle: string;
  rawArtist: string;
  cleanTitle: string;
  primaryArtist: string;
  cleanArtist: string;
}

export class MetadataCleaner {
  private static JUNK_PATTERNS = [
    /\s*[([{【「]?(?:official\s*(?:music\s*)?video|official\s*audio|music\s*video|lyric\s*video|lyrics\s*video|visualizer|official\s*visualizer|audio\s*track|hd|hq|4k|1080p|720p|remastered|remaster|video\s*clip|clip\s*officiel)[\])}】」]?/gi,
    /\s*[([{【「]?(?:full\s*album|full\s*song|exclusive|premiere|bonus\s*track)[\])}】」]?/gi
  ];

  static sanitizeUnicode(input: string): string {
    if (!input || typeof input !== 'string') return '';
    return input
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/[‘’´`]/g, "'")
      .replace(/[“”]/g, '"')
      .trim();
  }

  static clean(rawTitle: string, rawArtist = ''): CleanedMetadata {
    let title = this.sanitizeUnicode(rawTitle);
    let artist = this.sanitizeUnicode(rawArtist);

    // If title is "Artist - Title", split it
    if (title.includes(' - ')) {
      const parts = title.split(/\s+-\s+/);
      if (parts.length >= 2) {
        const potentialArtist = parts[0]?.trim() || '';
        const potentialTitle = parts.slice(1).join(' - ').trim();

        if (potentialTitle) {
          if (!artist || potentialArtist.toLowerCase().includes(artist.toLowerCase())) {
            artist = potentialArtist;
            title = potentialTitle;
          }
        }
      }
    }

    // Strip junk video/audio tags
    for (const pattern of this.JUNK_PATTERNS) {
      title = title.replace(pattern, '').trim();
    }

    // Scrub channel junk suffixes from artist (like " - Topic", "VEVO")
    artist = artist.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();

    // Primary artist (first before featuring, comma, &)
    const primaryArtistMatch = artist.split(/[,&/]|(\s+feat(?:\.|\s)|ft(?:\.|\s))/i);
    const primaryArtist = (primaryArtistMatch[0] || artist).trim();

    return {
      rawTitle,
      rawArtist,
      cleanTitle: title,
      primaryArtist,
      cleanArtist: artist
    };
  }
}
