export interface YouTubeClientConfig {
  clientName: string;
  clientVersion: string;
  clientId: string;
  userAgent: string;
  osName?: string;
  osVersion?: string;
  deviceMake?: string;
  deviceModel?: string;
  androidSdkVersion?: string;
  loginSupported?: boolean;
}

export const USER_AGENT_WEB =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';

export const ORIGIN_YOUTUBE_MUSIC = 'https://music.youtube.com';
export const REFERER_YOUTUBE_MUSIC = 'https://music.youtube.com/';
export const API_URL_YOUTUBE_MUSIC = 'https://music.youtube.com/youtubei/v1';

export const CLIENTS = {
  WEB_REMIX: {
    clientName: 'WEB_REMIX',
    clientVersion: '1.20260213.01.00',
    clientId: '67',
    userAgent: USER_AGENT_WEB,
    loginSupported: true
  } as YouTubeClientConfig,

  ANDROID_VR_1_65_10: {
    clientName: 'ANDROID_VR',
    clientVersion: '1.65.10',
    clientId: '28',
    userAgent:
      'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    osName: 'Android',
    osVersion: '12L',
    deviceMake: 'Oculus',
    deviceModel: 'Quest 3',
    androidSdkVersion: '32',
    loginSupported: false
  } as YouTubeClientConfig,

  VISIONOS: {
    clientName: 'VISIONOS',
    clientVersion: '0.1',
    clientId: '101',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    osName: 'visionOS',
    osVersion: '1.3.21O771',
    deviceMake: 'Apple',
    deviceModel: 'RealityDevice14,1',
    loginSupported: false
  } as YouTubeClientConfig,

  TVHTML5: {
    clientName: 'TVHTML5',
    clientVersion: '7.20260213.00.00',
    clientId: '7',
    userAgent:
      'Mozilla/5.0(SMART-TV; Linux; Tizen 4.0.0.2) AppleWebkit/605.1.15 (KHTML, like Gecko) SamsungBrowser/9.2 TV Safari/605.1.15',
    loginSupported: true
  } as YouTubeClientConfig
};

export const createClientContext = (
  client: YouTubeClientConfig,
  visitorData?: string | null,
  locale = { hl: 'en', gl: 'US' }
) => {
  return {
    client: {
      clientName: client.clientName,
      clientVersion: client.clientVersion,
      osName: client.osName,
      osVersion: client.osVersion,
      deviceMake: client.deviceMake,
      deviceModel: client.deviceModel,
      androidSdkVersion: client.androidSdkVersion,
      hl: locale.hl,
      gl: locale.gl,
      visitorData: visitorData || undefined
    },
    user: {
      lockedSafetyMode: false
    }
  };
};
