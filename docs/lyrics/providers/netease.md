# NetEase Provider (Current-Only)

This provider exists only in the current app, not in Echo-Music.

## Source

**File:** `src/main/backend/services/lyrics/lyrics.service.ts` lines 858-965

```typescript
public async queryNetease(
  title: string,
  artist: string,
  duration?: number,
): Promise<LyricsResult | null> {
  // Uses https://music.163.com/api/search/get (POST)
  // Then https://music.163.com/api/song/lyric?id={songId}&lv=1&kv=1&tv=-1
}
```

## Endpoints

| Method | URL | Params | Notes |
|---|---|---|---|
| POST | `https://music.163.com/api/search/get` | `s={query}`, `type=1`, `limit=5` | Search for song IDs |
| GET | `https://music.163.com/api/song/lyric?id={id}&lv=1&kv=1&tv=-1` | Song ID | Get lyrics (lv=1 = lyrics view 1) |

## Headers

```
Content-Type: application/x-www-form-urlencoded
Referer: https://music.163.com/
User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)
```

## Response Structure

Search:
```json
{
  "result": {
    "songs": [{
      "id": 123456789,
      "name": "Song Title",
      "ar": [{ "name": "Artist" }],
      "duration": 217000, // ms
      "alia": [], // aliases
      ...
    }]
  }
}
```

Lyrics:
```json
{
  "lrc": { "lyric": "[00:12.00]First line\n[00:15.50]Second line\n..." },
  "klyric": { "lyric": "..." }, // word timing
  "tlyric": { "lyric": "..." }   // translation
}
```

## Processing

1. Find best match by duration within 5 seconds
2. Fetch lyrics by song ID
3. If `klyric` exists, merge with `lrc` for word timing (`lrcMux`)
4. If `tlyric` exists, merge translations (with `_BREAK_` separator)

## Note

This is a Chinese music service with large Western catalog coverage. Should be kept as a current-only provider.