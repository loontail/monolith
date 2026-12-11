<script lang="ts">
  // A question card: one question at a time, its header over it,
  // the choices the CLI offered as rows and "Something else" in the user's own words, which go with
  // Answer like any choice and never need a refusal. Next and Back walk the questions, Skip leaves one
  // without an answer; Answer sends the answered ones (none answered: the card is declined). Arrows
  // and Space move in the list, 1-9 choose (they never answer). What was chosen stays with the card.
  import { untrack } from 'svelte';
  import {
    Button,
    CardList,
    Checkbox,
    DecisionFrame,
    Input,
    Radio,
    RadioGroup,
    StepDots,
  } from '@monolith/design-system';
  import { answerFor, optionGroups } from '$lib/cards/model';
  import {
    answerValues,
    chosen,
    digitChoice,
    emptyDraft,
    isAnswered,
    pickChoice,
    questionsOf,
    toggleOwn,
    typeOwn,
    type Question,
    type QuestionDraft,
  } from '$lib/cards/question';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import { keymap, sessions } from '$lib/stores';
  import type { CardProps } from './frame';
  import KeyedButton from './KeyedButton.svelte';
  import VisibleText from './VisibleText.svelte';

  let { entry, gate, context, before, after }: CardProps = $props();
  const t = i18n.t;
  /** The radio of the own words; a choice's radio is its place. */
  const OWN = 'own';

  let request = $derived(entry.request);
  let questions = $derived(questionsOf(request));
  const draft = untrack(() => sessions.cards.draft(entry.request, () => ({})));
  let step = $derived(Math.min(Math.max(draft.step, 0), Math.max(questions.length - 1, 0)));
  let q = $derived<Question | undefined>(questions[step]);
  let d = $derived<QuestionDraft>((q && draft.own[q.key]) ?? emptyDraft());
  let last = $derived(step >= questions.length - 1);
  let views = $derived(optionGroups(request));
  let submit = $derived(views.main.find((v) => v.option.kind === 'allowOnce') ?? null);
  let decline = $derived(views.main.find((v) => v.option.kind === 'deny') ?? null);
  let sending = $derived(entry.status === 'sending');
  let pressed = $state<'answer' | 'skip' | null>(null);
  $effect(() => {
    if (!sending) pressed = null;
  });
  let caps = $derived(keymap.caps('card.allow'));
  let answered = $derived(q ? isAnswered(q, d) : false);
  let done = $derived(questions.map((x) => isAnswered(x, draft.own[x.key])));
  const id = $props.id();

  function set(next: QuestionDraft): void {
    if (q) draft.own[q.key] = next;
  }

  /** Answer: the answered questions go; none answered declines. */
  async function send(how: 'answer' | 'skip'): Promise<void> {
    if (entry.status !== 'open') return;
    const values = answerValues(questions, draft.own);
    const view = values ? submit : decline;
    if (!view) return;
    pressed = how;
    const ok = await sessions.answer(request.id, answerFor(view, values, ''));
    if (!ok) pressed = null;
  }

  /** Next or Answer; Skip leaves this question without an answer first. */
  function next(how: 'answer' | 'skip'): void {
    if (sending) return;
    if (how === 'skip') set(emptyDraft());
    if (last) void send(how);
    else draft.step = step + 1;
  }

  /** The radio a choice stands at. */
  function place(question: Question, draftOf: QuestionDraft): string | null {
    if (draftOf.ownOn) return OWN;
    const value = chosen(question, { ...draftOf, ownOn: false })[0];
    const at = question.choices.findIndex((c) => c.value === value);
    return at < 0 ? null : String(at);
  }

  export function allow(): boolean {
    if (!answered || sending) return false;
    next('answer');
    return true;
  }

  export function refuse(): boolean {
    return false;
  }

  /** 1-9 choose while the list has the focus; never in the own words' field. */
  function onkeydown(event: KeyboardEvent): void {
    if (!q || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.target instanceof HTMLInputElement) return;
    const value = digitChoice(q, event.key);
    if (value === null) return;
    event.preventDefault();
    set(pickChoice(q, d, value));
  }

  /** Up and Down between the rows of a list of checks. */
  function moveChecks(event: KeyboardEvent): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (event.target instanceof HTMLInputElement) return;
    const rows = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[data-check]')];
    const at = rows.findIndex((r) => r.contains(document.activeElement));
    const to = rows[at + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!to) return;
    event.preventDefault();
    to.querySelector<HTMLElement>('button')?.focus();
  }
</script>

{#snippet label(text: string, detail: string | null)}
  <span class="grid">
    <span><VisibleText {text} /></span>
    {#if detail}<span class="text-label text-muted"><VisibleText text={detail} /></span>{/if}
  </span>
{/snippet}

<!-- Its words on the choices' words: its field's clear border's pixel out. -->
{#snippet own(question: Question)}
  <Input
    bare="line"
    size="sm"
    value={d.own}
    placeholder={t('card.question.own')}
    aria-label={t('card.question.own')}
    maxlength={question.ownMax ?? undefined}
    disabled={sending}
    class="-ml-px min-w-0 flex-1"
    oninput={(e: Event) => set(typeOwn(question, d, (e.currentTarget as HTMLInputElement).value))}
    data-question-own
  />
{/snippet}

<DecisionFrame
  title={visibleText(q?.text ?? '')}
  label={q?.header ? visibleText(q.header) : undefined}
  {context}
  {before}
  {after}
  role="group"
  tabindex={-1}
  class="min-h-0"
  aria-describedby={id}
  data-decision="question"
  data-measure="decision"
>
  {#if q}
    {#key q.key}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div {id} {onkeydown} data-question={q.key}>
        {#if !q.multi}
          <RadioGroup
            label={visibleText(q.text)}
            value={place(q, d)}
            disabled={sending}
            onchange={(value: string) => {
              if (!q) return;
              const choice = q.choices[Number(value)];
              if (value === OWN) set(toggleOwn(q, { ...d, ownOn: false }));
              else if (choice) set(pickChoice(q, d, choice.value));
            }}
          >
            <CardList>
              {#each q.choices as choice, i (choice.value)}
                <div class="flex min-h-row-card items-center px-card-in py-2" data-choice={choice.value}>
                  <Radio value={String(i)}>{@render label(choice.label, choice.description)}</Radio>
                </div>
              {/each}
              {#if q.own}
                <div class="flex min-h-row-card items-center px-card-in py-1" data-choice="own">
                  <Radio value={OWN} class="w-auto shrink-0">
                    <span class="sr-only">{t('card.question.own')}</span>
                  </Radio>
                  {@render own(q)}
                </div>
              {/if}
            </CardList>
          </RadioGroup>
        {:else}
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <div role="group" aria-label={visibleText(q.text)} onkeydown={moveChecks}>
            <CardList>
              {#each q.choices as choice (choice.value)}
                <div
                  class="flex min-h-row-card items-center px-card-in py-2"
                  data-check
                  data-choice={choice.value}
                >
                  <Checkbox
                    checked={d.picked.includes(choice.value)}
                    disabled={sending}
                    onchange={() => q && set(pickChoice(q, d, choice.value))}
                  >
                    {@render label(choice.label, choice.description)}
                  </Checkbox>
                </div>
              {/each}
              {#if q.own}
                <div
                  class="flex min-h-row-card items-center gap-2.5 px-card-in py-1"
                  data-check
                  data-choice="own"
                >
                  <Checkbox
                    checked={d.ownOn}
                    label={t('card.question.own')}
                    disabled={sending}
                    onchange={() => q && set(toggleOwn(q, d))}
                  />
                  {@render own(q)}
                </div>
              {/if}
            </CardList>
          </div>
        {/if}
      </div>
    {/key}
  {/if}

  {#snippet actions()}
    <KeyedButton
      label={t(last ? 'card.question.answer' : 'card.question.next')}
      variant="primary"
      keys={caps}
      disabled={gate.shut || (sending && pressed !== 'answer')}
      why={answered ? undefined : t('card.question.choose')}
      busy={pressed === 'answer'}
      onclick={(e: MouseEvent) => {
        if (gate.takes(e) && answered) next('answer');
      }}
      data-card-allow
    />
    {#if step > 0}
      <Button variant="ghost" disabled={sending} onclick={() => (draft.step = step - 1)} data-question-back>
        {t('card.question.back')}
      </Button>
    {/if}
    {#if questions.length > 1}
      <StepDots
        {done}
        current={step}
        label={t('card.question.of', { n: step + 1, count: questions.length })}
        class="ml-1"
      />
    {/if}
    <span class="flex-1"></span>
    <!-- Its plate in the card's corner, as far from its side as from its foot, as Next's in the other. -->
    <Button
      variant="ghost"
      disabled={gate.shut || (sending && pressed !== 'skip')}
      busy={pressed === 'skip'}
      onclick={(e: MouseEvent) => {
        if (gate.takes(e)) next('skip');
      }}
      data-question-skip
    >
      {t('card.question.skip')}
    </Button>
    {#if entry.error}
      <p class="basis-full text-label text-error select-text" role="alert" data-card-error>
        {t('card.error', { message: entry.error.message })}
      </p>
    {/if}
  {/snippet}
</DecisionFrame>
