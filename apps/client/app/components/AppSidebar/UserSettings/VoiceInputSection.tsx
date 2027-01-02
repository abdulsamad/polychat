import { useId, type Ref } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import { ChevronRightIcon, DownloadIcon, MicIcon, Trash2Icon } from 'lucide-react';

import { findLanguage, languages } from 'utils';

import { configAtom, enqueuePersistence, voiceConversationAtom, voiceInputAtom } from '@/store';
import { useVoicePacks } from '@/hooks/useVoicePacks';
import { cn } from '@/utils';
import { keepStorage } from '@/utils/keep-storage';
import { getFailedSaves } from '@/utils/save-status';
import { getActiveWorkspaceAccount } from '@/utils/storage';
import {
  canRunVoicePacks,
  downloadPack,
  findVoicePack,
  getDownloadSize,
  isPackChosen,
  removePack,
  stopPackDownload,
  voicePacks,
  type PackProblem,
  type VoicePack,
} from '@/utils/speech-to-text/tinyasr/packs';
import { speechEngine } from '@/utils/speech-to-text';
import { closeRecognizer, tryPack } from '@/utils/speech-to-text/tinyasr/recognizer';
import { AUTOMATIC } from '@/utils/text-to-speech';
import {
  DETECT,
  getHeardLanguages,
  getLanguageAfterDownload,
  getLanguageAfterRemoval,
  getLookalikes,
  getVoiceInputLanguage,
  getVoiceInputTag,
  isLanguageDetected,
} from '@/utils/voice-input-language';
import { ExternalLink } from '@/components/LegalPage';
import SettingsCard from '@/components/SettingsCard';
import { InlineButton } from '@/components/AppSidebar/UserSettings/BackupShared';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const PROBLEM_TEXT: Record<PackProblem, string> = {
  'cannot-run': "This browser can't run it, so it was removed again.",
  'no-room': "There isn't enough room for it in this browser.",
  unreachable: "It couldn't be downloaded. Check your connection and try again.",
};

const GONE_TEXT =
  'The download is gone from this browser, which may have needed the room. Voice input waits until you get it again or turn it off.';

const row = 'flex flex-wrap items-center justify-between gap-x-6 gap-y-2 sm:flex-nowrap';
const note = 'text-xs text-pretty text-muted-foreground';
const button = 'min-w-29 shrink-0 sm:min-w-36 pointer-coarse:h-11';

const listNames = new Intl.ListFormat('en', { type: 'conjunction' });
const getPackLanguages = (pack: VoicePack) => languages.filter(({ code }) => pack.languages[code]);
const getPackName = (pack: VoicePack) =>
  listNames.format(getPackLanguages(pack).map(({ text }) => text));
/** By name, so that a pack stays in its place when it is downloaded. */
const sortedPacks = [...voicePacks].sort((a, b) => getPackName(a).localeCompare(getPackName(b)));
const toMegabytes = (bytes: number) => Math.round(bytes / 1e6);

interface VoiceInputSectionProps {
  sectionRef: Ref<HTMLElement>;
  onSaved: () => void;
}

/** Voice input that runs on this device, once its model for the language is downloaded. */
const VoiceInputSection = ({ sectionRef, onSaved }: VoiceInputSectionProps) => {
  const [config, setConfig] = useAtom(configAtom);
  const id = useId();
  const isDictating = useAtomValue(voiceInputAtom) !== 'idle';
  const isInConversation = useAtomValue(voiceConversationAtom) !== null;
  const { kept, download: running, problem } = useVoicePacks();
  const tag = getVoiceInputTag(config);
  const canRun = canRunVoicePacks();
  if (!canRun && !speechEngine.isSupported(tag)) return null;

  const isInUse = isDictating || isInConversation;
  const isPicked = languages.some(({ code }) => code === config.voiceInputLanguage);
  const { text: languageName } = getVoiceInputLanguage(config);
  const pack = findVoicePack(tag)?.pack;
  const isKept = pack && kept.has(pack.file.name);
  const isGone = (shown: VoicePack) =>
    isPackChosen(shown) && !kept.has(shown.file.name) && running?.pack !== shown;
  /** Without a pack, only the browser's own can be there. */
  const hasOther = !(pack && isPackChosen(pack)) && speechEngine.isSupported(tag);
  const others = sortedPacks.filter((other) => other !== pack);
  const isDetecting = isLanguageDetected(config);
  const heard = getHeardLanguages(config);
  const isHearing = isDetecting && heard.length > 0;
  const heardNames = listNames.format(heard.map(({ text }) => text));
  const lookalikes = isDetecting ? getLookalikes(config) : [];
  const detectNote = [
    `Listens for ${heardNames}.`,
    heard.length > 1 && 'If it gets yours wrong, or you speak only one, pick it here.',
    lookalikes.length > 0 &&
      `It can't tell ${listNames.format(lookalikes.map(({ text }) => text))} from ${languageName}, so pick ${lookalikes.length > 1 ? 'those' : 'that'} here to speak ${lookalikes.length > 1 ? 'them' : 'it'}.`,
  ]
    .filter(Boolean)
    .join(' ');
  const keptOthers = others.filter(({ file }) => kept.has(file.name));

  const othersNote =
    running && running.pack !== pack
      ? `Downloading ${getPackName(running.pack)}...`
      : problem && problem.pack !== pack
        ? `${getPackName(problem.pack)}: ${PROBLEM_TEXT[problem.kind]}`
        : keptOthers.length
          ? `Downloaded${isHearing ? '' : ', but not in use now'}: ${keptOthers.map(getPackName).join('; ')}.`
          : 'Optional. Download only the languages you speak.';

  const pickLanguage = async (voiceInputLanguage: string) => {
    setConfig((current) => ({ ...current, voiceInputLanguage }));
    // Its save is queued by now. One that fails is reported by `SaveNotice`.
    await enqueuePersistence(async () => undefined);
    if (!getFailedSaves().settings) onSaved();
  };

  /** Saves nothing when it stays the same, as a save writes all settings, as this tab knows them. */
  const changeLanguage = (getNext: (current: typeof config) => string) =>
    setConfig((current) => {
      const voiceInputLanguage = getNext(current);
      return voiceInputLanguage === current.voiceInputLanguage
        ? current
        : { ...current, voiceInputLanguage };
    });

  const download = async (chosen: VoicePack) => {
    keepStorage();
    const accountId = getActiveWorkspaceAccount();
    const wasChosen = isPackChosen(chosen);
    const isAdded = await downloadPack(chosen, tryPack);
    if (getActiveWorkspaceAccount() !== accountId) return;
    if (!isAdded) {
      // The last other pack may have been removed meanwhile.
      if (!wasChosen) changeLanguage((current) => getLanguageAfterRemoval(current, chosen));
      return;
    }
    changeLanguage((current) =>
      // What someone picked meanwhile stays.
      current.voiceInputLanguage === config.voiceInputLanguage
        ? getLanguageAfterDownload(current, chosen, wasChosen)
        : current.voiceInputLanguage
    );
  };

  const remove = (shown: VoicePack) => {
    closeRecognizer();
    void removePack(shown);
    changeLanguage((current) => getLanguageAfterRemoval(current, shown));
  };

  const renderAction = (shown: VoicePack, isInList = false) => {
    if (running?.pack === shown) {
      return (
        <Button
          type="button"
          variant="outline"
          className={button}
          aria-label={`Cancel ${getPackName(shown)}`}
          onClick={stopPackDownload}>
          Cancel
        </Button>
      );
    }
    if (kept.has(shown.file.name)) {
      return (
        <Button
          type="button"
          variant="outline"
          className={button}
          aria-label={`Remove ${getPackName(shown)}`}
          disabled={isInUse || Boolean(running)}
          onClick={() => remove(shown)}>
          <Trash2Icon aria-hidden="true" className="size-4" />
          Remove
        </Button>
      );
    }
    return (
      <Button
        type="button"
        variant="outline"
        className={button}
        aria-label={`Download ${getPackName(shown)}, ${toMegabytes(getDownloadSize(shown))} MB`}
        disabled={Boolean(running)}
        onClick={() => void download(shown)}>
        <DownloadIcon aria-hidden="true" className="size-4" />
        {/* In the list on a phone, the word would take the room of the name beside it. */}
        <span>
          <span className={cn(isInList && 'max-sm:hidden')}>Download </span>
          {toMegabytes(getDownloadSize(shown))} MB
        </span>
      </Button>
    );
  };

  const renderTurnOff = (shown: VoicePack) => (
    <p className={note}>
      <InlineButton onClick={() => remove(shown)}>
        Turn off TinyASR for {getPackName(shown)}
      </InlineButton>
    </p>
  );

  const renderProgress = (shown: VoicePack) => {
    if (running?.pack !== shown) return null;
    const { loaded, total } = running;
    const isWhole = loaded >= total;
    return (
      <div className="grid w-full gap-2">
        <progress
          aria-label="Downloading better voice input"
          value={loaded}
          max={total}
          className="h-1.5 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
        />
        <p className={`${note} tabular-nums`}>
          {isWhole
            ? 'Getting it ready...'
            : `${toMegabytes(loaded)} of ${toMegabytes(total)} MB. You can close Settings meanwhile.`}
        </p>
      </div>
    );
  };

  return (
    <SettingsCard
      ref={sectionRef}
      icon={MicIcon}
      title="Voice input"
      description="How your speech is turned into text."
      hasRows>
      <div className={row}>
        <span className="grid gap-1.5">
          <label htmlFor={`${id}-language`} className="text-sm font-medium">
            Language you speak
          </label>
          <span id={`${id}-language-note`} className={note}>
            {isHearing ? detectNote : "Only for voice input. It doesn't change the replies."}
          </span>
        </span>
        <Select
          value={
            isPicked || config.voiceInputLanguage === DETECT ? config.voiceInputLanguage : AUTOMATIC
          }
          disabled={isInUse}
          onValueChange={(picked) => void pickLanguage(picked)}>
          <SelectTrigger
            id={`${id}-language`}
            aria-describedby={`${id}-language-note`}
            className="w-full shrink-0 bg-(--glass-inset) sm:w-72 pointer-coarse:h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTOMATIC}>
              Same as responses ({findLanguage(config.language)?.text})
            </SelectItem>
            {canRun && (
              <SelectItem value={DETECT} disabled={!kept.size}>
                Detect automatically
                {kept.size || config.voiceInputLanguage === DETECT ? '' : ' (needs a download)'}
              </SelectItem>
            )}
            {languages.map(({ code, text }) => (
              <SelectItem key={code} value={code}>
                {text}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {canRun && (
        <div className="grid gap-3">
          <div className={row}>
            <div className="grid gap-1.5">
              <h4 className="text-sm font-medium">Better voice input</h4>
              <p role="status" className={note}>
                {!pack
                  ? `Not available for ${languageName} yet. ${
                      hasOther
                        ? "Your browser's own voice input is used."
                        : 'This browser has no voice input of its own.'
                    }`
                  : problem?.pack === pack
                    ? PROBLEM_TEXT[problem.kind]
                    : isGone(pack)
                      ? GONE_TEXT
                      : isKept && running?.pack !== pack
                        ? `TinyASR is on for ${isDetecting ? heardNames : getPackName(pack)}. Your voice stays on this device.`
                        : `Uses TinyASR, a speech model by Telegram, for ${getPackName(pack)}. It runs on this device, so your voice isn't sent to anyone and it works offline.`}
              </p>
            </div>
            {pack && renderAction(pack)}
          </div>
          {pack && renderProgress(pack)}
          {pack && isGone(pack) && renderTurnOff(pack)}
          {pack && !isKept && !running && !isGone(pack) && (
            <p className={note}>
              {hasOther
                ? "Until then, your browser's own voice input is used."
                : 'This browser has no voice input of its own.'}{' '}
              The download comes from Hugging Face, or GitHub if that fails.{' '}
              <ExternalLink href="https://huggingface.co/TelegramMessenger/TinyASR">
                About TinyASR
              </ExternalLink>
            </p>
          )}
        </div>
      )}
      {canRun && (
        <Collapsible>
          <CollapsibleTrigger className="group flex w-full items-center justify-between gap-3 rounded-md text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11">
            <span className="grid gap-1.5">
              <span className="text-sm font-medium">More language packs</span>
              <span role="status" className={note}>
                {othersNote}
              </span>
            </span>
            <ChevronRightIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-data-[state=open]:rotate-90 motion-reduce:transition-none"
            />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className="mt-4 divide-y divide-border/60 border-t border-border/60">
              {others.map((other) => {
                const hasNote = problem?.pack === other || isPackChosen(other);
                const hasLanguages = kept.has(other.file.name) && !isInUse && !isHearing;
                const hasDetails = hasNote || hasLanguages;
                return (
                  <li key={other.file.name} className="grid gap-3 py-4 last:pb-0">
                    {/* A long name wraps and its button stays beside it, unless enlarged text leaves
                        no room for a word. On a phone the details get the full width below both. */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-6">
                      <h4
                        className={cn(
                          'flex-1 text-sm font-medium text-pretty',
                          hasDetails && 'sm:self-end'
                        )}>
                        {getPackName(other)}
                      </h4>
                      <div className={cn('ml-auto flex', hasDetails && 'sm:row-span-2')}>
                        {renderAction(other, true)}
                      </div>
                      {hasDetails && (
                        <div className="grid w-full gap-1.5 sm:self-start">
                          {hasNote && (
                            <p className={note}>
                              {problem?.pack === other
                                ? PROBLEM_TEXT[problem.kind]
                                : isGone(other)
                                  ? GONE_TEXT
                                  : isHearing
                                    ? 'Downloaded. Just speak.'
                                    : `Downloaded, but not in use, as you speak ${languageName}.`}
                            </p>
                          )}
                          {isGone(other) && renderTurnOff(other)}
                          {hasLanguages && (
                            <p className={`flex flex-wrap gap-x-3 gap-y-1 ${note}`}>
                              {getPackLanguages(other).map(({ code, text }) => (
                                <InlineButton key={code} onClick={() => void pickLanguage(code)}>
                                  Speak {text}
                                </InlineButton>
                              ))}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                    {renderProgress(other)}
                  </li>
                );
              })}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      )}
    </SettingsCard>
  );
};

export default VoiceInputSection;
