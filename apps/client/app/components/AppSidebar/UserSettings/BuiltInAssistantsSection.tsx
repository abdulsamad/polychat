import { SparklesIcon } from 'lucide-react';

import type { profilesType } from 'utils';

import { builtInProfiles } from '@/utils/assistants';
import ProfileAvatar from '@/components/ProfileAvatar';
import SettingsCard from '@/components/SettingsCard';
import UseForNewChats from './UseForNewChats';

interface BuiltInAssistantsSectionProps {
  /** What new chats answer as. `custom` stands for one of the person's own. */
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
      {builtInProfiles.map(({ code, text, description }) => (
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
          <UseForNewChats
            name={text}
            isUsed={code === profile}
            disabled={disabled}
            onUse={() => onPick(code)}
          />
        </li>
      ))}
    </ul>
  </SettingsCard>
);

export default BuiltInAssistantsSection;
