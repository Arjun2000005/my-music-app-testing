export interface YouTubeClientConfig {
    androidSdkVersion?: string;
    clientId: string;
    clientName: string;
    clientVersion: string;
    deviceMake?: string;
    deviceModel?: string;
    loginSupported?: boolean;
    osName?: string;
    osVersion?: string;
    userAgent: string;
}

export const USER_AGENT_WEB =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';

export const ORIGIN_YOUTUBE_MUSIC = 'https://music.youtube.com';
export const REFERER_YOUTUBE_MUSIC = 'https://music.youtube.com/';
export const API_URL_YOUTUBE_MUSIC = 'https://music.youtube.com/youtubei/v1';

export const CLIENTS = {
    ANDROID: {
        androidSdkVersion: '34',
        clientId: '3',
        clientName: 'ANDROID',
        clientVersion: '20.10.38',
        osName: 'Android',
        osVersion: '14',
        userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
    } as YouTubeClientConfig,

    ANDROID_VR_1_65_10: {
        androidSdkVersion: '32',
        clientId: '28',
        clientName: 'ANDROID_VR',
        clientVersion: '1.65.10',
        deviceMake: 'Oculus',
        deviceModel: 'Quest 3',
        loginSupported: false,
        osName: 'Android',
        osVersion: '12L',
        userAgent:
            'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    } as YouTubeClientConfig,

    IOS_MUSIC: {
        clientId: '26',
        clientName: 'IOS_MUSIC',
        clientVersion: '7.01.05',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        loginSupported: false,
        osName: 'iOS',
        osVersion: '18.2.22C152',
        userAgent:
            'com.google.ios.youtubemusic/7.01.05 (iPhone16,2; U; CPU iOS 18_2 like Mac OS X;)',
    } as YouTubeClientConfig,

    TVHTML5: {
        clientId: '7',
        clientName: 'TVHTML5',
        clientVersion: '7.20260213.00.00',
        loginSupported: true,
        userAgent:
            'Mozilla/5.0(SMART-TV; Linux; Tizen 4.0.0.2) AppleWebkit/605.1.15 (KHTML, like Gecko) SamsungBrowser/9.2 TV Safari/605.1.15',
    } as YouTubeClientConfig,

    VISIONOS: {
        clientId: '101',
        clientName: 'VISIONOS',
        clientVersion: '0.1',
        deviceMake: 'Apple',
        deviceModel: 'RealityDevice14,1',
        loginSupported: false,
        osName: 'visionOS',
        osVersion: '1.3.21O771',
        userAgent:
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    } as YouTubeClientConfig,

    WEB_REMIX: {
        clientId: '67',
        clientName: 'WEB_REMIX',
        clientVersion: '1.20260213.01.00',
        loginSupported: true,
        userAgent: USER_AGENT_WEB,
    } as YouTubeClientConfig,
};

export const createClientContext = (
    client: YouTubeClientConfig,
    visitorData?: null | string,
    locale = { gl: 'US', hl: 'en' },
) => {
    return {
        client: {
            androidSdkVersion: client.androidSdkVersion,
            clientName: client.clientName,
            clientVersion: client.clientVersion,
            deviceMake: client.deviceMake,
            deviceModel: client.deviceModel,
            gl: locale.gl,
            hl: locale.hl,
            osName: client.osName,
            osVersion: client.osVersion,
            visitorData: visitorData || undefined,
        },
        user: {
            lockedSafetyMode: false,
        },
    };
};
