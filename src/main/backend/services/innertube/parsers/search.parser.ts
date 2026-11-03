import type {
  AlbumItem,
  ArtistItem,
  PlaylistItem,
  SearchResult,
  SearchSuggestionsResult,
  SearchSummary,
  SearchSummaryResult,
  SongItem,
  YTItem
} from '../../../types/music.types';
import {
  cleanText,
  extractAlbum,
  extractArtists,
  extractThumbnail,
  isExplicit,
  parseDurationSeconds,
  runsToText,
  splitRunsBySeparator
} from './helpers';

export const parseMusicResponsiveListItem = (renderer: any): YTItem | null => {
  if (!renderer) return null;

  const flexColumns = renderer.flexColumns || [];
  const firstCol = flexColumns[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
  const secondCol = flexColumns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;

  const title = runsToText(firstCol);
  if (!title) return null;

  const thumbnail =
    extractThumbnail(renderer.thumbnail) ||
    extractThumbnail(renderer.thumbnailRenderer);

  const videoId =
    renderer.playlistItemData?.videoId ||
    renderer.navigationEndpoint?.watchEndpoint?.videoId ||
    firstCol?.[0]?.navigationEndpoint?.watchEndpoint?.videoId ||
    renderer.doubleTapEndpoint?.watchEndpoint?.videoId ||
    renderer.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;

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
    const artistRuns = secondaryGroups[0] || [];
    const artists = extractArtists(artistRuns);

    const albumRun = secondaryGroups[1]?.[0];
    const album = extractAlbum(albumRun);

    const fixedColumns = renderer.fixedColumns || [];
    const fixedCol = fixedColumns[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs;
    const fixedDurationText = runsToText(fixedCol);

    const lastGroup = secondaryGroups[secondaryGroups.length - 1];
    const durationText = runsToText(lastGroup) || fixedDurationText || null;
    const duration = parseDurationSeconds(durationText);

    const isVideoSong =
      renderer.navigationEndpoint?.watchEndpoint?.watchEndpointMusicSupportedConfigs
        ?.watchEndpointMusicConfig?.musicVideoType === 'MUSIC_VIDEO_TYPE_UGC';

    const song: SongItem = {
      type: 'song',
      id: videoId,
      title: cleanText(title),
      artists,
      album,
      duration,
      durationText: durationText || null,
      thumbnail,
      explicit,
      isVideoSong,
      shareLink: `https://music.youtube.com/watch?v=${videoId}`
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
      type: 'album',
      id: browseId,
      browseId,
      playlistId: renderer.navigationEndpoint?.browseEndpoint?.browseId || '',
      title: cleanText(title),
      artists,
      year,
      thumbnail,
      explicit,
      shareLink: `https://music.youtube.com/browse/${browseId}`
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
      type: 'artist',
      id: browseId,
      title: cleanText(title),
      thumbnail,
      subscriberCountText: subscriberCountText || null,
      shareLink: `https://music.youtube.com/channel/${browseId}`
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
      type: 'playlist',
      id: playlistId,
      title: cleanText(title),
      author: authors[0] || null,
      songCountText: songCountText || null,
      thumbnail,
      shareLink: `https://music.youtube.com/playlist?list=${playlistId}`
    };
    return playlistItem;
  }

  return null;
};

export const parseSearchResult = (data: any): SearchResult => {
  const tabs = data?.contents?.tabbedSearchResultsRenderer?.tabs;
  const sectionContents =
    tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents ||
    data?.continuationContents?.musicShelfContinuation?.contents ||
    [];

  const items: YTItem[] = [];
  let continuation: string | null = null;

  for (const section of sectionContents) {
    const shelf = section.musicShelfRenderer || section.musicCardShelfRenderer;
    if (shelf) {
      if (shelf.continuations) {
        continuation =
          shelf.continuations?.[0]?.nextContinuationData?.continuation || null;
      }

      const contents = shelf.contents || [];
      for (const item of contents) {
        const parsed = parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
        if (parsed) items.push(parsed);
      }
    }
  }

  if (!continuation && data?.continuationContents?.musicShelfContinuation?.continuations) {
    continuation =
      data.continuationContents.musicShelfContinuation.continuations[0]
        ?.nextContinuationData?.continuation || null;
  }

  return { items, continuation };
};

export const parseSearchSuggestions = (data: any): SearchSuggestionsResult => {
  const contents =
    data?.contents?.[0]?.searchSuggestionsSectionRenderer?.contents || [];

  const queries: string[] = [];
  const recommendedItems: YTItem[] = [];

  for (const c of contents) {
    if (c.searchSuggestionRenderer) {
      const runs = c.searchSuggestionRenderer.suggestion?.runs;
      const text = runsToText(runs);
      if (text) queries.push(text);
    } else if (c.musicResponsiveListItemRenderer) {
      const parsed = parseMusicResponsiveListItem(c.musicResponsiveListItemRenderer);
      if (parsed) recommendedItems.push(parsed);
    }
  }

  return { queries, recommendedItems };
};

export const parseMusicCardShelf = (card: any): YTItem | null => {
  if (!card) return null;

  const title = runsToText(card.title?.runs);
  if (!title) return null;

  const thumbnail =
    extractThumbnail(card.thumbnail) ||
    extractThumbnail(card.thumbnailRenderer);

  const onTap = card.onTap || {};
  const watchVideoId = onTap.watchEndpoint?.videoId;
  const browseId = onTap.browseEndpoint?.browseId;
  const pageType = onTap.browseEndpoint?.browseEndpointContextSupportedConfigs
    ?.browseEndpointContextMusicConfig?.pageType;

  const subtitleGroups = splitRunsBySeparator(card.subtitle?.runs);
  const explicit = isExplicit(card.subtitleBadges);

  // If it has watchEndpoint, it is a Song or Video
  if (watchVideoId) {
    const artistRuns = subtitleGroups[1] || subtitleGroups[0] || [];
    const artists = extractArtists(artistRuns);

    const albumRun = subtitleGroups[2]?.find((r: any) => r.navigationEndpoint?.browseEndpoint);
    const album = albumRun
      ? {
          name: albumRun.text,
          id: albumRun.navigationEndpoint.browseEndpoint.browseId
        }
      : null;

    const lastGroup = subtitleGroups[subtitleGroups.length - 1];
    const durationText = runsToText(lastGroup) || null;
    const duration = parseDurationSeconds(durationText);

    const isVideoSong =
      onTap.musicVideoType === 'MUSIC_VIDEO_TYPE_UGC' ||
      subtitleGroups[0]?.[0]?.text?.toLowerCase() === 'video';

    return {
      type: 'song',
      id: watchVideoId,
      title: cleanText(title),
      artists,
      album,
      duration,
      durationText,
      thumbnail,
      explicit,
      isVideoSong,
      shareLink: `https://music.youtube.com/watch?v=${watchVideoId}`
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
      type: 'artist',
      id: browseId,
      title: cleanText(title),
      thumbnail,
      subscriberCountText,
      shareLink: `https://music.youtube.com/channel/${browseId}`
    };
  }

  // If browseId is an Album
  if (browseId && (browseId.startsWith('MPREb_') || pageType === 'MUSIC_PAGE_TYPE_ALBUM')) {
    const artistRuns = subtitleGroups[1] || subtitleGroups[0] || [];
    const artists = extractArtists(artistRuns);
    return {
      type: 'album',
      id: browseId,
      browseId,
      playlistId: card.buttons?.find((b: any) => b.buttonRenderer?.command?.watchPlaylistEndpoint)?.buttonRenderer?.command?.watchPlaylistEndpoint?.playlistId || '',
      title: cleanText(title),
      artists,
      year: null,
      thumbnail,
      explicit,
      shareLink: `https://music.youtube.com/browse/${browseId}`
    };
  }

  // If browseId is a Playlist
  if (browseId && (browseId.startsWith('VL') || pageType === 'MUSIC_PAGE_TYPE_PLAYLIST')) {
    const playlistId = browseId.replace(/^VL/, '');
    const authorRuns = subtitleGroups[0] || [];
    const authors = extractArtists(authorRuns);
    const songCountText = runsToText(subtitleGroups[1]) || null;
    return {
      type: 'playlist',
      id: playlistId,
      title: cleanText(title),
      author: authors[0] || null,
      songCountText,
      thumbnail,
      shareLink: `https://music.youtube.com/playlist?list=${playlistId}`
    };
  }

  return null;
};

export const parseSearchSummary = (data: any): SearchSummaryResult => {
  const contents =
    data?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents || [];

  let topResult: YTItem | null = null;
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
        rawShelves.push({ title: 'Top result', items: cardItems });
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
        rawShelves.push({ title: shelfTitle, items });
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

  // Strict section ordering for "All":
  // 1. Top result
  // 2. Songs
  // 3. Videos
  // 4. Artists
  // 5. Playlists
  // (and Albums)
  const summaries: SearchSummary[] = [];

  // Top result
  const topShelf = rawShelves.find((s) => s.title.toLowerCase().includes('top'));
  if (topShelf && topShelf.items.length > 0) {
    summaries.push({ title: 'Top result', items: topShelf.items });
  } else if (topResult) {
    summaries.push({ title: 'Top result', items: [topResult] });
  }

  const allCollectedItems: YTItem[] = [];
  const seenIds = new Set<string>();
  if (topResult) seenIds.add(topResult.id);

  for (const s of rawShelves) {
    if (s.title.toLowerCase().includes('top')) continue;
    for (const item of s.items) {
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        allCollectedItems.push(item);
      }
    }
  }
  for (const item of flatItems) {
    if (!seenIds.has(item.id)) {
      seenIds.add(item.id);
      allCollectedItems.push(item);
    }
  }

  // Songs
  const songs = allCollectedItems.filter(
    (i) => i.type === 'song' && !('isVideoSong' in i && (i as SongItem).isVideoSong)
  );
  if (songs.length > 0) {
    summaries.push({ title: 'Songs', items: songs });
  }

  // Videos
  const videos = allCollectedItems.filter(
    (i) => i.type === 'song' && 'isVideoSong' in i && (i as SongItem).isVideoSong
  );
  if (videos.length > 0) {
    summaries.push({ title: 'Videos', items: videos });
  }

  // Artists
  const artists = allCollectedItems.filter((i) => i.type === 'artist');
  if (artists.length > 0) {
    summaries.push({ title: 'Artists', items: artists });
  }

  // Playlists
  const playlists = allCollectedItems.filter((i) => i.type === 'playlist');
  if (playlists.length > 0) {
    summaries.push({ title: 'Playlists', items: playlists });
  }

  // Albums
  const albums = allCollectedItems.filter((i) => i.type === 'album');
  if (albums.length > 0) {
    summaries.push({ title: 'Albums', items: albums });
  }

  return { topResult, summaries };
};
