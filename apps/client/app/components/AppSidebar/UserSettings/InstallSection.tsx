import { useId, type Ref } from 'react';
import { DownloadIcon, MonitorSmartphoneIcon } from 'lucide-react';

import { useInstallApp } from '@/hooks/useInstallApp';
import { Button } from '@/components/ui/button';
import SettingsCard from '@/components/SettingsCard';

/** Only where the browser offers to install the app, so not in the installed app itself. */
const InstallSection = ({ sectionRef }: { sectionRef: Ref<HTMLElement> }) => {
  const { canInstall, install } = useInstallApp();
  const descriptionId = useId();
  if (!canInstall) return null;

  return (
    <SettingsCard
      ref={sectionRef}
      icon={MonitorSmartphoneIcon}
      title="Install app"
      description="Open PolyChat from your home screen or desktop, in its own window."
      descriptionId={descriptionId}>
      <Button
        type="button"
        variant="outline"
        className="pointer-coarse:h-11"
        aria-describedby={descriptionId}
        onClick={({ currentTarget }) => {
          // The card goes, and the focus would fall back to the top of Settings.
          const next = currentTarget.closest('section')?.nextElementSibling;
          if (next instanceof HTMLElement) next.focus({ preventScroll: true });
          install();
        }}>
        <DownloadIcon className="mr-2 size-4" />
        Install PolyChat
      </Button>
    </SettingsCard>
  );
};

export default InstallSection;
