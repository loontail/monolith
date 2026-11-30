<script lang="ts">
  // Context, Everything by size: what takes room in the context as one flat list, the largest first,
  // each row what it is and where it comes from (`sizeRows`). The conversation has Compact… at its
  // end; the skills' row opens their page, a file's opens it in an editor tab, a server's its entry
  // in Loaded. Under the list: what is free before it compacts and what the CLI keeps for compacting.
  import { Button, EmptyState, ErrorState, fullText, LoadingState, Pressable, Tip } from '$lib/components/ui';
  import { ChevronRight } from '$lib/components/ui/icons';
  import { share } from '$lib/context/format';
  import type { ContextPage } from '$lib/context/pages';
  import { sizeRows, spaceOf, type SizeRow } from '$lib/context/space';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { compactWhy } from './compact';
  import type { LoadedView } from './loaded.svelte';
  import { openContextFile } from './open';
  import PageHead from './PageHead.svelte';
  import SpaceBar from './SpaceBar.svelte';
  import Swatch from './Swatch.svelte';

  interface Props {
    session: LiveSession;
    loaded: LoadedView;
    onopen: (page: ContextPage) => void;
    onreveal: (item: string) => void;
    onback: () => void;
  }

  let { session, loaded, onopen, onreveal, onback }: Props = $props();
  const t = i18n.t;

  let space = $derived(spaceOf(session.timeline.usage, session.timeline.contextReport));
  let report = $derived(loaded.report);
  let rows = $derived(
    report && space?.parts
      ? sizeRows({ report, conversation: space.parts.conversation, servers: loaded.servers }, t)
      : [],
  );
  let error = $derived(report ? null : (sessions.usage.viewErrors.get(session.id) ?? null));
  let why = $derived(compactWhy(session, t));
  let sub = $derived.by(() => {
    if (!space) return null;
    const used = share(space.used);
    if (space.window === null) return used;
    const words = { used, window: share(space.window), left: share(space.left ?? 0) };
    return space.compactAt === null ? t('ctx.size.subFull', words) : t('ctx.size.sub', words);
  });
  const retry = () => void sessions.usage.viewReads(session.id, true);

  function press(row: SizeRow): void {
    const action = row.action;
    if (action?.kind === 'page') onopen(action.page);
    else if (action?.kind === 'file') void openContextFile(session, action.path);
    else if (action?.kind === 'reveal') onreveal(action.item);
  }
</script>

<PageHead back={t('ctx.page.home')} {onback} title={t('ctx.page.usage')} share={sub} />

{#if space}
  <SpaceBar {space} thin class="-mt-1" />
{/if}

{#snippet content(row: SizeRow)}
  <Swatch group={row.group} low={space?.low ?? false} />
  <span class="flex min-w-0 flex-1 flex-col">
    <span class="truncate text-row" use:fullText>{row.name}</span>
    <span class="truncate text-caption text-faint" use:fullText>{row.note}</span>
  </span>
  <span class="shrink-0 text-row text-muted tabular-nums">{row.value}</span>
{/snippet}

{#if rows.length > 0}
  <div class="-mx-1.5 -mt-0.5 flex flex-col" data-group="sizes">
    {#each rows as row (row.key)}
      {#if row.action}
        <Tip text={row.title ?? ''}>
          {#snippet children({ props })}
            <Pressable
              {...props}
              inset
              class="flex min-h-11 min-w-0 items-center gap-2.5 rounded-md px-1.5 text-left over:bg-hover"
              onclick={() => press(row)}
              data-size={row.key}
              data-opens={row.action?.kind === 'page' ? row.action.page : undefined}
            >
              {@render content(row)}
              {#if row.action?.kind === 'page'}<ChevronRight
                  size={14}
                  class="-ml-1 shrink-0 text-faint"
                />{/if}
            </Pressable>
          {/snippet}
        </Tip>
      {:else}
        <div class="flex min-h-11 min-w-0 items-center gap-2.5 px-1.5" data-size={row.key}>
          {@render content(row)}
          {#if row.compact}
            {@const id = session.id}
            <Button
              size="sm"
              class="ml-0.5 shrink-0"
              {why}
              onclick={() => chatActions.askCompact(id)}
              data-size-compact
            >
              {t('ctx.size.compact')}
            </Button>
          {/if}
        </div>
      {/if}
    {/each}
  </div>
{:else if error}
  <ErrorState
    scale="row"
    text={t('ctx.space.noAnswer')}
    actions={[{ label: t('ctx.tryAgain'), onclick: retry }]}
  />
{:else if loaded.reportReading}
  <LoadingState scale="row" text={t('ctx.reading')} />
{:else}
  <EmptyState scale="row" text={t('ctx.notReported')} />
{/if}

{#if space && space.window !== null && space.left !== null}
  <div class="-mt-2 flex flex-col gap-0.5 border-t border-line pt-2.5" data-group="rest">
    <div class="flex h-[26px] min-w-0 items-center gap-2.5 text-row text-muted" data-rest="free">
      <Swatch group="free" />
      <span class="min-w-0 flex-1 truncate">
        {space.compactAt === null ? t('ctx.size.freePlain') : t('ctx.size.free')}
      </span>
      <span class="shrink-0 tabular-nums">{share(space.left)}</span>
    </div>
    {#if space.kept !== null}
      <div class="flex h-[26px] min-w-0 items-center gap-2.5 text-row text-muted" data-rest="kept">
        <Swatch group="kept" />
        <span class="min-w-0 flex-1 truncate">{t('ctx.size.kept')}</span>
        <span class="shrink-0 tabular-nums">{share(space.kept)}</span>
      </div>
    {/if}
  </div>
{/if}
