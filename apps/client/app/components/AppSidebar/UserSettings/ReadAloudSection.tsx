import { useEffect, useId, useMemo, useRef, useState, type Ref } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import { SquareIcon, Volume2Icon } from 'lucide-react';

import { configAtom, enqueuePersistence, voiceConversationAtom, type IConfig } from '@/store';
import { useVoices } from '@/hooks/useVoices';
import { cn } from '@/utils';
import {
  getVoiceOptions,
  READ_ALOUD_MAX,
  READ_ALOUD_MIN,
  READ_ALOUD_PROBLEM_TEXT,
  startReading,
  type Reading,
} from '@/utils/read-aloud';
import { getFailedSaves } from '@/utils/save-status';
import {
  AUTOMATIC,
  findVoice,
  getVoicesFor,
  voiceEngine,
  type VoiceProblem,
} from '@/utils/text-to-speech';
import { getLanguageName, getVoiceSample } from '@/utils/voice-sample';
import SamplingSlider from '@/components/SamplingSlider';
import SettingsCard from '@/components/SettingsCard';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const sliders = [
  { key: 'readAloudSpeed', label: 'Speed', ends: ['Slower', 'Faster'] },
  { key: 'readAloudPitch', label: 'Pitch', ends: ['Deeper', 'Higher'] },
] as const;

const row = 'flex flex-wrap items-center justify-between gap-x-6 gap-y-2';
const trigger = 'w-full bg-background/70 sm:w-72 pointer-coarse:h-11';

interface ReadAloudSectionProps {
  sectionRef: Ref<HTMLElement>;
  onSaved: () => void;
}

/** The voice of everything read aloud, whichever engine speaks. */
const ReadAloudSection = ({ sectionRef, onSaved }: ReadAloudSectionProps) => {
  const [config, setConfig] = useAtom(configAtom);
  const isInConversation = useAtomValue(voiceConversationAtom) !== null;
  const voices = useVoices();
  const id = useId();
  const [isPlaying, setIsPlaying] = useState(false);
  const [problem, setProblem] = useState<VoiceProblem>();
  const sampleRef = useRef<Reading | null>(null);
  useEffect(() => () => sampleRef.current?.stop(), []);

  const { language } = getVoiceOptions(config);
  const languageName = getLanguageName(language);
  const languages = useMemo(
    () =>
      [
        ...new Set([
          ...voices.flatMap((voice) => voice.language ?? []),
          // Saved, but its voices are gone.
          ...(config.readAloudLanguage === AUTOMATIC ? [] : [config.readAloudLanguage]),
        ]),
      ]
        .map((tag) => ({ tag, name: getLanguageName(tag) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [config.readAloudLanguage, voices]
  );
  const speaking = useMemo(() => getVoicesFor(voices, language), [voices, language]);
  const accents = [...new Set(speaking.map((voice) => voice.language))];
  const used = findVoice(voices, language, config.readAloudVoice);
  const isPicked = used?.id === config.readAloudVoice;
  const automatic = speaking[0];

  if (!voiceEngine.isSupported()) return null;

  const change = async (update: Partial<IConfig>) => {
    sampleRef.current?.stop();
    setProblem(undefined);
    setConfig((current) => ({ ...current, ...update }));
    // Its save is queued by now. One that fails is reported by `SaveNotice`.
    await enqueuePersistence(async () => undefined);
    if (!getFailedSaves().settings) onSaved();
  };

  const playSample = () => {
    if (isPlaying) return sampleRef.current?.stop();
    setProblem(undefined);
    const sample = startReading(getVoiceOptions(config), (failure) => {
      setIsPlaying(false);
      setProblem(failure);
    });
    sampleRef.current = sample;
    setIsPlaying(true);
    sample.say([getVoiceSample(language)]);
    sample.finish();
  };

  return (
    <SettingsCard
      ref={sectionRef}
      icon={Volume2Icon}
      title="Read aloud"
      description="The voice for replies read aloud and for voice conversations."
      hasRows>
      {languages.length > 0 && (
        <div className={row}>
          <label htmlFor={`${id}-language`} className="text-sm font-medium">
            Spoken language
          </label>
          <Select
            value={config.readAloudLanguage}
            onValueChange={(readAloudLanguage) => void change({ readAloudLanguage })}>
            <SelectTrigger id={`${id}-language`} className={trigger}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTOMATIC}>Same as responses</SelectItem>
              {languages.map(({ tag, name }) => (
                <SelectItem key={tag} value={tag}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <div className={cn(row, 'sm:flex-nowrap')}>
        <span className="grid gap-1">
          <label htmlFor={`${id}-voice`} className="text-sm font-medium">
            Voice
          </label>
          <span id={`${id}-voice-note`} className="text-xs text-pretty text-muted-foreground">
            {!used
              ? `This browser lists no voice for ${languageName}, so it may sound wrong or stay silent.`
              : used.isOnline
                ? 'An online voice: what it reads is sent to the company that makes it.'
                : 'Made on this device.'}
          </span>
        </span>
        <Select
          value={isPicked ? config.readAloudVoice : AUTOMATIC}
          onValueChange={(readAloudVoice) => void change({ readAloudVoice })}>
          <SelectTrigger
            id={`${id}-voice`}
            aria-describedby={`${id}-voice-note`}
            className={cn(trigger, 'shrink-0')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTOMATIC}>
              {automatic ? `Automatic (${automatic.name})` : 'Automatic'}
            </SelectItem>
            {accents.map((accent) => (
              <SelectGroup key={accent ?? AUTOMATIC}>
                <SelectLabel className="text-xs text-muted-foreground">
                  {accent ? getLanguageName(accent) : 'Any language'}
                </SelectLabel>
                {speaking
                  .filter((voice) => voice.language === accent)
                  .map((voice) => (
                    <SelectItem key={voice.id} value={voice.id}>
                      {voice.isOnline ? `${voice.name} (online)` : voice.name}
                    </SelectItem>
                  ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
        {sliders.map(({ key, label, ends }) => (
          <SamplingSlider
            key={key}
            label={label}
            value={config[key] === 1 ? undefined : config[key]}
            autoValue={1}
            autoSource="the voice"
            min={READ_ALOUD_MIN}
            max={READ_ALOUD_MAX}
            step={0.1}
            decimals={1}
            ends={ends}
            onChange={(value = 1) => void change({ [key]: value })}
          />
        ))}
      </div>
      <div className={row}>
        <p role="status" className="min-w-0 flex-1 text-xs text-pretty text-muted-foreground">
          {isInConversation
            ? 'End the voice conversation to hear a sample.'
            : problem
              ? READ_ALOUD_PROBLEM_TEXT[problem]
              : 'Turn on "Speak results" in a chat to hear its replies.'}
        </p>
        {/* A conversation listens, and would take the sample for what the person says. */}
        <Button
          type="button"
          variant="outline"
          className="pointer-coarse:h-11"
          disabled={isInConversation}
          onClick={playSample}>
          {isPlaying ? (
            <SquareIcon aria-hidden="true" className="size-4" />
          ) : (
            <Volume2Icon aria-hidden="true" className="size-4" />
          )}
          {isPlaying ? 'Stop' : 'Play sample'}
        </Button>
      </div>
    </SettingsCard>
  );
};

export default ReadAloudSection;
