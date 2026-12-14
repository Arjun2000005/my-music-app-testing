import type {
    Album,
    AlbumItem,
    Artist,
    ArtistItem,
    PlaylistItem,
    SearchResult,
    SearchSuggestionsResult,
    SearchSummary,
    SearchSummaryResult,
    SongItem,
    YTItem,
} from '../../../types/music.types';

import {
    cleanText,
    extractAlbum,
    extractArtists,
    extractThumbnail,
    isExplicit,
    parseDurationSeconds,
    runsToText,
    splitRunsBySeparator,
} from './helpers';

const ALBUM_TYPE_LABELS = new Set(['album', 'audiobook', 'compilation', 'ep', 'live', 'single']);

const PLAYLIST_TYPE_LABELS = new Set([
    'community playlist',
    'featured playlist',
    'mix',
    'playlist',
    'radio',
]);

const GENERIC_SHELF_TITLES = new Set([
    'albums',
    'artists',
    'community playlists',
    'featured playlists',
    'more from youtube',
    'playlists',
    'results',
    'songs',
    'top result',
    'videos',
]);

function isCountOrStatsText(text: string): boolean {
    const trimmed = text.trim();
    if (!trimmed) return false;
    return (
        /\d/.test(trimmed) &&
        /\b(views?|plays?|listeners?|monthly listeners?|monthly audience|subscribers?|songs?|tracks?|videos?|items?|episodes?)\b/i.test(
            trimmed,
        )
    );
}

function parseAlbumGroupMeta(groups: any[][]): { artists: Artist[]; year: null | number } {
    let year: null | number = null;
    let artists: Artist[] = [];

    for (const group of groups) {
        const text = cleanText(runsToText(group));
        if (!text) continue;
        const lower = text.toLowerCase();

        if (!group.some((r) => Boolean(r?.navigationEndpoint)) && ALBUM_TYPE_LABELS.has(lower)) {
            continue;
        }
        if (/^\d{4}$/.test(text) && !group.some((r) => Boolean(r?.navigationEndpoint))) {
            if (year === null) {
                year = parseInt(text, 10) || null;
            }
            continue;
        }
        if (isCountOrStatsText(text) && !group.some((r) => Boolean(r?.navigationEndpoint))) {
            continue;
        }
        if (artists.length === 0) {
            const candidate = extractArtists(group);
            if (candidate.length > 0) {
                artists = candidate;
            }
        }
    }

    return { artists, year };
}

function parseArtistSubscriberText(groups: any[][]): null | string {
    for (const group of groups) {
        const text = cleanText(runsToText(group));
        if (!text || text.toLowerCase() === 'artist') continue;
        return text;
    }
    return null;
}

function parsePlaylistGroupMeta(groups: any[][]): {
    author: Artist | null;
    songCountText: null | string;
} {
    let author: Artist | null = null;
    let songCountText: null | string = null;

    for (const group of groups) {
        const text = cleanText(runsToText(group));
        if (!text) continue;
        const lower = text.toLowerCase();

        if (!group.some((r) => Boolean(r?.navigationEndpoint)) && PLAYLIST_TYPE_LABELS.has(lower)) {
            continue;
        }
        if (isCountOrStatsText(text) && !group.some((r) => Boolean(r?.navigationEndpoint))) {
            if (!songCountText) {
                songCountText = text;
            }
            continue;
        }
        if (!author) {
            const candidate = extractArtists(group);
            if (candidate.length > 0) {
                author = candidate[0];
            }
        }
    }

    return { author, songCountText };
}

export const parseMusicResponsiveListItem = (renderer: any): null | YTItem => {
    if (!renderer) return null;

    const flexColumns = renderer.flexColumns || [];
    const firstCol = flexColumns[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
    const secondCol = flexColumns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
    const thirdCol = flexColumns[2]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;

    const title = runsToText(firstCol);
    if (!title) return null;

    const thumbnail =
        extractThumbnail(renderer.thumbnail) || extractThumbnail(renderer.thumbnailRenderer);

    const videoId =
        renderer.playlistItemData?.videoId ||
        renderer.navigationEndpoint?.watchEndpoint?.videoId ||
        firstCol?.[0]?.navigationEndpoint?.watchEndpoint?.videoId ||
        renderer.doubleTapEndpoint?.watchEndpoint?.videoId ||
        renderer.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
            ?.playNavigationEndpoint?.watchEndpoint?.videoId;

    const navEndpoint = renderer.navigationEndpoint || firstCol?.[0]?.navigationEndpoint;
    const browseId =
        renderer.navigationEndpoint?.browseEndpoint?.browseId ||
        firstCol?.[0]?.navigationEndpoint?.browseEndpoint?.browseId;

    const pageType =
        renderer.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs
            ?.browseEndpointContextMusicConfig?.pageType ||
        navEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs
            ?.browseEndpointContextMusicConfig?.pageType;

    const explicit = isExplicit(renderer.badges);
    const secondaryGroups = splitRunsBySeparator(secondCol);
    const thirdGroups = splitRunsBySeparator(thirdCol);
    const combinedGroups = [...secondaryGroups, ...thirdGroups];

    const isAlbumGroup = (group: any[] | undefined) =>
        Array.isArray(group) && group.some((run) => Boolean(extractAlbum(run)));

    const isMetadataOnlyGroup = (group: any[] | undefined) => {
        if (!Array.isArray(group) || group.length === 0) return true;
        if (group.some((run) => Boolean(run?.navigationEndpoint))) return false;
        const text = runsToText(group).trim().toLowerCase();
        if (!text) return true;
        if (parseDurationSeconds(text) !== null) return true;
        if (
            /^[\d.,]+\s*[kmb]?\s*(views|plays|listeners|monthly listeners|subscribers)$/i.test(text)
        ) {
            return true;
        }
        if (/^\d{4}$/.test(text)) return true;
        return ['album', 'ep', 'episode', 'podcast', 'single', 'song', 'track', 'video'].includes(
            text,
        );
    };

    // If item is a Song or Video
    if (videoId) {
        let groupOffset = 0;
        const firstGroupText = secondaryGroups[0]?.[0]?.text?.toLowerCase()?.trim();
        while (
            groupOffset < combinedGroups.length &&
            isMetadataOnlyGroup(combinedGroups[groupOffset])
        ) {
            groupOffset += 1;
        }

        const primaryArtistGroup =
            groupOffset < combinedGroups.length && !isAlbumGroup(combinedGroups[groupOffset])
                ? combinedGroups[groupOffset]
                : [];
        let artists = extractArtists(primaryArtistGroup);

        // Scan remaining secondary/third column groups if first candidate yielded no artists
        if (artists.length === 0) {
            for (const group of combinedGroups) {
                if (isAlbumGroup(group) || isMetadataOnlyGroup(group)) continue;
                const candidate = extractArtists(group);
                if (candidate.length > 0) {
                    artists = candidate;
                    break;
                }
            }
        }

        // Scan explicit artist navigation runs across remaining flexColumns
        if (artists.length === 0 && flexColumns.length > 1) {
            const artistRuns: any[] = [];
            for (let i = 1; i < flexColumns.length; i++) {
                const colRuns =
                    flexColumns[i]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
                for (const run of colRuns) {
                    const bId = run?.navigationEndpoint?.browseEndpoint?.browseId;
                    const bPageType =
                        run?.navigationEndpoint?.browseEndpoint
                            ?.browseEndpointContextSupportedConfigs
                            ?.browseEndpointContextMusicConfig?.pageType;
                    if (
                        bId &&
                        (bId.startsWith('UC') ||
                            bId.startsWith('FEmusic_library_privately_owned_artist') ||
                            bPageType === 'MUSIC_PAGE_TYPE_ARTIST')
                    ) {
                        artistRuns.push(run);
                    }
                }
            }
            if (artistRuns.length > 0) {
                artists = extractArtists(artistRuns);
            }
        }

        // Fallback: check menu for ARTIST icon if artists is empty
        if (!artists || artists.length === 0) {
            const menuItems = renderer.menu?.menuRenderer?.items;
            const artistMenuItem = menuItems?.find(
                (m: any) => m.menuNavigationItemRenderer?.icon?.iconType === 'ARTIST',
            );
            const artistBrowseId =
                artistMenuItem?.menuNavigationItemRenderer?.navigationEndpoint?.browseEndpoint
                    ?.browseId;
            if (artistBrowseId) {
                const artistText = runsToText(
                    artistMenuItem?.menuNavigationItemRenderer?.text?.runs,
                );
                const name =
                    artistText && artistText.toLowerCase() !== 'go to artist'
                        ? cleanText(artistText)
                        : '';
                if (name) {
                    artists = [{ id: artistBrowseId, name }];
                }
            }
        }

        let album: Album | null = null;
        const albumGroup =
            combinedGroups[groupOffset + 1] && !isMetadataOnlyGroup(combinedGroups[groupOffset + 1])
                ? combinedGroups[groupOffset + 1]
                : combinedGroups.find((g) => isAlbumGroup(g));
        if (albumGroup) {
            for (const run of albumGroup) {
                const extracted = extractAlbum(run);
                if (extracted) {
                    album = extracted;
                    break;
                }
            }
        }

        // Artist Top Songs & playlist rows place the album column in flexColumns[2..N]
        if (!album && flexColumns.length > 2) {
            for (let i = 2; i < flexColumns.length && !album; i++) {
                const colRuns =
                    flexColumns[i]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
                for (const run of colRuns) {
                    const extracted = extractAlbum(run);
                    if (extracted) {
                        album = extracted;
                        break;
                    }
                }
            }
        }

        // Collect fallback unlinked album text (appearing after artist group, excluding duration/plays/year)
        const artistNameSet = new Set(artists.map((a) => a.name.toLowerCase()));
        let unlinkedAlbumName = '';
        for (let i = groupOffset + 1; i < combinedGroups.length; i++) {
            const group = combinedGroups[i];
            if (isMetadataOnlyGroup(group)) continue;
            const candidate = cleanText(runsToText(group));
            if (!candidate) continue;
            if (artistNameSet.has(candidate.toLowerCase())) continue;
            if (isCountOrStatsText(candidate)) continue;
            if (parseDurationSeconds(candidate) !== null) continue;
            unlinkedAlbumName = candidate;
            break;
        }

        // Also check menu for ALBUM icon if not found in runs
        if (!album) {
            const menuItems = renderer.menu?.menuRenderer?.items;
            const albumMenuItem = menuItems?.find(
                (m: any) => m.menuNavigationItemRenderer?.icon?.iconType === 'ALBUM',
            );
            const albumBrowseId =
                albumMenuItem?.menuNavigationItemRenderer?.navigationEndpoint?.browseEndpoint
                    ?.browseId;
            if (albumBrowseId) {
                const albumText = runsToText(albumMenuItem?.menuNavigationItemRenderer?.text?.runs);
                const explicitMenuName =
                    albumText && albumText.toLowerCase() !== 'go to album'
                        ? cleanText(albumText)
                        : '';
                album = {
                    id: albumBrowseId,
                    name: explicitMenuName || unlinkedAlbumName,
                };
            }
        }

        if (!album && unlinkedAlbumName) {
            album = {
                id: null,
                name: unlinkedAlbumName,
            };
        }

        const fixedColumns = renderer.fixedColumns || [];
        let fixedDurationText: null | string = null;
        let fixedDuration: null | number = null;
        for (const fc of fixedColumns) {
            const colRuns = fc?.musicResponsiveListItemFixedColumnRenderer?.text?.runs;
            const text = runsToText(colRuns);
            const parsed = parseDurationSeconds(text);
            if (parsed !== null) {
                fixedDuration = parsed;
                fixedDurationText = text;
                break;
            }
        }

        const lengthText = runsToText(renderer.lengthText?.runs);
        const lengthDuration = parseDurationSeconds(lengthText);

        let secondaryDurationText: null | string = null;
        let secondaryDuration: null | number = null;
        for (let i = secondaryGroups.length - 1; i >= 0; i--) {
            const groupText = runsToText(secondaryGroups[i]);
            const parsed = parseDurationSeconds(groupText);
            if (parsed !== null) {
                secondaryDuration = parsed;
                secondaryDurationText = groupText;
                break;
            }
        }

        let flexDurationText: null | string = null;
        let flexDuration: null | number = null;
        if (flexColumns.length > 2) {
            for (let i = flexColumns.length - 1; i >= 2; i--) {
                const colRuns =
                    flexColumns[i]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
                const text = runsToText(colRuns);
                const parsed = parseDurationSeconds(text);
                if (parsed !== null) {
                    flexDuration = parsed;
                    flexDurationText = text;
                    break;
                }
            }
        }

        const duration =
            fixedDuration ?? lengthDuration ?? secondaryDuration ?? flexDuration ?? null;
        const durationText =
            fixedDurationText || lengthText || secondaryDurationText || flexDurationText || null;

        const musicVideoType =
            renderer.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
                ?.playNavigationEndpoint?.watchEndpoint?.watchEndpointMusicSupportedConfigs
                ?.watchEndpointMusicConfig?.musicVideoType ||
            renderer.navigationEndpoint?.watchEndpoint?.watchEndpointMusicSupportedConfigs
                ?.watchEndpointMusicConfig?.musicVideoType ||
            renderer.navigationEndpoint?.watchPlaylistEndpoint?.watchEndpointMusicSupportedConfigs
                ?.watchEndpointMusicConfig?.musicVideoType ||
            renderer.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
                ?.playNavigationEndpoint?.watchPlaylistEndpoint?.watchEndpointMusicSupportedConfigs
                ?.watchEndpointMusicConfig?.musicVideoType;

        const isVideoSong =
            (musicVideoType != null && musicVideoType !== 'MUSIC_VIDEO_TYPE_ATV') ||
            firstGroupText === 'video';

        const song: SongItem = {
            album,
            artists,
            duration,
            durationText: durationText || null,
            explicit,
            id: videoId,
            isVideoSong,
            shareLink: `https://music.youtube.com/watch?v=${videoId}`,
            thumbnail: thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            title: cleanText(title),
            type: 'song',
        };
        return song;
    }

    // If item is an Album
    if (browseId && (browseId.startsWith('MPREb_') || pageType === 'MUSIC_PAGE_TYPE_ALBUM')) {
        const { artists, year } = parseAlbumGroupMeta(combinedGroups);

        const albumItem: AlbumItem = {
            artists,
            browseId,
            explicit,
            id: browseId,
            playlistId:
                renderer.navigationEndpoint?.browseEndpoint?.browseId ||
                firstCol?.[0]?.navigationEndpoint?.browseEndpoint?.browseId ||
                '',
            shareLink: `https://music.youtube.com/browse/${browseId}`,
            thumbnail,
            title: cleanText(title),
            type: 'album',
            year,
        };
        return albumItem;
    }

    // If item is an Artist
    if (
        browseId &&
        (browseId.startsWith('UC') ||
            browseId.startsWith('FEmusic_library_privately_owned_artist') ||
            pageType === 'MUSIC_PAGE_TYPE_ARTIST')
    ) {
        const subscriberCountText = parseArtistSubscriberText(combinedGroups);
        const artistItem: ArtistItem = {
            id: browseId,
            shareLink: `https://music.youtube.com/channel/${browseId}`,
            subscriberCountText,
            thumbnail,
            title: cleanText(title),
            type: 'artist',
        };
        return artistItem;
    }

    // If item is a Playlist
    if (
        browseId &&
        (browseId.startsWith('VL') ||
            browseId.startsWith('PL') ||
            browseId.startsWith('RDCLAK') ||
            pageType === 'MUSIC_PAGE_TYPE_PLAYLIST')
    ) {
        const playlistId = browseId.replace(/^VL/, '');
        const { author, songCountText } = parsePlaylistGroupMeta(combinedGroups);

        const playlistItem: PlaylistItem = {
            author,
            id: playlistId,
            shareLink: `https://music.youtube.com/playlist?list=${playlistId}`,
            songCountText,
            thumbnail,
            title: cleanText(title),
            type: 'playlist',
        };
        return playlistItem;
    }

    return null;
};

export const parseSearchResult = (data: any): SearchResult => {
    const items: YTItem[] = [];
    let continuation: null | string = null;

    // Case 1: Continuation response from musicShelfContinuation
    const continuationShelf = data?.continuationContents?.musicShelfContinuation;
    if (continuationShelf) {
        if (Array.isArray(continuationShelf.contents)) {
            for (const item of continuationShelf.contents) {
                const parsed = parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
                if (parsed) items.push(parsed);
            }
        }
        continuation =
            continuationShelf.continuations?.[0]?.nextContinuationData?.continuation || null;
        return { continuation, items };
    }

    // Case 2: Initial search response with tabbedSearchResultsRenderer
    const tabs = data?.contents?.tabbedSearchResultsRenderer?.tabs;
    const sectionContents = tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];

    for (const section of sectionContents) {
        const shelf = section.musicShelfRenderer || section.musicCardShelfRenderer;
        if (shelf) {
            if (shelf.continuations) {
                continuation = shelf.continuations?.[0]?.nextContinuationData?.continuation || null;
            }

            const rawShelfTitle = cleanText(
                runsToText(shelf.header?.musicCardShelfHeaderBasicRenderer?.title?.runs) ||
                    runsToText(shelf.title?.runs),
            );
            const shelfArtistId =
                shelf.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || null;
            const isArtistShelf =
                Boolean(shelfArtistId?.startsWith('UC')) ||
                (Boolean(rawShelfTitle) && !GENERIC_SHELF_TITLES.has(rawShelfTitle.toLowerCase()));

            const contents = shelf.contents || [];
            for (const item of contents) {
                const parsed = parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
                if (parsed) {
                    if (
                        'type' in parsed &&
                        parsed.type === 'song' &&
                        (!parsed.artists || parsed.artists.length === 0) &&
                        isArtistShelf &&
                        rawShelfTitle
                    ) {
                        parsed.artists = [{ id: shelfArtistId, name: rawShelfTitle }];
                    }
                    items.push(parsed);
                }
            }
        }
    }

    return { continuation, items };
};

export const parseSearchSuggestions = (data: any): SearchSuggestionsResult => {
    const sections = data?.contents || [];

    const queries: string[] = [];
    const recommendedItems: YTItem[] = [];

    for (const s of sections) {
        const contents = s?.searchSuggestionsSectionRenderer?.contents || [];
        for (const c of contents) {
            if (c.searchSuggestionRenderer) {
                const runs = c.searchSuggestionRenderer.suggestion?.runs;
                const text = runsToText(runs);
                if (text && !queries.includes(text)) queries.push(text);
            } else if (c.historySuggestionRenderer) {
                const runs = c.historySuggestionRenderer.suggestion?.runs;
                const text = runsToText(runs);
                if (text && !queries.includes(text)) queries.push(text);
            } else if (c.musicResponsiveListItemRenderer) {
                const parsed = parseMusicResponsiveListItem(c.musicResponsiveListItemRenderer);
                if (parsed) recommendedItems.push(parsed);
            }
        }
    }

    return { queries, recommendedItems };
};

export const parseMusicCardShelf = (card: any): null | YTItem => {
    if (!card) return null;

    const title = runsToText(card.title?.runs);
    if (!title) return null;

    const thumbnail = extractThumbnail(card.thumbnail) || extractThumbnail(card.thumbnailRenderer);

    const onTap = card.onTap || {};
    const watchVideoId = onTap.watchEndpoint?.videoId;
    const browseId = onTap.browseEndpoint?.browseId;
    const pageType =
        onTap.browseEndpoint?.browseEndpointContextSupportedConfigs
            ?.browseEndpointContextMusicConfig?.pageType;

    const subtitleGroups = splitRunsBySeparator(card.subtitle?.runs);
    const explicit = isExplicit(card.subtitleBadges);

    // If it has watchEndpoint, it is a Song or Video
    if (watchVideoId) {
        let groupOffset = 0;
        const firstGroupText = subtitleGroups[0]?.[0]?.text?.toLowerCase()?.trim();
        if (
            firstGroupText === 'song' ||
            firstGroupText === 'video' ||
            firstGroupText === 'episode'
        ) {
            groupOffset = 1;
        }

        const artistRuns = subtitleGroups[groupOffset] || [];
        const artists = extractArtists(artistRuns);

        let album: Album | null = null;
        const albumGroup = subtitleGroups[groupOffset + 1];
        if (albumGroup) {
            for (const run of albumGroup) {
                const extracted = extractAlbum(run);
                if (extracted) {
                    album = extracted;
                    break;
                }
            }
        }

        // Also check card buttons/menu for ALBUM icon if not found in runs
        if (!album) {
            const buttons = card.buttons || [];
            const albumBtn = buttons.find(
                (b: any) =>
                    b.buttonRenderer?.icon?.iconType === 'ALBUM' ||
                    b.menuNavigationItemRenderer?.icon?.iconType === 'ALBUM',
            );
            const albumBrowseId =
                albumBtn?.buttonRenderer?.command?.browseEndpoint?.browseId ||
                albumBtn?.menuNavigationItemRenderer?.navigationEndpoint?.browseEndpoint?.browseId;
            if (albumBrowseId) {
                album = { id: albumBrowseId, name: cleanText(title) };
            }
        }

        let duration: null | number = null;
        let durationText: null | string = null;
        for (let i = subtitleGroups.length - 1; i >= 0; i--) {
            const groupText = runsToText(subtitleGroups[i]);
            const parsed = parseDurationSeconds(groupText);
            if (parsed !== null) {
                duration = parsed;
                durationText = groupText;
                break;
            }
        }

        const isVideoSong =
            (onTap.musicVideoType != null && onTap.musicVideoType !== 'MUSIC_VIDEO_TYPE_ATV') ||
            firstGroupText === 'video';

        return {
            album,
            artists,
            duration,
            durationText,
            explicit,
            id: watchVideoId,
            isVideoSong,
            shareLink: `https://music.youtube.com/watch?v=${watchVideoId}`,
            thumbnail: thumbnail || `https://i.ytimg.com/vi/${watchVideoId}/hqdefault.jpg`,
            title: cleanText(title),
            type: 'song',
        };
    }

    // If browseId is an Artist
    if (
        browseId &&
        (browseId.startsWith('UC') ||
            browseId.startsWith('FEmusic_library_privately_owned_artist') ||
            pageType === 'MUSIC_PAGE_TYPE_ARTIST')
    ) {
        const subscriberCountText = parseArtistSubscriberText(subtitleGroups);
        return {
            id: browseId,
            shareLink: `https://music.youtube.com/channel/${browseId}`,
            subscriberCountText,
            thumbnail,
            title: cleanText(title),
            type: 'artist',
        };
    }

    // If browseId is an Album
    if (browseId && (browseId.startsWith('MPREb_') || pageType === 'MUSIC_PAGE_TYPE_ALBUM')) {
        const { artists, year } = parseAlbumGroupMeta(subtitleGroups);
        return {
            artists,
            browseId,
            explicit,
            id: browseId,
            playlistId:
                card.buttons?.find((b: any) => b.buttonRenderer?.command?.watchPlaylistEndpoint)
                    ?.buttonRenderer?.command?.watchPlaylistEndpoint?.playlistId || '',
            shareLink: `https://music.youtube.com/browse/${browseId}`,
            thumbnail,
            title: cleanText(title),
            type: 'album',
            year,
        };
    }

    // If browseId is a Playlist
    if (
        browseId &&
        (browseId.startsWith('VL') ||
            browseId.startsWith('PL') ||
            browseId.startsWith('RDCLAK') ||
            pageType === 'MUSIC_PAGE_TYPE_PLAYLIST')
    ) {
        const playlistId = browseId.replace(/^VL/, '');
        const { author, songCountText } = parsePlaylistGroupMeta(subtitleGroups);
        return {
            author,
            id: playlistId,
            shareLink: `https://music.youtube.com/playlist?list=${playlistId}`,
            songCountText,
            thumbnail,
            title: cleanText(title),
            type: 'playlist',
        };
    }

    return null;
};

export const parseSearchSummary = (data: any): SearchSummaryResult => {
    const contents =
        data?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents || [];

    let topResult: null | YTItem = null;
    const rawShelves: SearchSummary[] = [];
    const flatItems: YTItem[] = [];

    for (const section of contents) {
        // 1. MusicCardShelfRenderer (Top result)
        if (section.musicCardShelfRenderer) {
            const card = section.musicCardShelfRenderer;
            const parsedTop = parseMusicCardShelf(card);
            if (parsedTop && !topResult) {
                topResult = parsedTop;
            }

            const cardItems: YTItem[] = [];
            if (parsedTop) {
                cardItems.push(parsedTop);
            }
            if (Array.isArray(card.contents)) {
                for (const c of card.contents) {
                    const parsed = parseMusicResponsiveListItem(c.musicResponsiveListItemRenderer);
                    if (parsed && !cardItems.some((i) => i.id === parsed.id)) {
                        if (
                            parsed.type === 'song' &&
                            (!parsed.artists || parsed.artists.length === 0)
                        ) {
                            if (parsedTop?.type === 'artist') {
                                parsed.artists = [{ id: parsedTop.id, name: parsedTop.title }];
                            } else if (
                                parsedTop &&
                                'artists' in parsedTop &&
                                Array.isArray(parsedTop.artists) &&
                                parsedTop.artists.length > 0
                            ) {
                                parsed.artists = parsedTop.artists.map((a) => ({ ...a }));
                            }
                        }
                        cardItems.push(parsed);
                    }
                }
            }
            if (cardItems.length > 0) {
                rawShelves.push({ items: cardItems, title: 'Top result' });
            }
        }

        // 2. MusicShelfRenderer
        if (section.musicShelfRenderer) {
            const shelf = section.musicShelfRenderer;
            const shelfTitle = runsToText(shelf.title?.runs) || 'Results';
            const items: YTItem[] = [];
            if (Array.isArray(shelf.contents)) {
                for (const c of shelf.contents) {
                    const parsed = parseMusicResponsiveListItem(c.musicResponsiveListItemRenderer);
                    if (parsed && !items.some((i) => i.id === parsed.id)) {
                        items.push(parsed);
                        flatItems.push(parsed);
                    }
                }
            }
            if (items.length > 0) {
                rawShelves.push({ items, title: shelfTitle });
            }
        }

        // 3. ItemSectionRenderer
        if (section.itemSectionRenderer?.contents) {
            for (const c of section.itemSectionRenderer.contents) {
                const parsed = parseMusicResponsiveListItem(c.musicResponsiveListItemRenderer);
                if (parsed && !flatItems.some((i) => i.id === parsed.id)) {
                    flatItems.push(parsed);
                }
            }
        }
    }

    // Dynamic shelf construction matching Echo Music SearchSummaryPage.kt:
    // 1. Top result
    // 2. YouTube returned shelves (e.g. Songs, Videos, Albums, Artists, Live performances, etc.)
    // 3. Grouped shelves from flat items (itemSectionRenderer)
    const summaries: SearchSummary[] = [];

    // Top result shelf
    const topShelf = rawShelves.find((s) => s.title.toLowerCase().includes('top'));
    if (topShelf && topShelf.items.length > 0) {
        summaries.push({ items: topShelf.items, title: 'Top result' });
    } else if (topResult) {
        summaries.push({ items: [topResult], title: 'Top result' });
    }

    // Add the natural shelves returned by InnerTube
    for (const s of rawShelves) {
        if (s.title.toLowerCase().includes('top')) continue;
        if (s.items.length > 0) {
            summaries.push(s);
        }
    }

    // Group flat items by category (Echo Music pattern)
    const flatSongs = flatItems.filter(
        (i) => i.type === 'song' && !('isVideoSong' in i && (i as SongItem).isVideoSong),
    );
    const flatVideos = flatItems.filter(
        (i) => i.type === 'song' && 'isVideoSong' in i && (i as SongItem).isVideoSong,
    );
    const flatAlbums = flatItems.filter((i) => i.type === 'album');
    const flatArtists = flatItems.filter((i) => i.type === 'artist');
    const flatPlaylists = flatItems.filter((i) => i.type === 'playlist');

    const grouped = [
        { items: flatSongs, title: 'Songs' },
        { items: flatVideos, title: 'Videos' },
        { items: flatAlbums, title: 'Albums' },
        { items: flatArtists, title: 'Artists' },
        { items: flatPlaylists, title: 'Playlists' },
    ];

    for (const g of grouped) {
        if (g.items.length === 0) continue;
        const existing = summaries.find((s) => s.title.toLowerCase() === g.title.toLowerCase());
        if (existing) {
            const seenIds = new Set(existing.items.map((i) => i.id));
            for (const it of g.items) {
                if (!seenIds.has(it.id)) {
                    seenIds.add(it.id);
                    existing.items.push(it);
                }
            }
        } else {
            summaries.push(g);
        }
    }

    return { summaries, topResult };
};
