import { AppThemeConfiguration } from './app-theme-types';

export const defaultTheme: AppThemeConfiguration = {
    app: {
        'content-max-width': '1800px',
        'overlay-header':
            'linear-gradient(transparent 0%, rgb(0 0 0 / 85%) 100%), var(--theme-background-noise)',
        'overlay-subheader':
            'linear-gradient(180deg, rgb(0 0 0 / 5%) 0%, var(--theme-colors-background) 100%), var(--theme-background-noise)',
        'root-font-size': '16px',
        'scrollbar-handle-active-background': 'rgba(160, 160, 160, 40%)',
        'scrollbar-handle-background': 'rgba(160, 160, 160, 20%)',
        'scrollbar-handle-border-radius': '0',
        'scrollbar-handle-hover-background': 'rgba(160, 160, 160, 60%)',
        'scrollbar-size': '9px',
        'scrollbar-track-active-background': 'transparent',
        'scrollbar-track-background': 'transparent',
        'scrollbar-track-border-radius': '0',
        'scrollbar-track-hover-background': 'transparent',
    },
    colors: {
        background: 'rgb(11, 11, 13)',
        'background-alternate': 'rgb(16, 16, 19)',
        black: 'rgb(0, 0, 0)',
        foreground: 'rgb(245, 245, 247)',
        'foreground-muted': 'rgb(161, 161, 170)',
        primary: 'rgb(250, 45, 72)',
        'state-error': 'rgb(235, 60, 60)',
        'state-info': 'rgb(250, 45, 72)',
        'state-success': 'rgb(50, 204, 50)',
        'state-warning': 'rgb(255, 140, 60)',
        surface: 'rgb(23, 23, 27)',
        'surface-foreground': 'rgb(245, 245, 247)',
        white: 'rgb(255, 255, 255)',
    },
    mode: 'dark',
};
