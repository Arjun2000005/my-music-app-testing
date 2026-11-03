import type {
  AlbumItem,
  AlbumPageResult,
  ArtistItem,
  ArtistPageResult,
  ChartsPageResult,
  ChartSection,
  ExplorePageResult,
  HomeChip,
  HomePageResult,
  HomeSection,
  PlaylistItem,
  PlaylistPageResult,
  SongItem,
  YTItem
} from '../../../types/music.types';
import {
  cleanText,
  extractAlbum,
  extractArtists,
  extractThumbnail,
  isExplicit,
  runsToText,
  splitRunsBySeparator
} from './helpers';
import { parseMusicResponsiveListItem } from './search.parser';

export const parseMusicTwoRowItem = (renderer: any): YTItem | null => {
  if (!renderer) return null;

  const title = runsToText(renderer.title?.runs);
  if (!title) return null;

  const thumbnail =
    extractThumbnail(renderer.thumbnailRenderer) ||
    extractThumbnail(renderer.thumbnail);

  const watchEndpoint =
    renderer.navigationEndpoint?.watchEndpoint ||
    renderer.title?.runs?.[0]?.navigationEndpoint?.watchEndpoint;

  const browseEndpoint =
    renderer.navigationEndpoint?.browseEndpoint ||
    renderer.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint;

  const pageType =
    browseEndpoint?.browseEndpointContextSupportedConfigs
      ?.browseEndpointContextMusicConfig?.pageType;

  const explicit = isExplicit(renderer.subtitleBadges);
  const subtitleRuns = renderer.subtitle?.runs || [];
  const secondaryGroups = splitRunsBySeparator(subtitleRuns);

  // If Song
  if (watchEndpoint?.videoId) {
    const artists = extractArtists(secondaryGroups[0]);
    const album = extractAlbum(secondaryGroups[1]?.[0]);

    const song: SongItem = {
      type: 'song',
      id: watchEndpoint.videoId,
      title: cleanText(title),
      artists,
      album,
      thumbnail,
      explicit,
      shareLink: `https://music.youtube.com/watch?v=${watchEndpoint.videoId}`
    };
    return song;
  }

  // If Album
  if (
    browseEndpoint?.browseId &&
    (browseEndpoint.browseId.startsWith('MPREb_') || pageType === 'MUSIC_PAGE_TYPE_ALBUM')
  ) {
    const browseId = browseEndpoint.browseId;
    const artists = extractArtists(secondaryGroups[0]);
    const yearText = secondaryGroups[1]?.[0]?.text;
    const year = yearText ? parseInt(yearText, 10) || null : null;

    const album: AlbumItem = {
      type: 'album',
      id: browseId,
      browseId,
      playlistId:
        renderer.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content
          ?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchPlaylistEndpoint
          ?.playlistId || '',
      title: cleanText(title),
      artists,
      year,
      thumbnail,
      explicit,
      shareLink: `https://music.youtube.com/browse/${browseId}`
    };
    return album;
  }

  // If Artist
  if (
    browseEndpoint?.browseId &&
    (browseEndpoint.browseId.startsWith('UC') || pageType === 'MUSIC_PAGE_TYPE_ARTIST')
  ) {
    const artist: ArtistItem = {
      type: 'artist',
      id: browseEndpoint.browseId,
      title: cleanText(title),
      thumbnail,
      subscriberCountText: runsToText(secondaryGroups[0]) || null,
      shareLink: `https://music.youtube.com/channel/${browseEndpoint.browseId}`
    };
    return artist;
  }

  // If Playlist
  if (
    browseEndpoint?.browseId &&
    (browseEndpoint.browseId.startsWith('VL') || pageType === 'MUSIC_PAGE_TYPE_PLAYLIST')
  ) {
    const playlistId = browseEndpoint.browseId.replace(/^VL/, '');
    const author = extractArtists(secondaryGroups[0])?.[0] || null;

    const playlist: PlaylistItem = {
      type: 'playlist',
      id: playlistId,
      title: cleanText(title),
      author,
      songCountText: runsToText(secondaryGroups[1]) || null,
      thumbnail,
      shareLink: `https://music.youtube.com/playlist?list=${playlistId}`
    };
    return playlist;
  }

  return null;
};

export const parseHomePage = (data: any): HomePageResult => {
  const singleColumn =
    data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer
      ?.content?.sectionListRenderer;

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
          title: runsToText(chipRenderer.text?.runs),
          browseId: chipRenderer.navigationEndpoint?.browseEndpoint?.browseId,
          params: chipRenderer.navigationEndpoint?.browseEndpoint?.params
        });
      }
    }
  }

  // Parse sections
  for (const c of sectionContents) {
    const carousel = c.musicCarouselShelfRenderer;
    if (carousel) {
      const title = runsToText(carousel.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs);
      const label = runsToText(carousel.header?.musicCarouselShelfBasicHeaderRenderer?.strapline?.runs);
      const thumbnail = extractThumbnail(
        carousel.header?.musicCarouselShelfBasicHeaderRenderer?.thumbnail
      );

      const items: YTItem[] = [];
      for (const item of carousel.contents || []) {
        const parsed =
          parseMusicTwoRowItem(item.musicTwoRowItemRenderer) ||
          parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
        if (parsed) items.push(parsed);
      }

      if (items.length > 0) {
        sections.push({
          title: title || 'Recommended',
          label: label || null,
          thumbnail: thumbnail || null,
          items
        });
      }
    }
  }

  const continuation =
    singleColumn?.continuations?.[0]?.nextContinuationData?.continuation || null;

  return { chips, sections, continuation };
};

export const parseExplorePage = (data: any): ExplorePageResult => {
  const sectionContents =
    data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer
      ?.content?.sectionListRenderer?.contents || [];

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
          runsToText(carousel.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs) ||
          'Moods & Genres';

        const categoryItems: { title: string; color?: string; browseId?: string; params?: string }[] = [];
        for (const btn of carousel.contents || []) {
          const navBtn = btn.musicNavigationButtonRenderer;
          if (navBtn) {
            categoryItems.push({
              title: runsToText(navBtn.buttonText?.runs),
              color: navBtn.solid?.leftStripeColor ? `#${navBtn.solid.leftStripeColor.toString(16)}` : undefined,
              browseId: navBtn.clickCommand?.browseEndpoint?.browseId,
              params: navBtn.clickCommand?.browseEndpoint?.params
            });
          }
        }

        if (categoryItems.length > 0) {
          moodAndGenres.push({ title: sectionTitle, items: categoryItems });
        }
      }
    }
  }

  return { newReleaseAlbums, moodAndGenres };
};

export const parseChartsPage = (data: any): ChartsPageResult => {
  const sectionContents =
    data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer
      ?.content?.sectionListRenderer?.contents || [];

  const sections: ChartSection[] = [];

  for (const c of sectionContents) {
    const carousel = c.musicCarouselShelfRenderer;
    if (carousel) {
      const title = runsToText(carousel.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs) || 'Charts';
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
        sections.push({ title, chartType, items });
      }
    }
  }

  return { sections };
};

export const parseAlbumPage = (data: any): AlbumPageResult => {
  const header =
    data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer
      ?.content?.sectionListRenderer?.contents?.[0]?.musicResponsiveHeaderRenderer ||
    data?.header?.musicDetailHeaderRenderer ||
    data?.header?.musicResponsiveHeaderRenderer;

  const title = runsToText(header?.title?.runs);
  const thumbnail =
    extractThumbnail(header?.thumbnail) ||
    extractThumbnail(header?.thumbnailRenderer);

  const subtitleRuns = header?.subtitle?.runs || header?.straplineTextOne?.runs || [];
  const secondaryGroups = splitRunsBySeparator(subtitleRuns);
  const artists = extractArtists(secondaryGroups[0]);

  const yearText = subtitleRuns[subtitleRuns.length - 1]?.text;
  const year = yearText ? parseInt(yearText, 10) || null : null;

  const browseId =
    data?.microformat?.microformatDataRenderer?.urlCanonical?.substring(
      data?.microformat?.microformatDataRenderer?.urlCanonical?.lastIndexOf('=') + 1
    ) || '';

  const albumItem: AlbumItem = {
    type: 'album',
    id: browseId,
    browseId,
    playlistId: browseId,
    title: cleanText(title) || 'Album',
    artists,
    year,
    thumbnail,
    explicit: false,
    shareLink: `https://music.youtube.com/browse/${browseId}`
  };

  const secondaryContents =
    data?.contents?.twoColumnBrowseResultsRenderer?.secondaryContents?.sectionListRenderer?.contents || [];
  const singleContents =
    data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
  const tabContents =
    data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
  const allContents = [...secondaryContents, ...singleContents, ...tabContents];

  const songs: SongItem[] = [];
  for (const c of allContents) {
    const shelf = c.musicShelfRenderer || c.musicPlaylistShelfRenderer;
    if (shelf && Array.isArray(shelf.contents)) {
      for (const item of shelf.contents) {
        const renderer = item.musicResponsiveListItemRenderer;
        if (!renderer) continue;
        const parsed = parseMusicResponsiveListItem(renderer) as SongItem | null;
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
          songs.push(parsed);
        }
      }
    }
  }

  const description = runsToText(header?.description?.runs);

  return {
    album: albumItem,
    songs,
    description: description || null
  };
};

export const parseArtistPage = (data: any, fallbackId: string = ''): ArtistPageResult => {
  const header =
    data?.header?.musicImmersiveHeaderRenderer ||
    data?.header?.musicVisualHeaderRenderer ||
    data?.header?.musicHeaderRenderer;

  const title = runsToText(header?.title?.runs) || 'Artist';
  const thumbnail =
    extractThumbnail(header?.thumbnail) ||
    extractThumbnail(header?.foregroundThumbnail);

  const subscriberCountText =
    header?.subscriptionButton?.subscribeButtonRenderer?.subscriberCountText?.runs?.[0]?.text ||
    runsToText(header?.subscriptionButton?.subscribeButtonRenderer?.subscriberCountText?.runs) ||
    null;

  const browseId =
    fallbackId ||
    data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer
      ?.content?.sectionListRenderer?.contents?.[0]?.musicShelfRenderer?.contents?.[0]
      ?.musicResponsiveListItemRenderer?.flexColumns?.[1]
      ?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.navigationEndpoint
      ?.browseEndpoint?.browseId ||
    data?.header?.musicImmersiveHeaderRenderer?.subscriptionButton?.subscribeButtonRenderer?.channelId ||
    '';

  const artistItem: ArtistItem = {
    type: 'artist',
    id: browseId,
    title: cleanText(title),
    thumbnail,
    subscriberCountText,
    shareLink: `https://music.youtube.com/channel/${browseId}`
  };

  const sectionContents =
    data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer
      ?.content?.sectionListRenderer?.contents || [];

  const sections: ArtistPageResult['sections'] = [];

  for (const c of sectionContents) {
    if (c.musicShelfRenderer) {
      const shelfTitle = runsToText(c.musicShelfRenderer.title?.runs) || 'Songs';
      const items: YTItem[] = [];
      for (const item of c.musicShelfRenderer.contents || []) {
        const parsed = parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
        if (parsed) items.push(parsed);
      }
      if (items.length > 0) sections.push({ title: shelfTitle, items });
    } else if (c.musicCarouselShelfRenderer) {
      const shelfTitle =
        runsToText(c.musicCarouselShelfRenderer.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs) ||
        'Albums & Releases';
      const items: YTItem[] = [];
      for (const item of c.musicCarouselShelfRenderer.contents || []) {
        const parsed =
          parseMusicTwoRowItem(item.musicTwoRowItemRenderer) ||
          parseMusicResponsiveListItem(item.musicResponsiveListItemRenderer);
        if (parsed) items.push(parsed);
      }
      if (items.length > 0) sections.push({ title: shelfTitle, items });
    }
  }

  const description = runsToText(header?.description?.runs);

  return {
    artist: artistItem,
    sections,
    description: description || null,
    subscriberCountText
  };
};

export const parsePlaylistPage = (data: any): PlaylistPageResult => {
  const header =
    data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer
      ?.content?.sectionListRenderer?.contents?.[0]?.musicResponsiveHeaderRenderer ||
    data?.header?.musicDetailHeaderRenderer ||
    data?.header?.musicResponsiveHeaderRenderer;

  const title = runsToText(header?.title?.runs) || 'Playlist';
  const thumbnail =
    extractThumbnail(header?.thumbnail) ||
    extractThumbnail(header?.thumbnailRenderer);

  const author = extractArtists(header?.straplineTextOne?.runs)?.[0] || null;
  const songCountText = runsToText(header?.secondSubtitle?.runs);

  const playlistId =
    data?.microformat?.microformatDataRenderer?.urlCanonical?.substring(
      data?.microformat?.microformatDataRenderer?.urlCanonical?.lastIndexOf('=') + 1
    ) || '';

  const playlist: PlaylistItem = {
    type: 'playlist',
    id: playlistId,
    title: cleanText(title),
    author,
    songCountText,
    thumbnail,
    shareLink: `https://music.youtube.com/playlist?list=${playlistId}`
  };

  const secondaryContents =
    data?.contents?.twoColumnBrowseResultsRenderer?.secondaryContents?.sectionListRenderer?.contents || [];
  const singleContents =
    data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
  const tabContents =
    data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
  const allContents = [...secondaryContents, ...singleContents, ...tabContents];

  const songs: SongItem[] = [];
  let continuation: string | null = null;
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
    playlist,
    songs,
    continuation
  };
};
