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

export const SOUNDTRACK_PATTERNS = [
    /\s*[([](?:from\s+(?:the\s+)?(?:movie|film|motion\s+picture|series|soundtrack)?\s*["“'']?[^)"\]]+["”'']?)[)\]]/gi,
    /\s*[([](?:original\s+(?:motion\s+picture\s+)?soundtrack|ost|soundtrack\s+version)[)\]]/gi,
    /\s+-\s+(?:from\s+["“'']?[^"”'']+(?:["”'']|$))/i,
    /\s*[([](?:tamil|telugu|hindi|kannada|malayalam)\s*(?:version)?[)\]]/gi,
];

export interface LyricsQueryVariant {
    artist: string;
    isCleaned: boolean;
    title: string;
}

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

export function forLyricsSearch(
    title: string,
    options: { stripSoundtrack?: boolean } = {},
): string {
    let t = String(title || '');
    for (const re of NOISE_PATTERNS) t = t.replace(re, '');
    if (options.stripSoundtrack) {
        for (const re of SOUNDTRACK_PATTERNS) t = t.replace(re, '');
    }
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

export function generateLyricsQueryVariants(
    rawTitle: string,
    rawArtist: string,
): LyricsQueryVariant[] {
    const variants: LyricsQueryVariant[] = [];
    const seen = new Set<string>();

    const add = (title: string, artist: string, isCleaned: boolean) => {
        const t = (title || '').trim();
        const a = (artist || '').trim();
        if (!t) return;
        const key = `${t.toLowerCase()}|${a.toLowerCase()}`;
        if (!seen.has(key)) {
            seen.add(key);
            variants.push({ artist: a, isCleaned, title: t });
        }
    };

    const cleanTitleCore = forLyricsSearch(rawTitle, { stripSoundtrack: true });
    const cleanTitleStandard = forLyricsSearch(rawTitle, { stripSoundtrack: false });
    const primaryArtist = artistForSearch(rawArtist);
    const cleanArtist = rawArtist.replace(/\s*-\s*Topic$/i, '').trim();

    // 1. Core clean title (soundtrack stripped) + primary artist (Best match for streaming databases)
    add(cleanTitleCore, primaryArtist, true);
    // 2. Core clean title + clean full artist
    add(cleanTitleCore, cleanArtist, true);
    // 3. Standard clean title (with soundtrack) + primary artist
    add(cleanTitleStandard, primaryArtist, false);
    // 4. Standard clean title + clean full artist
    add(cleanTitleStandard, cleanArtist, false);
    // 5. Exact raw inputs
    add(rawTitle, rawArtist, false);

    return variants;
}

export function stripSoundtrackTags(title: string): string {
    let t = String(title || '');
    for (const re of SOUNDTRACK_PATTERNS) {
        t = t.replace(re, '');
    }
    return t.replace(/\s{2,}/g, ' ').trim() || String(title || '').trim();
}
