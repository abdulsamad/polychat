import { useId, type Ref } from 'react';
import { useAtom } from 'jotai';
import { LanguagesIcon } from 'lucide-react';

import { languages } from 'utils';

import { configAtom, enqueuePersistence } from '@/store';
import { getFailedSaves } from '@/utils/save-status';
import SettingsCard from '@/components/SettingsCard';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface LanguageSectionProps {
  sectionRef: Ref<HTMLElement>;
  onSaved: () => void;
}

const LanguageSection = ({ sectionRef, onSaved }: LanguageSectionProps) => {
  const [config, setConfig] = useAtom(configAtom);
  const id = useId();

  const pick = async (language: string) => {
    setConfig({ ...config, language: language as typeof config.language });
    // Its save is queued by now. One that fails is reported by `SaveNotice`.
    await enqueuePersistence(async () => undefined);
    if (!getFailedSaves().settings) onSaved();
  };

  return (
    <SettingsCard
      ref={sectionRef}
      icon={LanguagesIcon}
      title="Language"
      description="Set the language used in responses."
      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <label htmlFor={id} className="text-sm font-medium">
        Response language
      </label>
      <Select value={config.language} onValueChange={(language) => void pick(language)}>
        <SelectTrigger id={id} className="w-full bg-(--glass-inset) sm:w-72 pointer-coarse:h-11">
          <SelectValue placeholder="Language" />
        </SelectTrigger>
        <SelectContent>
          {languages.map(({ code, text, nativeText }) => (
            <SelectItem key={code} value={code} textValue={text}>
              {text}{' '}
              {nativeText !== text && (
                <bdi lang={code} className="ml-1 text-muted-foreground">
                  {nativeText}
                </bdi>
              )}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingsCard>
  );
};

export default LanguageSection;
