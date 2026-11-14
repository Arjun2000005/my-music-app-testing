# KuGou Provider

## Echo-Music Source

**File:** `lyrics/src/main/kotlin/echo/music/iad1tya/lyrics/KuGouLyricsProvider.kt`

```kotlin
object KuGouLyricsProvider : LyricsProvider {
  override val name = "Kugou"

  override fun isEnabled(context: Context): Boolean = context.dataStore[EnableKugouKey] ?: true

  override suspend fun getLyrics(
    title: String,
    artist: String,
    duration: Int,
    album: String?,
  ): Result<String> = KuGou.getLyrics(title, artist, duration, album)

  override suspend fun getAllLyrics(
    title: String,
    artist: String,
    duration: Int,
    album: String?,
    callback: (String) -> Unit,
  ) {
    KuGou.getAllPossibleLyricsOptions(title, artist, duration, album, callback)
  }
}
```

## Current App Source

**File:** `src/main/backend/services/lyrics/lyrics.service.ts` lines 515-601

```typescript
public async queryKuGou(
  title: string,
  artist: string,
  duration?: number,
): Promise<LyricsResult | null> {
  // Uses https://songsearch.kugou.com/song_search_v2
  // Then https://krcs.kugou.com/search and https://lyrics.kugou.com/download
}

public async queryKuGouByHash(hash: string): Promise<null | string> {
  // Uses https://krcs.kugou.com/search and https://lyrics.kugou.com/download
}
```

## Endpoint Comparison

| Aspect | Current App | Echo-Music |
|---|---|---|
| **Base URL** | `https://songsearch.kugou.com` | Uses `kugou` module (need to check) |
| **Search Path** | `/song_search_v2?keyword=...` | Unknown from provider file |
| **Query Params** | `keyword` = "artist title" | Need to check KuGou.kt |
| **Headers/User-Agent** | `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)` | Unknown |
| **Auth** | None | None |
| **Response Parsing** | Parses Chinese API response for `lists[].FileHash` | Need to check module |
| **Diff** | Uses two-stage: search → hash → download | Likely similar |

## Current App Search Flow

1. Search: `https://songsearch.kugou.com/song_search_v2?keyword=artist%20title&pagesize=5`
2. Response: `{ data: { lists: [{ FileHash: "..." }] } }`
3. Download: `https://lyrics.kugou.com/download?fmt=lrc&charset=utf8&client=pc&ver=1&id=...&accesskey=...`
4. Response: `{ content: "..." }` (base64 encoded LRC)

## Root Cause for "No Content" Failures

Based on the smoke test showing "no content":
- KuGou is a **Chinese lyrics service** with limited Western catalog
- The search may return songs that don't have lyrics in their database
- The download endpoint may require valid `accesskey` that's time-sensitive
- Rate limits or regional blocks may affect API access

## Note

This provider requires investigation of the Echo-Music `kugou` module for exact endpoints.