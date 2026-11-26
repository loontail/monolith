<script lang="ts">
  // Context, Usage (context-tools.md 2.5): how full the context is, with "Compact now"; where it goes;
  // the tokens by model. Plan limits live at the account.
  import {
    BarRow,
    Button,
    CardList,
    EmptyState,
    ErrorState,
    LoadingState,
    Spinner,
    Tip,
  } from '$lib/components/ui';
  import { contextUse, modelRows, useTitle, whereRows } from '$lib/context/usage';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';

  let { session }: { session: LiveSession } = $props();
  const t = i18n.t;
  const program = t('ctx.program');

  let part = $derived(session.parts.context);
  let report = $derived(session.timeline.contextReport);
  let use = $derived(contextUse(session.timeline.usage, report));
  let where = $derived(whereRows(report?.report ?? null, t));
  let models = $derived(modelRows(session.timeline.tokens.models, t));
  let error = $derived(sessions.usage.viewErrors.get(session.id) ?? null);
  // Reading while the panel's read is on its way or the process starts; else what came stands,
  // or "Not reported yet". An init came: the context holds something, if not told how much.
  let reading = $derived(
    sessions.usage.viewing.has(session.id) ||
      part.waking ||
      (session.running && session.state === 'starting'),
  );
  let initCame = $derived(session.parts.extensions.loaded !== null);
  let hasMessages = $derived(session.timeline.items.some((i) => i.kind === 'user'));
  let compactWhy = $derived(
    part.compacting
      ? t('ctx.usage.compacting')
      : session.working
        ? t('ctx.usage.compactBusy')
        : !hasMessages
          ? t('ctx.usage.compactEmpty')
          : undefined,
  );
  const retry = () => void sessions.usage.viewReads(session.id, true);
</script>

<CardList label={t('ctx.usage.context')} data-group="context">
  {#snippet action()}
    <Button
      variant="ghost"
      size="sm"
      why={compactWhy}
      onclick={() => chatActions.askCompact(session.id)}
      data-compact-now
    >
      {t('ctx.usage.compact')}
    </Button>
  {/snippet}
  {#if use}
    <Tip text={useTitle(use, t)}>
      {#snippet children({ props })}
        <BarRow
          {...props}
          name={t('ctx.usage.used')}
          percent={use.percent}
          value={use.percent === null ? '' : `${use.percent}%`}
          tone={use.low ? 'attention' : 'muted'}
          data-used
        />
      {/snippet}
    </Tip>
  {:else if error}
    <ErrorState
      scale="row"
      text={t('ctx.usage.noAnswer', { program })}
      actions={[{ label: t('ctx.tryAgain'), onclick: retry }]}
    />
  {:else if reading}
    <LoadingState scale="row" text={t('ctx.reading')} />
  {:else if initCame}
    <BarRow name={t('ctx.usage.used')} percent={0} value="0%" tone="muted" data-used />
  {:else}
    <EmptyState scale="row" text={t('ctx.notReported')} />
  {/if}
  {#if part.compacting}
    <div class="flex min-h-9 items-center gap-2 px-[13px] text-row text-muted" role="status" data-compacting>
      <Spinner />{t('ctx.usage.compacting')}
    </div>
  {/if}
</CardList>

<!-- Shares of a whole, not how full something is: no attention tone (2.5). -->
<CardList label={t('ctx.usage.where')} data-group="where">
  {#each where as line (line.key)}
    <BarRow name={line.name} percent={line.percent} value={line.value} tone="muted" data-where={line.key} />
  {/each}
  {#if error}
    <ErrorState
      scale="row"
      text={t('ctx.usage.noAnswer', { program })}
      actions={[{ label: t('ctx.tryAgain'), onclick: retry }]}
    />
  {:else if where.length === 0}
    {#if reading}
      <LoadingState scale="row" text={t('ctx.reading')} />
    {:else}
      <EmptyState scale="row" text={t('ctx.notReported')} />
    {/if}
  {/if}
</CardList>

<CardList label={t('ctx.usage.models')} data-group="models">
  {#each models as line (line.key)}
    <Tip text={line.title ?? ''}>
      {#snippet children({ props })}
        <BarRow
          {...props}
          name={line.name}
          percent={line.percent}
          value={line.value}
          tone="muted"
          data-model={line.key}
        />
      {/snippet}
    </Tip>
  {/each}
  {#if models.length === 0}
    {#if session.working}
      <LoadingState scale="row" text={t('ctx.reading')} />
    {:else}
      <EmptyState scale="row" text={t('ctx.usage.noAnswers')} />
    {/if}
  {/if}
</CardList>
