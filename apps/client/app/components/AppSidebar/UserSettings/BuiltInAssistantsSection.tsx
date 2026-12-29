import { CheckIcon, SparklesIcon } from 'lucide-react';

import type { profilesType } from 'utils';

import { builtInProfiles } from '@/utils/assistants';
import ProfileAvatar from '@/components/ProfileAvatar';
import SettingsCard from '@/components/SettingsCard';
import { Button } from '@/components/ui/button';

interface BuiltInAssistantsSectionProps {
  /** What new chats start with. `custom` stands for one of the person's own. */
  profile: profilesType;
  disabled: boolean;
  onPick: (profile: profilesType) => void;
}

const BuiltInAssistantsSection = ({ profile, disabled, onPick }: BuiltInAssistantsSectionProps) => (
  <SettingsCard
    name="built-in"
    icon={SparklesIcon}
    title="Built-in assistants"
    description="Pick one for new chats. To change a chat you have, use its settings."
    className="p-0">
    <ul className="divide-y divide-border/60">
      {builtInProfiles.map(({ code, text, description }) => {
        const isUsed = code === profile;
        return (
          <li
            key={code}
            data-setting={code}
            tabIndex={-1}
            className="flex scroll-my-4 items-center gap-3 px-4 py-3 outline-none last:rounded-b-xl">
            <ProfileAvatar profile={code} className="size-8 rounded-lg [&>svg]:size-4" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{text}</p>
              <p className="text-xs text-pretty text-muted-foreground">{description}</p>
            </div>
            <Button
              type="button"
              variant={isUsed ? 'secondary' : 'outline'}
              size="sm"
              className="w-20 shrink-0 gap-1.5 pointer-coarse:h-11"
              aria-pressed={isUsed}
              disabled={disabled}
              onClick={() => !isUsed && onPick(code)}>
              {isUsed && <CheckIcon aria-hidden="true" className="size-3.5" />}
              {isUsed ? 'In use' : 'Use'}
              <span className="sr-only"> {text} for new chats</span>
            </Button>
          </li>
        );
      })}
    </ul>
  </SettingsCard>
);

export default BuiltInAssistantsSection;
