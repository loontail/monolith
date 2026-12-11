<script lang="ts">
  // What was asked and how it was answered: questions with their answers, a plan (which opens its own
  // version of the plan document), a server's form, or what nobody answered.
  import { CardList, Pressable, Spinner } from '@monolith/design-system';
  import {
    Check,
    ChevronRight,
    CircleQuestionMark,
    ClipboardList,
    Plug,
  } from '@monolith/design-system/icons';
  import type { CardRecord } from '$lib/chat/records';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout, sessions } from '$lib/stores';
  import VisibleCut from '../../cards/VisibleCut.svelte';
  import VisibleText from '../../cards/VisibleText.svelte';
  import { chatPaths } from '../paths';

  /** `requestId`: the card it records. */
  let { record, requestId = null }: { record: CardRecord; requestId?: string | null } = $props();
  const t = i18n.t;
  const chatId = chatPaths()?.chatId ?? null;

  function openPlan(): void {
    if (chatId === null) return;
    const session = sessions.get(chatId);
    if (session && requestId !== null) session.parts.view.showPlan(requestId, session.timeline.plans.length);
    layout.openDoc(chatId, 'plan', t('record.plan'));
  }
</script>

{#snippet answers(rows: readonly { question: string; answer: string | null }[])}
  <CardList>
    {#each rows as row, i (i)}
      <div class="grid gap-0.5 px-card-in py-card-y select-text" data-record-answer>
        <span class="text-label wrap-anywhere text-muted"><VisibleText text={row.question} /></span>
        {#if row.answer === null}
          <span class="text-muted">{t('record.skipped')}</span>
        {:else}
          <span class="wrap-anywhere whitespace-pre-wrap"><VisibleText text={row.answer} /></span>
        {/if}
      </div>
    {/each}
  </CardList>
{/snippet}

{#snippet line(Icon: typeof Check, text: string, title = '')}
  <p class="flex min-h-control-sm items-center gap-icon text-muted">
    <Icon size={16} class="shrink-0" />
    <span class="shrink-0">{text}</span>
    {#if title}<VisibleCut text={title} class="text-faint" />{/if}
  </p>
{/snippet}

<div data-record={record.kind}>
  {#if record.kind === 'question'}
    {@render answers(record.rows)}
  {:else if record.kind === 'plan'}
    {#if record.approved}
      <Pressable
        class="flex min-h-control-sm w-full items-center gap-icon rounded-sm text-left text-muted over:text-fg"
        onclick={openPlan}
      >
        <ClipboardList size={16} class="shrink-0" />
        <span>{t('record.planApproved')}</span>
        <ChevronRight size={14} class="shrink-0" />
      </Pressable>
    {:else}
      {@render line(ClipboardList, t('record.planKept'))}
      {#if record.note}
        <div class="pt-2">
          {@render answers([{ question: t('record.planNote'), answer: record.note }])}
        </div>
      {/if}
    {/if}
  {:else if record.kind === 'elicitation' && record.outcome === 'waiting'}
    <p class="flex min-h-control-sm items-center gap-icon text-muted" data-record-waiting>
      <span class="grid w-4 shrink-0 place-items-center"><Spinner /></span>
      <span>{t('record.elicitation.waiting', { server: record.server })}</span>
    </p>
  {:else if record.kind === 'elicitation'}
    {@render line(
      Plug,
      t(
        record.outcome === 'answered'
          ? 'record.elicitation.answered'
          : record.outcome === 'declined'
            ? 'record.elicitation.declined'
            : 'record.elicitation.confirmed',
        { server: record.server },
      ),
    )}
  {:else if record.kind === 'lapsed'}
    {@render line(
      CircleQuestionMark,
      t(record.how === 'expired' ? 'record.expired' : 'record.withdrawn'),
      record.title,
    )}
  {:else}
    {@render line(Check, t('record.answered'), record.title)}
  {/if}
</div>
