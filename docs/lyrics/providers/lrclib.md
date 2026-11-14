# LRCLIB Provider

## Echo-Music Source

**File:** `lyrics/src/main/kotlin/com/music/lrclib/LrcLib.kt`

### Base URL
```kotlin
defaultRequest { url("https://lrclib.net") }
```

### Search Endpoint
**File:** `LrcLib.kt` lines 45-61

GET `/api/search`

| Param | Current App | Echo-Music |
|---|---|---|
| Track | `track_name` | `track_name` |
| Artist | `artist_name` | `artist_name` |
| Album | `album_name` | `album_name` |
| Query | - | `q` |

### Get Endpoint
Echo-Music's `getLyrics()` internally calls `queryLyrics()` which does a search, then matches by duration. There is NO direct `/api/get` endpoint exposed in the provider - it's handled through search + matching.

### Response Structure
From `Track.kt`:
```kotlin
data class Track(
  val trackName: String,
  val artistName: String,
  val duration: Long,
  val syncedLyrics: String?,
  val plainLyrics: String?,
  val instrumental: Boolean,
  ...
)
```

### Synced Detection
- **Line-synced:** `syncedLyrics` contains time tags `[mm:ss.cc]`
- **Plain:** `plainLyrics` contains unsynced lyrics

### Duration Matching
Echo-Music uses `bestMatchingFor()` with ±2 second tolerance (or `bestMatchingForRelaxed()` with ±5 seconds).

### Current App Endpoint
**File:** `src/main/backend/services/lyrics/lyrics.service.ts` lines 666-831

Uses:
- `/api/get` with `track_name`, `artist_name`, `duration`, `album_name`
- `/api/search` with same params
- Has fallback retry logic (album → no album → album artist)

### Diff Summary
| | Current | Echo-Music |
|---|---|---|
| Primary endpoint | `/api/get` + `/api/search` | `/api/search` only (with duration matching) |
| Query params | Same | Same |
| Duration tolerance | 5 seconds | ±2 or ±5 depending on mode |
| Retry logic | Yes (albumArtist fallback) | Yes (but different order) |

---

## Unison Provider

## Echo-Music Source

**File:** `lyrics/src/main/kotlin/echo/music/iad1tya/lyrics/UnisonLyricsProvider.kt`

This file only shows the wrapper. The actual API calls are in `unison/` module.

## Current App Source

**File:** `src/main/backend/services/lyrics/lyrics.service.ts` lines 1454-1523

### Endpoints Used

1. **Video ID search** (when available):
   - GET `https://unison.betterlyrics.org/lyrics?v={videoId}`

2. **Title/Artist search** (fallback):
   - GET `https://unison.betterlyrics.org/lyrics?song={title}&artist={artist}&duration={seconds}`

### Response Structure
JSON response can contain:
- `ttmlContent`: `<tt>...</tt>` XML
- `elrc`: Enhanced LRC format
- `content[]`: Array of `{timestamp, text, words[]}`

### Echo-Music Unison (needs verification from unison module)

The `Unison.kt` module would show exact endpoint format. Current app sends:
- `?song=` (title param)
- `?artist=`
- `?v=` (video ID, optional)

If Echo-Music sends `?title=` and `?durationSeconds=` instead of `?song=` and `?duration`, that's the root cause of the 404s.

---

## Paxsenix Provider

## Echo-Music Source

**File:** `paxsenixlyrics/src/main/kotlin/com/music/paxsenix/Paxsenix.kt`

### Endpoints Used

1. **Search**: GET `https://lyrics.paxsenix.org/apple-music/search?q={title} {artist}`
2. **Get Lyrics**: GET `https://lyrics.paxsenix.org/apple-music/lyrics?id={id}`

### Response Structure
```json
{
  "id": "abc123",
  "displayName": "Song Title",
  "artistName": "Artist",
  "duration": 217000,
  "ttmlContent": "<tt>...</tt>",
  "elrc": "[00:12.00]line1<00:12.50>word1...",
  "content": [
    {"timestamp": 12000, "text": "line1", "words": [{"text": "w1", "startMs": 12000, "endMs": 13000}]}
  ]
}
```

### Current App Diff
Current app uses same endpoints. No significant difference.

---

## KuGou Provider

## Echo-Music Source

**File:** `kugou/src/main/kotlin/com/music/kugou/KuGou.kt`

### Endpoints Used

1. **Search**: GET `https://songsearch.kugou.com/song_search_v2`
   - Params: `keyword`, `page`, `pagesize`, `showtype`

2. **Hash Lookup**: GET `https://krcs.kugou.com/search`
   - Params: `hash`, `ver`, `man`, `client`

3. **Download**: GET `https://lyrics.kugou.com/download`
   - Params: `fmt`, `charset`, `client`, `ver`, `id`, `accesskey`

### Response Structure
Search returns:
```json
{
  "data": {
    "lists": [{
      "FileHash": "abc123",
      "SongName": "Title",
      "SingerName": "Artist"
    }]
  }
}
```

Download returns:
```json
{
  "content": "base64-encoded LRC"
}
```

### Current App Diff
Current app uses identical endpoints. The "no content" failures are likely due to the Chinese lyrics database not having Western/Japanese tracks.

---

## BetterLyrics Provider

## Source

**File:** `betterlyrics/src/main/kotlin/com/music/echo/betterlyrics/BetterLyrics.kt`

### Endpoint
GET `https://lyrics-api.boidu.dev/getLyrics`

| Param | Current | Echo-Music |
|---|---|---|
| Title | `s` | `s` |
| Artist | `a` | `a` |
| Duration | `d` | `d` |
| Album | `al` | `al` |

### Response
```json
{ "ttml": "<tt xmlns='...'>..." }
```

### Processing
Echo-Music's `BetterLyrics.getLyrics()` fetches TTML then calls `TTMLParser.parseTTML()` + `toLRC()`.

Current app has additional fallback handling for `syncedLyrics`, `lyrics`, `lrc` keys in the response.