export interface CleanedMetadata {
    cleanArtist: string;
    cleanTitle: string;
    primaryArtist: string;
    rawArtist: string;
    rawTitle: string;
}

export const NOISE_PATTERNS = [
    /\s*[([](?:feat\.?|ft\.?|featuring|with)\s[^)\]]*[)\]]/gi,
    /\s*[([][^)\]]*(?:official|video|audio|lyrics?|visuali[sz]er|music video|mv|hd|hq|4k)[^)\]]*[)\]]/gi,
    /\s*[([][^)\]]*(?:remaster(?:ed)?|re-?recorded|explicit|clean|radio edit|single version|album version|mono|stereo)[^)\]]*[)\]]/gi,
    /\s+-\s+(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?$/i,
    /\s+-\s+(?:single|radio edit|album version|explicit|clean)$/i,
    /\s+(?:feat\.?|ft\.?)\s.*$/i,
];

export function artistForSearch(artist: string, keepCommaArtists: string[] = []): string {
    const a = String(artist || '').trim();
    if (!a) return a;
    if (keepCommaArtists.some((k) => k && k.toLowerCase() === a.toLowerCase())) return a;
    return (
        a
            .split(/\s*(?:,|;|&|\s+x\s+|\s+\/\s+|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b)\s*/i)[0]
            .trim() || a
    );
}

export function forLyricsSearch(title: string): string {
    let t = String(title || '');
    for (const re of NOISE_PATTERNS) t = t.replace(re, '');
    return t.replace(/\s{2,}/g, ' ').trim() || String(title || '').trim();
}

export class MetadataCleaner {
    private static JUNK_PATTERNS = [
        /\s*[([{【「]?(?:official\s*(?:music\s*)?video|official\s*audio|music\s*video|lyric\s*video|lyrics\s*video|visualizer|official\s*visualizer|audio\s*track|hd|hq|4k|1080p|720p|remastered|remaster|video\s*clip|clip\s*officiel)[\])}】」]?/gi,
        /\s*[([{【「]?(?:full\s*album|full\s*song|exclusive|premiere|bonus\s*track)[\])}】」]?/gi,
    ];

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

        // Strip junk video/audio tags and noise patterns (matching Lokal)
        for (const pattern of this.JUNK_PATTERNS) {
            title = title.replace(pattern, '').trim();
        }
        title = forLyricsSearch(title);

        // Scrub channel junk suffixes from artist (like " - Topic", "VEVO")
        artist = artist
            .replace(/\s*-\s*Topic$/i, '')
            .replace(/VEVO$/i, '')
            .trim();

        // Primary artist (first before featuring, comma, &)
        const primaryArtist = artistForSearch(artist);

        return {
            cleanArtist: artist,
            cleanTitle: title,
            primaryArtist,
            rawArtist,
            rawTitle,
        };
    }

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
}
