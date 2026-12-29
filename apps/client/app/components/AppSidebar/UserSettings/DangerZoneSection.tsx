import type { Ref } from 'react';
import { Trash2Icon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import SettingsCard from '@/components/SettingsCard';
import type { DangerAction } from '@/components/AppSidebar/UserSettings/shared';

interface DangerZoneSectionProps {
  sectionRef: Ref<HTMLElement>;
  isPending: boolean;
  onRequestAction: (action: DangerAction) => void;
}

const DangerZoneSection = ({ sectionRef, isPending, onRequestAction }: DangerZoneSectionProps) => (
  <SettingsCard
    ref={sectionRef}
    icon={Trash2Icon}
    title="Danger zone"
    isDanger
    description="Remove local data from this browser. These actions cannot be undone.">
    <div className="flex flex-wrap gap-2">
      {/* The wider action carries the stronger style. */}
      <Button
        type="button"
        variant="outline"
        className="pointer-coarse:h-11"
        disabled={isPending}
        onClick={() => onRequestAction('delete-chats')}>
        <Trash2Icon className="mr-2 size-4" />
        Delete all chats
      </Button>
      <Button
        type="button"
        variant="destructive"
        className="pointer-coarse:h-11"
        disabled={isPending}
        onClick={() => onRequestAction('reset-data')}>
        <Trash2Icon className="mr-2 size-4" />
        Delete everything
      </Button>
    </div>
  </SettingsCard>
);

export default DangerZoneSection;
