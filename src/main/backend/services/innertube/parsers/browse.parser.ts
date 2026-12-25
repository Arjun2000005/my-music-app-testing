import type {
    AlbumItem,
    AlbumPageResult,
    ArtistItem,
    ArtistItemsPageResult,
    ArtistPageResult,
    ChartSection,
    ChartsPageResult,
    ExplorePageResult,
    HomeChip,
    HomePageResult,
    HomeSection,
    PlaylistItem,
    PlaylistPageResult,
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
import { parseMusicResponsiveListItem } from './search.parser';

export const parseMusicTwoRowItem = (renderer: any): null | YTItem => {
    if (!renderer) return null;

    const title = runsToText(renderer.title?.runs);
    if (!title) return null;

    const thumbnail =
        extractThumbnail(renderer.thumbnailRenderer) || extractThumbnail(renderer.thumbnail);

    const watchEndpoint =
        renderer.navigationEndpoint?.watchEndpoint ||
        renderer.title?.runs?.[0]?.navigationEndpoint?.watchEndpoint ||
        renderer.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content
            ?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint;

    const browseEndpoint =
        renderer.navigationEndpoint?.browseEndpoint ||
        renderer.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint;

    const pageType =
        browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig
            ?.pageType;

    const explicit = isExplicit(renderer.subtitleBadges);
    const subtitleRuns = renderer.subtitle?.runs || [];
    const secondaryGroups = splitRunsBySeparator(subtitleRuns);

    // If Song
    if (watchEndpoint?.videoId) {
        const artists = extractArtists(secondaryGroups[0]);
        const album = extractAlbum(secondaryGroups[1]?.[0]);

        let duration: null | number = null;
        let durationText: null | string = null;
        const rawLengthText = runsToText(renderer.lengthText?.runs);
        const parsedLength = parseDurationSeconds(rawLengthText);
        if (parsedLength !== null) {
            duration = parsedLength;
            durationText = rawLengthText;
        } else {
            for (let i = secondaryGroups.length - 1; i >= 0; i--) {
                const groupText = runsToText(secondaryGroups[i]);
                const parsedGroup = parseDurationSeconds(groupText);
                if (parsedGroup !== null) {
                    duration = parsedGroup;
                    durationText = groupText;
                    break;
                }
            }
        }

        const song: SongItem = {
            album,
            artists,
            duration,
            durationText: durationText || null,
            explicit,
            id: watchEndpoint.videoId,
            shareLink: `https://music.youtube.com/watch?v=${watchEndpoint.videoId}`,
            thumbnail: thumbnail || `https://i.ytimg.com/vi/${watchEndpoint.videoId}/hqdefault.jpg`,
            title: cleanText(title),
            type: 'song',
        };
        return song;
    }

    // If Album
    if (
        browseEndpoint?.browseId &&
        pageType !== 'MUSIC_PAGE_TYPE_PLAYLIST' &&
        !browseEndpoint.browseId.startsWith('RD') &&
        !browseEndpoint.browseId.startsWith('PL') &&
        (browseEndpoint.browseId.startsWith('MPREb_') ||
            browseEndpoint.browseId.startsWith('OLAK5uy_') ||
            pageType === 'MUSIC_PAGE_TYPE_ALBUM' ||
            (!browseEndpoint.browseId.startsWith('UC') &&
                !browseEndpoint.browseId.startsWith('VL') &&
                !watchEndpoint?.videoId))
    ) {
        const browseId = browseEndpoint.browseId;
        let groupOffset = 0;
        const firstGroupText = secondaryGroups[0]?.[0]?.text?.toLowerCase()?.trim();
        if (firstGroupText === 'album' || firstGroupText === 'single' || firstGroupText === 'ep') {
            groupOffset = 1;
        }

        const artists = extractArtists(secondaryGroups[groupOffset]);
        let year: null | number = null;
        for (let i = subtitleRuns.length - 1; i >= 0; i--) {
            const t = subtitleRuns[i]?.text?.trim();
            if (t && /^\d{4}$/.test(t)) {
                year = parseInt(t, 10);
                break;
            }
        }

        const playlistId =
            renderer.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content
                ?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchPlaylistEndpoint
                ?.playlistId || browseId;

        const album: AlbumItem = {
            artists,
            browseId,
            explicit,
            id: browseId,
            playlistId,
            shareLink: `https://music.youtube.com/browse/${browseId}`,
            thumbnail,
            title: cleanText(title),
            type: 'album',
            year,
        };
        return album;
    }

    // If Artist
    if (
        browseEndpoint?.browseId &&
        (browseEndpoint.browseId.startsWith('UC') || pageType === 'MUSIC_PAGE_TYPE_ARTIST')
    ) {
        const artist: ArtistItem = {
            id: browseEndpoint.browseId,
            shareLink: `https://music.youtube.com/channel/${browseEndpoint.browseId}`,
            subscriberCountText: runsToText(secondaryGroups[0]) || null,
            thumbnail,
            title: cleanText(title),
            type: 'artist',
        };
        return artist;
    }

    // If Playlist
    if (
        browseEndpoint?.browseId &&
        (browseEndpoint.browseId.startsWith('VL') ||
            browseEndpoint.browseId.startsWith('RD') ||
            browseEndpoint.browseId.startsWith('PL') ||
            pageType === 'MUSIC_PAGE_TYPE_PLAYLIST')
    ) {
        const playlistId = browseEndpoint.browseId.replace(/^VL/, '');
        const author = extractArtists(secondaryGroups[0])?.[0] || null;

        const playlist: PlaylistItem = {
            author,
            id: playlistId,
            shareLink: `https://music.youtube.com/playlist?list=${playlistId}`,
            songCountText: runsToText(secondaryGroups[1]) || null,
            thumbnail,
            title: cleanText(title),
            type: 'playlist',
        };
        return playlist;
    }

    return null;
};

export const parseHomePage = (data: any): HomePageResult => {
    const singleColumn =
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer ||
        data?.contents?.sectionListRenderer ||
        data?.continuationContents?.sectionListContinuation;

    const sectionContents = singleColumn?.contents || [];
    const chips: HomeChip[] = [];
    const sections: HomeSection[] = [];

    // Parse chips (e.g. Relax, Energize, Workout, Focus, Commute)
    const chipList = singleColumn?.header?.chipCloudRenderer?.chips;
    if (Array.isArray(chipList)) {
        for (const chip of chipList) {
            const chipRenderer = chip.chipCloudChipRenderer;
            if (chipRenderer) {
                chips.push({
                    browseId: chipRenderer.navigationEndpoint?.browseEndpoint?.browseId,
                    params: chipRenderer.navigationEndpoint?.browseEndpoint?.params,
                    title: runsToText(chipRenderer.text?.runs),
                });
            }
        }
    }

    // Parse sections
    for (const c of sectionContents) {
        const carousel = c.musicCarouselShelfRenderer;
        if (carousel) {
            const headerRenderer = carousel.header?.musicCarouselShelfBasicHeaderRenderer;
            const title = runsToText(headerRenderer?.title?.runs);
            const label = runsToText(headerRenderer?.strapline?.runs);
            const thumbnail = extractThumbnail(headerRenderer?.thumbnail);

            const items: YTItem[] = [];
            for (const item of carousel.contents || []) {
                const parsed =
                    parseMusicTwoRowItem(item.musicTwoRowItemRenderer) ||
                    parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
                if (parsed) items.push(parsed);
            }

            if (items.length > 0) {
                sections.push({
                    items,
                    label: label || null,
                    thumbnail: thumbnail || null,
                    title: title || 'Recommended',
                });
            }
            continue;
        }

        const shelf = c.musicShelfRenderer;
        if (shelf) {
            const title = runsToText(shelf.title?.runs);
            const items: YTItem[] = [];
            for (const item of shelf.contents || []) {
                const parsed =
                    parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer) ||
                    parseMusicTwoRowItem(item.musicTwoRowItemRenderer);
                if (parsed) items.push(parsed);
            }
            if (items.length > 0) {
                sections.push({
                    items,
                    label: null,
                    thumbnail: null,
                    title: title || 'Recommended',
                });
            }
            continue;
        }

        const grid = c.gridRenderer;
        if (grid) {
            const title = runsToText(grid.header?.gridHeaderRenderer?.title?.runs);
            const items: YTItem[] = [];
            for (const item of grid.items || []) {
                const parsed =
                    parseMusicTwoRowItem(item.musicTwoRowItemRenderer) ||
                    parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
                if (parsed) items.push(parsed);
            }
            if (items.length > 0) {
                sections.push({
                    items,
                    label: null,
                    thumbnail: null,
                    title: title || 'Featured',
                });
            }
        }
    }

    const continuation =
        singleColumn?.continuations?.[0]?.nextContinuationData?.continuation || null;

    return { chips, continuation, sections };
};

export const parseExplorePage = (data: any): ExplorePageResult => {
    const sectionContents =
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents || [];

    const newReleaseAlbums: AlbumItem[] = [];
    const moodAndGenres: ExplorePageResult['moodAndGenres'] = [];

    for (const c of sectionContents) {
        const carousel = c.musicCarouselShelfRenderer;
        if (carousel) {
            const browseId =
                carousel.header?.musicCarouselShelfBasicHeaderRenderer?.moreContentButton
                    ?.buttonRenderer?.navigationEndpoint?.browseEndpoint?.browseId;

            if (browseId === 'FEmusic_new_releases_albums') {
                for (const item of carousel.contents || []) {
                    const parsed = parseMusicTwoRowItem(item.musicTwoRowItemRenderer);
                    if (parsed && 'browseId' in parsed) {
                        newReleaseAlbums.push(parsed as AlbumItem);
                    }
                }
            } else if (browseId === 'FEmusic_moods_and_genres') {
                const sectionTitle =
                    runsToText(
                        carousel.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs,
                    ) || 'Moods & Genres';

                const categoryItems: {
                    browseId?: string;
                    color?: string;
                    params?: string;
                    title: string;
                }[] = [];
                for (const btn of carousel.contents || []) {
                    const navBtn = btn.musicNavigationButtonRenderer;
                    if (navBtn) {
                        categoryItems.push({
                            browseId: navBtn.clickCommand?.browseEndpoint?.browseId,
                            color: navBtn.solid?.leftStripeColor
                                ? `#${navBtn.solid.leftStripeColor.toString(16)}`
                                : undefined,
                            params: navBtn.clickCommand?.browseEndpoint?.params,
                            title: runsToText(navBtn.buttonText?.runs),
                        });
                    }
                }

                if (categoryItems.length > 0) {
                    moodAndGenres.push({ items: categoryItems, title: sectionTitle });
                }
            }
        }
    }

    return { moodAndGenres, newReleaseAlbums };
};

export const parseChartsPage = (data: any): ChartsPageResult => {
    const sectionContents =
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents || [];

    const sections: ChartSection[] = [];

    for (const c of sectionContents) {
        const carousel = c.musicCarouselShelfRenderer;
        if (carousel) {
            const title =
                runsToText(carousel.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs) ||
                'Charts';
            let chartType: ChartSection['chartType'] = 'TOP';
            if (title.toLowerCase().includes('trending')) chartType = 'TRENDING';
            else if (title.toLowerCase().includes('top')) chartType = 'TOP';

            const items: YTItem[] = [];
            for (const item of carousel.contents || []) {
                const parsed =
                    parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer) ||
                    parseMusicTwoRowItem(item.musicTwoRowItemRenderer);
                if (parsed) items.push(parsed);
            }

            if (items.length > 0) {
                sections.push({ chartType, items, title });
            }
        }
    }

    return { sections };
};

export const parseAlbumSongsFromPlaylist = (data: any, albumItem: AlbumItem): SongItem[] => {
    const contents =
        data?.contents?.twoColumnBrowseResultsRenderer?.secondaryContents?.sectionListRenderer
            ?.contents?.[0]?.musicPlaylistShelfRenderer?.contents ||
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents?.[0]?.musicPlaylistShelfRenderer?.contents ||
        data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents?.[0]?.musicPlaylistShelfRenderer?.contents ||
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents?.[0]?.musicShelfRenderer?.contents ||
        [];

    const songs: SongItem[] = [];
    for (const item of contents) {
        const renderer = item.musicResponsiveListItemRenderer;
        if (!renderer) continue;
        const parsed = parseMusicResponsiveListItem(renderer) as null | SongItem;
        if (parsed && 'id' in parsed && parsed.id) {
            if (!parsed.artists || parsed.artists.length === 0) {
                parsed.artists = albumItem.artists || [];
            }
            if (!parsed.album) {
                parsed.album = { id: albumItem.id, name: albumItem.title };
            }
            if (albumItem.thumbnail) {
                parsed.thumbnail = albumItem.thumbnail;
            } else if (!parsed.thumbnail && parsed.id) {
                parsed.thumbnail = `https://i.ytimg.com/vi/${parsed.id}/hqdefault.jpg`;
            }
            parsed.isVideoSong = false;
            songs.push(parsed);
        }
    }
    return songs;
};

export const parseCarouselAlbumItem = (renderer: any): AlbumItem | null => {
    if (!renderer) return null;
    const browseEndpoint =
        renderer.navigationEndpoint?.browseEndpoint ||
        renderer.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint;
    const browseId = browseEndpoint?.browseId;
    const title = runsToText(renderer.title?.runs);
    if (!title || !browseId) return null;

    const thumbnail =
        extractThumbnail(renderer.thumbnailRenderer) || extractThumbnail(renderer.thumbnail);

    const playlistId =
        renderer.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content
            ?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchPlaylistEndpoint?.playlistId ||
        renderer.navigationEndpoint?.watchPlaylistEndpoint?.playlistId ||
        browseId;

    const subtitleRuns = renderer.subtitle?.runs || [];
    const secondaryGroups = splitRunsBySeparator(subtitleRuns);
    let artists = extractArtists(secondaryGroups[secondaryGroups.length > 1 ? 1 : 0]);
    if (!artists || artists.length === 0) {
        artists = extractArtists(subtitleRuns);
    }

    let year: null | number = null;
    for (let i = subtitleRuns.length - 1; i >= 0; i--) {
        const t = subtitleRuns[i]?.text?.trim();
        if (t && /^\d{4}$/.test(t)) {
            year = parseInt(t, 10);
            break;
        }
    }

    return {
        artists,
        browseId,
        explicit: isExplicit(renderer.subtitleBadges),
        id: browseId,
        playlistId,
        shareLink: `https://music.youtube.com/browse/${browseId}`,
        thumbnail: thumbnail || null,
        title: cleanText(title),
        type: 'album',
        year,
    };
};

export const parseAlbumPage = (data: any, fallbackBrowseId?: string): AlbumPageResult => {
    const header =
        data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents?.[0]?.musicResponsiveHeaderRenderer ||
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents?.[0]?.musicResponsiveHeaderRenderer ||
        data?.header?.musicDetailHeaderRenderer ||
        data?.header?.musicResponsiveHeaderRenderer;

    const microformat = data?.microformat?.microformatDataRenderer;
    const title = runsToText(header?.title?.runs) || microformat?.title || '';
    const thumbnail =
        extractThumbnail(header?.thumbnail) ||
        extractThumbnail(header?.thumbnailRenderer) ||
        extractThumbnail(microformat?.thumbnail);

    // Extract artist: prioritize straplineTextOne runs which contain the real artist
    let artists = extractArtists(header?.straplineTextOne?.runs);
    const subtitleRuns = header?.subtitle?.runs || [];

    if (!artists || artists.length === 0) {
        const secondaryGroups = splitRunsBySeparator(subtitleRuns);
        for (const group of secondaryGroups) {
            const firstText = group[0]?.text?.toLowerCase()?.trim();
            if (
                firstText === 'album' ||
                firstText === 'single' ||
                firstText === 'ep' ||
                /^\d{4}$/.test(firstText)
            ) {
                continue;
            }
            const extracted = extractArtists(group);
            if (extracted.length > 0) {
                artists = extracted;
                break;
            }
        }
    }

    // Extract releaseType & year from header subtitle runs (e.g. "Single • 2024", "Album • 2020").
    let releaseType: null | string = null;
    for (const run of subtitleRuns) {
        const token = run?.text?.toLowerCase()?.trim();
        if (token === 'single' || token === 'ep' || token === 'album') {
            releaseType = token;
            break;
        }
    }

    let year: null | number = null;
    for (let i = subtitleRuns.length - 1; i >= 0; i--) {
        const t = subtitleRuns[i]?.text?.trim();
        if (t && /^\d{4}$/.test(t)) {
            year = parseInt(t, 10);
            break;
        }
    }

    const urlCanonical = microformat?.urlCanonical || '';
    const canonicalListId = urlCanonical.includes('=')
        ? urlCanonical.substring(urlCanonical.lastIndexOf('=') + 1)
        : '';

    const canonicalPlaylistId =
        canonicalListId ||
        header?.buttons?.find((b: any) => b.musicPlayButtonRenderer)?.musicPlayButtonRenderer
            ?.playNavigationEndpoint?.watchPlaylistEndpoint?.playlistId ||
        header?.menu?.menuRenderer?.topLevelButtons?.find(
            (b: any) => b.buttonRenderer?.navigationEndpoint?.watchPlaylistEndpoint,
        )?.buttonRenderer?.navigationEndpoint?.watchPlaylistEndpoint?.playlistId ||
        fallbackBrowseId ||
        '';

    // urlCanonical typically holds a ?list=OLAK5uy_... playlist ID; keep MPREb_ as album identity.
    const browseId =
        (fallbackBrowseId?.startsWith('MPREb_') ? fallbackBrowseId : '') ||
        (canonicalListId.startsWith('MPREb_') ? canonicalListId : '') ||
        fallbackBrowseId ||
        canonicalPlaylistId;

    const albumItem: AlbumItem = {
        artists,
        browseId,
        explicit: false,
        id: browseId,
        playlistId: canonicalPlaylistId,
        releaseType,
        shareLink: `https://music.youtube.com/browse/${browseId}`,
        thumbnail,
        title: cleanText(title) || 'Album',
        type: 'album',
        year,
    };

    // Support both primary tabs AND secondaryContents (Echo Music AlbumPage.kt pattern)
    const singleContents =
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents || [];
    const tabContents =
        data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents || [];
    const secondaryContents =
        data?.contents?.twoColumnBrowseResultsRenderer?.secondaryContents?.sectionListRenderer
            ?.contents || [];
    const allContents = [...singleContents, ...tabContents, ...secondaryContents];

    const songs: SongItem[] = [];
    for (const c of allContents) {
        const shelf = c.musicShelfRenderer || c.musicPlaylistShelfRenderer;
        if (shelf && Array.isArray(shelf.contents)) {
            for (const item of shelf.contents) {
                const renderer = item.musicResponsiveListItemRenderer;
                if (!renderer) continue;
                const parsed = parseMusicResponsiveListItem(renderer) as null | SongItem;
                if (parsed && 'id' in parsed && parsed.id) {
                    if (!parsed.artists || parsed.artists.length === 0) {
                        parsed.artists = albumItem.artists || [];
                    }
                    if (!parsed.album) {
                        parsed.album = { id: albumItem.id, name: albumItem.title };
                    }
                    if (albumItem.thumbnail) {
                        parsed.thumbnail = albumItem.thumbnail;
                    }
                    parsed.isVideoSong = false;
                    songs.push(parsed);
                }
            }
        }
    }
    albumItem.songCount = songs.length > 0 ? songs.length : null;

    // Extract otherVersions and releasesForYou (Echo Music YouTube.kt pattern)
    let otherVersions: AlbumItem[] = [];
    let releasesForYou: AlbumItem[] = [];

    // Helper to recursively collect all musicCarouselShelfRenderer
    const allCarousels: any[] = [];
    const collectCarousels = (node: any) => {
        if (!node || typeof node !== 'object') return;
        if (node.musicCarouselShelfRenderer) {
            allCarousels.push(node.musicCarouselShelfRenderer);
        }
        for (const key of Object.keys(node)) {
            if (key !== 'musicCarouselShelfRenderer' && typeof node[key] === 'object') {
                collectCarousels(node[key]);
            }
        }
    };
    collectCarousels(data?.contents);

    for (const carousel of allCarousels) {
        const headerRuns =
            carousel.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs || [];
        const headerTitle = runsToText(headerRuns)?.toLowerCase() || '';

        const isVersions = headerTitle.includes('version');
        const isReleases =
            headerTitle.includes('release') ||
            headerTitle.includes('more from') ||
            headerTitle.includes('for you') ||
            headerTitle.includes('similar') ||
            headerTitle.includes('albums') ||
            headerTitle.includes('you might like');

        if (!isVersions && !isReleases) continue;

        const parsedItems: AlbumItem[] = [];
        for (const item of carousel.contents || []) {
            const twoRow = item.musicTwoRowItemRenderer;
            if (twoRow) {
                const parsedAlbum = parseCarouselAlbumItem(twoRow);
                if (parsedAlbum) {
                    if (!parsedAlbum.artists || parsedAlbum.artists.length === 0) {
                        parsedAlbum.artists = albumItem.artists || [];
                    }
                    parsedItems.push(parsedAlbum);
                    continue;
                }
            }
            const responsive = item.musicResponsiveListItemRenderer;
            if (responsive) {
                const parsedResp = parseMusicResponsiveListItem(responsive) as any;
                if (parsedResp && parsedResp.id) {
                    parsedItems.push({
                        artists:
                            parsedResp.artists && parsedResp.artists.length > 0
                                ? parsedResp.artists
                                : albumItem.artists || [],
                        browseId: parsedResp.browseId || parsedResp.id,
                        explicit: parsedResp.explicit || false,
                        id: parsedResp.id,
                        playlistId: parsedResp.playlistId || '',
                        shareLink:
                            parsedResp.shareLink ||
                            `https://music.youtube.com/browse/${parsedResp.id}`,
                        thumbnail: parsedResp.thumbnail || albumItem.thumbnail,
                        title: parsedResp.title || 'Album',
                        type: 'album',
                        year: parsedResp.year ?? null,
                    });
                }
            }
        }

        if (parsedItems.length > 0) {
            if (isVersions && otherVersions.length === 0) {
                otherVersions = parsedItems.filter(
                    (item, idx, arr) => arr.findIndex((x) => x.id === item.id) === idx,
                );
            } else if (isReleases && releasesForYou.length === 0) {
                releasesForYou = parsedItems.filter(
                    (item, idx, arr) => arr.findIndex((x) => x.id === item.id) === idx,
                );
            }
        }
    }

    let description = runsToText(header?.description?.runs);
    if (!description) {
        for (const c of allContents) {
            if (c.musicDescriptionShelfRenderer?.description?.runs) {
                description = runsToText(c.musicDescriptionShelfRenderer.description.runs);
                break;
            }
        }
    }

    return {
        album: albumItem,
        description: description || null,
        otherVersions,
        releasesForYou,
        songs,
    };
};

export function classifyArtistSection(
    title: string,
):
    | 'albums'
    | 'featured'
    | 'live'
    | 'other'
    | 'playlists'
    | 'similar'
    | 'singles'
    | 'top_songs'
    | 'videos' {
    const t = title.toLowerCase().trim();
    if (t.includes('song') || t.includes('track') || t === 'songs') {
        return 'top_songs';
    }
    if (t === 'albums' || t.startsWith('album')) {
        return 'albums';
    }
    if (t.includes('single') || t.includes('ep')) {
        return 'singles';
    }
    if (t.includes('video')) {
        return 'videos';
    }
    if (t.includes('live') || t.includes('performance') || t.includes('concert')) {
        return 'live';
    }
    if (t.includes('featured') || t.includes('appears on') || t.includes('collaborat')) {
        return 'featured';
    }
    if (
        t.includes('playlist') ||
        t.startsWith('by ') ||
        t.startsWith('from ') ||
        t.includes('playlist by')
    ) {
        return 'playlists';
    }
    if (t.includes('fan') || t.includes('similar') || t.includes('like') || t.includes('related')) {
        return 'similar';
    }
    return 'other';
}

export const parseArtistPage = (data: any, fallbackId: string = ''): ArtistPageResult => {
    const header =
        data?.header?.musicImmersiveHeaderRenderer ||
        data?.header?.musicVisualHeaderRenderer ||
        data?.header?.musicHeaderRenderer ||
        data?.header?.musicDetailHeaderRenderer ||
        data?.header?.c4TabbedHeaderRenderer ||
        data?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel;

    const microformat = data?.microformat?.microformatDataRenderer;
    const title =
        runsToText(header?.title?.runs) ||
        header?.title?.dynamicTextViewModel?.text?.content ||
        microformat?.title ||
        'Artist';
    const thumbnail =
        extractThumbnail(header?.thumbnail, 'banner') ||
        extractThumbnail(header?.foregroundThumbnail, 'banner') ||
        extractThumbnail(header?.avatar, 'banner') ||
        extractThumbnail(
            header?.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image,
            'banner',
        ) ||
        extractThumbnail(microformat?.thumbnail, 'banner');

    const subscriberCountText =
        header?.subscriptionButton?.subscribeButtonRenderer?.subscriberCountText?.runs?.[0]?.text ||
        runsToText(
            header?.subscriptionButton?.subscribeButtonRenderer?.subscriberCountText?.runs,
        ) ||
        null;

    const monthlyListenerCount =
        runsToText(header?.straplineTextOne?.runs) ||
        header?.straplineTextOne?.runs?.[0]?.text ||
        null;

    const browseId =
        fallbackId ||
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents?.[0]?.musicShelfRenderer?.contents?.[0]
            ?.musicResponsiveListItemRenderer?.flexColumns?.[1]
            ?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.navigationEndpoint
            ?.browseEndpoint?.browseId ||
        data?.header?.musicImmersiveHeaderRenderer?.subscriptionButton?.subscribeButtonRenderer
            ?.channelId ||
        '';

    const artistItem: ArtistItem = {
        id: browseId,
        shareLink: `https://music.youtube.com/channel/${browseId}`,
        subscriberCountText,
        thumbnail,
        title: cleanText(title),
        type: 'artist',
    };

    const sectionContents =
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents || [];

    const sections: ArtistPageResult['sections'] = [];
    let shelfDescription = '';

    for (const c of sectionContents) {
        if (c.musicDescriptionShelfRenderer?.description?.runs && !shelfDescription) {
            shelfDescription = runsToText(c.musicDescriptionShelfRenderer.description.runs);
        }
        if (c.musicShelfRenderer) {
            const shelfTitle = runsToText(c.musicShelfRenderer.title?.runs) || 'Songs';
            const sectionType = classifyArtistSection(shelfTitle);
            const moreEndpoint =
                c.musicShelfRenderer.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint ||
                c.musicShelfRenderer.bottomEndpoint?.browseEndpoint;

            const items: YTItem[] = [];
            for (const item of c.musicShelfRenderer.contents || []) {
                const parsed = parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
                if (parsed) {
                    if ('id' in parsed && parsed.id && !parsed.thumbnail) {
                        parsed.thumbnail = `https://i.ytimg.com/vi/${parsed.id}/hqdefault.jpg`;
                    }
                    items.push(parsed);
                }
            }
            if (items.length > 0) {
                sections.push({
                    items,
                    moreBrowseId: moreEndpoint?.browseId || null,
                    moreParams: moreEndpoint?.params || null,
                    title: shelfTitle,
                    type: sectionType,
                });
            }
        } else if (c.musicCarouselShelfRenderer) {
            const headerRenderer =
                c.musicCarouselShelfRenderer.header?.musicCarouselShelfBasicHeaderRenderer;
            const shelfTitle = runsToText(headerRenderer?.title?.runs) || 'Albums & Releases';
            const sectionType = classifyArtistSection(shelfTitle);
            const moreBtn = headerRenderer?.moreContentButton;
            const moreEndpoint =
                moreBtn?.buttonRenderer?.navigationEndpoint?.browseEndpoint ||
                headerRenderer?.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint;

            const items: YTItem[] = [];
            for (const item of c.musicCarouselShelfRenderer.contents || []) {
                const parsed =
                    parseMusicTwoRowItem(item.musicTwoRowItemRenderer) ||
                    parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
                if (parsed) {
                    if (sectionType === 'singles' && parsed.type === 'album') {
                        (parsed as AlbumItem).releaseType = 'single';
                    } else if (sectionType === 'albums' && parsed.type === 'album') {
                        (parsed as AlbumItem).releaseType = 'album';
                    }
                    if ('id' in parsed && parsed.id && !parsed.thumbnail) {
                        parsed.thumbnail = `https://i.ytimg.com/vi/${parsed.id}/hqdefault.jpg`;
                    }
                    items.push(parsed);
                }
            }
            if (items.length > 0) {
                sections.push({
                    items,
                    moreBrowseId: moreEndpoint?.browseId || null,
                    moreParams: moreEndpoint?.params || null,
                    title: shelfTitle,
                    type: sectionType,
                });
            }
        }
    }

    const description =
        runsToText(header?.description?.runs) ||
        header?.description?.content ||
        header?.description?.text ||
        shelfDescription ||
        microformat?.description ||
        '';

    return {
        artist: artistItem,
        description: description || null,
        monthlyListenerCount,
        sections,
        subscriberCountText,
    };
};

export const parsePlaylistPage = (data: any): PlaylistPageResult => {
    const header =
        data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents?.[0]?.musicResponsiveHeaderRenderer ||
        data?.header?.musicDetailHeaderRenderer ||
        data?.header?.musicResponsiveHeaderRenderer;

    const title = runsToText(header?.title?.runs) || 'Playlist';
    const thumbnail =
        extractThumbnail(header?.thumbnail) || extractThumbnail(header?.thumbnailRenderer);

    const author = extractArtists(header?.straplineTextOne?.runs)?.[0] || null;
    const songCountText = runsToText(header?.secondSubtitle?.runs);

    const playlistId =
        data?.microformat?.microformatDataRenderer?.urlCanonical?.substring(
            data?.microformat?.microformatDataRenderer?.urlCanonical?.lastIndexOf('=') + 1,
        ) || '';

    const playlist: PlaylistItem = {
        author,
        id: playlistId,
        shareLink: `https://music.youtube.com/playlist?list=${playlistId}`,
        songCountText,
        thumbnail,
        title: cleanText(title),
        type: 'playlist',
    };

    const secondaryContents =
        data?.contents?.twoColumnBrowseResultsRenderer?.secondaryContents?.sectionListRenderer
            ?.contents || [];
    const singleContents =
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents || [];
    const tabContents =
        data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents || [];
    const allContents = [...secondaryContents, ...singleContents, ...tabContents];

    const songs: SongItem[] = [];
    let continuation: null | string = null;
    for (const c of allContents) {
        const shelf = c.musicPlaylistShelfRenderer || c.musicShelfRenderer;
        if (shelf && Array.isArray(shelf.contents)) {
            for (const item of shelf.contents) {
                const renderer = item.musicResponsiveListItemRenderer;
                if (!renderer) continue;
                const parsed = parseMusicResponsiveListItem(renderer);
                if (parsed && 'id' in parsed && parsed.id) {
                    if (!parsed.thumbnail && playlist.thumbnail) {
                        parsed.thumbnail = playlist.thumbnail;
                    }
                    songs.push(parsed as SongItem);
                }
            }
            if (!continuation && shelf.continuations?.[0]?.nextContinuationData?.continuation) {
                continuation = shelf.continuations[0].nextContinuationData.continuation;
            }
        }
    }

    return {
        continuation,
        playlist,
        songs,
    };
};

export const parseArtistItemsPage = (data: any): ArtistItemsPageResult => {
    const sectionContent =
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.sectionListRenderer?.contents?.[0];

    const header =
        data?.header?.musicHeaderRenderer ||
        sectionContent?.musicCarouselShelfRenderer?.header?.musicCarouselShelfBasicHeaderRenderer ||
        sectionContent?.musicShelfRenderer?.title;

    const title =
        runsToText(header?.title?.runs) ||
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.title ||
        '';

    const items: YTItem[] = [];
    let continuation: null | string = null;

    // 1. Grid renderer (albums, singles, playlists, videos, etc.)
    const gridRenderer = sectionContent?.gridRenderer;
    if (gridRenderer && Array.isArray(gridRenderer.items)) {
        for (const item of gridRenderer.items) {
            const parsed =
                parseMusicTwoRowItem(item.musicTwoRowItemRenderer) ||
                parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
            if (parsed) {
                if ('id' in parsed && parsed.id && !parsed.thumbnail) {
                    parsed.thumbnail = `https://i.ytimg.com/vi/${parsed.id}/hqdefault.jpg`;
                }
                items.push(parsed);
            }
        }
        continuation = gridRenderer.continuations?.[0]?.nextContinuationData?.continuation || null;
    }

    // 2. Music shelf renderer (songs)
    const musicShelf = sectionContent?.musicShelfRenderer;
    if (musicShelf && Array.isArray(musicShelf.contents)) {
        for (const item of musicShelf.contents) {
            const parsed = parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
            if (parsed) {
                if ('id' in parsed && parsed.id && !parsed.thumbnail) {
                    parsed.thumbnail = `https://i.ytimg.com/vi/${parsed.id}/hqdefault.jpg`;
                }
                items.push(parsed);
            }
        }
        continuation = musicShelf.continuations?.[0]?.nextContinuationData?.continuation || null;
    }

    // 3. Music playlist shelf renderer
    const playlistShelf = sectionContent?.musicPlaylistShelfRenderer;
    if (playlistShelf && Array.isArray(playlistShelf.contents)) {
        for (const item of playlistShelf.contents) {
            const parsed = parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
            if (parsed) {
                if ('id' in parsed && parsed.id && !parsed.thumbnail) {
                    parsed.thumbnail = `https://i.ytimg.com/vi/${parsed.id}/hqdefault.jpg`;
                }
                items.push(parsed);
            }
        }
        continuation = playlistShelf.continuations?.[0]?.nextContinuationData?.continuation || null;
    }

    // 4. Carousel renderer
    const carousel = sectionContent?.musicCarouselShelfRenderer;
    if (carousel && Array.isArray(carousel.contents)) {
        for (const item of carousel.contents) {
            const parsed =
                parseMusicTwoRowItem(item.musicTwoRowItemRenderer) ||
                parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
            if (parsed) {
                if ('id' in parsed && parsed.id && !parsed.thumbnail) {
                    parsed.thumbnail = `https://i.ytimg.com/vi/${parsed.id}/hqdefault.jpg`;
                }
                items.push(parsed);
            }
        }
    }

    // 5. Continuation responses (from onResponseReceivedActions)
    const appendActions = data?.onResponseReceivedActions;
    if (Array.isArray(appendActions)) {
        for (const action of appendActions) {
            const continuationItems =
                action?.appendContinuationItemsAction?.continuationItems || [];
            for (const item of continuationItems) {
                const parsed =
                    parseMusicTwoRowItem(item.musicTwoRowItemRenderer) ||
                    parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
                if (parsed) {
                    if ('id' in parsed && parsed.id && !parsed.thumbnail) {
                        parsed.thumbnail = `https://i.ytimg.com/vi/${parsed.id}/hqdefault.jpg`;
                    }
                    items.push(parsed);
                }
                if (
                    item.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token
                ) {
                    continuation =
                        item.continuationItemRenderer.continuationEndpoint.continuationCommand
                            .token;
                }
            }
        }
    }

    if (items.length === 0) {
        const playlistFallback = parsePlaylistPage(data);
        if (playlistFallback.songs.length > 0) {
            return {
                continuation: playlistFallback.continuation,
                items: playlistFallback.songs,
                title: title || playlistFallback.playlist?.title || 'Songs',
            };
        }
    }

    return {
        continuation,
        items,
        title,
    };
};
