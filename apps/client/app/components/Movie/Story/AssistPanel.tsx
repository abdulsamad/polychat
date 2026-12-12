import { ChevronDownIcon, LoaderCircleIcon, SparklesIcon, TriangleAlertIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

import type {
  MovieAssistAnswer,
  MovieAssistQuestion,
  MovieAssistRequest,
  MovieCostEstimate,
} from 'utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { isAnswered, type MovieAssist, type MovieAssistEstimate } from '@/hooks/useMovieAssist';
import { useOpenOpenRouterKey, useOpenRouterKey } from '@/hooks/useOpenRouterKey';
import { cn } from '@/utils';
import { formatEstimate, formatUsd, ResponsiveSheet } from '../shared';
import { modelShortName } from './TakeCard';

/** The model, the cost against the budget, the images and the exact text a call sends. */
export const AssistRequestDetails = ({
  request,
  estimate,
  model,
  spent,
  budget,
}: {
  request: MovieAssistRequest;
  estimate: MovieAssistEstimate;
  model: string;
  spent: number;
  budget?: number;
}) => {
  const sent = `System:\n${request.system}\n\n${request.prompt}`;
  return (
    <div className="flex flex-col gap-3">
      <section className="rounded-xl bg-muted/60 p-3" aria-label="Cost">
        <p className="text-xl font-semibold tracking-tight tabular-nums">
          {formatEstimate(estimate)}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
          Story spend after this: up to {formatUsd(spent + estimate.usd)}
          {budget !== undefined && ` of ${formatUsd(budget)}`}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Counts the longest answer allowed; most answers cost less.
        </p>
      </section>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Model</dt>
        <dd className="truncate font-medium">{modelShortName(model)}</dd>
        {request.images.length > 0 && (
          <>
            <dt className="text-muted-foreground">Images</dt>
            <dd>{request.images.map(({ label, name }) => `${label}: ${name}`).join(', ')}</dd>
          </>
        )}
      </dl>
      <Collapsible>
        <CollapsibleTrigger className="group flex items-center gap-1 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <ChevronDownIcon
            className="size-4 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
          What is sent ({sent.length.toLocaleString()} characters)
        </CollapsibleTrigger>
        <CollapsibleContent>
          <pre className="mt-2 max-h-72 overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
            {sent}
          </pre>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
};

const chipClass =
  'flex min-h-11 cursor-pointer items-center rounded-full border border-border bg-background px-3.5 py-2 text-sm transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] has-checked:border-primary has-checked:bg-primary/10 has-checked:font-medium has-focus-visible:ring-2 has-focus-visible:ring-ring sm:min-h-9 [@media(hover:hover)_and_(pointer:fine)]:hover:border-foreground/25';

/** One clarifying question: its options, "Decide for me" and, where it fits, your own words. */
const QuestionField = ({
  question,
  answer,
  onChange,
}: {
  question: MovieAssistQuestion;
  answer: MovieAssistAnswer | undefined;
  onChange: (answer: MovieAssistAnswer | undefined) => void;
}) => {
  const name = useId();
  const values = answer && answer !== 'decide' ? answer.values : [];
  const other = answer && answer !== 'decide' ? (answer.other ?? '') : '';
  const pick = (value: string) => {
    if (!question.multiple) return onChange({ values: [value] });
    const next = values.includes(value)
      ? values.filter((entry) => entry !== value)
      : [...values, value];
    onChange(next.length || other ? { values: next, other } : undefined);
  };
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">{question.question}</legend>
      <div className="flex flex-wrap gap-2">
        {question.options.map((option) => (
          <label key={option.value} className={chipClass}>
            <input
              type={question.multiple ? 'checkbox' : 'radio'}
              name={name}
              className="sr-only"
              checked={values.includes(option.value)}
              onChange={() => pick(option.value)}
            />
            {option.label}
          </label>
        ))}
        <label className={cn(chipClass, 'border-dashed')}>
          <input
            type={question.multiple ? 'checkbox' : 'radio'}
            name={name}
            className="sr-only"
            checked={answer === 'decide'}
            onChange={() => onChange(answer === 'decide' ? undefined : 'decide')}
          />
          Decide for me
        </label>
      </div>
      {question.allowOther && (
        <Input
          value={other}
          placeholder={question.options.length ? 'Or write your own' : 'Write your answer'}
          aria-label={`${question.question} Your own answer`}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
          onChange={(event) => {
            const text = event.target.value;
            onChange(
              text || (question.multiple && values.length)
                ? { values: question.multiple ? values : [], other: text }
                : undefined
            );
          }}
        />
      )}
    </fieldset>
  );
};

/**
 * An AI assist inside a sheet. Idle, it shows the model and the most it could cost. Then it walks
 * through questions, the cost check and the call, and ends with a suggestion to accept or not.
 */
export const AssistPanel = <T,>({
  assist,
  title,
  description,
  actionLabel,
  runningLabel,
  model,
  blockedReason,
  withNotes = false,
  budget,
  children,
}: {
  assist: MovieAssist<T>;
  title: string;
  description?: string;
  actionLabel: string;
  runningLabel: string;
  model: string | null | undefined;
  blockedReason?: string;
  /** Offers a notes field, which also takes /auto, /ask and /manual. */
  withNotes?: boolean;
  budget?: number;
  /** Shows a result; `close` puts the panel back to its button. */
  children: (result: T, close: () => void) => ReactNode;
}) => {
  const [notes, setNotes] = useState('');
  const notesId = useId();
  const { state } = assist;
  const { apiKey } = useOpenRouterKey();
  const openKeySettings = useOpenOpenRouterKey();
  const preview: MovieCostEstimate | undefined =
    state.step === 'idle' && !blockedReason && model ? assist.previewEstimate() : undefined;

  return (
    <section
      aria-label={title}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 shadow-sm">
      <header className="flex items-start gap-2.5">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <SparklesIcon className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold tracking-tight">
            {title}
            <Badge variant="outline" className="px-1.5 py-0 text-[10px] font-medium">
              AI
            </Badge>
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {model ? modelShortName(model) : 'No model chosen'}
            {preview?.usd !== undefined && ` - ${formatEstimate(preview)}`}
          </p>
        </div>
      </header>

      <div aria-live="polite" className="flex flex-col gap-3">
        {state.step === 'idle' && (
          <>
            {description && <p className="text-sm text-muted-foreground">{description}</p>}
            {blockedReason ? (
              <div className="flex items-start gap-2">
                <p className="flex-1 text-sm text-muted-foreground">{blockedReason}</p>
                {!apiKey && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="-my-0.5 shrink-0 pointer-coarse:h-10"
                    onClick={openKeySettings}>
                    Add key
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {withNotes && (
                  <>
                    <label htmlFor={notesId} className="sr-only">
                      Notes for the AI
                    </label>
                    <Input
                      id={notesId}
                      value={notes}
                      onChange={(event) => setNotes(event.target.value)}
                      onKeyDown={(event) => {
                        // The panel sits inside editor forms; Enter starts the assist, not Save.
                        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                        event.preventDefault();
                        assist.start({ notes });
                      }}
                      placeholder="Notes for the AI (optional)"
                      aria-describedby={`${notesId}-hint`}
                    />
                    <p id={`${notesId}-hint`} className="text-xs text-muted-foreground">
                      Start with /auto, /ask or /manual to change the AI level for this request.
                    </p>
                  </>
                )}
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 self-start sm:h-9"
                  onClick={() => assist.start({ notes })}>
                  <SparklesIcon />
                  {actionLabel}
                </Button>
              </div>
            )}
          </>
        )}

        {state.step === 'questions' && (
          <>
            <p className="text-sm text-muted-foreground">
              A few questions first, so nothing is spent on guesses.
            </p>
            {state.note && <p className="text-xs text-muted-foreground">{state.note}</p>}
            {state.questions.map((question) => (
              <QuestionField
                key={question.gap}
                question={question}
                answer={state.answers[question.gap]}
                onChange={(answer) => assist.setAnswer(question.gap, answer)}
              />
            ))}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={assist.cancel}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-11 sm:h-9"
                onClick={assist.decideForMe}>
                Decide for me
              </Button>
              <Button
                type="button"
                className="h-11 sm:h-9"
                disabled={!state.questions.every(({ gap }) => isAnswered(state.answers[gap]))}
                onClick={assist.submitAnswers}>
                Continue
              </Button>
            </div>
          </>
        )}

        {state.step === 'confirm' && model && (
          <>
            <AssistRequestDetails
              request={state.request}
              estimate={state.estimate}
              model={model}
              spent={assist.spent}
              budget={budget}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={assist.cancel}>
                Cancel
              </Button>
              <Button type="button" className="h-11 sm:h-9" onClick={assist.confirm}>
                {state.request.step === 'clarify' ? 'Ask' : 'Run'} for{' '}
                {formatEstimate(state.estimate)}
              </Button>
            </div>
          </>
        )}

        {state.step === 'running' && (
          <div className="flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircleIcon
                className="size-4 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              {state.request.step === 'clarify' ? 'Writing questions...' : runningLabel}
            </p>
            <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={assist.cancel}>
              Stop
            </Button>
          </div>
        )}

        {state.step === 'error' && (
          <>
            <p className="flex gap-2 text-sm">
              <TriangleAlertIcon
                className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
              {state.message}
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={assist.cancel}>
                Close
              </Button>
            </div>
          </>
        )}

        {state.step === 'result' && children(state.result, assist.cancel)}
      </div>
    </section>
  );
};

/** The cost check for an assist started outside a sheet, such as a take's consistency check. */
export const AssistConfirmSheet = ({
  pending,
  title,
  description,
  spent,
  budget,
  onOpenChange,
  onConfirm,
}: {
  pending: { request: MovieAssistRequest; estimate: MovieAssistEstimate; model: string } | null;
  title: string;
  description: string;
  spent: number;
  budget?: number;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) => (
  <ResponsiveSheet
    open={Boolean(pending)}
    onOpenChange={onOpenChange}
    title={title}
    description={description}
    footer={
      pending && (
        <>
          <Button
            type="button"
            variant="ghost"
            className="h-11 sm:h-9"
            onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" className="h-11 sm:h-9" onClick={onConfirm}>
            Run for {formatEstimate(pending.estimate)}
          </Button>
        </>
      )
    }>
    {pending && (
      <AssistRequestDetails
        request={pending.request}
        estimate={pending.estimate}
        model={pending.model}
        spent={spent}
        budget={budget}
      />
    )}
  </ResponsiveSheet>
);
