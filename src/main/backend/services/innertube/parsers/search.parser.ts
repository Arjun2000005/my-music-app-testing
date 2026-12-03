import type {
    Album,
    AlbumItem,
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

export const parseMusicResponsiveListItem = (renderer: any): null | YTItem => {
    if (!renderer) return null;

    const flexColumns = renderer.flexColumns || [];
    const firstCol = flexColumns[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
    const secondCol = flexColumns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;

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

    const browseId =
        renderer.navigationEndpoint?.browseEndpoint?.browseId ||
        firstCol?.[0]?.navigationEndpoint?.browseEndpoint?.browseId;

    const pageType =
        renderer.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs
            ?.browseEndpointContextMusicConfig?.pageType;

    const explicit = isExplicit(renderer.badges);
    const secondaryGroups = splitRunsBySeparator(secondCol);

    // If item is a Song or Video
    if (videoId) {
        let groupOffset = 0;
        const firstGroupText = secondaryGroups[0]?.[0]?.text?.toLowerCase()?.trim();
        if (
            firstGroupText === 'song' ||
            firstGroupText === 'video' ||
            firstGroupText === 'episode'
        ) {
            groupOffset = 1;
        }

        const artistRuns = secondaryGroups[groupOffset] || [];
        let artists = extractArtists(artistRuns);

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
        const albumGroup = secondaryGroups[groupOffset + 1];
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
                album = {
                    id: albumBrowseId,
                    name:
                        albumText && albumText.toLowerCase() !== 'go to album'
                            ? cleanText(albumText)
                            : '',
                };
            }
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
        const artistRuns = secondaryGroups[0] || [];
        const artists = extractArtists(artistRuns);
        const yearText = secondaryGroups[1]?.[0]?.text;
        const year = yearText ? parseInt(yearText, 10) || null : null;

        const albumItem: AlbumItem = {
            artists,
            browseId,
            explicit,
            id: browseId,
            playlistId: renderer.navigationEndpoint?.browseEndpoint?.browseId || '',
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
        const subscriberCountText = runsToText(secondaryGroups[0]);
        const artistItem: ArtistItem = {
            id: browseId,
            shareLink: `https://music.youtube.com/channel/${browseId}`,
            subscriberCountText: subscriberCountText || null,
            thumbnail,
            title: cleanText(title),
            type: 'artist',
        };
        return artistItem;
    }

    // If item is a Playlist
    if (browseId && (browseId.startsWith('VL') || pageType === 'MUSIC_PAGE_TYPE_PLAYLIST')) {
        const playlistId = browseId.replace(/^VL/, '');
        const authorRuns = secondaryGroups[0] || [];
        const authors = extractArtists(authorRuns);
        const songCountText = runsToText(secondaryGroups[1]);

        const playlistItem: PlaylistItem = {
            author: authors[0] || null,
            id: playlistId,
            shareLink: `https://music.youtube.com/playlist?list=${playlistId}`,
            songCountText: songCountText || null,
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

            const shelfArtistName =
                runsToText(shelf.header?.musicCardShelfHeaderBasicRenderer?.title?.runs) ||
                runsToText(shelf.title?.runs);
            const shelfArtistId =
                shelf.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || null;

            const contents = shelf.contents || [];
            for (const item of contents) {
                const parsed = parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
                if (parsed) {
                    if (
                        'type' in parsed &&
                        parsed.type === 'song' &&
                        (!parsed.artists || parsed.artists.length === 0) &&
                        shelfArtistName
                    ) {
                        parsed.artists = [{ id: shelfArtistId, name: cleanText(shelfArtistName) }];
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
        const subscriberCountText = runsToText(subtitleGroups[0]) || null;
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
        const artistRuns = subtitleGroups[1] || subtitleGroups[0] || [];
        const artists = extractArtists(artistRuns);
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
            year: null,
        };
    }

    // If browseId is a Playlist
    if (browseId && (browseId.startsWith('VL') || pageType === 'MUSIC_PAGE_TYPE_PLAYLIST')) {
        const playlistId = browseId.replace(/^VL/, '');
        const authorRuns = subtitleGroups[0] || [];
        const authors = extractArtists(authorRuns);
        const songCountText = runsToText(subtitleGroups[1]) || null;
        return {
            author: authors[0] || null,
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
