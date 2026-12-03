import { useFullScreenPlayerStore, usePlaybackSettings } from '/@/renderer/store';

export function useIsLocalVisualizerSurfaceVisible(): boolean {
    const { webAudio: webAudioEnabled } = usePlaybackSettings();
    const { activeTab, expanded, visualizerExpanded } = useFullScreenPlayerStore();

    const fullScreenPlayerVisualizerTab = expanded && activeTab === 'visualizer' && webAudioEnabled;
    const fullScreenVisualizerOverlay = visualizerExpanded && webAudioEnabled;

    return fullScreenPlayerVisualizerTab || fullScreenVisualizerOverlay;
}
