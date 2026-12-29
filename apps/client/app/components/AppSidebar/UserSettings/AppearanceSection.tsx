import { useId, type Ref } from 'react';
import { MoonIcon, SunIcon } from 'lucide-react';
import { useTheme } from 'next-themes';

import SegmentedControl from '@/components/SegmentedControl';
import SettingsCard from '@/components/SettingsCard';

const themes = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

interface AppearanceSectionProps {
  sectionRef: Ref<HTMLElement>;
  onSaved: () => void;
}

const AppearanceSection = ({ sectionRef, onSaved }: AppearanceSectionProps) => {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const labelId = useId();

  return (
    <SettingsCard
      ref={sectionRef}
      // On System, the icon shows the look the device picked.
      icon={resolvedTheme === 'dark' ? MoonIcon : SunIcon}
      title="Appearance"
      description="Choose the look that feels right."
      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <span id={labelId} className="text-sm font-medium">
        Theme
      </span>
      <SegmentedControl
        options={themes}
        value={theme ?? 'system'}
        labelledBy={labelId}
        className="w-full sm:w-72"
        onChange={(value) => {
          setTheme(value);
          onSaved();
        }}
      />
    </SettingsCard>
  );
};

export default AppearanceSection;
