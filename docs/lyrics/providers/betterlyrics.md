# BetterLyrics Provider

## Echo-Music Source

**File:** `lyrics/src/main/kotlin/echo/music/iad1tya/lyrics/BetterLyricsProvider.kt`

```kotlin
object BetterLyricsProvider : LyricsProvider {
  override val name = "BetterLyrics"

  override fun isEnabled(context: Context): Boolean =
    context.dataStore[EnableBetterLyricsKey] ?: true

  override suspend fun getLyrics(
    title: String,
    artist: String,
    duration: Int,
    album: String?,
  ): Result<String> = BetterLyrics.getLyrics(title, artist, duration, album)

  override suspend fun getAllLyrics(
    title: String,
    artist: String,
    duration: Int,
    album: String?,
    callback: (String) -> Unit,
  ) {
    BetterLyrics.getAllLyrics(title, artist, duration, album, callback)
  }
}
```

## Current App Source

**File:** `src/main/backend/services/lyrics/lyrics.service.ts` lines 108-189

```typescript
public async queryBetterLyrics(
  title: string,
  artist: string,
  duration?: number,
  album?: string,
): Promise<LyricsResult | null> {
  // Uses https://lyrics-api.boidu.dev/getLyrics
  // Has retry logic with 401 handling
  // Parses TTML to synced lyrics
}
```

**File:** `src/main/backend/services/lyrics/youtube-music-lyrics.parser.ts` (for the underlying YouTube music lyrics)

## Endpoint Comparison

| Aspect | Current App | Echo-Music |
|---|---|---|
| **Base URL** | `https://lyrics-api.boidu.dev` | `https://lyrics-api.boidu.dev` (same) |
| **Get Method** | Custom with album retry on 401 | `BetterLyrics.getLyrics()` |
| **Path** | `/getLyrics` | `/getLyrics` |
| **Query Params** | `s` (title), `a` (artist), `d` (duration), `al` (album) | Same |
| **Headers/User-Agent** | `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)` | No explicit UA set (Ktor default) |
| **Auth** | None | None |
| **Response Parsing** | Parses JSON, handles `ttml`, `syncedLyrics`, `lyrics`, `lrc` keys | Assumes `ttml` key in `TTMLResponse` |
| **Diff** | Has timeout via `AbortController` | Uses Ktor `HttpTimeout` (15s) |
| **Diff** | Current app has 401 retry loop trying different albums | Echo-Mark doesn't show this logic |

## Response Structure

Echo-Music expects:
```json
{
  "ttml": "<tt xmlns=...>...</tt>"
}
```

Current app handles:
```json
{
  "ttml": "...",
  "syncedLyrics": "...",
  "lyrics": "...",
  "lrc": "..."
}
```

## Synced Detection

- **Line-synced:** TTML or LRC format with time tags
- **Word-synced:** Enhanced LRC with word-level timing or TTML with `<span>` elements

## Known Issues

- The API endpoint `lyrics-api.boidu.dev` is unreliable (mentioned in comments that mirrors exist)
- Current app has multiple mirror servers in `YOULY_SERVERS` list that could be used