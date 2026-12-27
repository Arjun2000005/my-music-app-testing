import { useFullScreenPlayerStore, usePlaybackSettings } from '/@/renderer/store';

export function useIsLocalVisualizerSurfaceVisible(): boolean {
    const { webAudio: webAudioEnabled } = usePlaybackSettings();
    const activeTab = useFullScreenPlayerStore((state) => state.activeTab);
    const expanded = useFullScreenPlayerStore((state) => state.expanded);
    const visualizerExpanded = useFullScreenPlayerStore((state) => state.visualizerExpanded);

    const fullScreenPlayerVisualizerTab = expanded && activeTab === 'visualizer' && webAudioEnabled;
    const fullScreenVisualizerOverlay = visualizerExpanded && webAudioEnabled;

    return fullScreenPlayerVisualizerTab || fullScreenVisualizerOverlay;
}
