import { useEffect, useId, useMemo, useRef, useState, type Ref } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import { SquareIcon, Volume2Icon } from 'lucide-react';

import {
  configAtom,
  enqueuePersistence,
  voiceConversationAtom,
  voiceInputAtom,
  type IConfig,
} from '@/store';
import { useVoices } from '@/hooks/useVoices';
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
  isVoice,
  voiceEngine,
  type Voice,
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
  { key: 'readAloudSpeed', adjusts: 'speed', label: 'Speed', ends: ['Slower', 'Faster'] },
  { key: 'readAloudPitch', adjusts: 'pitch', label: 'Pitch', ends: ['Deeper', 'Higher'] },
] as const;

const shownSliders = sliders.filter(({ adjusts }) => voiceEngine.canAdjust[adjusts]);

const row = 'flex flex-wrap items-center justify-between gap-x-6 gap-y-2 sm:flex-nowrap';
// Breaking anywhere is what lets a long name end in an ellipsis before the arrow.
const trigger =
  'w-full shrink-0 bg-(--glass-inset) sm:w-72 pointer-coarse:h-11 [&>span]:whitespace-normal [&>span]:break-all [&>span]:text-left [&>svg]:shrink-0';
const list = 'max-w-[var(--radix-select-content-available-width)]';
const note = 'text-xs text-pretty text-muted-foreground';

/** A voice's name, with its language where the same name is there twice. */
const getLabel = ({ name, language, isOnline }: Voice, others: Voice[]) => {
  const isRepeated = others.filter((other) => other.name === name).length > 1;
  const label = isRepeated && language ? `${name} - ${getLanguageName(language)}` : name;
  return isOnline && !/\bonline\b/i.test(name) ? `${label} (online)` : label;
};

/** By accent, with the joke and robotic voices of all of them at the end. */
const groupVoices = (voices: Voice[]) => {
  const good = voices.filter(({ isNovelty }) => !isNovelty);
  return [
    ...[...new Set(good.map(({ language }) => language))].map((accent) => ({
      title: accent ? getLanguageName(accent) : 'Any language',
      options: good.filter(({ language }) => language === accent),
    })),
    { title: 'Novelty and robotic', options: voices.filter(({ isNovelty }) => isNovelty) },
  ].filter(({ options }) => options.length > 0);
};

interface ReadAloudSectionProps {
  sectionRef: Ref<HTMLElement>;
  onSaved: () => void;
}

/** The voice of everything read aloud, whichever engine speaks. */
const ReadAloudSection = ({ sectionRef, onSaved }: ReadAloudSectionProps) => {
  const [config, setConfig] = useAtom(configAtom);
  const isInConversation = useAtomValue(voiceConversationAtom) !== null;
  const isDictating = useAtomValue(voiceInputAtom) !== 'idle';
  const voices = useVoices();
  const id = useId();
  const [isPlaying, setIsPlaying] = useState(false);
  const [problem, setProblem] = useState<VoiceProblem>();
  const sampleRef = useRef<Reading | null>(null);
  useEffect(() => () => sampleRef.current?.stop(), []);

  const { language } = getVoiceOptions(config);
  const languageName = getLanguageName(language.split('-')[0]);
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
  const groups = useMemo(() => groupVoices(speaking), [speaking]);
  const used = findVoice(voices, language, config.readAloudVoice);
  const isPicked = used && isVoice(used, config.readAloudVoice);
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
          <span className="grid gap-1.5">
            <label htmlFor={`${id}-language`} className="text-sm font-medium">
              Spoken language
            </label>
            <span id={`${id}-language-note`} className={note}>
              Changes the voice, not the replies.
            </span>
          </span>
          <Select
            value={config.readAloudLanguage}
            onValueChange={(readAloudLanguage) => void change({ readAloudLanguage })}>
            <SelectTrigger
              id={`${id}-language`}
              aria-describedby={`${id}-language-note`}
              className={trigger}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className={list}>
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
      <div className={row}>
        <span className="grid gap-1.5">
          <label htmlFor={`${id}-voice`} className="text-sm font-medium">
            Voice
          </label>
          <span id={`${id}-voice-note`} className={note}>
            {!used
              ? `No ${languageName} voice in this browser.`
              : used.isOnline
                ? 'Online: its maker gets the text.'
                : 'Made on this device.'}
          </span>
        </span>
        <Select
          value={isPicked ? used.id : AUTOMATIC}
          onValueChange={(readAloudVoice) => void change({ readAloudVoice })}>
          <SelectTrigger
            id={`${id}-voice`}
            aria-describedby={`${id}-voice-note`}
            className={trigger}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent className={list}>
            <SelectItem value={AUTOMATIC}>
              {automatic ? `Automatic (${automatic.name})` : 'Automatic'}
            </SelectItem>
            {groups.map(({ title, options }) => (
              <SelectGroup key={title}>
                <SelectLabel className="text-xs text-muted-foreground">{title}</SelectLabel>
                {options.map((voice) => (
                  <SelectItem key={voice.id} value={voice.id}>
                    {getLabel(voice, options)}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </div>
      {shownSliders.length > 0 && (
        <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {shownSliders.map(({ key, label, ends }) => (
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
      )}
      <div className={row}>
        <p role="status" className={`min-w-0 flex-1 ${note}`}>
          {isInConversation
            ? 'End the voice conversation to hear a sample.'
            : isDictating
              ? 'Finish your voice input to hear a sample.'
              : problem
                ? READ_ALOUD_PROBLEM_TEXT[problem]
                : 'Turn on "Speak results" in a chat to hear its replies.'}
        </p>
        {/* The microphone would take the sample for what the person says. */}
        <Button
          type="button"
          variant="outline"
          className="min-w-36 pointer-coarse:h-11"
          disabled={isInConversation || isDictating}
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
