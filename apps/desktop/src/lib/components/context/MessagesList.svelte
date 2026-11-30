<script lang="ts">
  // The Messages page's lists: what the conversation's tokens are made of (your messages, the
  // answers, the tools' calls and results, the attachments), each tool's calls and results, and the
  // attachments by Claude Code's own names. These are the CLI's estimates beside its total; where
  // they do not add up to it, a line says so. Without a breakdown (a typed /context's copy) it says
  // that Claude Code did not tell.
  import { BarRow, CardList, EmptyState } from '$lib/components/ui';
  import type { MessageBreakdown } from '$lib/chat/events';
  import { share } from '$lib/context/format';
  import { attachmentLines, kindsTotal, messageKinds, toolUseLines } from '$lib/context/pages';
  import { i18n } from '$lib/i18n/index.svelte';

  let { breakdown, total }: { breakdown: MessageBreakdown | null; total: number | null } = $props();
  const t = i18n.t;
  const program = t('ctx.program');
  /** Estimates within this share of the total count as adding up to it. */
  const CLOSE = 0.05;

  let kinds = $derived(breakdown ? messageKinds(breakdown, t) : []);
  let tools = $derived(breakdown ? toolUseLines(breakdown, t) : []);
  let attachments = $derived(breakdown ? attachmentLines(breakdown) : []);
  let apart = $derived.by(() => {
    if (!breakdown || total === null || total <= 0) return false;
    return Math.abs(kindsTotal(breakdown) - total) / total > CLOSE;
  });
</script>

<CardList
  label={t('ctx.messages.kinds')}
  hint={breakdown ? t('ctx.messages.estimated') : undefined}
  data-group="kinds"
>
  {#each kinds as line (line.key)}
    <BarRow name={line.name} percent={line.percent} value={line.value} tone="muted" data-kind={line.key} />
  {/each}
  {#if kinds.length === 0}
    <EmptyState scale="row" text={breakdown ? t('ctx.log.empty') : t('ctx.messages.none', { program })} />
  {/if}
</CardList>
{#if apart && total !== null}
  <p class="-mt-3 px-0.5 text-label text-muted" data-kinds-apart>
    {t('ctx.messages.apart', { program, total: share(total) })}
  </p>
{/if}

{#if tools.length > 0}
  <CardList label={t('ctx.messages.tools')} hint={t('ctx.page.tokens')} data-group="tools">
    {#each tools as line (line.key)}
      <BarRow
        name={line.name}
        percent={line.percent}
        value={line.value}
        title={line.title}
        tone="muted"
        data-tool={line.key}
      />
    {/each}
  </CardList>
{/if}

{#if attachments.length > 0}
  <CardList
    label={t('ctx.messages.attached')}
    hint={t('ctx.messages.attachedHint', { program })}
    data-group="attachments"
  >
    {#each attachments as line (line.key)}
      <BarRow
        name={line.name}
        percent={line.percent}
        value={line.value}
        tone="muted"
        data-attachment={line.key}
      />
    {/each}
  </CardList>
{/if}
