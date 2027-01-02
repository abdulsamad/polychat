import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import { useAuth, useSignIn } from '@/hooks/useAccount';
import { useSearchParams } from 'react-router';
import {
  PaperclipIcon,
  AlertCircleIcon,
  ArrowRightIcon,
  ChartColumnIcon,
  CircleStopIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  CornerDownRightIcon,
  HistoryIcon,
  KeyRoundIcon,
  LoaderCircleIcon,
  LockKeyholeIcon,
  ShapesIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { toast } from 'sonner';

import { defaultModel, modelProviders, POLYCHAT_APP_NAME, type ImageAttachment } from 'utils';
import {
  byokProviderRequestAtom,
  compareHasOllamaAtom,
  isComparingAtom,
  type ReadingFile,
} from '@/store';
import {
  compareSetupResetsAtom,
  keepCompareSetupAtom,
  readCompareSetupAtom,
} from '@/store/compare-setup';
import { getProviderKeyStatus, type ByokProvider } from '@/utils/byok-vault';
import { getAnonymousWorkspaceAccount } from '@/utils/storage';
import {
  cn,
  DOCX_MEDIA_TYPE,
  getAttachmentKind,
  getFileMediaType,
  MAX_HOSTED_FILE_BYTES,
  MAX_IMAGE_ATTACHMENTS,
  PDF_MEDIA_TYPE,
} from '@/utils';
import { canModelReadFiles } from '@/utils/message-actions';
import { describePdfPages } from '@/utils/pdf';
import { isDataFile, isPdf, isPythonFile } from '@/utils/python/chat-files';
import {
  describeUnsupportedFiles,
  getUploadBytes,
  type FileToAttach,
} from '@/utils/read-attachments';
import { describeLostFiles } from '@/utils/composer-draft-session';
import { canCompareRunPython, getComparePythonUnavailable } from '@/utils/request-keys';
import { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import { useHasProviderKey } from '@/hooks/useProviderKeyStatus';
import usePartlyReadNote from '@/hooks/usePartlyReadNote';
import usePicturesNote from '@/hooks/usePicturesNote';
import useCompareRun, {
  isSettledStatus,
  type CompareColumnState,
  type CompareEntry,
  type CompareRunState,
} from '@/hooks/useCompareRun';
import { useCompareSuites, useSuiteRunner } from '@/hooks/useCompareSuites';
import {
  configurationKey,
  describeSettings,
  describeTopLimit,
  getCutOffLimit,
  getHigherLimit,
  normalizeSettings,
} from '@/utils/compare-settings';
import {
  BLIND_LETTERS,
  buildPanes,
  withoutLeftOutPanes,
  COMFORTABLE_COMPARE_MODELS,
  countSharedColumns,
  countSlotColumns,
  createCompareSlot,
  describeSlotProblem,
  getModelToggleBlocker,
  getSlotProblems,
  getSlotsOutputType,
  MAX_COMPARE_MODELS,
  MAX_SHARED_COMPARE_MODELS,
  MIN_COMPARE_MODELS,
  nextSlotModel,
  slotsFromColumns,
  type CompareSlot,
  type SlotProblem,
} from '@/utils/compare-slots';
import { buildSuiteReport, getSuiteExecutions } from '@/utils/compare-suite-report';
import { pageMeta } from '@/utils/seo';
import { describeSaveProblem } from '@/utils/save-status';
import { getDeviceStorage } from '@/utils/storage-keys';
import useCompareHistory from '@/hooks/useCompareHistory';
import { createDemoCompareRun, DEMO_COMPARE_PARAM } from '@/utils/demo-compare';
import useCompareVotes from '@/hooks/useCompareVotes';
import useCompareWorkspace from '@/hooks/useCompareWorkspace';
import useModelPricing from '@/hooks/useModelPricing';
import useReadFiles, { describeReading } from '@/hooks/useReadFiles';
import useScreenWakeLock, { REPLY_AWAKE_LIMIT_MS } from '@/hooks/useScreenWakeLock';
import {
  describeOutcomes,
  formatCost,
  getAnswerOutcome,
  getBests,
  getRankableColumns,
  getWinnerColumn,
  hasOutput,
  isLoneWin,
  isNewerThanVote,
  isVoteCounted,
  outcomeLabels,
  resultCost,
  runCost,
  tokensPerSecond,
} from '@/utils/compare-metrics';
import { describeCompareError } from '@/utils/compare-errors';
import type {
  CompareSlotSettings,
  ICompareRun,
  ICompareRunColumn,
  ICompareSuite,
  ICompareVoteResult,
} from '@/utils/storage';
import type { CompareAnswerProps } from '@/components/Compare/CompareAnswer';
import CompareColumn from '@/components/Compare/CompareColumn';
import CompareComposer from '@/components/Compare/CompareComposer';
import FreeModelNotice from '@/components/FreeModelNotice';
import CompareHistory from '@/components/Compare/CompareHistory';
import CompareModelsPicker from '@/components/Compare/CompareModelsPicker';
import VaultLockedChip from '@/components/Vault/VaultLockedChip';
import { BrandLogo } from '@/components/BrandLogo';
import { getMaxOutputTokens } from '@/utils/model-capabilities';
import { providerForModel } from '@/utils/model-provider';
import ComparePane, { PaneSetupCard } from '@/components/Compare/ComparePane';
import CompareTrack, {
  type CompareTrackHandle,
  type PaneSummary,
} from '@/components/Compare/CompareTrack';
import { paneNameLayoutId } from '@/components/Compare/pane-motion';
import { MAX_SAMPLES } from '@/components/Compare/SlotSettingsPopover';
import CompareSuites from '@/components/Compare/CompareSuites';
import ExpandablePrompt from '@/components/Compare/ExpandablePrompt';
import SuiteStepper from '@/components/Compare/SuiteStepper';
import SuiteReport from '@/components/Compare/SuiteReport';
import CompareMediaViewer, {
  type CompareViewerHandle,
} from '@/components/Compare/CompareMediaViewer';
import CompareRunVerdicts from '@/components/Compare/CompareRunVerdicts';
import SuiteReportPanel from '@/components/Compare/SuiteReport/SuiteReportPanel';
import CompareTally from '@/components/Compare/CompareTally';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import WorkspaceLoading from '@/components/WorkspaceLoading';
import { useSettingsPanel, useUrlPanel } from '@/hooks/useUrlPanel';

import type { Route } from './+types/compare';

export const meta = ({}: Route.MetaArgs) =>
  pageMeta({
    title: `Compare AI Models Side by Side | ${POLYCHAT_APP_NAME}`,
    description: `Send one prompt to up to ${MAX_COMPARE_MODELS} AI models and compare their answers side by side, with speed, token and cost metrics. Vote for the best, or judge them blind.`,
    path: '/compare',
  });

const suggestions = [
  'Explain the CAP theorem with a real-world analogy.',
  'Write a regex that validates an ISO 8601 date and explain it.',
  'What are the tradeoffs between REST and GraphQL for a mobile app?',
];

const blindPreferenceKey = 'polychat-compare-blind';

const readBlindPreference = () => {
  try {
    return getDeviceStorage().getItem(blindPreferenceKey) === '1';
  } catch {
    return false;
  }
};

const slotProblemIcons: Record<SlotProblem['kind'], LucideIcon> = {
  unavailable: AlertCircleIcon,
  locked: LockKeyholeIcon,
  loading: LoaderCircleIcon,
  unlisted: AlertCircleIcon,
  mismatch: ShapesIcon,
  duplicate: CopyIcon,
  'shared-limit': UsersIcon,
};

const savedRunDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});
const exampleRunDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

const getRunStatus = (run: CompareRunState, getModelLabel: (model: string) => string) => {
  const total = run.columns.length;
  const settled = run.columns.filter(({ status }) => isSettledStatus(status)).length;

  const isGettingPython = run.columns.some(
    ({ pythonProgress }) =>
      pythonProgress?.phase === 'downloading' || pythonProgress?.phase === 'starting'
  );
  const progress = `${settled} of ${total} finished.${isGettingPython ? ' Getting Python ready.' : ''}`;
  if (settled < total) {
    return run.winner && run.winner !== 'tie' && run.winner !== 'none'
      ? `Vote saved: ${getModelLabel(run.winner)} wins. ${progress}`
      : `Comparing ${total} models: ${progress}`;
  }
  const completeColumns = run.columns.filter((column) => getAnswerOutcome(column) === 'complete');
  const complete = completeColumns.length;
  const rankable = getRankableColumns(run).length;
  const counts = complete < total ? `${describeOutcomes(run.columns)}.` : '';
  const say = (text: string) => [text, counts].filter(Boolean).join(' ');
  if (run.winner && !isVoteCounted(run)) {
    return say(`Not ranked: ${getModelLabel(run.winner)} gave an incomplete answer.`);
  }
  if (run.winner === 'tie') return say('Vote saved: it is a tie.');
  if (run.winner === 'none') return say('Vote saved: no answer was good enough.');
  const advice = run.columns.some(isNewerThanVote)
    ? ' Vote again to count the answer that came after.'
    : '';
  if (run.winner && isLoneWin(run)) {
    if (advice) return `Saved, but not ranked: no other answer was complete yet.${advice}`;
    return say('Saved, but not ranked: no other complete answer.');
  }
  if (run.winner) {
    const isOneModel = completeColumns.every(({ model }) => model === run.winner);
    return say(
      `Vote saved: ${getModelLabel(run.winner)} wins.${isOneModel ? ' The leaderboard only ranks different models.' : ''}${advice}`
    );
  }
  const reveal = run.blind ? ' Turn Blind off to see the models.' : '';
  if (!complete) {
    const next = run.columns.some(hasOutput)
      ? 'Nothing to rank.'
      : 'Check the panes and try again.';
    return `${counts} ${next}${reveal}`;
  }
  if (!rankable) {
    const media = run.outputType === 'video' ? 'videos' : 'pictures';
    return say(`The ${media} are gone, so there is nothing to vote on.${reveal}`);
  }
  if (run.blind) {
    return counts
      ? `${counts} Pick the best answer to reveal the models.`
      : 'Blind run: pick the best answer to reveal the models.';
  }
  const choices =
    complete === 1
      ? 'With nothing complete to compare it to, a pick is saved but not ranked.'
      : rankable === 1
        ? 'Pick the best one.'
        : 'Pick the best one, or call it a tie.';
  return `${counts || 'All answers are in.'} ${choices}`;
};

const Compare = () => {
  const { isReady, error: workspaceError, retry: retryWorkspace } = useCompareWorkspace();
  const { isSignedIn, userId } = useAuth();
  const signIn = useSignIn();
  const { openSettings } = useSettingsPanel();
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);
  const shouldReduceMotion = useReducedMotion();
  const accountId = userId ?? getAnonymousWorkspaceAccount();
  const { models, findModel, isListing, isListIncomplete, isModelAvailable, isProviderAvailable } =
    useByokModelAvailability();
  const { getPrice } = useModelPricing();
  const getVoteResultCost = useCallback(
    ({ model, provider, usage, costUsd }: ICompareVoteResult) =>
      resultCost({ usage, costUsd }, getPrice(model, provider)),
    [getPrice]
  );
  const votes = useCompareVotes(isReady, getVoteResultCost);
  const history = useCompareHistory(isReady);
  const [isBlind, setIsBlind] = useState(readBlindPreference);
  const viewerRef = useRef<CompareViewerHandle>(null);
  const {
    run,
    isRunning,
    canVote,
    canFollowUp,
    start,
    followUp,
    unlockKeysFor,
    isRefused,
    stop,
    stopColumn,
    retryColumn,
    raiseLimit,
    vote,
    rate,
    setBlind,
    updateColumnVideo,
    getColumnFiles,
    open,
    close,
  } = useCompareRun({
    findModel,
    onVoteSaved: votes.refresh,
    onRunSaved: history.refresh,
    // Only a column without samples gets new settings from a retry.
    onSettingsChange: (columnId, settings) =>
      changeColumnSettings(columnId, { settings, samples: 1 }),
    onNotice: (...notice) => viewerRef.current?.say(...notice) ?? false,
  });
  useScreenWakeLock(isRunning, REPLY_AWAKE_LIMIT_MS);
  const setIsComparing = useSetAtom(isComparingAtom);
  useEffect(() => {
    setIsComparing(isRunning);
    return () => setIsComparing(false);
  }, [isRunning, setIsComparing]);
  const suites = useCompareSuites(isReady);
  /** The suite execution whose results sheet is open, by suiteRunId; in the address as `suite`. */
  const { value: suiteView, open: openSuiteView, close: closeSuiteView } = useUrlPanel('suite');
  const { activeSuite, startSuite, stopSuite } = useSuiteRunner(run, isRunning, openSuiteView);
  const [slots, setSlots] = useState<CompareSlot[]>([]);
  const [prompt, setPrompt] = useState('');
  const [files, setFiles] = useState<ImageAttachment[]>([]);
  const [readingFilesAtom] = useState(() => atom<ReadingFile[]>([]));
  const { readingFiles, readFiles, cancelReading } = useReadFiles(readingFilesAtom);
  const [isFollowUpMode, setIsFollowUpMode] = useState(false);
  const readSetup = useSetAtom(readCompareSetupAtom);
  const keepSetup = useSetAtom(keepCompareSetupAtom);
  const setupKey = `${accountId}:${useAtomValue(compareSetupResetsAtom)}`;
  /** The setup the page has taken over; until then there is nothing of this account to keep. */
  const [loadedSetup, setLoadedSetup] = useState<string>();
  const isSetupLoaded = isReady && loadedSetup === setupKey;
  // Before the paint, so the page never shows empty or with other models first.
  useLayoutEffect(() => {
    if (!isReady || loadedSetup === setupKey) return;
    if (loadedSetup) {
      stopSuite();
      close();
      readingFiles.forEach(({ id }) => cancelReading(id));
    }
    const setup = readSetup(accountId);
    setPrompt(setup.prompt);
    setSlots(setup.slots);
    setFiles(setup.files);
    setIsFollowUpMode(false);
    setLoadedSetup(setupKey);
    const lost = describeLostFiles(setup.lostFiles, '');
    if (lost) toast.info(lost, { id: 'compare-files', duration: 8000 });
  }, [
    accountId,
    cancelReading,
    close,
    isReady,
    loadedSetup,
    readSetup,
    readingFiles,
    setupKey,
    stopSuite,
  ]);
  const isExampleRun = Boolean(run?.isExample);
  useEffect(() => {
    if (!isSetupLoaded) return;
    keepSetup({
      accountId,
      prompt,
      files,
      readingNames: readingFiles.map(({ name }) => name),
      // The example run's models are not the person's.
      ...(isExampleRun ? {} : { slots }),
    });
  }, [accountId, files, isExampleRun, isSetupLoaded, keepSetup, prompt, readingFiles, slots]);
  /** The run reached by stepping through a suite, and which way the step went. */
  const [steppedRun, setSteppedRun] = useState<{ id: string; direction: -1 | 1 }>();

  // Hosted models need a Clerk session; BYOK models need an unlocked key for their provider.
  const runnableModels = useMemo(
    () =>
      models.filter(
        (model) =>
          isModelAvailable(model) && (Boolean(isSignedIn) || isProviderAvailable(model.provider))
      ),
    [isModelAvailable, isProviderAvailable, isSignedIn, models]
  );
  const outputType = getSlotsOutputType(slots, findModel);
  // A new comparison starts with chat models, or with the first type that can fill a run.
  const fillType = slots.length
    ? outputType
    : ((['text', 'image', 'video'] as const).find(
        (type) => runnableModels.filter((model) => model.type === type).length >= MIN_COMPARE_MODELS
      ) ?? 'text');

  // Fill the first slots with valid defaults of the run's type. Existing picks are kept even
  // while BYOK model discovery refreshes; unavailable picks are flagged instead of silently
  // replaced.
  useEffect(() => {
    if (!isSetupLoaded || countSlotColumns(slots) >= MIN_COMPARE_MODELS) return;
    const names = runnableModels.filter(({ type }) => type === fillType).map(({ name }) => name);
    const preferred = [defaultModel, ...names].filter(
      (name, index, all) => names.includes(name) && all.indexOf(name) === index
    );
    const next = [...slots];
    for (const name of preferred) {
      if (countSlotColumns(next) >= MIN_COMPARE_MODELS) break;
      if (!next.some(({ model }) => model === name)) next.push(createCompareSlot(name));
    }
    if (next.length !== slots.length) setSlots(next);
  }, [fillType, isSetupLoaded, runnableModels, slots]);

  // A column runs on the shared keys unless the user has an unlocked key for its provider.
  const isSharedModel = useCallback(
    (name: string) => {
      const option = findModel(name);
      return option ? !isProviderAvailable(option.provider) : false;
    },
    [findModel, isProviderAvailable]
  );
  const areKeysKnown = useHasProviderKey() !== undefined;
  const isSomeKeyLocked = modelProviders.some(
    (provider) => getProviderKeyStatus(accountId, provider) === 'locked'
  );
  const unknownBecause = isSomeKeyLocked
    ? 'locked'
    : isListing || !areKeysKnown
      ? 'loading'
      : isListIncomplete
        ? 'unlisted'
        : undefined;
  const isIdentityHidden = Boolean(run?.blind && !run.winner);
  const slotProblems = useMemo(
    () =>
      getSlotProblems(
        slots,
        runnableModels,
        findModel,
        isSharedModel,
        unknownBecause,
        isIdentityHidden
      ),
    [findModel, isIdentityHidden, isSharedModel, runnableModels, slots, unknownBecause]
  );
  // Every slot sample is a pane; a shown run's columns sit on the panes they ran on.
  const allPanes = useMemo(() => buildPanes(slots, run?.columns), [run?.columns, slots]);
  // The example run's models may not run here, so its own panes don't show a problem. Send still
  // checks every pane, and a pane the visitor changes shows its problem again.
  const shownSlotProblems = useMemo(() => {
    // A list on its way is no problem to fix; only Send waits for it.
    const problems = [...slotProblems].filter(([, { kind }]) => kind !== 'loading');
    if (!isExampleRun) return new Map(problems);
    const exampleSlots = new Set(allPanes.flatMap(({ slot, column }) => (column ? [slot.id] : [])));
    return new Map(problems.filter(([slotId]) => !exampleSlots.has(slotId)));
  }, [allPanes, isExampleRun, slotProblems]);
  // Editing a pane after a run hides that column; the rest of the run is then only a preview,
  // so it can no longer be voted on or continued.
  const isRunIntact = !run || allPanes.filter(({ column }) => column).length === run.columns.length;
  // The example run is read-only: no votes, ratings or follow-ups, so it never reaches the tally.
  const canJudgeRun = isRunIntact && !isExampleRun;
  // Follow-up mode applies only while the shown run can still be continued, and continues the
  // run's own columns alone.
  const isFollowingUp = isFollowUpMode && canFollowUp && canJudgeRun;
  const panes = useMemo(() => {
    if (isFollowingUp && run) return buildPanes(slots, run.columns, { includeNewSlots: false });
    // Follow-up mode is off while its answers stream.
    return run?.blind && !run.winner ? withoutLeftOutPanes(allPanes, run.earlierSlotIds) : allPanes;
  }, [allPanes, isFollowingUp, run, slots]);
  const hasOllama = panes.some(({ slot }) => findModel(slot.model)?.provider === 'ollama');
  const setCompareHasOllama = useSetAtom(compareHasOllamaAtom);
  useEffect(() => {
    setCompareHasOllama(hasOllama);
    return () => setCompareHasOllama(null);
  }, [hasOllama, setCompareHasOllama]);
  // Columns run in the order the panes show them; samples are numbered only when there are several.
  const entries = useMemo(
    () =>
      allPanes.flatMap(({ slot, sample }): CompareEntry[] => {
        const option = runnableModels.find(({ name }) => name === slot.model);
        if (!option) return [];
        return [
          {
            model: option,
            settings: slot.settings,
            slotId: slot.id,
            ...((slot.samples ?? 1) > 1 ? { sample } : {}),
          },
        ];
      }),
    [allPanes, runnableModels]
  );
  const problemPaneIndex = panes.findIndex(({ slot }) => slotProblems.has(slot.id));
  const slotProblem =
    problemPaneIndex >= 0 ? slotProblems.get(panes[problemPaneIndex].slot.id) : undefined;
  const hasValidSelection =
    entries.length >= MIN_COMPARE_MODELS && entries.length <= MAX_COMPARE_MODELS && !slotProblem;
  // A pane added since the run has no answer, and shows its model itself.
  const isPaneHidden = (paneIndex: number) => isIdentityHidden && Boolean(panes[paneIndex]?.column);
  const getProblemText = (problem: SlotProblem, paneIndex: number) =>
    describeSlotProblem(problem, paneIndex, {
      isHidden: isPaneHidden(paneIndex),
      canVote: canVote && canJudgeRun,
    });
  const blockingProblem = slotProblem && getProblemText(slotProblem, problemPaneIndex);
  const selectionReason = blockingProblem
    ? `${blockingProblem.title} ${blockingProblem.hint}`
    : entries.length > MAX_COMPARE_MODELS
      ? `A comparison can have up to ${MAX_COMPARE_MODELS} models. Remove one.`
      : !hasValidSelection
        ? 'Choose at least two models to compare.'
        : undefined;
  const shownProblemPaneIndex = panes.findIndex(({ slot }) => shownSlotProblems.has(slot.id));
  const shownSlotProblem =
    shownProblemPaneIndex >= 0
      ? shownSlotProblems.get(panes[shownProblemPaneIndex].slot.id)
      : undefined;
  const shownProblem = shownSlotProblem && getProblemText(shownSlotProblem, shownProblemPaneIndex);
  const SlotProblemIcon =
    shownSlotProblem && !isPaneHidden(shownProblemPaneIndex)
      ? slotProblemIcons[shownSlotProblem.kind]
      : AlertCircleIcon;
  const followUpModels = isFollowingUp && run ? getRankableColumns(run) : [];
  const trimmedPrompt = prompt.trim();
  // For files still being read as the account changes. The setup above replaces the rest.
  const accountRef = useRef(accountId);
  useEffect(() => {
    if (accountRef.current === accountId) return;
    accountRef.current = accountId;
  }, [accountId]);
  const getPythonUnavailable = ({ model, settings }: Pick<CompareSlot, 'model' | 'settings'>) => {
    const option = findModel(model);
    return option?.type === 'text'
      ? getComparePythonUnavailable(accountId, option, settings)
      : undefined;
  };
  const canRunPython = ({ model, settings }: Pick<CompareSlot, 'model' | 'settings'>) => {
    const option = findModel(model);
    return option?.type === 'text' && canCompareRunPython(accountId, option, settings);
  };
  const someSlotRunsPython = slots.some(canRunPython);
  // Files go to every model in the run, so all of them must be able to read each one.
  const fileTargets: Pick<CompareSlot, 'model' | 'settings'>[] = isFollowingUp
    ? followUpModels
    : slots;
  const canAttachType = (mediaType: string) =>
    fileTargets.length > 0 &&
    fileTargets.every((target) =>
      canModelReadFiles(findModel(target.model), [{ mediaType }], canRunPython(target))
    );
  const getFileBlockers = (mediaType: string) =>
    fileTargets.filter(
      (target) => !canModelReadFiles(findModel(target.model), [{ mediaType }], canRunPython(target))
    );
  /** What a model that isn't known yet can read isn't known either. */
  const isOnlyUnknown = (blockers: typeof fileTargets) =>
    Boolean(unknownBecause && blockers.length) && blockers.every(({ model }) => !findModel(model));
  const getUnreadableReason = (mediaType: string, what: string) => {
    const blockers = getFileBlockers(mediaType);
    if (isOnlyUnknown(blockers)) {
      return unknownBecause === 'locked'
        ? 'Unlock your saved keys to attach files for these models.'
        : unknownBecause === 'loading'
          ? 'Your models are still loading. Try again in a moment.'
          : "Some of your models couldn't be loaded. Check your connection.";
    }
    const known = blockers.filter(({ model }) => !unknownBecause || findModel(model));
    const [first] = known;
    // A blind run must not name its models, in follow-up mode or not.
    if (!first || (run?.blind && !run.winner)) {
      return `Some of these models can't read ${what}.`;
    }
    const others = known.length - 1;
    const name = `${findModel(first.model)?.text ?? first.model}${others ? ` and ${others} more` : ''}`;
    const isPythonOff =
      (isDataFile({ mediaType }) || isPdf({ mediaType })) &&
      known.every(
        (target) => target.settings?.pythonTool === false && !getPythonUnavailable(target)
      );
    if (isPythonOff && !isFollowingUp) {
      return `${name} can't read ${what} with Python off. Turn it on in the pane's settings.`;
    }
    return `${name} can't read ${what}.${isFollowingUp ? '' : ' Pick another model.'}`;
  };
  const attachableNames = [
    canAttachType('image/png') && 'images',
    canAttachType('text/csv') && 'PDF, CSV, Excel, JSON, Parquet',
    canAttachType(DOCX_MEDIA_TYPE) && 'Word or PowerPoint files',
  ]
    .filter(Boolean)
    .join(', ');
  const attachHint = attachableNames
    ? `Attach up to ${MAX_IMAGE_ATTACHMENTS} ${attachableNames}`
    : getUnreadableReason(DOCX_MEDIA_TYPE, 'files');
  // The files stay after a run, to send again. A follow-up already carries the run's own.
  const shownFiles =
    isFollowingUp && run?.imageAttachments
      ? files.filter(({ id }) => !run.imageAttachments?.some((sent) => sent.id === id))
      : files;
  const unreadableFile = shownFiles.find(({ mediaType }) => {
    const blockers = getFileBlockers(mediaType);
    // The model's own problem already holds back a new comparison; a follow-up has no such check.
    return blockers.length > 0 && (isFollowingUp || !isOnlyUnknown(blockers));
  });
  // Leaving follow-up mode brings the run's own files back beside any added meanwhile.
  const isOverFileLimit =
    shownFiles.length > MAX_IMAGE_ATTACHMENTS ||
    shownFiles.reduce((total, file) => total + getUploadBytes(file), 0) > MAX_HOSTED_FILE_BYTES;
  const fileProblem = unreadableFile
    ? `${getUnreadableReason(unreadableFile.mediaType, unreadableFile.name)} You can also remove the file.`
    : isOverFileLimit
      ? `Send up to ${MAX_IMAGE_ATTACHMENTS} files, with 2 MB of images, PDF, CSV and JSON files. Remove some first.`
      : undefined;
  // A follow-up sends the last run's files again. Those from before it only Python can open.
  const filesLeftOut =
    isFollowingUp && !followUpModels.every(canRunPython)
      ? (run?.earlierDataFiles ?? []).filter(
          ({ name, dataUrl, mediaType }, at, all) =>
            dataUrl &&
            canAttachType(mediaType) &&
            all.findLastIndex((file) => file.name === name) === at &&
            ![...(run?.imageAttachments ?? []), ...files, ...readingFiles].some(
              (file) => file.name === name
            )
        )
      : [];
  const { partlyReadNote, isAdviceGiven } = usePartlyReadNote(
    shownFiles.filter(({ mediaType }) => canAttachType(mediaType)),
    {
      count: fileTargets.length,
      isFree: fileTargets.some(({ model }) => isSharedModel(model)),
      runsPython: fileTargets.every(canRunPython),
    }
  );
  const canSeePictures = (model: string) =>
    !isSharedModel(model) && Boolean(findModel(model)?.supportsVision);
  const ownKeyTargets = fileTargets.filter(({ model }) => !isSharedModel(model));
  const { picturesNote, filesWithPictures } = usePicturesNote(shownFiles, {
    count: canAttachType(DOCX_MEDIA_TYPE) ? fileTargets.length : 0,
    seeing: fileTargets.filter(({ model }) => canSeePictures(model)).length,
    areFree: !ownKeyTargets.length,
    isAdviceGiven,
    sentAlong: isFollowingUp ? run?.imageAttachments : undefined,
    runsPython: fileTargets.every(canRunPython),
  });
  const pagesNote = canAttachType(PDF_MEDIA_TYPE)
    ? describePdfPages(shownFiles, {
        count: fileTargets.length,
        seeing: fileTargets.filter(({ model }) => findModel(model)?.supportsFiles).length,
      })
    : undefined;
  const canSubmit =
    isReady &&
    Boolean(trimmedPrompt) &&
    !isRunning &&
    !fileProblem &&
    !readingFiles.length &&
    (isFollowingUp || hasValidSelection);
  const disabledReason = !trimmedPrompt
    ? 'Type a prompt to compare.'
    : fileProblem
      ? fileProblem
      : readingFiles.length
        ? describeReading(readingFiles)
        : isFollowingUp
          ? undefined
          : selectionReason;

  const getModelLabel = useCallback(
    (model: string) => findModel(model)?.text ?? model,
    [findModel]
  );
  const [viewerColumnId, setViewerColumnId] = useState<string | null>(null);
  const [videoPlaybackUrls, setVideoPlaybackUrls] = useState<Record<string, string>>({});
  const handleVideoPlaybackChange = useCallback((columnId: string, url: string | undefined) => {
    setVideoPlaybackUrls((current) => {
      const { [columnId]: previous, ...rest } = current;
      if (previous === url) return current;
      return url ? { ...rest, [columnId]: url } : rest;
    });
  }, []);
  // The run's columns still on their panes, in pane order; the viewer reviews only these.
  const visibleColumns = useMemo(
    () => panes.flatMap(({ column }) => (column ? [column] : [])),
    [panes]
  );
  // Derived from the run, so a new run or the next suite prompt closes the viewer by itself.
  const isViewerOpen = visibleColumns.some(({ id }) => id === viewerColumnId);
  // Or it would open by itself once that run is opened from the history.
  if (viewerColumnId && !isViewerOpen) setViewerColumnId(null);

  const handleVote = useCallback(
    (winner: Parameters<typeof vote>[0], winnerColumnId?: string) => {
      void vote(winner, winnerColumnId);
    },
    [vote]
  );
  const openByokSettings = useCallback(
    (provider?: ByokProvider | 'any') => {
      setByokProviderRequest(provider ?? null);
      openSettings('byok');
    },
    [openSettings, setByokProviderRequest]
  );
  const getColumnCost = useCallback(
    (column: ICompareRunColumn | CompareColumnState) =>
      resultCost(column, getPrice(column.model, column.provider)),
    [getPrice]
  );
  const getRunCost = useCallback(
    (stored: ICompareRun) => runCost(stored.columns, getColumnCost),
    [getColumnCost]
  );
  const suiteExecutions = useMemo(() => getSuiteExecutions(history.runs), [history.runs]);
  const shownExecution = suiteView
    ? suiteExecutions.find(({ suiteRunId }) => suiteRunId === suiteView)
    : undefined;
  const suiteReport = useMemo(
    () => (shownExecution ? buildSuiteReport(shownExecution, getColumnCost) : undefined),
    [getColumnCost, shownExecution]
  );
  // The shown run's place among its suite's saved runs, for stepping through them.
  const runExecution = run?.suite
    ? suiteExecutions.find(({ suiteRunId }) => suiteRunId === run.suite?.suiteRunId)
    : undefined;
  const runPosition = runExecution?.runs.findIndex(({ id }) => id === run?.id) ?? -1;
  const stepDirection = steppedRun && steppedRun.id === run?.id ? steppedRun.direction : 0;

  // Runs a suite again with the configurations it ran with; the pickers follow.
  const suiteToRunAgain = shownExecution
    ? suites.suites.find(({ id }) => id === shownExecution.suiteId)
    : undefined;
  const runAgainColumns = shownExecution?.runs[0]?.columns ?? [];
  const runAgainEntries = runAgainColumns.flatMap(({ model, settings, sample, slotId }) => {
    const option = runnableModels.find(({ name }) => name === model);
    return option ? [{ model: option, settings, sample, slotId }] : [];
  });
  const runAgainBlocker = !suiteToRunAgain
    ? 'This suite was deleted.'
    : isRunning
      ? 'Wait for the current run to finish.'
      : runAgainEntries.length < runAgainColumns.length ||
          runAgainEntries.length < MIN_COMPARE_MODELS
        ? 'Some models from this suite are unavailable.'
        : undefined;
  const runSuiteAgain = () => {
    if (!suiteToRunAgain || runAgainBlocker || !shownExecution) return;
    if (
      isRefused(runAgainEntries.map(({ model }) => providerForModel(model.name, model.provider)))
    ) {
      return;
    }
    const blind = Boolean(shownExecution.runs[0]?.blind);
    setSlots(slotsFromColumns(runAgainColumns, { fixedOrder: blind }));
    void runSuite(suiteToRunAgain, runAgainEntries, blind);
  };
  // Rerun a saved prompt with the same configurations (and conversation, for follow-ups); the
  // panes take its models. If it cannot run, the saved run is shown instead, so its unavailable
  // models stay on their panes for the user to replace.
  const rerun = (stored: ICompareRun) => {
    if (isRefused(stored.columns.map(({ model, provider }) => providerForModel(model, provider)))) {
      return;
    }
    stopSuite();
    setIsFollowUpMode(false);
    setFiles([]);
    const rerunEntries = stored.columns.flatMap(({ model, settings, sample, slotId, history }) => {
      const option = runnableModels.find(({ name }) => name === model);
      return option ? [{ model: option, settings, sample, slotId, history }] : [];
    });
    setPrompt(stored.prompt);
    setSlots(slotsFromColumns(stored.columns, { fixedOrder: Boolean(stored.blind) }));
    const canRun =
      rerunEntries.length === stored.columns.length && rerunEntries.length >= MIN_COMPARE_MODELS;
    if (canRun && start(stored.prompt, rerunEntries, { blind: Boolean(stored.blind) })) {
      if (stored.attachments?.length) {
        toast('Files are not kept in history, so this rerun was sent without them.');
      }
      return;
    }
    open(stored);
    if (!canRun) {
      toast.error('Some models from that run are unavailable. Pick replacements, then send.');
    }
  };
  // A saved run's models become the panes, so the next Send asks them again. An unvoted blind
  // run's slots are sorted, so the shuffled column order never shows in the slot order.
  const openRun = (stored: ICompareRun) => {
    stopSuite();
    // Files already sent belong to the run being left; ones not sent yet stay.
    const sentFiles = new Set(run?.imageAttachments?.map(({ id }) => id));
    setFiles((current) => current.filter(({ id }) => !sentFiles.has(id)));
    closeSuiteView();
    setIsFollowUpMode(false);
    setSlots(
      slotsFromColumns(stored.columns, { fixedOrder: Boolean(stored.blind && !stored.winner) })
    );
    open(stored);
  };
  // /compare?example=1 (the home screen's example card) opens the example run once, then drops
  // the parameter so a reload or a new comparison starts clean.
  const [searchParams, setSearchParams] = useSearchParams();
  const wantsExample = searchParams.has(DEMO_COMPARE_PARAM);
  useEffect(() => {
    if (!isSetupLoaded || !wantsExample) return;
    openRun(createDemoCompareRun());
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete(DEMO_COMPARE_PARAM);
        return next;
      },
      { replace: true }
    );
    // openRun is rebuilt every render; the parameter alone decides when this runs.
  }, [isSetupLoaded, wantsExample]);
  const stepSuite = (direction: -1 | 1) => {
    const target = runExecution?.runs[runPosition + direction];
    if (!target) return;
    setSteppedRun({ id: target.id, direction });
    openRun(target);
  };
  const openSuite = (suiteRunId: string) => {
    setIsFollowUpMode(false);
    openSuiteView(suiteRunId);
  };
  const submit = async () => {
    if (!canSubmit) return;
    // A locked key: Send opens the unlock prompt, then the run starts as set up.
    if (!(await unlockKeysFor(isFollowingUp ? undefined : entries))) return;
    stopSuite();
    const started = isFollowingUp
      ? await followUp(trimmedPrompt, shownFiles)
      : start(trimmedPrompt, entries, { blind: isBlind, imageAttachments: files });
    if (!started) return;
    // A follow-up reads like chat, so the box clears; a new comparison keeps its prompt and files
    // to tweak.
    if (isFollowingUp) {
      setPrompt('');
      setFiles([]);
    }
  };
  const stopAll = () => {
    // End the suite first, so the stopped run does not advance it.
    stopSuite();
    stop();
  };
  const runSuite = async (suite: ICompareSuite, suiteEntries = entries, blind = isBlind) => {
    // Like Send: a locked key opens the unlock prompt from this press, before any run starts.
    if (!(await unlockKeysFor(suiteEntries))) return;
    closeSuiteView();
    setIsFollowUpMode(false);
    setFiles([]);
    startSuite(suite, (suitePrompt, tag) =>
      start(suitePrompt, suiteEntries, { blind, suite: tag })
    );
  };
  const addFiles = async (selected: FileToAttach[] | FileList) => {
    const picks: FileToAttach[] = Array.from(selected);
    const known = picks.filter((file) => {
      const mediaType = getFileMediaType(file);
      return getAttachmentKind(mediaType) === 'image' || isPythonFile({ mediaType });
    });
    if (known.length < picks.length) {
      toast.error(
        describeUnsupportedFiles(
          picks,
          'Only images, PDF, CSV, Excel, JSON, Parquet, Word and PowerPoint files can be attached.'
        ),
        { duration: 8000 }
      );
    }
    const picked = known.filter((file) => canAttachType(getFileMediaType(file)));
    const refused = known.find((file) => !canAttachType(getFileMediaType(file)));
    if (refused) {
      toast.error(getUnreadableReason(getFileMediaType(refused), refused.name));
    }
    const held = [...shownFiles, ...readingFiles];
    const room = MAX_IMAGE_ATTACHMENTS - held.length;
    if (picked.length > room) toast.error(`You can attach up to ${MAX_IMAGE_ATTACHMENTS} files.`);
    let totalBytes = held.reduce((total, file) => total + getUploadBytes(file), 0);
    // The hosted API limit applies to the whole request, so it is enforced for every run.
    const accepted = picked.slice(0, Math.max(0, room)).filter((file) => {
      const bytes = getUploadBytes({ size: file.size, mediaType: getFileMediaType(file) });
      if (totalBytes + bytes > MAX_HOSTED_FILE_BYTES) return false;
      totalBytes += bytes;
      return true;
    });
    if (accepted.length < Math.min(picked.length, Math.max(0, room))) {
      toast.error('A comparison takes up to 2 MB of images, PDF, CSV and JSON files.');
    }
    const attachments = await readFiles(accepted);
    if (accountRef.current !== accountId) return;
    setFiles((current) => [...current, ...attachments]);
  };
  const closeRun = () => {
    stopSuite();
    setIsFollowUpMode(false);
    if (isExampleRun) setSlots(readSetup(accountId).slots);
    close();
  };
  const deleteRuns = async (runs: readonly ICompareRun[]) => {
    // First: a deleted run that stays open is saved again by its next vote, or once a retry ends.
    if (run && runs.some(({ id }) => id === run.id)) closeRun();
    await history.remove(runs);
  };
  const clearHistory = async () => {
    const cleared = history.runs;
    // As in deleteRuns.
    if (isRunning && cleared.some(({ id }) => id === run?.id)) closeRun();
    try {
      await history.clear();
      if (run?.isFromHistory) closeRun();
      history.forget(cleared);
      toast.success('History cleared');
    } catch (error) {
      console.error('Failed to clear compare history', error);
      toast.error(describeSaveProblem("Couldn't clear history.", error));
    }
  };
  const toggleBlind = () => {
    // A hidden run from history may be shown with Blind off: the press reveals it.
    const next = isIdentityHidden ? false : !isBlind;
    setIsBlind(next);
    // The current run follows too until it is voted on: off reveals names, on hides them.
    setBlind(next);
    try {
      getDeviceStorage().setItem(blindPreferenceKey, next ? '1' : '0');
    } catch {
      // A per-viewer convenience; the toggle still works for this visit.
    }
  };
  const clearVotes = async () => {
    try {
      await votes.clear();
      toast.success('Compare results cleared');
    } catch (error) {
      console.error('Failed to clear compare votes', error);
      toast.error(describeSaveProblem("Couldn't clear compare results.", error));
    }
  };

  /* ---------- Panes: pick, add, remove ---------- */
  const trackRef = useRef<CompareTrackHandle>(null);
  /** The pane whose model picker is open. */
  const [pickerPaneKey, setPickerPaneKey] = useState<string | null>(null);
  /** The pane the user just removed; the only pane that fades out instead of leaving at once. */
  const [removedPaneKey, setRemovedPaneKey] = useState<string | null>(null);
  /** Panes added with "+", which grow in; panes that come with the page or a run do not. */
  const addedPaneKeys = useRef(new Set<string>());
  /**
   * A pane just added: once it mounts, the track brings it into view, and a pane added with "+"
   * then opens its picker.
   */
  const pendingPane = useRef<{ slotId: string; openPicker: boolean } | null>(null);
  /**
   * Slots unticked in the models list since it opened, by model, so ticking one again brings back
   * its settings, samples and any answer. They return at the model's first old index, so setup
   * panes may come back grouped or reordered; result panes follow the run's column order.
   */
  const untickedSlots = useRef(new Map<string, { slots: CompareSlot[]; index: number }>());
  // Handlers read the latest panes and slots without changing identity on every stream flush,
  // which keeps the memoized columns from re-rendering.
  const panesRef = useRef(panes);
  const slotsRef = useRef(slots);
  useEffect(() => {
    panesRef.current = panes;
    slotsRef.current = slots;
  });

  // A suite runs the configuration it started with, and follow-ups continue the run's own panes.
  // The example run's panes stay as captured; New comparison starts an editable setup.
  const canEditSlots = !activeSuite && !isFollowingUp && !isExampleRun;
  const totalColumns = countSlotColumns(slots);
  const sharedColumns = countSharedColumns(slots, isSharedModel);
  const nextModel = nextSlotModel(slots, runnableModels, findModel, isSharedModel);
  const canAddPane = canEditSlots && totalColumns < MAX_COMPARE_MODELS && Boolean(nextModel);
  const addHint = !nextModel
    ? 'No other model can be added.'
    : totalColumns >= COMFORTABLE_COMPARE_MODELS
      ? `Past ${COMFORTABLE_COMPARE_MODELS}, answers are harder to compare side by side.`
      : undefined;
  // The chat picker's list; models that cannot run here stay visible but locked.
  const pickerOptions = useMemo(() => {
    const runnable = new Set(runnableModels.map(({ name }) => name));
    return models.map((model) =>
      runnable.has(model.name) || model.disabled ? model : { ...model, disabled: true }
    );
  }, [models, runnableModels]);
  const maxSamplesFor = (slot: CompareSlot) => {
    const samples = slot.samples ?? 1;
    const byTotal = MAX_COMPARE_MODELS - (totalColumns - samples);
    const byShared = isSharedModel(slot.model)
      ? MAX_SHARED_COMPARE_MODELS - (sharedColumns - samples)
      : MAX_SAMPLES;
    return Math.max(1, Math.min(MAX_SAMPLES, byTotal, byShared));
  };

  const pickModel = useCallback(
    (slotId: string, model: string) => {
      // Settings the new model does not offer (or of another type) are dropped.
      setSlots((current) =>
        current.map((slot) =>
          slot.id === slotId
            ? { ...slot, model, settings: normalizeSettings(slot.settings, findModel(model)) }
            : slot
        )
      );
      setPickerPaneKey(null);
    },
    [findModel]
  );
  const pickModelForColumn = useCallback(
    (columnId: string, model: string) => {
      const pane = panesRef.current.find(({ column }) => column?.id === columnId);
      if (pane) pickModel(pane.slot.id, model);
    },
    [pickModel]
  );
  const changeSettings = useCallback(
    (slotId: string, { settings, samples }: { settings: CompareSlotSettings; samples: number }) =>
      setSlots((current) =>
        current.map((slot) => (slot.id === slotId ? { ...slot, settings, samples } : slot))
      ),
    []
  );
  const setPickerOpen = useCallback(
    (paneKey: string, isOpen: boolean) =>
      setPickerPaneKey((current) => (isOpen ? paneKey : current === paneKey ? null : current)),
    []
  );
  /**
   * Removes one pane: the slot itself, or its last sample (the only sample pane offered a remove
   * button, so the pane that leaves is always the one clicked). Undo puts it back while it still
   * fits the column limit.
   */
  const removePane = useCallback(
    (paneKey: string) => {
      const pane = panesRef.current.find(({ key }) => key === paneKey);
      if (!pane) return;
      const { slot } = pane;
      const samples = slot.samples ?? 1;
      let restore: (current: CompareSlot[]) => CompareSlot[];
      setRemovedPaneKey(paneKey);
      if (samples > 1) {
        setSlots((current) =>
          current.map((item) => (item.id === slot.id ? { ...item, samples: samples - 1 } : item))
        );
        restore = (current) =>
          current.map((item) => (item.id === slot.id ? { ...item, samples } : item));
      } else {
        const index = slotsRef.current.findIndex(({ id }) => id === slot.id);
        setSlots((current) => current.filter(({ id }) => id !== slot.id));
        restore = (current) =>
          current.some(({ id }) => id === slot.id)
            ? current
            : [...current.slice(0, index), slot, ...current.slice(index)];
      }
      const undo = (current: CompareSlot[]) => {
        const restored = restore(current);
        return countSlotColumns(restored) > MAX_COMPARE_MODELS ? current : restored;
      };
      toast(`Removed ${findModel(slot.model)?.text ?? slot.model}`, {
        action: { label: 'Undo', onClick: () => setSlots(undo) },
      });
    },
    [findModel]
  );
  // The removed pane's key only marks the one exit; clear it so a later pane reusing the key
  // (the same sample added back) leaves at once like any other.
  useEffect(() => {
    if (!removedPaneKey) return undefined;
    const timer = window.setTimeout(() => setRemovedPaneKey(null), 400);
    return () => window.clearTimeout(timer);
  }, [removedPaneKey]);
  const changeColumnSettings = useCallback(
    (columnId: string, next: { settings: CompareSlotSettings; samples: number }) => {
      const pane = panesRef.current.find(({ column }) => column?.id === columnId);
      if (pane) changeSettings(pane.slot.id, next);
    },
    [changeSettings]
  );
  const removeColumnPane = useCallback(
    (columnId: string) => {
      const pane = panesRef.current.find(({ column }) => column?.id === columnId);
      if (pane) removePane(pane.key);
    },
    [removePane]
  );
  const addPane = () => {
    if (!canAddPane || !nextModel) return;
    const slot = createCompareSlot(nextModel.name);
    addedPaneKeys.current.add(`${slot.id}:1`);
    pendingPane.current = { slotId: slot.id, openPicker: true };
    setRemovedPaneKey(null);
    setSlots((current) => [...current, slot]);
  };
  /**
   * Ticking a model in the models list adds its pane, or brings back the slot unticked since the
   * list opened; unticking removes every pane of the model. `getModelToggleBlocker` has already
   * checked the limits for one new column.
   */
  const toggleModel = (name: string) => {
    const index = slots.findIndex(({ model }) => model === name);
    if (index >= 0) {
      untickedSlots.current.set(name, {
        slots: slots.filter(({ model }) => model === name),
        index,
      });
      setRemovedPaneKey(panes.find(({ slot }) => slot.model === name)?.key ?? null);
      setSlots(slots.filter(({ model }) => model !== name));
      return;
    }
    const saved = untickedSlots.current.get(name);
    untickedSlots.current.delete(name);
    const restored = saved && [
      ...slots.slice(0, saved.index),
      ...saved.slots,
      ...slots.slice(saved.index),
    ];
    // Samples can make an unticked slot bigger than the one column that was checked.
    const canRestore =
      restored &&
      countSlotColumns(restored) <= MAX_COMPARE_MODELS &&
      countSharedColumns(restored, isSharedModel) <= MAX_SHARED_COMPARE_MODELS;
    const added = canRestore ? saved.slots : [createCompareSlot(name)];
    added.forEach(({ id, samples = 1 }) => {
      for (let sample = 1; sample <= samples; sample += 1) {
        addedPaneKeys.current.add(`${id}:${sample}`);
      }
    });
    pendingPane.current = { slotId: added[0].id, openPicker: false };
    setRemovedPaneKey(null);
    setSlots(canRestore ? restored : [...slots, ...added]);
  };
  // Phones slide to the new pane first and open its sheet once the slide settles, so only one
  // thing moves at a time; wider screens open the popover once the pane is in view.
  useEffect(() => {
    const pending = pendingPane.current;
    const index = pending ? panes.findIndex(({ slot }) => slot.id === pending.slotId) : -1;
    if (!pending || index < 0) return;
    pendingPane.current = null;
    const { key } = panes[index];
    void trackRef.current?.scrollToIndex(index).then(() => {
      if (pending.openPicker) setPickerPaneKey(key);
    });
  }, [panes]);

  if (workspaceError) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center p-4">
        <Alert variant="destructive" className="max-w-md">
          <AlertCircleIcon className="size-4" />
          <AlertTitle>Compare is unavailable</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-3">
            <p>{workspaceError} Your chats and votes were not changed.</p>
            <Button type="button" variant="outline" size="sm" onClick={retryWorkspace}>
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!isReady) return <WorkspaceLoading />;

  const completeColumns = (run?.columns ?? []).filter(
    (column) => getAnswerOutcome(column) === 'complete'
  );
  const winnerColumnId = run && getWinnerColumn(run)?.id;
  const bests = getBests(completeColumns, (column) => ({
    ttft: column.ttftMs,
    total: column.totalMs,
    speed: tokensPerSecond(column),
    cost: getColumnCost(column)?.usd,
  }));
  const isSettled = Boolean(run) && !isRunning;
  const someColumnRanPython = Boolean(run?.columns.some(({ ranPython }) => ranPython));
  const isUnvotable = isSettled && !canVote;
  const isActiveSuiteRun = Boolean(run?.suite && activeSuite?.suiteRunId === run.suite.suiteRunId);
  // A finished suite can be stepped through once it has more than one saved prompt.
  const canStepSuite =
    !isActiveSuiteRun &&
    runExecution !== undefined &&
    runPosition >= 0 &&
    runExecution.runs.length > 1;
  // Saved runs have no live request to repeat, and a suite has already moved on to its next prompt.
  const canRetryColumns = Boolean(run && !run.isFromHistory && !activeSuite);
  const getLimitBounds = ({ model, provider }: CompareColumnState) => ({
    isShared: isSharedModel(model),
    maxOutputTokens: getMaxOutputTokens(provider, model, findModel(model)?.maxOutputTokens),
  });
  const canRaiseLimits =
    canRetryColumns && canJudgeRun && !run?.suite && !run?.winner && !run?.outputType;
  const getLimitProps = (column: CompareColumnState, slot: CompareSlot) => {
    if (!run || getAnswerOutcome(column) !== 'cut-off') return {};
    // While names are hidden, what is said and offered may not depend on the model.
    const models = isIdentityHidden ? run.columns : [column];
    const bounds = models.map(getLimitBounds);
    const cutOffLimit = getCutOffLimit(
      column.settings,
      // Whose key a saved run used isn't known.
      run.isFromHistory
        ? bounds.flatMap((one) => [
            { ...one, isShared: true },
            { ...one, isShared: false },
          ])
        : bounds
    );
    if (!canRaiseLimits) return { cutOffLimit };
    if ((slot.samples ?? 1) > 1 || column.sample) {
      const isHigher = getHigherLimit(column.settings, bounds) !== undefined;
      return {
        cutOffLimit,
        // A blind run has no settings to open until the vote.
        limitNote: isHigher
          ? isIdentityHidden
            ? undefined
            : 'Raise the limit in settings.'
          : describeTopLimit(column.settings, bounds),
      };
    }
    const keyWith = (maxTokens: number | null) =>
      configurationKey(column.model, { ...column.settings, maxTokens });
    // Those a retry still runs for may yet go back to the limit they had.
    const takenKeys = new Set([
      ...slots
        .filter(({ id }) => id !== slot.id)
        .map(({ model, settings }) => configurationKey(model, settings)),
      ...run.columns.flatMap(({ id, model, raisedFrom }) =>
        raisedFrom && id !== column.id ? configurationKey(model, raisedFrom.settings) : []
      ),
    ]);
    const higherLimit = getHigherLimit(
      column.settings,
      bounds,
      // Skipping one would tell that two hidden panes share a model.
      isIdentityHidden ? undefined : (maxTokens) => takenKeys.has(keyWith(maxTokens))
    );
    return {
      cutOffLimit,
      higherLimit,
      limitNote: higherLimit === undefined ? describeTopLimit(column.settings, bounds) : undefined,
      isRetryBilled: models.some(
        ({ model, provider }) => !isSharedModel(model) && provider !== 'ollama'
      ),
    };
  };
  const totalCost = run && isSettled ? runCost(run.columns, getColumnCost) : undefined;
  // A run compares one output type, so one type needs at least two runnable models.
  const hasEnoughModels = (['text', 'image', 'video'] as const).some(
    (type) => runnableModels.filter((model) => model.type === type).length >= MIN_COMPARE_MODELS
  );
  const followUpBlocker = canFollowUp
    ? undefined
    : completeColumns.length < MIN_COMPARE_MODELS
      ? 'A follow-up needs at least two complete answers.'
      : 'The pictures or videos to follow up on are gone.';
  const continued = new Set(run ? getRankableColumns(run).map(({ id }) => id) : []);
  const leftOutOfFollowUp = (run?.columns ?? []).flatMap(({ id, modelLabel, sample }, index) => {
    if (continued.has(id)) return [];
    if (isIdentityHidden) return [`Model ${BLIND_LETTERS[index]}`];
    return [sample === undefined ? modelLabel : `${modelLabel} #${sample}`];
  });
  const getAnswerProps = (
    shown: CompareRunState,
    column: CompareColumnState,
    slot: CompareSlot
  ): CompareAnswerProps => {
    const cost = getColumnCost(column);
    return {
      column,
      canVote: canVote && canJudgeRun,
      isWinner: winnerColumnId === column.id,
      startedAt: column.startedAt ?? shown.startedAt,
      isBestTtft: bests.ttft === column.id,
      isBestTotal: bests.total === column.id,
      isBestSpeed: bests.speed === column.id,
      isCheapest: bests.cost === column.id,
      costUsd: cost?.usd,
      isCostEstimate: Boolean(cost?.isEstimate),
      blindLetter: shown.blind ? BLIND_LETTERS[shown.columns.indexOf(column)] : undefined,
      isIdentityHidden,
      isUnvotable,
      isExample: isExampleRun,
      canRate: canVote && canJudgeRun,
      onRate: rate,
      onVote: handleVote,
      onRetry:
        canRetryColumns && (column.status === 'failed' || !shown.winner) ? retryColumn : undefined,
      ...getLimitProps(column, slot),
      onRaiseLimit: raiseLimit,
      onStop: stopColumn,
      getFiles: getColumnFiles,
      areFilesGone: Boolean(shown.isFromHistory && shown.attachments?.length),
      outputType: shown.outputType ?? 'text',
      isMediaPruned: Boolean(shown.isMediaPruned),
      isWithoutPython: someColumnRanPython && !column.hasPython,
      currentPrompt: column.history?.length ? shown.prompt : undefined,
    };
  };
  // What the page dots and the overview grid show; a hidden blind model shows only its letter.
  const paneSummaries = panes.map(({ key, slot, sample, column }): PaneSummary => {
    if (!column || !run) {
      const samples = slot.samples ?? 1;
      return {
        key,
        label: findModel(slot.model)?.text ?? slot.model,
        status: slotProblems.get(slot.id)?.title ?? 'Ready to run',
        excerpt: [
          describeSettings(slot.settings) || 'Default settings',
          samples > 1 && `Sample ${sample} of ${samples}`,
        ]
          .filter(Boolean)
          .join(' - '),
        hasProblem: shownSlotProblems.has(slot.id),
      };
    }
    const letter = BLIND_LETTERS[run.columns.indexOf(column)];
    const outcome = getAnswerOutcome(column);
    return {
      key,
      label: isIdentityHidden ? `Model ${letter}` : column.modelLabel,
      status: outcome ? outcomeLabels[outcome] : 'Answering',
      outcome,
      excerpt:
        column.content.trim().slice(0, 280) ||
        (column.error && describeCompareError(column.error, isIdentityHidden, !isUnvotable)) ||
        (hasOutput(column) && column.ranPython ? 'Answered with Python' : undefined),
      image: run.isMediaPruned ? undefined : column.image,
      isWinner: winnerColumnId === column.id,
      hasProblem: !isIdentityHidden && shownSlotProblems.has(slot.id),
    };
  });

  // The ways in when there aren't two models to compare: the empty page and the example run.
  const connectActions = (
    <>
      {!isSignedIn && (
        <Button type="button" onClick={signIn}>
          Sign in
          <ArrowRightIcon />
        </Button>
      )}
      {/* The same two ways in as the home page and Settings. */}
      {/* Not when it's saved but locked: Settings has no Connect then, only Unlock. */}
      {getProviderKeyStatus(accountId, 'openrouter') === 'missing' && (
        <Button type="button" variant="outline" onClick={() => openByokSettings('openrouter')}>
          <BrandLogo brand="openrouter" />
          Connect OpenRouter
        </Button>
      )}
      <Button type="button" variant="outline" onClick={() => openByokSettings('any')}>
        <KeyRoundIcon />
        Use your own key
      </Button>
    </>
  );

  return (
    // Relative so the suite results sheet covers the page below the navbar, and nothing above it.
    // No pull to refresh: a run is saved only once it settles, and attached files not at all.
    <div
      data-no-pull
      className="file-drop-scope relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      {/* The page stays mounted under the sheet but out of reach for focus and pointers. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" inert={Boolean(suiteView)}>
        <CompareTally
          tally={votes.tally}
          total={votes.total}
          ties={votes.ties}
          none={votes.none}
          uncounted={votes.uncounted}
          isLoading={votes.isLoading}
          getModelLabel={getModelLabel}
          getHeadToHead={votes.getHeadToHead}
          onClear={clearVotes}
          actions={
            <CompareHistory
              runs={history.runs}
              isLoading={history.isLoading}
              error={history.error}
              activeRunId={run?.id}
              isRunning={isRunning}
              getModelLabel={getModelLabel}
              getColumnCost={getColumnCost}
              getRunCost={getRunCost}
              onOpenRun={openRun}
              onOpenSuite={openSuite}
              onRerun={rerun}
              onDelete={deleteRuns}
              onForget={history.forget}
              onRestore={history.restore}
              onRetry={() => void history.refresh()}
              onClear={clearHistory}
            />
          }>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-semibold tracking-tight text-foreground">
              Compare models
            </h1>
            <p className="hidden truncate text-xs text-muted-foreground sm:block">
              One prompt, up to eight models, answers side by side.
            </p>
          </div>
        </CompareTally>

        <section
          aria-label="Answers"
          className="file-drop-recede flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto sm:overflow-visible">
          {run && (
            <>
              <div className="flex min-w-0 shrink-0 flex-col gap-2 px-3 pt-3 sm:px-5 lg:gap-3 lg:px-8 lg:pt-5">
                {run.suite && (
                  <SuiteStepper
                    suiteName={run.suite.suiteName}
                    index={run.suite.index}
                    total={run.suite.total}
                    direction={stepDirection}
                    className="sm:w-fit sm:max-w-full sm:min-w-96"
                    {...(canStepSuite && {
                      onPrevious: () => stepSuite(-1),
                      onNext: () => stepSuite(1),
                      canPrevious: !isRunning && runPosition > 0,
                      canNext: !isRunning && runPosition < runExecution.runs.length - 1,
                    })}
                    action={
                      isActiveSuiteRun ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-10 shrink-0 rounded-full px-3 sm:h-9"
                          aria-label="Stop the suite after this prompt"
                          onClick={stopSuite}>
                          <CircleStopIcon />
                          Stop after this
                        </Button>
                      ) : (
                        runExecution && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-10 shrink-0 rounded-full px-3 sm:h-9"
                            disabled={isRunning}
                            onClick={() => openSuite(runExecution.suiteRunId)}>
                            <ChartColumnIcon />
                            Results
                          </Button>
                        )
                      )
                    }
                  />
                )}
                {/* Keyed by run so a new prompt settles in instead of swapping text in place.
                  Stepping through a suite slides it in from the side the user moved toward. */}
                <motion.div
                  key={run.id}
                  className="flex min-w-0 flex-col gap-0.5"
                  initial={
                    shouldReduceMotion
                      ? { opacity: 0 }
                      : {
                          opacity: 0,
                          transform: `translate(${stepDirection * 16}px, ${stepDirection ? 0 : 4}px)`,
                        }
                  }
                  animate={{ opacity: 1, transform: 'translate(0px, 0px)' }}
                  transition={{ duration: stepDirection ? 0.2 : 0.16, ease: [0.23, 1, 0.32, 1] }}>
                  {run.isFromHistory && (
                    <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <HistoryIcon className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {isExampleRun
                          ? `Example run - ${exampleRunDate.format(run.timestamp)}`
                          : `Saved run - ${savedRunDate.format(run.timestamp)}`}
                      </span>
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto shrink-0 p-0 text-xs"
                        onClick={closeRun}>
                        New comparison
                      </Button>
                    </p>
                  )}
                  {run.parentRunId && !run.suite && (
                    <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <CornerDownRightIcon className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">Follow-up turn</span>
                    </p>
                  )}
                  <ExpandablePrompt prompt={run.prompt} />
                  {Boolean(run.attachments?.length) && (
                    <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <PaperclipIcon className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="sr-only">Sent with </span>
                      <span className="truncate">
                        {run.attachments?.map(({ name }) => name).join(', ')}
                      </span>
                    </p>
                  )}
                </motion.div>
                <div className="flex min-w-0 items-center gap-3">
                  {/* Stacked on phones so the status can wrap instead of being cut short. */}
                  <p className="flex min-w-0 flex-1 flex-col text-xs text-muted-foreground sm:flex-row sm:items-center sm:gap-2">
                    <span role="status" aria-live="polite" className="line-clamp-3 sm:truncate">
                      {isExampleRun
                        ? 'An example run with real answers. Voting is off.'
                        : isRunIntact
                          ? getRunStatus(run, getModelLabel)
                          : 'Changed panes answer when you send again. Voting is off for this run.'}
                    </span>
                    {isSettled && !isIdentityHidden && !isExampleRun && (
                      <span
                        className="shrink-0 font-mono tabular-nums duration-200 ease-[var(--ease-out)] animate-in fade-in-0"
                        title={[
                          !totalCost
                            ? 'Unknown: at least one model has no published price'
                            : totalCost.isEstimate
                              ? 'Includes estimates from OpenRouter list prices'
                              : 'Reported by the providers',
                          run.columns.some(({ replaced }) => replaced) &&
                            'Includes answers that a retry replaced',
                        ]
                          .filter(Boolean)
                          .join('. ')}>
                        Run cost {formatCost(totalCost)}
                      </span>
                    )}
                  </p>
                  {/* Voting means nothing on the example, so its controls are left out. */}
                  {!isExampleRun && (
                    <CompareRunVerdicts
                      winner={run.winner}
                      canJudge={canJudgeRun}
                      isRunning={isRunning}
                      columns={run.columns}
                      isMediaPruned={run.isMediaPruned}
                      onVote={handleVote}
                    />
                  )}
                </div>
              </div>
            </>
          )}
          {hasEnoughModels || run ? (
            <CompareTrack
              ref={trackRef}
              panes={paneSummaries}
              // The example keeps its three panes, so it shows no Add placeholder.
              maxPanes={isExampleRun ? panes.length : MAX_COMPARE_MODELS}
              canAdd={canAddPane}
              addHint={addHint}
              onAdd={addPane}
              removedKey={removedPaneKey}>
              {panes.map((pane, index) => {
                const { column, slot, sample } = pane;
                // Only a slot's last sample can be removed, so the pane that leaves is the one
                // clicked; earlier samples go by lowering the count in settings.
                const canRemovePane =
                  canEditSlots &&
                  totalColumns > MIN_COMPARE_MODELS &&
                  sample === (slot.samples ?? 1);
                // Panes move only when one is added or removed before them, so their layout is
                // measured then, not on every stream flush.
                const layoutDependency = `${index}/${panes.length}`;
                if (column && run) {
                  return (
                    <ComparePane
                      key={pane.key}
                      paneKey={pane.key}
                      animateIn={false}
                      layoutDependency={layoutDependency}>
                      <CompareColumn
                        index={index}
                        {...getAnswerProps(run, column, slot)}
                        onVideoChange={updateColumnVideo}
                        pythonUnavailable={getPythonUnavailable(slot)}
                        onExpand={setViewerColumnId}
                        onVideoPlaybackChange={handleVideoPlaybackChange}
                        isViewerOpen={isViewerOpen}
                        modelOptions={pickerOptions}
                        modelOption={findModel(slot.model)}
                        canPickModel={canEditSlots && !isRunning}
                        onPickModel={pickModelForColumn}
                        samples={slot.samples ?? 1}
                        maxSamples={maxSamplesFor(slot)}
                        isShared={isSharedModel(slot.model)}
                        onChangeSettings={changeColumnSettings}
                        onAddProviderKey={openByokSettings}
                        // Removing a pane would reveal a blind model, so it waits for the vote.
                        onRemove={
                          canRemovePane && !isRunning && !isIdentityHidden
                            ? removeColumnPane
                            : undefined
                        }
                        nameLayoutId={run.blind ? undefined : paneNameLayoutId(slot.id, sample)}
                        className="h-full"
                      />
                    </ComparePane>
                  );
                }
                return (
                  <ComparePane
                    key={pane.key}
                    paneKey={pane.key}
                    animateIn={addedPaneKeys.current.has(pane.key)}
                    layoutDependency={layoutDependency}>
                    <PaneSetupCard
                      paneKey={pane.key}
                      slot={slot}
                      sample={sample}
                      index={index}
                      model={findModel(slot.model)}
                      options={pickerOptions}
                      problem={shownSlotProblems.get(slot.id)}
                      isLoading={slotProblems.get(slot.id)?.kind === 'loading'}
                      isShared={isSharedModel(slot.model)}
                      pythonUnavailable={getPythonUnavailable(slot)}
                      isWithoutPython={someSlotRunsPython && Boolean(getPythonUnavailable(slot))}
                      unseenPictureFiles={
                        isBlind || isIdentityHidden || canSeePictures(slot.model)
                          ? 0
                          : filesWithPictures
                      }
                      canEdit={canEditSlots}
                      canRemove={canRemovePane}
                      maxSamples={maxSamplesFor(slot)}
                      isPickerOpen={pickerPaneKey === pane.key}
                      onPickerOpenChange={setPickerOpen}
                      onPickModel={pickModel}
                      onChangeSettings={changeSettings}
                      onRemove={removePane}
                      onAddProviderKey={openByokSettings}
                    />
                  </ComparePane>
                );
              })}
            </CompareTrack>
          ) : (
            <div className="flex min-h-0 flex-1 overflow-y-auto px-4 py-6">
              <div className="m-auto flex max-w-lg flex-col items-center gap-3 text-center">
                <span className="flex size-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
                  <KeyRoundIcon className="size-6" aria-hidden="true" />
                </span>
                <h2 className="text-lg font-semibold tracking-tight text-balance text-foreground">
                  {!isSignedIn
                    ? 'Sign in or add a key to compare models'
                    : 'Compare needs at least two models'}
                </h2>
                <p className="text-sm text-pretty text-muted-foreground">
                  {!isSignedIn
                    ? 'Your key stays in this browser, and requests go straight to the provider.'
                    : 'Add your own key, or unlock saved ones, for more models.'}
                </p>
                <div className="mt-1 flex flex-wrap justify-center gap-2">{connectActions}</div>
              </div>
            </div>
          )}
        </section>

        {/* A visitor who can't compare yet gets the ways in under the example, not a composer
            that can't send. */}
        {isExampleRun && !hasEnoughModels && (
          <section
            aria-label="Compare your own prompt"
            className="shrink-0 border-t border-(--glass-line) bg-(--glass-bar) px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center sm:px-5 lg:px-8 lg:pt-4 lg:pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <p className="mb-2 text-sm text-pretty text-foreground">
              Sign in or add a key to compare models on your own prompt.
            </p>
            <div className="flex flex-wrap justify-center gap-2">{connectActions}</div>
          </section>
        )}
        {/* Keep the setup (and Stop) mounted while a run exists, even if models become unavailable. */}
        {(hasEnoughModels || (run && !isExampleRun)) && (
          <section
            aria-label="Compare setup"
            className="shrink-0 border-t border-(--glass-line) bg-(--glass-bar) px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 lg:px-8 lg:pt-4 lg:pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <div className="mx-auto w-full max-w-5xl min-w-0">
              {!hasEnoughModels && (
                <p role="status" className="mb-2 px-1 text-xs text-muted-foreground">
                  Fewer than two models are available right now. Sign in or unlock a provider key to
                  compare again.
                </p>
              )}
              {!run && !trimmedPrompt && (
                <ul
                  aria-label="Example prompts"
                  className="mb-2 flex min-w-0 gap-2 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]">
                  {suggestions.map((suggestion, index) => (
                    <li
                      key={suggestion}
                      className="empty-hint-entry shrink-0"
                      style={{ animationDelay: `${index * 50}ms` }}>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 rounded-full px-3 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => setPrompt(suggestion)}>
                        {suggestion}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {/* Names the first pane with a problem; the pane itself explains it too, so the
                reason stays in view even when that pane is scrolled away. It grows out of the
                composer and leaves the same way; reduced motion only fades it. */}
              <AnimatePresence initial={false}>
                {shownProblem && !isFollowingUp && (
                  <motion.div
                    key="slot-problem"
                    className="flex origin-bottom justify-center overflow-hidden"
                    initial={
                      shouldReduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, height: 0, marginBottom: 0, y: 6, scale: 0.96 }
                    }
                    animate={{ opacity: 1, height: 'auto', marginBottom: 8, y: 0, scale: 1 }}
                    exit={
                      shouldReduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, height: 0, marginBottom: 0, y: 6, scale: 0.96 }
                    }
                    transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}>
                    <Alert
                      role="status"
                      variant="destructive"
                      className="flex w-auto max-w-full items-center gap-2 rounded-[1.25rem] border-destructive/25 bg-destructive/10 px-3 py-1.5 text-xs text-foreground dark:border-destructive/50 [&>svg]:static [&>svg]:size-3.5 [&>svg]:shrink-0 [&>svg+div]:translate-y-0 [&>svg~*]:pl-0">
                      <SlotProblemIcon aria-hidden="true" />
                      <AlertDescription className="text-xs text-pretty">
                        <span className="font-medium">{shownProblem.title}</span>{' '}
                        <span className="text-muted-foreground">{shownProblem.hint}</span>
                      </AlertDescription>
                      {!isPaneHidden(shownProblemPaneIndex) && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="-my-1 -mr-1.5 h-7 shrink-0 rounded-full px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() =>
                            void trackRef.current?.scrollToIndex(shownProblemPaneIndex)
                          }>
                          Show
                        </Button>
                      )}
                    </Alert>
                  </motion.div>
                )}
              </AnimatePresence>
              {fileProblem && (
                <p role="status" className="mb-2 px-1 text-xs text-destructive">
                  {fileProblem}
                </p>
              )}
              {pagesNote && (
                <p role="status" className="mb-2 px-1 text-xs text-muted-foreground">
                  {pagesNote}
                </p>
              )}
              {partlyReadNote && (
                <p role="status" className="mb-2 px-1 text-xs text-muted-foreground">
                  {partlyReadNote}
                </p>
              )}
              {picturesNote && (
                <p
                  role="status"
                  className="mb-2 px-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {picturesNote}
                </p>
              )}
              <CompareComposer
                value={prompt}
                onChange={setPrompt}
                onSubmit={() => void submit()}
                onStop={stopAll}
                isRunning={isRunning}
                canSubmit={canSubmit}
                disabledReason={disabledReason}
                attachments={shownFiles}
                readingFiles={readingFiles}
                onCancelReading={cancelReading}
                filesLeftOut={filesLeftOut}
                canAttachType={canAttachType}
                attachableNames={attachableNames}
                attachHint={attachHint}
                onAddFiles={addFiles}
                onRemoveFile={(id) =>
                  setFiles((current) => current.filter((file) => file.id !== id))
                }
                followUp={
                  run && !isRunning && canJudgeRun
                    ? {
                        isActive: isFollowingUp,
                        parentPrompt: run.prompt,
                        onToggle: () => setIsFollowUpMode((current) => !current),
                        blocker: followUpBlocker,
                        leftOut: leftOutOfFollowUp.join(', '),
                      }
                    : undefined
                }>
                <div className="flex min-w-0 items-center gap-1.5">
                  <div className="flex min-w-0 flex-1">
                    <CompareModelsPicker
                      options={pickerOptions}
                      picked={[...new Set(slots.map(({ model }) => model))]}
                      findModel={findModel}
                      columns={totalColumns}
                      sharedColumns={sharedColumns}
                      disabledReason={
                        activeSuite
                          ? 'Models stay fixed while a suite runs.'
                          : isFollowingUp
                            ? 'Follow-ups continue with the same models.'
                            : isRunning
                              ? 'Wait for the run to finish.'
                              : isIdentityHidden
                                ? 'Vote first. Changing models now would reveal the blind run.'
                                : undefined
                      }
                      hideIdentity={isIdentityHidden}
                      problem={shownProblem?.title}
                      getBlocker={(name) => getModelToggleBlocker(slots, name, isSharedModel)}
                      onToggle={toggleModel}
                      onOpenChange={(open) => {
                        if (!open) untickedSlots.current.clear();
                      }}
                      onAddProviderKey={openByokSettings}
                    />
                  </div>
                  <VaultLockedChip
                    glides={false}
                    providers={
                      isFollowingUp
                        ? followUpModels.map(({ provider }) => provider)
                        : // The picked models, not entries: signed out, a locked key's models
                          // are left out of entries until it is unlocked.
                          slots.flatMap(({ model }) => {
                            const option = findModel(model);
                            // While its key is locked, whose model it is isn't known.
                            return option
                              ? [providerForModel(option.name, option.provider)]
                              : modelProviders;
                          })
                    }
                  />
                  <CompareSuites
                    suites={suites.suites}
                    isLoading={suites.isLoading}
                    canRun={hasValidSelection && !isRunning}
                    runDisabledReason={
                      isRunning ? 'Wait for the current run to finish.' : selectionReason
                    }
                    disabled={isRunning}
                    onSave={suites.save}
                    onDelete={suites.remove}
                    onRun={(suite) => void runSuite(suite)}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={isBlind}
                    title={
                      isBlind
                        ? 'Blind mode on: new runs are shuffled, and names stay hidden until you vote'
                        : 'Blind mode off: model names are shown while you judge'
                    }
                    className={cn(
                      'mt-0.5 h-9 shrink-0 gap-1.5 rounded-full px-3 text-muted-foreground hover:text-foreground',
                      isBlind &&
                        'bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground'
                    )}
                    onClick={toggleBlind}>
                    {isBlind ? <EyeOffIcon /> : <EyeIcon />}
                    <span className="hidden sm:inline">Blind</span>
                    <span className="sr-only sm:hidden">Blind mode</span>
                  </Button>
                </div>
              </CompareComposer>
              {/* Not over a blind run, where it would say a free model is in it. */}
              {sharedColumns > 0 && !isIdentityHidden && <FreeModelNotice />}
            </div>
          </section>
        )}
      </div>
      {run && viewerColumnId && isViewerOpen && (
        <CompareMediaViewer
          ref={viewerRef}
          columns={visibleColumns}
          answers={
            (run.outputType ?? 'text') === 'text'
              ? panes.flatMap(({ column, slot }) =>
                  column ? [getAnswerProps(run, column, slot)] : []
                )
              : undefined
          }
          prompt={run.prompt}
          initialColumnId={viewerColumnId}
          blindLetters={
            run.blind
              ? visibleColumns.map((column) => BLIND_LETTERS[run.columns.indexOf(column)])
              : undefined
          }
          isIdentityHidden={isIdentityHidden}
          winner={run.winner}
          winnerColumnId={winnerColumnId ?? undefined}
          canJudge={canJudgeRun}
          isRunning={isRunning}
          videoPlaybackUrls={videoPlaybackUrls}
          onVote={handleVote}
          onClose={() => setViewerColumnId(null)}
        />
      )}
      <SuiteReportPanel open={Boolean(suiteView)} onClose={closeSuiteView}>
        <SuiteReport
          key={suiteView}
          report={suiteReport}
          isLoading={history.isLoading}
          isRunning={isRunning}
          getModelLabel={getModelLabel}
          getColumnCost={getColumnCost}
          runAgainBlocker={runAgainBlocker}
          onRunAgain={runSuiteAgain}
          onOpenRun={openRun}
          onClose={closeSuiteView}
        />
      </SuiteReportPanel>
    </div>
  );
};

export default Compare;
