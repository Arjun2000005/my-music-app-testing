# Unison Provider

## Echo-Music Source

**File:** `lyrics/src/main/kotlin/echo/music/iad1tya/lyrics/UnisonLyricsProvider.kt`

```kotlin
object UnisonLyricsProvider : LyricsProvider {
  override val name: String = "Unison"

  override fun isEnabled(context: Context) =
    context.dataStore[UnisonLyricsEnabledKey] ?: true

  override suspend fun getLyrics(
    title: String,
    artist: String,
    duration: Int,
    album: String?,
  ): Result<String> =
    Unison.getLyrics(
        videoId = id,
        title = title,
        artist = artist,
        album = album,
        durationSeconds = duration
      )
      .map { convertIfTTML(it) }

  private fun convertIfTTML(content: String): String {
    return if (content.startsWith("<tt", ignoreCase = true)) {
      val parsedLines = echo.music.iad1tya.betterlyrics.TTMLParser.parseTTML(content)
      echo.music.iad1tya.betterlyrics.TTMLParser.toLRC(parsedLines)
    } else {
      content
    }
  }
}
```

## Current App Source

**File:** `src/main/backend/services/lyrics/lyrics.service.ts` lines 1454-1523

```typescript
public async queryUnison(
  title: string,
  artist: string,
  duration?: number,
  videoId?: string,
): Promise<LyricsResult | null> {
  const baseUrl = 'https://unison.betterlyrics.org/lyrics';
  // Tries /lyrics?v=videoId first, then /lyrics?song=title&artist=artist&duration=...
  // Parses TTML to synced lyrics
}
```

## Endpoint Comparison

| Aspect | Current App | Echo-Music |
|---|---|---|
| **Base URL** | `https://unison.betterlyrics.org/lyrics` | Same |
| **Video ID Path** | `/lyrics?v={videoId}` (when videoId provided) | `/lyrics?v={videoId}` |
| **Search Path** | `/lyrics?song={title}&artist={artist}&duration={seconds}` | `/lyrics?videoId={id}&title={title}&artist={artist}&album={album}&durationSeconds={duration}` |
| **Query Params** | `song`, `artist`, `duration` | `videoId`, `title`, `artist`, `album`, `durationSeconds` |
| **Headers/User-Agent** | `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)` | Unknown |
| **Auth** | None | None |
| **Response Parsing** | Parses JSON, handles `ttmlContent`, `elrcMultiPerson`, `elrc`, `content` | Returns raw string, then `convertIfTTML()` |
| **Diff** | Uses `song` param for title search | Uses `title` param |
| **Diff** | Current app has videoId fallback, Echo-Music always searches by title/artist/duration |

## Root Cause for 404 Failures

1. **API Changes**: The Unison API may have changed endpoints
2. **Missing videoId**: For YouTube-based songs, videoId is often unavailable in Navidrome/Jellyfin libraries
3. **Rate Limiting**: Community API may be rate-limited
4. **Content Availability**: Not all songs have community-submitted lyrics

## Search Strategy (Current App)

When videoId is provided:
- Try `/lyrics?v={videoId}` directly

When videoId is NOT provided:
- Try `/lyrics?song={title}&artist={artist}&duration={duration}`
- Uses title/artist/duration to find matching lyrics

## Recommendation

The current app's approach of trying videoId first, then falling back to title search, is sound. The 404s in testing suggest either:
1. The API endpoint changed
2. The test tracks weren't indexed in the Unison database