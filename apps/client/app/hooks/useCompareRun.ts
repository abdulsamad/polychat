import { useCallback, useEffect, useRef, useState } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAuth, useUser } from '@/hooks/useAccount';
import { getRequestProblem } from '@/utils/offline-account';
import { toast } from 'sonner';

import { VideoApiError, type ImageAttachment, type PythonProgress } from 'utils';
import {
  configAtom,
  enqueuePersistence,
  shownCompareRunAtom,
  type IMessage,
  type IVideoMessage,
} from '@/store';
import { CONNECTION_CLOSED, describeCompareError, EMPTY_RESPONSE } from '@/utils/compare-errors';
import {
  didPythonFailToStart,
  getAnswerOutcome,
  getRankableColumns,
  hasOutput,
  outcomeLabels,
  withReplaced,
  type AnswerOutcome,
} from '@/utils/compare-metrics';
import { readDocumentPictures } from '@/utils/document-pictures';
import { normalizeSettings, toModelConfig } from '@/utils/compare-settings';
import {
  BLIND_LETTERS,
  COMFORTABLE_COMPARE_MODELS,
  MAX_COMPARE_MODELS,
  MAX_SHARED_COMPARE_MODELS,
  MIN_COMPARE_MODELS,
} from '@/utils/compare-slots';
import {
  getGeneratedImage,
  getGeneratedText,
  getGeneratedVideo,
  type ChatStreamPart,
} from '@/utils/api-calls';
import { providerForModel } from '@/utils/model-provider';
import { waitForProviderCode } from '@/utils/provider-code';
import { getProviderKey, getProviderKeyStatus } from '@/utils/byok-vault';
import { describeFilesNotSent, getContextText } from '@/utils/chat-context';
import { withRunPictures } from '@/utils/stored-files';
import {
  getAnonymousWorkspaceAccount,
  saveCompareRun,
  saveCompareVote,
  type CompareRubric,
  type CompareOutputType,
  type CompareRubricCriterion,
  type CompareSlotSettings,
  type CompareSuiteTag,
  type CompareTurn,
  type CompareWinner,
  type ICompareRun,
  type ICompareRunColumn,
  type ICompareVote,
  type ICompareVoteResult,
} from '@/utils/storage';
import { startPythonReply } from '@/utils/python';
import { collectPythonFiles, isPythonFile } from '@/utils/python/chat-files';
import { endPythonRuns, toFileAttachment, upsertPythonRun } from '@/utils/reply-parts';
import { readReplyPart, REPLY_IDLE_MESSAGE } from '@/utils/reply-stream';
import { canCompareRunPython } from '@/utils/request-keys';
import { describeSaveProblem } from '@/utils/save-status';
import type { ModelOption } from './useByokModelAvailability';
import { useVaultUnlock } from './useVaultUnlock';

/** Matches the chat stream throttle so parallel streams do not re-render per chunk. */
const STREAM_UPDATE_INTERVAL_MS = 60;

/** The image request schema accepts at most four reference images. */
const MAX_REFERENCE_IMAGES = 4;
const STOPPED_VIDEO_MESSAGE = 'Stopped checking. The provider may still be generating your video.';

export type CompareColumnStatus = 'waiting' | 'streaming' | 'done' | 'failed' | 'stopped';

/** A live column: the stored shape plus in-flight statuses and the thinking flag. */
export interface CompareColumnState extends Omit<ICompareRunColumn, 'status'> {
  status: CompareColumnStatus;
  isThinking: boolean;
  /**
   * When this column's clock started (performance.now()), if not with the run: it was retried, or
   * its clock stood still while it got Python ready. Live only, like the two below.
   */
  startedAt?: number;
  pausedAt?: number;
  pythonProgress?: PythonProgress;
  /** The cut-off answer that this attempt replaces once it is a better one. Live only, too. */
  raisedFrom?: CompareColumnState;
}

export interface CompareRunState {
  id: string;
  prompt: string;
  timestamp: number;
  /** performance.now() when the run started, for live elapsed timers. 0 for saved runs. */
  startedAt: number;
  columns: CompareColumnState[];
  winner: CompareWinner | null;
  /** True when the run was reopened from history rather than streamed in this session. */
  isFromHistory?: boolean;
  /** Columns were shuffled and model names stay hidden until a vote is cast. */
  blind?: boolean;
  winnerColumnId?: string;
  parentRunId?: string;
  /** The slots earlier turns ran, so a blind follow-up never draws one it left out. */
  earlierSlotIds?: string[];
  attachments?: ICompareRun['attachments'];
  /** The files sent with this run's prompt; live only, never written to history. */
  imageAttachments?: ImageAttachment[];
  /** Data files from earlier turns, which Python can still open. Live only. */
  earlierDataFiles?: ImageAttachment[];
  suite?: CompareSuiteTag;
  outputType?: ICompareRun['outputType'];
  isMediaPruned?: boolean;
  /** The read-only example run; see ICompareRun. */
  isExample?: boolean;
}

/** One column to run: a model configuration, optionally with earlier turns to continue. */
export interface CompareEntry {
  model: Pick<ModelOption, 'name' | 'text' | 'provider' | 'type'>;
  settings?: CompareSlotSettings;
  sample?: number;
  /** The compare slot (pane) the column runs for. */
  slotId?: string;
  history?: CompareTurn[];
  /** The column's own previous image, sent back so an image follow-up refines it. Live only. */
  referenceImage?: ImageAttachment;
  /** Data files the column's own Python made in earlier turns. Live only. */
  madeFiles?: ImageAttachment[];
}

export interface CompareStartOptions {
  blind?: boolean;
  /** Keep the given column order even for a blind run (follow-ups keep their letters). */
  keepOrder?: boolean;
  imageAttachments?: ImageAttachment[];
  parentRunId?: string;
  earlierSlotIds?: string[];
  /** Files of the parent prompt, re-sent with that turn so a follow-up keeps its context. */
  parentImageAttachments?: ImageAttachment[];
  earlierDataFiles?: ImageAttachment[];
  suite?: CompareSuiteTag;
}

export const isSettledStatus = (status: CompareColumnStatus) =>
  status === 'done' || status === 'failed' || status === 'stopped';

const isSettledColumn = (
  column: CompareColumnState
): column is CompareColumnState & { status: ICompareRunColumn['status'] } =>
  isSettledStatus(column.status);

/** The run without its attempts at a higher limit, whose answers so far stay until those end. */
const withKeptAnswers = (run: CompareRunState): CompareRunState => ({
  ...run,
  columns: run.columns.map((column) => column.raisedFrom ?? column),
});

/**
 * A settled column as stored. A column still running only reaches history in the snapshot taken
 * once a video job is accepted; it is saved as stopped, so a reload offers to check the job.
 */
const toColumnRecord = (column: CompareColumnState): ICompareRunColumn => {
  const {
    isThinking: _isThinking,
    startedAt: _startedAt,
    pausedAt: _pausedAt,
    pythonProgress: _pythonProgress,
    raisedFrom: _raisedFrom,
    fileAttachments,
    ...rest
  } = column;
  const stored = {
    ...rest,
    ...(fileAttachments && {
      fileAttachments: fileAttachments.map((file) => ({ ...file, dataUrl: '' })),
    }),
  };
  return isSettledColumn(column)
    ? { ...stored, status: column.status }
    : { ...stored, status: 'stopped' };
};

interface RunFiles {
  latest?: ImageAttachment[];
  /** Sent with the turn before. */
  previous?: ImageAttachment[];
  /** Data files, documents and PDFs from turns before that, for the columns that run Python. */
  earlierData?: ImageAttachment[];
}

/** A generated image as a reference attachment for the next turn. */
const toReferenceImage = ({
  id,
  image,
}: Pick<ICompareRunColumn, 'id' | 'image'>): ImageAttachment | undefined => {
  const encoded = image?.url.match(/^data:image\/[a-z]+;base64,(.+)$/)?.[1];
  if (!image || !encoded) return undefined;
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  return {
    id: `previous-${id}`,
    name: 'previous-image.png',
    mediaType: image.url.slice(5, image.url.indexOf(';')),
    size: Math.max(1, Math.floor((encoded.length * 3) / 4) - padding),
    dataUrl: image.url,
  };
};

const toRunRecord = ({
  id,
  timestamp,
  prompt,
  columns,
  winner,
  winnerColumnId,
  blind,
  parentRunId,
  earlierSlotIds,
  attachments,
  suite,
  outputType,
  isMediaPruned,
}: CompareRunState): ICompareRun => ({
  id,
  timestamp,
  prompt,
  winner,
  ...(winnerColumnId ? { winnerColumnId } : {}),
  ...(blind ? { blind } : {}),
  ...(parentRunId ? { parentRunId } : {}),
  ...(earlierSlotIds?.length ? { earlierSlotIds } : {}),
  ...(attachments?.length ? { attachments } : {}),
  ...(suite ? { suite } : {}),
  ...(outputType ? { outputType } : {}),
  ...(isMediaPruned ? { isMediaPruned } : {}),
  columns: columns.map(toColumnRecord),
});

/** Everything about a settled run that the history copy must reflect, including retried columns. */
const getHistorySignature = ({ winner, winnerColumnId, blind, columns }: CompareRunState) =>
  JSON.stringify([
    winner,
    winnerColumnId ?? null,
    Boolean(blind),
    columns.map(({ status, content, totalMs, error, rubric, image, video, replaced, votedAs }) => [
      status,
      content.length,
      // A retried answer can be as long as the one it replaces.
      totalMs ?? null,
      error ?? null,
      rubric ?? null,
      image?.url.length ?? null,
      video?.status ?? null,
      video?.jobId ?? null,
      replaced?.length ?? 0,
      Boolean(votedAs),
    ]),
  ]);

/** A video run with a job the provider accepted is saved before it settles, to survive a reload. */
const hasPendingVideoJob = ({ outputType, columns }: CompareRunState) =>
  outputType === 'video' &&
  columns.some(({ status, video }) => !isSettledStatus(status) && Boolean(video?.jobId));

const toVoteResult = (column: CompareColumnState): ICompareVoteResult => ({
  columnId: column.id,
  model: column.model,
  provider: column.provider,
  ttftMs: column.ttftMs ?? null,
  totalMs: column.totalMs ?? null,
  ...(column.usage ? { usage: column.usage } : {}),
  ...(column.costUsd !== undefined ? { costUsd: column.costUsd } : {}),
  ...(column.finishReason ? { finishReason: column.finishReason } : {}),
  ...(column.ranPython ? { ranPython: true } : {}),
  ...(column.rubric && Object.keys(column.rubric).length ? { rubric: column.rubric } : {}),
  failed: ['failed', 'empty'].includes(getAnswerOutcome(column) ?? ''),
  // One that still runs is saved as stopped, as in history, until the run settles.
  ...(column.status !== 'done' && column.status !== 'failed' ? { stopped: true } : {}),
  ...(didPythonFailToStart(column) ? { pythonDidNotLoad: true } : {}),
});

const toVoteRecord = (
  run: CompareRunState,
  winner: CompareWinner,
  winnerColumnId?: string
): ICompareVote => ({
  id: run.id,
  timestamp: run.timestamp,
  prompt: run.prompt,
  winner,
  ...(winnerColumnId ? { winnerColumnId } : {}),
  ...(run.blind ? { blind: true } : {}),
  ...(run.outputType ? { outputType: run.outputType } : {}),
  results: run.columns.map((column) => column.votedAs ?? toVoteResult(column)),
});

const toTurnMessage = (
  role: IMessage['role'],
  content: string,
  model: string,
  imageAttachments?: ImageAttachment[]
): IMessage => ({
  id: crypto.randomUUID(),
  role,
  content,
  type: 'text',
  metadata: { profile: null, timestamp: Date.now(), model },
  ...(imageAttachments?.length ? { imageAttachments } : {}),
});

/**
 * Earlier turns as alternating user/assistant messages, ending with the new prompt. Only the
 * newest earlier turn can carry files (they are live-only); older turns are text.
 */
const toTurnMessages = (
  history: readonly CompareTurn[],
  prompt: string,
  model: string,
  { latest, previous }: { latest?: ImageAttachment[]; previous?: ImageAttachment[] }
) => [
  ...history.flatMap(({ prompt: turnPrompt, answer }, index) => [
    toTurnMessage('user', turnPrompt, model, index === history.length - 1 ? previous : undefined),
    toTurnMessage('assistant', answer, model),
  ]),
  toTurnMessage('user', prompt, model, latest),
];

/** Fisher-Yates, so every order is equally likely in a blind run. */
const shuffle = <T>(items: readonly T[]) => {
  const result = items.slice();
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
};

/** Hides the served id when it is just a dated or namespaced form of the picked model. */
const getServedModelId = (picked: string, served?: string) =>
  served && !served.toLowerCase().includes(picked.toLowerCase()) ? served : undefined;

const toErrorMessage = (error: unknown) => {
  if (!(error instanceof Error)) return 'Something went wrong.';
  // fetch and stream reads reject with a TypeError on network failure ("Failed to fetch",
  // "Load failed", "network error"); an AbortError without our abort means the connection
  // was dropped. Provider and server messages are shown as they are.
  if (error instanceof TypeError || error.name === 'AbortError') {
    return CONNECTION_CLOSED;
  }
  return error.message || 'Something went wrong.';
};

/**
 * Runs one prompt against several models of one output type (text, image or video) in
 * parallel. Each column owns its AbortController, so one failure or stop never affects the
 * other columns. Settled runs and votes are saved to history.
 */
const useCompareRun = ({
  findModel,
  onVoteSaved,
  onRunSaved,
  onSettingsChange,
  onNotice,
}: {
  /** Resolves a column's model, for its capabilities and media settings at request time. */
  findModel?: (name: string) => ModelOption | undefined;
  onVoteSaved?: () => void;
  onRunSaved?: () => void;
  /**
   * A retry changed a column's settings, or brought the earlier ones back. Its pane has to follow
   * in the same update, or it shows a setup card in place of the answer.
   */
  onSettingsChange?: (columnId: string, settings: CompareSlotSettings) => void;
  /**
   * Shows what went wrong itself, and returns true, where a toast can't be read. With a column id
   * it is about that answer.
   */
  onNotice?: (notice: string, columnId?: string) => boolean;
} = {}) => {
  const config = useAtomValue(configAtom);
  const { getToken, isSignedIn } = useAuth();
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const { requestUnlock, unlockProviders } = useVaultUnlock();
  const [run, setRun] = useState<CompareRunState | null>(null);
  const runRef = useRef(run);
  runRef.current = run;
  const setShownRun = useSetAtom(shownCompareRunAtom);
  useEffect(() => setShownRun(run), [run, setShownRun]);
  useEffect(() => () => setShownRun(null), [setShownRun]);

  const runIdRef = useRef<string | null>(null);
  const columnsRef = useRef<CompareColumnState[]>([]);
  const controllersRef = useRef<AbortController[]>([]);
  /** The live run's files, kept so a retried column sends the same request. */
  const imagesRef = useRef<RunFiles>({});
  /** Each live column's own previous image (image follow-ups), by column id. */
  const referencesRef = useRef(new Map<string, ImageAttachment>());
  const madeFilesRef = useRef(new Map<string, ImageAttachment[]>());
  const outputTypeRef = useRef<CompareOutputType>('text');
  const findModelRef = useRef(findModel);
  findModelRef.current = findModel;
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const onVoteSavedRef = useRef(onVoteSaved);
  onVoteSavedRef.current = onVoteSaved;
  const onRunSavedRef = useRef(onRunSaved);
  onRunSavedRef.current = onRunSaved;
  const onSettingsChangeRef = useRef(onSettingsChange);
  onSettingsChangeRef.current = onSettingsChange;
  const onNoticeRef = useRef(onNotice);
  onNoticeRef.current = onNotice;
  /** The history signature last written per run, so each settled state is saved once. */
  const persistedRunsRef = useRef(new Map<string, string>());
  /** The vote as last written per run, to write it again once it differs from the run. */
  const savedVotesRef = useRef(new Map<string, ICompareVote>());
  const voteWritesRef = useRef(0);

  const writeVote = useCallback(async (vote: ICompareVote) => {
    voteWritesRef.current += 1;
    try {
      const saved = await enqueuePersistence(() => saveCompareVote(vote));
      if (!saved) throw new Error('No active workspace');
      savedVotesRef.current.set(vote.id, vote);
    } finally {
      voteWritesRef.current -= 1;
    }
    onVoteSavedRef.current?.();
    refreshVoteRef.current();
  }, []);

  /**
   * Writes the shown run's vote again when something has changed since: a column that still ran
   * or was retried, a rating, a video that became ready. While a vote is being written it waits
   * for that, and is called again after it.
   */
  const refreshVote = () => {
    const shown = runRef.current && withKeptAnswers(runRef.current);
    const saved = shown && savedVotesRef.current.get(shown.id);
    if (!shown?.winner || !saved || voteWritesRef.current) return;
    if (!shown.columns.every(({ status }) => isSettledStatus(status))) return;
    const vote = toVoteRecord(shown, shown.winner, shown.winnerColumnId);
    if (JSON.stringify(vote) === JSON.stringify(saved)) return;
    writeVote(vote).catch((error) => {
      console.error('Failed to update compare vote', error);
      const problem = describeSaveProblem(
        "Couldn't update your vote with the latest changes.",
        error
      );
      if (!onNoticeRef.current?.(problem)) toast.error(problem);
    });
  };
  const refreshVoteRef = useRef(refreshVote);
  refreshVoteRef.current = refreshVote;
  useEffect(() => refreshVoteRef.current(), [run]);

  const flush = useCallback(() => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    if (!mountedRef.current) return;

    const runId = runIdRef.current;
    const columns = columnsRef.current.slice();
    setRun((current) => (current && current.id === runId ? { ...current, columns } : current));
  }, []);

  const scheduleFlush = useCallback(() => {
    if (flushTimerRef.current === null) {
      // Every flush re-renders each streaming column's Markdown, so wide runs flush half as often.
      const interval =
        columnsRef.current.length > COMFORTABLE_COMPARE_MODELS
          ? STREAM_UPDATE_INTERVAL_MS * 2
          : STREAM_UPDATE_INTERVAL_MS;
      flushTimerRef.current = setTimeout(flush, interval);
    }
  }, [flush]);

  const abortAll = useCallback(() => {
    controllersRef.current.forEach((controller) => controller.abort());
  }, []);

  /** Aborts every request and detaches the current run, so late stream updates are ignored. */
  const detachRun = useCallback(() => {
    // First, or an attempt that ends by this would still change the panes.
    runIdRef.current = null;
    controllersRef.current.forEach((controller) => controller.abort());
    controllersRef.current = [];
    imagesRef.current = {};
    referencesRef.current = new Map();
    madeFilesRef.current = new Map();
    columnsRef.current = [];
    if (flushTimerRef.current !== null) clearTimeout(flushTimerRef.current);
    flushTimerRef.current = null;
  }, []);

  // Unmount only: leaving the route aborts every request and drops pending renders. Under
  // StrictMode the simulated unmount runs this too; the remount flips mountedRef back.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      detachRun();
    };
  }, [detachRun]);

  // Account switch: a different account must never see or continue the previous run. The
  // reset runs in the effect body (while mounted), never in a cleanup.
  const accountRef = useRef(accountId);
  useEffect(() => {
    if (accountRef.current === accountId) return;
    accountRef.current = accountId;
    detachRun();
    setRun(null);
  }, [accountId, detachRun]);

  // History: save a run once every column has settled, and again whenever its vote or rubric
  // scores change (including a rolled-back vote). A video run is also saved once a job is
  // accepted, so a reload can resume it. Writes are queued, so they never overtake. The example
  // run is never saved, so it can't show up in a visitor's history or tally. While an answer is
  // retried with a higher limit, the run is saved with the one it has, for a reload or a vote.
  useEffect(() => {
    if (!run || run.isExample) return;
    const kept = withKeptAnswers(run);
    const isSettled = kept.columns.every(({ status }) => isSettledStatus(status));
    if (!isSettled && !hasPendingVideoJob(kept)) return;
    const persisted = persistedRunsRef.current;
    const signature = getHistorySignature(kept);
    if (persisted.get(run.id) === signature) return;
    persisted.set(run.id, signature);

    const record = toRunRecord(kept);
    enqueuePersistence(() => saveCompareRun(record))
      .then((saved) => {
        if (saved) onRunSavedRef.current?.();
      })
      .catch((error) => {
        console.error('Failed to save compare run', error);
        persisted.delete(record.id);
        const problem = describeSaveProblem("Couldn't save this comparison to history.", error);
        if (!onNoticeRef.current?.(problem)) toast.error(problem);
      });
  }, [run]);

  /** Says why the earlier answer is back, without naming a model that is still hidden. */
  const noteRaiseFailed = (
    index: number,
    { id, modelLabel, error }: CompareColumnState,
    outcome: AnswerOutcome
  ) => {
    const isHidden = Boolean(runRef.current?.blind && !runRef.current.winner);
    const reason = error ?? outcomeLabels[outcome];
    const note = `${isHidden ? `Model ${BLIND_LETTERS[index]}` : modelLabel}: the retry didn't work, so the earlier answer is back.`;
    const description =
      describeCompareError(reason, isHidden && Boolean(error)) === reason ? reason : undefined;
    if (onNoticeRef.current?.([note, description].filter(Boolean).join(' '), id)) return;
    toast.error(note, { description });
  };
  const noteRaiseFailedRef = useRef(noteRaiseFailed);
  noteRaiseFailedRef.current = noteRaiseFailed;

  const runColumn = useCallback(
    async (runId: string, index: number, prompt: string, signal: AbortSignal, images: RunFiles) => {
      let startedAt = performance.now();
      let pausedAt: number | undefined;
      const update = (patch: Partial<CompareColumnState>, immediate = false) => {
        if (runIdRef.current !== runId) return;
        const columns = columnsRef.current;
        columns[index] = { ...columns[index], ...patch };
        if (immediate) flush();
        else scheduleFlush();
      };
      const elapsed = () => Math.round((pausedAt ?? performance.now()) - startedAt);
      /** Getting code or Python ready, or sign-in, is the app's time, not the model's: its clock stands still. */
      const setPaused = (isPaused: boolean) => {
        if (isPaused === (pausedAt !== undefined)) return;
        if (pausedAt !== undefined) startedAt += performance.now() - pausedAt;
        pausedAt = isPaused ? performance.now() : undefined;
        update({ startedAt, pausedAt });
      };
      const getTokenOffClock: typeof getToken = async (options) => {
        setPaused(true);
        try {
          return await getToken(options);
        } finally {
          // Once stopped the column has its time, and a retry may be on its way in it.
          if (!signal.aborted) setPaused(false);
        }
      };
      const { id: columnId, model, provider, settings, history } = columnsRef.current[index];
      const outputType = outputTypeRef.current;
      const option = findModelRef.current?.(model);
      const slotModel = {
        name: model,
        type: outputType,
        imageCapabilities: option?.imageCapabilities,
        videoCapabilities: option?.videoCapabilities,
      };
      /** The accepted video job, kept so a stop or failure can still offer to check it. */
      let videoJob: IVideoMessage['video_url'] | undefined;

      let reader: ReadableStreamDefaultReader<ChatStreamPart> | undefined;
      let python: ReturnType<typeof startPythonReply> | undefined;
      let content = '';
      let hasFirstPart = false;
      let settled = false;
      const settle = (patch: Partial<CompareColumnState>) => {
        if (settled) return;
        settled = true;
        // Another run has taken over.
        if (runIdRef.current !== runId) return;
        const { pythonRuns, raisedFrom } = columnsRef.current[index];
        const ending: Partial<CompareColumnState> = {
          ...patch,
          isThinking: false,
          totalMs: elapsed(),
          pausedAt: undefined,
          pythonProgress: undefined,
          raisedFrom: undefined,
          ...(pythonRuns && { pythonRuns: endPythonRuns(pythonRuns) }),
        };
        const ended = { ...columnsRef.current[index], ...ending };
        const outcome = getAnswerOutcome(ended);
        if (!raisedFrom || outcome === 'complete' || outcome === 'cut-off') {
          update(ending, true);
          return;
        }
        columnsRef.current[index] = { ...raisedFrom, ...withReplaced(raisedFrom, ended) };
        onSettingsChangeRef.current?.(columnId, raisedFrom.settings ?? {});
        flush();
        if (outcome && outcome !== 'stopped') noteRaiseFailedRef.current(index, ended, outcome);
      };
      // Settle immediately on Stop, even if a provider stream is slow to reject after abort.
      // A stopped video keeps its job, since the provider may still finish it.
      const onAbort = () => {
        void reader?.cancel().catch(() => undefined);
        settle({
          status: 'stopped',
          ...(videoJob
            ? { video: { ...videoJob, status: 'failed', error: STOPPED_VIDEO_MESSAGE } }
            : {}),
        });
      };
      signal.addEventListener('abort', onAbort, { once: true });

      try {
        const apiKey = getProviderKey(accountId, provider);
        if (apiKey && outputType !== 'video') {
          setPaused(true);
          await waitForProviderCode(signal);
          if (signal.aborted) return;
          setPaused(false);
        }

        if (outputType === 'image') {
          const imageConfig = toModelConfig(slotModel, settings);
          const reference = referencesRef.current.get(columnId);
          // The column's own image leads, so a full set of attachments never crowds it out.
          const referenceImages = option?.supportsImageReferences
            ? [...(reference ? [reference] : []), ...(images.latest ?? [])].slice(
                0,
                MAX_REFERENCE_IMAGES
              )
            : undefined;
          update({ status: 'streaming' }, true);
          const result = await getGeneratedImage({
            prompt,
            model,
            provider,
            size: imageConfig.size,
            quality: imageConfig.quality ?? 'standard',
            style: imageConfig.style ?? 'vivid',
            referenceImages,
            getToken: getTokenOffClock,
            apiKey,
            signal,
          });
          if (!('b64_json' in result)) {
            throw Object.assign(new Error(result.err), { status: result.status });
          }
          if (signal.aborted) {
            onAbort();
            return;
          }
          const { usage } = result;
          const hasUsage = Boolean(
            usage &&
            [usage.inputTokens, usage.outputTokens, usage.totalTokens].some(
              (value) => typeof value === 'number'
            )
          );
          settle({
            status: 'done',
            image: {
              url: `data:image/png;base64,${result.b64_json}`,
              alt: result.revisedPrompt ?? '',
              size: imageConfig.size ?? '',
            },
            ...(hasUsage ? { usage } : {}),
          });
          return;
        }

        if (outputType === 'video') {
          const videoStartedAt = Date.now();
          update({ status: 'streaming' }, true);
          const result = await getGeneratedVideo({
            prompt,
            model,
            provider,
            apiKey,
            modelConfig: toModelConfig(slotModel, settings),
            inputReferences: images.latest,
            signal,
            onJob: (job, downloading) => {
              videoJob = {
                url: '',
                mediaType: 'video/mp4',
                size: 0,
                status: 'generating',
                jobId: job.id,
                startedAt: videoStartedAt,
                jobStatus: downloading
                  ? 'completed'
                  : job.status === 'pending'
                    ? 'pending'
                    : 'in_progress',
              };
              if (!settled) update({ video: videoJob }, true);
            },
          });
          if (!('url' in result)) {
            throw Object.assign(new Error(result.err), { status: result.status });
          }
          if (signal.aborted) {
            onAbort();
            return;
          }
          settle({
            status: 'done',
            video: { ...result, startedAt: videoStartedAt },
            ...(typeof result.cost === 'number' ? { costUsd: result.cost } : {}),
          });
          return;
        }

        const pythonFiles =
          apiKey &&
          canCompareRunPython(
            accountId,
            { provider, supportsTools: option?.supportsTools },
            settings
          )
            ? collectPythonFiles([
                { imageAttachments: images.earlierData },
                { imageAttachments: images.previous },
                { imageAttachments: images.latest },
                { fileAttachments: madeFilesRef.current.get(columnsRef.current[index].id) },
              ])
            : undefined;
        // Files go with their own turn and the one after it. Later ones only Python can open.
        const sentNames = [...(images.previous ?? []), ...(images.latest ?? [])].map(
          ({ name }) => name
        );
        const namesNotSent = new Set(
          (pythonFiles ? [] : (images.earlierData ?? []))
            .map(({ name }) => name)
            .filter((name) => !sentNames.includes(name))
        );
        // The translator would take the note for text to translate.
        const sentPrompt =
          namesNotSent.size && settings?.profile !== 'grammar-corrector'
            ? `${prompt}\n\n${describeFilesNotSent([...namesNotSent])}`
            : prompt;
        if (pythonFiles) {
          python = startPythonReply({ isCompare: true, files: pythonFiles.files, signal });
          update({ hasPython: true });
        }
        const request = {
          model,
          provider,
          python: pythonFiles && python && { ...pythonFiles, run: python.run },
          readPictures: option?.supportsVision ? readDocumentPictures : undefined,
          readsPdfs: !option || Boolean(option.supportsFiles),
          idsWithoutPictures: new Set(images.earlierData?.map(({ id }) => id)),
          // The neutral profile keeps every model on the same system prompt unless the slot
          // picks another preset. The custom profile is never offered in compare.
          profile: settings?.profile ?? 'normal',
          language: config.language,
          modelConfig: toModelConfig(slotModel, settings),
          getToken: getTokenOffClock,
          apiKey,
          // Compare measures each answer, so a hidden retry would hide the failure and add its
          // backoff to the timings. Failed columns get a visible Retry instead.
          maxRetries: 0,
          signal,
        };
        const result = await getGeneratedText(
          history?.length
            ? {
                ...request,
                messages: toTurnMessages(history, sentPrompt, model, {
                  latest: images.latest,
                  previous: [
                    ...((pythonFiles && images.earlierData) || []),
                    ...(images.previous ?? []),
                  ],
                }),
              }
            : { ...request, prompt, imageAttachments: images.latest }
        );

        if ('success' in result) {
          throw Object.assign(new Error(result.err), { status: result.status });
        }

        reader = result.getReader();
        if (signal.aborted) {
          onAbort();
          return;
        }
        while (true) {
          const read = await readReplyPart(reader, { signal });
          if (signal.aborted) break;
          if ('stopped' in read) throw new Error(REPLY_IDLE_MESSAGE);
          const { value, done } = read;
          if (done) break;

          if (!hasFirstPart) {
            hasFirstPart = true;
            update({ status: 'streaming' }, true);
          }

          if (value.type === 'text') {
            content += value.text;
            const isFirstToken = columnsRef.current[index].ttftMs === undefined;
            update(
              { content, isThinking: false, ...(isFirstToken ? { ttftMs: elapsed() } : {}) },
              isFirstToken
            );
          } else if (value.type === 'reasoning') {
            if (!content) {
              const isFirstReasoning = columnsRef.current[index].reasoningStartMs === undefined;
              update({
                isThinking: true,
                ...(isFirstReasoning ? { reasoningStartMs: elapsed() } : {}),
              });
            }
          } else if (value.type === 'reasoning-end') {
            update({ isThinking: false });
          } else if (value.type === 'python-progress') {
            const phase = value.progress?.phase;
            setPaused(phase === 'waiting' || phase === 'downloading' || phase === 'starting');
            update({ isThinking: false, pythonProgress: value.progress });
          } else if (value.type === 'python-run') {
            const { pythonRuns = [] } = columnsRef.current[index];
            update({ ranPython: true, pythonRuns: upsertPythonRun(pythonRuns, value.run) });
          } else if (value.type === 'file' && value.fromPython) {
            const file = toFileAttachment(value.file);
            const { fileAttachments = [] } = columnsRef.current[index];
            update({
              fileAttachments: [...fileAttachments.filter(({ name }) => name !== file.name), file],
            });
          } else if (value.type === 'document-pictures') {
            // Reading the file is the app's time as well.
            setPaused(value.state === 'drawing');
            if (value.state === 'left-out') update({ arePicturesLeftOut: true });
          } else if (value.type === 'metadata') {
            const { usage, finishReason, costUsd, modelId } = value.metadata;
            update({
              usage,
              finishReason,
              costUsd,
              servedModelId: getServedModelId(model, modelId),
            });
          } else if (value.type === 'error') {
            throw new Error(value.error);
          }
        }

        if (signal.aborted) {
          onAbort();
          return;
        }

        settle({
          status: 'done',
          // A stream that closes without its last part broke off.
          finishReason: columnsRef.current[index].finishReason ?? 'other',
          ...(hasOutput(columnsRef.current[index]) ? {} : { error: EMPTY_RESPONSE }),
        });
      } catch (error) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        void reader?.cancel().catch(() => undefined);
        console.error(error);
        const message = toErrorMessage(error);
        settle({
          status: 'failed',
          error: message,
          // A failed job can often still be checked without paying for another generation.
          ...(videoJob
            ? {
                video: {
                  ...videoJob,
                  status: 'failed',
                  error: message,
                  terminal: error instanceof VideoApiError && error.terminal,
                },
              }
            : {}),
        });
      } finally {
        signal.removeEventListener('abort', onAbort);
        python?.end();
      }
    },
    [accountId, config.language, flush, getToken, scheduleFlush]
  );

  /** Says why a request to one of these providers can't go now. Ask before anything changes for it. */
  const isRefused = useCallback(
    (providers: readonly CompareColumnState['provider'][]) => {
      const problem = providers
        .map((provider) =>
          getRequestProblem(provider, getProviderKeyStatus(accountId, provider) !== 'missing')
        )
        .find(Boolean);
      if (problem && !onNoticeRef.current?.(problem)) {
        toast.info(problem, { id: 'request-refused' });
      }
      return Boolean(problem);
    },
    [accountId]
  );

  /**
   * Unlocks the saved keys a new run of these entries needs, or without entries, a follow-up on
   * the shown run. False if they stay locked.
   */
  const unlockKeysFor = useCallback(
    async (entries?: readonly CompareEntry[]) => {
      const providers = entries
        ? entries.map(({ model }) => providerForModel(model.name, model.provider))
        : runRef.current
          ? getRankableColumns(runRef.current).map(({ provider }) => provider)
          : [];
      return !isRefused(providers) && unlockProviders(providers);
    },
    [isRefused, unlockProviders]
  );

  /** Returns false when the run could not start, so the caller can keep the prompt. */
  const start = useCallback(
    (rawPrompt: string, entries: readonly CompareEntry[], options: CompareStartOptions = {}) => {
      const {
        blind = false,
        keepOrder = false,
        imageAttachments,
        earlierDataFiles,
        parentRunId,
        earlierSlotIds,
        suite,
      } = options;
      const prompt = rawPrompt.trim();
      if (!prompt || entries.length < MIN_COMPARE_MODELS) return false;
      if (entries.length > MAX_COMPARE_MODELS) {
        toast.error(`A comparison can have up to ${MAX_COMPARE_MODELS} columns.`);
        return false;
      }

      // Votes and metrics only compare like with like, so a run has one output type.
      const outputTypes = new Set(entries.map(({ model }) => model.type));
      if (outputTypes.size !== 1) return false;
      const [outputType] = outputTypes;
      // Blind runs shuffle the picker order, so a column's position says nothing about its model.
      const ordered = blind && !keepOrder ? shuffle(entries) : entries;
      const columns = ordered.map(
        ({ model, settings, sample, slotId, history }): CompareColumnState => ({
          id: crypto.randomUUID(),
          model: model.name,
          modelLabel: model.text,
          provider: providerForModel(model.name, model.provider),
          status: 'waiting',
          content: '',
          isThinking: false,
          ...(settings && Object.keys(settings).length ? { settings } : {}),
          ...(sample ? { sample } : {}),
          ...(slotId ? { slotId } : {}),
          ...(history?.length ? { history } : {}),
        })
      );

      if (isRefused(columns.map(({ provider }) => provider))) return false;

      // A saved key that is still locked: this press opens the unlock prompt instead. Send and
      // suites unlock first (unlockKeysFor), so this covers reruns. A suite's later prompts start
      // without a press, so they stop rather than open a prompt.
      if (columns.some(({ provider }) => getProviderKeyStatus(accountId, provider) === 'locked')) {
        if (!suite) void requestUnlock();
        return false;
      }
      const sharedColumns = columns.filter(({ provider }) => !getProviderKey(accountId, provider));
      if (sharedColumns.length && !isSignedIn) {
        toast.error('Sign in or add your own key to compare models.');
        return false;
      }
      // The pickers flag this too; the API has no per-run limit of its own.
      if (sharedColumns.length > MAX_SHARED_COMPARE_MODELS) {
        toast.error(
          `Shared models are limited to ${MAX_SHARED_COMPARE_MODELS} per run. Use models on your own key for the rest.`
        );
        return false;
      }

      // First, as in detachRun.
      runIdRef.current = null;
      abortAll();
      const runId = crypto.randomUUID();
      const controllers = columns.map(() => new AbortController());
      runIdRef.current = runId;
      columnsRef.current = columns;
      controllersRef.current = controllers;
      outputTypeRef.current = outputType;
      referencesRef.current = new Map(
        ordered.flatMap(({ referenceImage }, index) =>
          referenceImage ? [[columns[index].id, referenceImage] as const] : []
        )
      );
      madeFilesRef.current = new Map(
        ordered.map(({ madeFiles = [] }, index) => [columns[index].id, madeFiles])
      );
      if (flushTimerRef.current !== null) clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;

      setRun({
        id: runId,
        prompt,
        timestamp: Date.now(),
        startedAt: performance.now(),
        columns: columns.slice(),
        winner: null,
        ...(blind ? { blind } : {}),
        ...(parentRunId ? { parentRunId } : {}),
        ...(earlierSlotIds?.length ? { earlierSlotIds } : {}),
        ...(imageAttachments?.length
          ? {
              imageAttachments,
              attachments: imageAttachments.map(({ name, mediaType, size }) => ({
                name,
                mediaType,
                size,
              })),
            }
          : {}),
        ...(earlierDataFiles?.length ? { earlierDataFiles } : {}),
        ...(suite ? { suite } : {}),
        ...(outputType !== 'text' ? { outputType } : {}),
      });
      const images: RunFiles = {
        latest: imageAttachments,
        previous: options.parentImageAttachments,
        earlierData: earlierDataFiles?.filter(
          ({ id }) =>
            ![...(options.parentImageAttachments ?? []), ...(imageAttachments ?? [])].some(
              (file) => file.id === id
            )
        ),
      };
      imagesRef.current = images;
      columns.forEach((_, index) => {
        void runColumn(runId, index, prompt, controllers[index].signal, images);
      });
      return true;
    },
    [abortAll, accountId, isRefused, isSignedIn, requestUnlock, runColumn]
  );

  /**
   * Continues the current run with a new prompt. Every column with a complete answer keeps its own
   * conversation (and settings), so models are judged on how they follow up on themselves.
   * Image columns get their previous image back as a reference to refine; media requests take
   * no earlier turns, so those keep only their prompts. The new turn is a separate run with its
   * own vote.
   */
  const isReadingPicturesRef = useRef(false);
  const followUp = useCallback(
    async (rawPrompt: string, imageAttachments?: ImageAttachment[]) => {
      const shown = runRef.current;
      if (!shown || !shown.columns.every(({ status }) => isSettledStatus(status))) return false;
      // A second press meanwhile would pay for the pictures twice.
      if (isReadingPicturesRef.current) return false;
      isReadingPicturesRef.current = true;
      const [parent] = await withRunPictures([shown]).finally(() => {
        isReadingPicturesRef.current = false;
      });
      if (!mountedRef.current || runRef.current?.id !== shown.id) return false;
      if (parent.columns.some(({ image }) => image?.fileId && !image.url)) {
        toast.error(
          'A picture is no longer in this browser, so nothing was sent. Turn off Follow up to send this as a new comparison.'
        );
        return false;
      }

      const entries = getRankableColumns(parent).map((column): CompareEntry => {
        const referenceImage = toReferenceImage(column);
        const { fileAttachments = [] } = column;
        const madeFiles = [
          ...(madeFilesRef.current.get(column.id) ?? []).filter(
            ({ name }) => !fileAttachments.some((file) => file.name === name)
          ),
          // Files of a run opened from history have only their names.
          ...fileAttachments.filter((file) => isPythonFile(file) && file.dataUrl),
        ];
        return {
          model: {
            name: column.model,
            text: column.modelLabel,
            provider: column.provider,
            type: parent.outputType ?? 'text',
          },
          settings: column.settings,
          sample: column.sample,
          slotId: column.slotId,
          history: [
            ...(column.history ?? []),
            { prompt: parent.prompt, answer: parent.outputType ? '' : getContextText(column) },
          ],
          ...(referenceImage ? { referenceImage } : {}),
          ...(madeFiles.length ? { madeFiles } : {}),
        };
      });
      if (entries.length < MIN_COMPARE_MODELS) {
        toast.error('A follow-up needs at least two complete answers.');
        return false;
      }

      return start(rawPrompt, entries, {
        // A revealed blind run stays revealed; an unvoted one keeps its letters and secrecy.
        blind: Boolean(parent.blind && !parent.winner),
        keepOrder: true,
        imageAttachments,
        parentRunId: parent.id,
        earlierSlotIds: [
          ...new Set([
            ...(parent.earlierSlotIds ?? []),
            ...parent.columns.flatMap(({ slotId }) => slotId ?? []),
          ]),
        ],
        parentImageAttachments: parent.imageAttachments,
        earlierDataFiles: [
          ...(parent.earlierDataFiles ?? []),
          ...(parent.imageAttachments ?? []).filter(isPythonFile),
        ],
      });
    },
    [start]
  );

  const stopColumn = useCallback((columnId: string) => {
    const index = columnsRef.current.findIndex(({ id }) => id === columnId);
    if (index !== -1) controllersRef.current[index]?.abort();
  }, []);

  /** Sends a column's request again in its place. */
  const resend = useCallback(
    (
      index: number,
      prompt: string,
      settings: CompareSlotSettings | undefined,
      raisedFrom?: CompareColumnState
    ) => {
      const runId = runIdRef.current;
      if (!runId) return;
      const column = columnsRef.current[index];
      const { id, model, modelLabel, provider, sample, slotId, history } = column;
      columnsRef.current[index] = {
        id,
        model,
        modelLabel,
        provider,
        status: 'waiting',
        content: '',
        isThinking: false,
        startedAt: performance.now(),
        ...(settings && Object.keys(settings).length ? { settings } : {}),
        ...(sample ? { sample } : {}),
        ...(slotId ? { slotId } : {}),
        ...(history ? { history } : {}),
        ...withReplaced(column, column),
        ...(raisedFrom ? { raisedFrom } : {}),
      };
      const controller = new AbortController();
      controllersRef.current[index] = controller;
      flush();
      void runColumn(runId, index, prompt, controller.signal, imagesRef.current);
    },
    [flush, runColumn]
  );

  /**
   * Sends a failed column's request again (or one whose Python never started), keeping the other
   * answers. Only the live run can be retried. A saved vote is written again once the retried
   * column settles; the voted column itself cannot be retried, so a vote never points at an answer
   * that changed.
   */
  const retryColumn = useCallback(
    (columnId: string) => {
      const current = runRef.current;
      const runId = runIdRef.current;
      if (!current || current.id !== runId || current.winnerColumnId === columnId) return;

      const index = columnsRef.current.findIndex(({ id }) => id === columnId);
      const column = columnsRef.current[index];
      if (!column) return;
      // Once the run is voted on, an answer that was there to read stays.
      const canRetryAnswer =
        column.status === 'done' && didPythonFailToStart(column) && !current.winner;
      if (column.status !== 'failed' && !canRetryAnswer) return;
      // Before anything goes: what it answered so far is replaced.
      if (isRefused([column.provider])) return;
      resend(index, current.prompt, column.settings);
    },
    [isRefused, resend]
  );

  /**
   * Asks again for an answer that was cut off, with a higher limit. That answer stays the run's
   * until the new one is complete or cut off later, and comes back if the attempt fails or is
   * stopped. Only before the vote, and never in a suite, whose prompts all share one setup.
   */
  const raiseLimit = useCallback(
    (columnId: string, maxTokens: number | null) => {
      const current = runRef.current;
      if (!current || current.id !== runIdRef.current || current.winner || current.suite) return;
      const index = columnsRef.current.findIndex(({ id }) => id === columnId);
      const column = columnsRef.current[index];
      if (!column || column.sample || getAnswerOutcome(column) !== 'cut-off') return;
      if (isRefused([column.provider])) return;
      if (getProviderKeyStatus(accountId, column.provider) === 'locked') {
        void requestUnlock();
        return;
      }
      const settings = normalizeSettings({ ...column.settings, maxTokens });
      onSettingsChangeRef.current?.(columnId, settings);
      resend(index, current.prompt, settings, column);
    },
    [accountId, isRefused, requestUnlock, resend]
  );

  /**
   * A column id identifies the winner when the same model runs in several columns. A complete
   * answer can win while other columns still stream; tie and none judge every complete answer, so
   * they wait for the whole run. Voting again judges what has come since.
   */
  const vote = useCallback(
    async (winner: CompareWinner, winnerColumnId?: string) => {
      const run = runRef.current;
      if (!run) return;
      const isRunSettled = run.columns.every(({ status }) => isSettledStatus(status));
      const rankable = getRankableColumns(run);
      if (winner === 'tie' || winner === 'none') {
        if (!isRunSettled || rankable.length < (winner === 'tie' ? 2 : 1)) return;
      } else if (!rankable.some(({ id }) => id === winnerColumnId)) return;

      // The vote judges what is there now. Without this, an answer that a retry brings later would
      // lose to a vote that never saw it.
      const judgeAs =
        (judged: ReadonlyMap<string, ICompareVoteResult | undefined>) =>
        (column: CompareColumnState): CompareColumnState =>
          column.votedAs === judged.get(column.id)
            ? column
            : { ...column, votedAs: judged.get(column.id) };
      const before = new Map(run.columns.map(({ id, votedAs }) => [id, votedAs]));
      const judge = judgeAs(
        new Map(
          run.columns.map(({ id, raisedFrom }) => [id, raisedFrom && toVoteResult(raisedFrom)])
        )
      );
      const isLive = runIdRef.current === run.id;
      if (isLive) columnsRef.current = columnsRef.current.map(judge);
      const voted = { ...run, columns: run.columns.map(judge), winner, winnerColumnId };
      // Keep the ref current, so a change before the next render builds on this vote.
      runRef.current = voted;
      setRun((current) =>
        current?.id === run.id
          ? { ...current, columns: current.columns.map(judge), winner, winnerColumnId }
          : current
      );
      try {
        await writeVote(toVoteRecord(voted, winner, winnerColumnId));
      } catch (error) {
        console.error('Failed to save compare vote', error);
        const problem = describeSaveProblem("Couldn't save your vote locally.", error);
        if (!onNoticeRef.current?.(problem)) toast.error(problem);
        if (mountedRef.current) {
          const saved = savedVotesRef.current.get(run.id);
          const latest = runRef.current;
          const restore =
            latest?.winner === winner && latest.winnerColumnId === winnerColumnId
              ? judgeAs(before)
              : (column: CompareColumnState) => column;
          if (runIdRef.current === run.id) columnsRef.current = columnsRef.current.map(restore);
          setRun((current) =>
            current?.id === run.id &&
            current.winner === winner &&
            current.winnerColumnId === winnerColumnId
              ? {
                  ...current,
                  columns: current.columns.map(restore),
                  winner: saved?.winner ?? null,
                  winnerColumnId: saved?.winnerColumnId,
                }
              : current
          );
        }
      }
    },
    [writeVote]
  );

  /** Sets or clears (score undefined, or the same score again) one rubric score. */
  const rate = useCallback(
    (columnId: string, criterion: CompareRubricCriterion, score?: number) => {
      const run = runRef.current;
      if (!run || !getRankableColumns(run).some(({ id }) => id === columnId)) return;

      const columns = run.columns.map((column) => {
        if (column.id !== columnId) return column;
        const rubric: CompareRubric = { ...column.rubric };
        if (score === undefined || rubric[criterion] === score) delete rubric[criterion];
        else rubric[criterion] = score;
        return { ...column, rubric };
      });
      // Keep the ref current, so a second tap before the next render builds on this one.
      runRef.current = { ...run, columns };
      // And the live columns, or the next retry's updates would drop the score.
      const rubric = columns.find(({ id }) => id === columnId)?.rubric;
      columnsRef.current = columnsRef.current.map((column) =>
        column.id === columnId ? { ...column, rubric } : column
      );
      setRun((current) => (current?.id === run.id ? { ...current, columns } : current));
    },
    []
  );

  /**
   * Hides or reveals model names on the current run until it is voted on. Columns keep their
   * order; only a run started blind was shuffled. A vote records whether names were hidden.
   */
  const setBlind = useCallback((blind: boolean) => {
    setRun((current) =>
      current && !current.winner && Boolean(current.blind) !== blind
        ? { ...current, blind }
        : current
    );
  }, []);

  /** Shows a saved run read-only (votes can still change). Any live run is aborted first. */
  const open = useCallback(
    (stored: ICompareRun) => {
      detachRun();
      const run: CompareRunState = {
        ...stored,
        startedAt: 0,
        isFromHistory: true,
        columns: stored.columns.map((column) => ({ ...column, isThinking: false })),
      };
      persistedRunsRef.current.set(stored.id, getHistorySignature(run));
      if (stored.winner) {
        savedVotesRef.current.set(
          stored.id,
          toVoteRecord(run, stored.winner, stored.winnerColumnId)
        );
      }
      setRun(run);
    },
    [detachRun]
  );

  const close = useCallback(() => {
    detachRun();
    setRun(null);
    // At once, so that what is cleared right after can lose its pictures.
    setShownRun(null);
  }, [detachRun, setShownRun]);

  /**
   * Applies a video card's own update (a resumed, expired or failed check) to a settled
   * column. The run and its vote are then saved like after any other change to a settled run.
   */
  const updateColumnVideo = useCallback(
    (columnId: string, video: IVideoMessage['video_url'], totalMs?: number) => {
      const patch = (column: CompareColumnState): CompareColumnState =>
        column.id === columnId
          ? {
              ...column,
              video,
              // A stopped or failed job that finished on a later check is now a real answer. Its
              // time until the stop would make it the fastest.
              ...(video.status === 'ready' && column.status !== 'done'
                ? { status: 'done', error: undefined, totalMs }
                : {}),
              ...(typeof video.cost === 'number' ? { costUsd: video.cost } : {}),
            }
          : column;
      // The live run is also tracked in the ref, so a later stream flush keeps the change.
      if (runIdRef.current && runIdRef.current === runRef.current?.id) {
        columnsRef.current = columnsRef.current.map(patch);
      }
      setRun((current) =>
        current ? { ...current, columns: current.columns.map(patch) } : current
      );
    },
    []
  );

  const isRunning = Boolean(run?.columns.some(({ status }) => !isSettledStatus(status)));
  /** True once any answer is complete; tie and none additionally wait for `isRunning`. */
  const rankable = run ? getRankableColumns(run) : [];
  const canVote = rankable.length > 0;
  const canFollowUp = !isRunning && rankable.length >= MIN_COMPARE_MODELS;

  /** What Run opens for a column's code: the files its model was told of, and those it made. */
  const getColumnFiles = useCallback((columnId: string) => {
    const { earlierData, previous, latest } = imagesRef.current;
    const column = columnsRef.current.find(({ id }) => id === columnId);
    return collectPythonFiles([
      { imageAttachments: earlierData },
      { imageAttachments: previous },
      { imageAttachments: latest },
      { fileAttachments: madeFilesRef.current.get(columnId) },
      { fileAttachments: column?.fileAttachments?.filter(({ dataUrl }) => dataUrl) },
    ]);
  }, []);

  return {
    run,
    isRunning,
    canVote,
    canFollowUp,
    start,
    followUp,
    unlockKeysFor,
    isRefused,
    stop: abortAll,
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
  };
};

export default useCompareRun;
