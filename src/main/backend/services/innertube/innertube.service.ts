import {
  API_URL_YOUTUBE_MUSIC,
  CLIENTS,
  createClientContext,
  ORIGIN_YOUTUBE_MUSIC,
  REFERER_YOUTUBE_MUSIC,
  type YouTubeClientConfig
} from './clients';

export class InnerTubeService {
  private visitorData: string | null = null;
  private locale = { hl: 'en', gl: 'US' };

  constructor() {
    this.refreshVisitorData().catch(() => {});
  }

  async refreshVisitorData(): Promise<string | null> {
    try {
      const res = await fetch('https://music.youtube.com/sw.js_data');
      const text = await res.text();
      const regex = /Cg[a-zA-Z0-9_-]{18,}/;
      const match = text.match(regex);
      if (match && match[0]) {
        this.visitorData = match[0];
        return this.visitorData;
      }
    } catch {
      // Fallback: visitorData can be updated from any responseContext
    }
    return this.visitorData;
  }

  private updateVisitorDataFromResponse(data: any): void {
    const vd = data?.responseContext?.visitorData;
    if (vd && typeof vd === 'string') {
      this.visitorData = vd;
    }
  }

  async request<T = any>(
    endpoint: string,
    client: YouTubeClientConfig,
    body: Record<string, any> = {},
    params: Record<string, string | number | boolean | undefined> = {}
  ): Promise<T> {
    const url = new URL(`${API_URL_YOUTUBE_MUSIC}/${endpoint}`);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) {
        url.searchParams.append(k, String(v));
      }
    }

    const payload = {
      context: createClientContext(client, this.visitorData, this.locale),
      ...body
    };

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Accept-Language': `${this.locale.hl},${this.locale.gl};q=0.9,en;q=0.8`,
      'User-Agent': client.userAgent,
      'X-Goog-Api-Format-Version': '1',
      'X-YouTube-Client-Name': client.clientId,
      'X-YouTube-Client-Version': client.clientVersion,
      Origin: ORIGIN_YOUTUBE_MUSIC,
      Referer: REFERER_YOUTUBE_MUSIC
    };

    if (this.visitorData) {
      headers['X-Goog-Visitor-Id'] = this.visitorData;
    }

    const response = await fetch(url.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `InnerTube request to ${endpoint} failed (${response.status}): ${errorText.slice(0, 200)}`
      );
    }

    const data = await response.json();
    this.updateVisitorDataFromResponse(data);
    return data as T;
  }

  async search(
    query?: string,
    params?: string,
    continuation?: string
  ): Promise<any> {
    const body: Record<string, any> = {};
    if (query) body.query = query;
    if (params) body.params = params;

    const queryParams: Record<string, string | undefined> = {};
    if (continuation) {
      queryParams.continuation = continuation;
      queryParams.ctoken = continuation;
    }

    return this.request('search', CLIENTS.WEB_REMIX, body, queryParams);
  }

  async getSearchSuggestions(input: string): Promise<any> {
    return this.request('music/get_search_suggestions', CLIENTS.WEB_REMIX, {
      input
    });
  }

  async browse(
    browseId?: string,
    params?: string,
    continuation?: string
  ): Promise<any> {
    const body: Record<string, any> = {};
    if (browseId) body.browseId = browseId;
    if (params) body.params = params;
    if (continuation) body.continuation = continuation;

    return this.request('browse', CLIENTS.WEB_REMIX, body);
  }

  async next(
    videoId?: string,
    playlistId?: string,
    continuation?: string
  ): Promise<any> {
    const body: Record<string, any> = {};
    if (videoId) body.videoId = videoId;
    if (playlistId) body.playlistId = playlistId;
    if (continuation) body.continuation = continuation;

    return this.request('next', CLIENTS.WEB_REMIX, body);
  }

  async player(
    videoId: string,
    client: YouTubeClientConfig = CLIENTS.VISIONOS,
    playlistId?: string
  ): Promise<any> {
    if (!this.visitorData) {
      await this.refreshVisitorData();
    }

    const body: Record<string, any> = {
      videoId
    };
    if (playlistId) body.playlistId = playlistId;

    return this.request('player', client, body);
  }

  async getTranscript(videoId: string): Promise<any> {
    const params = Buffer.from(`\n\x0b${videoId}`).toString('base64');
    return this.request(
      'get_transcript',
      CLIENTS.WEB_REMIX,
      { params },
      { key: 'AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX3' }
    );
  }
}

export const innertubeService = new InnerTubeService();
