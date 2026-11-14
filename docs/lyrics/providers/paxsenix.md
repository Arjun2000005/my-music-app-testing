# Paxsenix Provider

## Echo-Music Source

**File:** `lyrics/src/main/kotlin/echo/music/iad1tya/lyrics/PaxSenixLyricsProvider.kt`

```kotlin
object PaxSenixLyricsProvider : LyricsProvider {
  private const val TAG = "PaxSenixProvider"

  override val name = "Paxsenix"

  override fun isEnabled(context: Context) {
    val enabled = context.dataStore[EnablePaxsenixKey] ?: true
    if (enabled) {
      Paxsenix.init(context)
    }
    return enabled
  }

  override suspend fun getLyrics(
    title: String,
    artist: String,
    duration: Int,
    album: String?,
  ): Result<String> {
    Timber.tag(TAG).d("getLyrics: title='$title', artist='$artist', duration=$duration")
    return try {
      Paxsenix.getLyrics(title, artist, duration, album)
    } catch (e: Exception) {
      Timber.tag(TAG).e(e, "Exception in getLyrics")
      Result.failure(e)
    }
  }
}
```

## Current App Source

**File:** `src/main/backend/services/lyrics/lyrics.service.ts` lines 967-1029 (search) and 1034-1129 (get by id)

```typescript
public async queryPaxsenix(
  title: string,
  artist: string,
  duration?: number,
): Promise<LyricsResult | null> {
  // Uses https://lyrics.paxsenix.org/apple-music/search?q=...
  // Then https://lyrics.paxsenix.org/apple-music/lyrics?id=...
  // Parses JSON response with ttmlContent, elrc, content fields
}

public async queryPaxsenixById(id: string): Promise<LyricsResult | null> {
  // Uses https://lyrics.paxsenix.org/apple-music/lyrics?id=...
}
```

## Endpoint Comparison

| Aspect | Current App | Echo-Music |
|---|---|---|
| **Base URL** | `https://lyrics.paxsenix.org/apple-music` | Uses `Paxsenix` module (need to check) |
| **Search Path** | `/apple-music/search?q={title} {artist}` | Unknown from provider file |
| **Get Path** | `/apple-music/lyrics?id={id}` | `Paxsenix.getLyrics(title, artist, duration, album)` |
| **Query Params** | Search: `q`; Get: `id` | Provider API: title, artist, duration, album |
| **Headers/User-Agent** | `User-Agent: echomusic/1.0` | Unknown |
| **Auth** | None | None |
| **Response Parsing** | Parses JSON: `{ ttmlContent, elrc, content[] }` | Returns lyric string |
| **Diff** | Two-step: search then get by ID | Single call with title/artist |

## Current App Search Flow

1. Search: `https://lyrics.paxsenix.org/apple-music/search?q=title%20artist`
2. Response: Array of results sorted by duration match score
3. For each top result:
   - Fetch lyrics: `https://lyrics.paxsenix.org/apple-music/lyrics?id={item.id}`
   - Parse `ttmlContent` or `elrc` or `content` array
   - Convert to synced format

## Response Structure

Echo-Music expects the provider module to return a lyric string directly.

Current app receives:
```json
{
  "ttmlContent": "<tt>...</tt>",
  "elrc": "[00:12.00]line1<00:12.50.00>word1...",
  "content": [
    { "timestamp": 12000, "text": "line1", "words": [...] }
  ],
  "type": "Syllable" | "Line"
}
```

## Recommendation

The current app's two-step approach (search → fetch by ID) provides better matching. Consider keeping this pattern in the new implementation.