import { SettingsContent } from '/@/renderer/features/settings/components/settings-content';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryContainer } from '/@/renderer/features/shared/components/library-container';

const SettingsRoute = () => (
    <AnimatedPage>
        <LibraryContainer>
            <SettingsContent />
        </LibraryContainer>
    </AnimatedPage>
);

export default SettingsRoute;
