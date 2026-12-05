import { useCallback, useEffect, useRef, useState } from 'react';

import {
  applyClarifyResult,
  buildClarifyRequest,
  creativityTemperature,
  estimateAssistCost,
  parseMovieCommand,
  planAssistQuestions,
  resolveAiBehaviour,
  shouldAutoConfirm,
  type MovieAiBehaviour,
  type MovieAiCall,
  type MovieAiFeature,
  type MovieAssistAnswer,
  type MovieAssistAnswers,
  type MovieAssistContext,
  type MovieAssistGapId,
  type MovieAssistQuestion,
  type MovieAssistRequest,
  type MovieStory,
  type MovieTextPrice,
  type MovieUniverse,
} from 'utils';
import { formatUsd } from '@/components/Movie/shared';
import { runMovieAssist } from '@/utils/movie-assist';

export interface MovieAssistSpec<T> {
  feature: MovieAiFeature;
  ctx: MovieAssistContext;
  model: string | null | undefined;
  /** What a request with these notes leaves open, in the order to ask. */
  questions: (notes: string) => MovieAssistQuestion[];
  build: (input: {
    notes: string;
    questions: readonly MovieAssistQuestion[];
    answers: MovieAssistAnswers;
    temperature: number;
  }) => MovieAssistRequest;
  /** Checks the model's JSON. Null means nothing usable came back. */
  parse: (output: unknown) => T | null;
}

export type MovieAssistEstimate = { usd: number; isUpperBound: boolean; basis: string[] };

export type MovieAssistState<T> =
  | { step: 'idle' }
  | {
      step: 'questions';
      questions: MovieAssistQuestion[];
      answers: MovieAssistAnswers;
      note?: string;
    }
  | { step: 'confirm'; request: MovieAssistRequest; estimate: MovieAssistEstimate }
  | { step: 'running'; request: MovieAssistRequest }
  | { step: 'result'; result: T; call: MovieAiCall }
  | { step: 'error'; message: string };

interface Session {
  notes: string;
  behaviour: MovieAiBehaviour;
  gaps: MovieAssistQuestion[];
  ask: MovieAssistQuestion[];
  answers: MovieAssistAnswers;
  /** Started without a click: it stops instead of asking anything. */
  automatic: boolean;
}

/** Whether a question has an answer the user picked, typed or handed to the AI. */
export const isAnswered = (answer: MovieAssistAnswer | undefined) =>
  answer === 'decide' || Boolean(answer && (answer.values.length || answer.other?.trim()));

/**
 * One AI assist from click to suggestion: questions when the input is vague, the cost check,
 * the call and the checked result. Spend rules come from the universe, the story and a one-off
 * "Decide for me" or slash command. Every call that may have cost money is recorded.
 */
const useMovieAssist = <T>({
  spec,
  universe,
  story,
  apiKey,
  getPrice,
  spent,
  recordCall,
}: {
  spec: MovieAssistSpec<T>;
  universe: MovieUniverse;
  story: MovieStory;
  apiKey: string;
  getPrice: (model: string) => MovieTextPrice | undefined;
  /** What the story has spent so far, assists included. */
  spent: number;
  recordCall: (call: MovieAiCall) => Promise<unknown>;
}) => {
  const latest = useRef({ spec, universe, story, apiKey, getPrice, spent, recordCall });
  latest.current = { spec, universe, story, apiKey, getPrice, spent, recordCall };
  const [state, setState] = useState<MovieAssistState<T>>({ step: 'idle' });
  const session = useRef<Session | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const priceOf = () => {
    const { spec: current, getPrice: price } = latest.current;
    return current.model ? price(current.model) : undefined;
  };

  const record = (call: MovieAiCall) => {
    // A call that was rejected or never sent costs nothing, so it is not kept.
    if (call.status === 'failed') return;
    latest.current.recordCall(call).catch((error) => {
      console.error('Could not record the AI call', error);
    });
  };

  const run = async (request: MovieAssistRequest, estimate: MovieAssistEstimate) => {
    const current = session.current;
    const { spec: active, apiKey: key } = latest.current;
    if (!current || !active.model) return;
    const abort = new AbortController();
    controller.current = abort;
    setState({ step: 'running', request });
    const outcome = await runMovieAssist({
      request,
      model: active.model,
      apiKey: key,
      price: priceOf(),
      estimatedCost: estimate.usd,
      signal: abort.signal,
    });
    if (controller.current === abort) controller.current = null;
    const stillCurrent = session.current === current && !abort.signal.aborted;

    if (request.step === 'clarify') {
      record(outcome.call);
      if (!stillCurrent) return;
      const worded =
        outcome.output === undefined
          ? current.ask
          : applyClarifyResult(current.ask, outcome.output, latest.current.spec.ctx.world);
      current.ask = worded;
      // The prompt reads answers from every gap, so the worded options must be there too.
      current.gaps = current.gaps.map(
        (question) => worded.find(({ gap }) => gap === question.gap) ?? question
      );
      setState({
        step: 'questions',
        questions: worded,
        answers: {},
        // A worded question that came back without options can still be answered in words.
        ...(worded.some(({ phrased, options }) => phrased && !options.length)
          ? { note: 'Some options could not be suggested, so answer those in your own words.' }
          : {}),
      });
      return;
    }

    const result = outcome.output === undefined ? null : latest.current.spec.parse(outcome.output);
    const call: MovieAiCall =
      outcome.output !== undefined && !result
        ? { ...outcome.call, status: 'invalid' }
        : outcome.call;
    record(call);
    if (!stillCurrent) return;
    if (!result) {
      setState({
        step: 'error',
        message:
          outcome.error ??
          'The answer had nothing usable in it. Try again, or choose another writing model for this universe.',
      });
      return;
    }
    setState({ step: 'result', result, call });
  };

  /** Runs now when the spend rules allow it, otherwise asks. Price and budget are always checked. */
  const gate = (request: MovieAssistRequest) => {
    const current = session.current;
    if (!current) return false;
    const estimate = estimateAssistCost(request, priceOf());
    const { story: active, spent: spentSoFar } = latest.current;
    if (estimate.usd === undefined) {
      if (!current.automatic)
        setState({
          step: 'error',
          message: `${estimate.reason} Choose a model with a published price, so its cost can be shown first.`,
        });
      else setState({ step: 'idle' });
      return false;
    }
    if (active.budget !== undefined && spentSoFar + estimate.usd > active.budget) {
      if (!current.automatic)
        setState({
          step: 'error',
          message: `This could take the story to ${formatUsd(spentSoFar + estimate.usd)}, over its ${formatUsd(active.budget)} budget. Raise the budget to continue.`,
        });
      else setState({ step: 'idle' });
      return false;
    }
    const priced = { ...estimate, usd: estimate.usd };
    if (shouldAutoConfirm(current.behaviour, 'assist', estimate.usd)) {
      void run(request, priced);
      return true;
    }
    if (current.automatic) {
      setState({ step: 'idle' });
      return false;
    }
    setState({ step: 'confirm', request, estimate: priced });
    return false;
  };

  const temperatureFor = (behaviour: MovieAiBehaviour) =>
    creativityTemperature(behaviour.creativity[latest.current.spec.feature]);

  const generate = () => {
    const current = session.current;
    if (!current) return false;
    const request = latest.current.spec.build({
      notes: current.notes,
      questions: current.gaps,
      answers: current.answers,
      temperature: temperatureFor(current.behaviour),
    });
    return gate(request);
  };

  const begin = ({
    notes = '',
    decideForMe = false,
    automatic = false,
  }: { notes?: string; decideForMe?: boolean; automatic?: boolean } = {}) => {
    controller.current?.abort();
    const { spec: active, universe: world, story: current } = latest.current;
    const { override, text } = parseMovieCommand(notes);
    const behaviour = resolveAiBehaviour(world, current, decideForMe ? 'auto' : (override ?? null));
    const gaps = active.questions(text);
    const { ask } = planAssistQuestions(gaps, behaviour.clarify);
    session.current = { notes: text, behaviour, gaps, ask, answers: {}, automatic };
    if (automatic && ask.length) {
      session.current = null;
      return false;
    }
    if (ask.some(({ phrased }) => phrased))
      return gate(buildClarifyRequest(active.feature, active.ctx, ask, temperatureFor(behaviour)));
    if (ask.length) {
      setState({ step: 'questions', questions: ask, answers: {} });
      return false;
    }
    return generate();
  };
  const beginRef = useRef(begin);
  beginRef.current = begin;
  /**
   * Starts the assist. Notes may begin with /auto, /ask or /manual. Started automatically, it
   * runs only when nothing needs asking and the cost is within the auto-confirm limit. Stable, so
   * effects can call it.
   */
  const start = useCallback(
    (options?: { notes?: string; decideForMe?: boolean; automatic?: boolean }) =>
      beginRef.current(options),
    []
  );

  const setAnswer = (gap: MovieAssistGapId, answer: MovieAssistAnswer | undefined) =>
    setState((current) =>
      current.step === 'questions'
        ? { ...current, answers: { ...current.answers, [gap]: answer } }
        : current
    );

  const submitAnswers = () => {
    if (state.step !== 'questions' || !session.current) return;
    session.current.answers = state.answers;
    generate();
  };

  /** Hands every open question to the AI and runs this one request at Autopilot. */
  const decideForMe = () => {
    const current = session.current;
    if (state.step !== 'questions' || !current) return;
    const { universe: world, story: active } = latest.current;
    current.behaviour = resolveAiBehaviour(world, active, 'auto');
    current.answers = Object.fromEntries(
      current.gaps.map(({ gap }) => [
        gap,
        isAnswered(state.answers[gap]) ? state.answers[gap] : 'decide',
      ])
    );
    generate();
  };

  const confirm = () => {
    if (state.step !== 'confirm') return;
    void run(state.request, state.estimate);
  };

  /** Stops a running call, or closes the panel. A stopped call may still be billed. */
  const cancel = () => {
    controller.current?.abort();
    controller.current = null;
    session.current = null;
    setState({ step: 'idle' });
  };

  /** The estimate of the main call as things stand, for the button before anything starts. */
  const previewEstimate = () => {
    const { spec: active, universe: world, story: current } = latest.current;
    const behaviour = resolveAiBehaviour(world, current);
    return estimateAssistCost(
      active.build({
        notes: '',
        questions: [],
        answers: {},
        temperature: temperatureFor(behaviour),
      }),
      priceOf()
    );
  };

  return {
    state,
    start,
    setAnswer,
    submitAnswers,
    decideForMe,
    confirm,
    cancel,
    previewEstimate,
    /** The spend total this panel compares against the budget. */
    spent,
  };
};

export type MovieAssist<T> = ReturnType<typeof useMovieAssist<T>>;

export default useMovieAssist;
