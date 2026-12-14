<script lang="ts">
  // The Context panel's home, Overview, read like a phone's storage: how much of the window is used
  // ("41.7k of 200k used") with Compact now beside it, one bar of three plain parts with where it
  // compacts, then everything in it by size (`sizeRows`), the largest first, each row in the colour
  // of its part of the bar. A file's row opens it in an editor tab, a server's and the skills' rows
  // show them in Loaded. Near the limit the figure and the bar turn amber, and Compact now… under
  // them takes the place of the one beside the figure: one Compact at a time. Then "Needs you": what
  // failed or needs a sign-in, a line each with its action (Sign in, Restart, Show); none, no block.
  // What is not known yet says so in one calm line; every action waits for its click, and Compact
  // only opens its dialog (CompactDialog).
  import {
    Button,
    CutText,
    EmptyState,
    ErrorState,
    LoadingState,
    Pressable,
    Spinner,
    StateMark,
    Tip,
    type MarkState,
  } from '@monolith/design-system';
  import { CONNECTOR_SETTINGS_URL } from '$lib/extensions/model';
  import { baseName, share } from '$lib/context/format';
  import { needsProcess, serverButtons, type ServerItem } from '$lib/context/model';
  import type { ContextReads } from '$lib/context/reads';
  import { sizeRows, spaceOf, type SizeRow } from '$lib/context/space';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions, links, sessions } from '$lib/stores';
  import { serverKey } from '$lib/stores/extensions.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { compactWhy } from './compact';
  import type { LoadedView } from './loaded.svelte';
  import { openContextFile } from './open';
  import SpaceBar from './SpaceBar.svelte';
  import Swatch from './Swatch.svelte';

  interface Props {
    session: LiveSession;
    loaded: LoadedView;
    reads: ContextReads;
    /**
     * Shows a thing of Loaded (`server:<name>`, `hook:<id>`, `plugin:<id>`, `problem:<file>`) or a
     * group of it (`group:skills`).
     */
    onreveal: (item: string) => void;
  }

  let { session, loaded, reads, onreveal }: Props = $props();
  const t = i18n.t;

  // ---- How full, and of what ----

  let space = $derived(spaceOf(session.timeline.usage, session.timeline.contextReport));
  let rows = $derived(
    loaded.report && space?.parts
      ? sizeRows(
          { report: loaded.report, conversation: space.parts.conversation, servers: loaded.servers },
          t,
        )
      : [],
  );
  let reading = $derived(
    sessions.usage.viewing.has(session.id) || (session.running && session.state === 'starting'),
  );
  let error = $derived(space?.parts ? null : (sessions.usage.viewErrors.get(session.id) ?? null));
  let compacting = $derived(session.parts.context.compacting);
  let why = $derived(compactWhy(session, t));
  const retry = () => void sessions.usage.viewReads(session.id, true);

  /**
   * Near the limit, what is left before it compacts on its own or before the window is full: the
   * amber line with Compact now… beside it. Null: Compact now stands beside the figure.
   */
  let lowLine = $derived.by(() => {
    if (!space || !space.low || compacting || space.left === null) return null;
    const auto = space.compactAt !== null;
    if (space.left <= 0) return auto ? t('ctx.space.compactsNext') : t('ctx.space.full');
    const left = share(space.left);
    return auto ? t('ctx.space.left', { left }) : t('ctx.space.leftFull', { left });
  });

  function press(row: SizeRow): void {
    const action = row.action;
    if (action?.kind === 'file') void openContextFile(session, action.path);
    else if (action?.kind === 'reveal') onreveal(action.item);
  }

  // ---- Needs you ----

  interface Problem {
    item: string;
    mark: MarkState;
    name: string;
    text: string;
    /** What its button does; a server's actions need the chat's process. */
    action: 'signIn' | 'restart' | 'show';
    server: ServerItem | null;
  }

  let running = $derived(session.running);
  let problems = $derived.by((): Problem[] => {
    const out: Problem[] = [];
    for (const s of loaded.servers) {
      if (s.state !== 'needsAuth') continue;
      // What needs the chat's process is not offered while none runs, as in the server's detail.
      const left = serverButtons(s).left;
      const offered = left === 'signIn' && (!needsProcess(left) || running || s.connector);
      out.push({
        item: s.key,
        mark: 'needsYou',
        name: s.name,
        text: t('ctx.needs.signIn'),
        action: offered ? 'signIn' : 'show',
        server: s,
      });
    }
    for (const s of loaded.servers)
      if (s.state === 'failed') {
        const code = s.view?.failure?.exitCode ?? null;
        out.push({
          item: s.key,
          mark: 'failed',
          name: s.name,
          text: code === null ? t('ctx.needs.stopped') : t('ctx.needs.stoppedCode', { code }),
          action: running ? 'restart' : 'show',
          server: s,
        });
      }
    for (const h of loaded.hooks)
      if (h.state === 'failed')
        out.push({
          item: h.key,
          mark: 'failed',
          name: h.name,
          text: t('ctx.needs.hook'),
          action: 'show',
          server: null,
        });
    for (const p of loaded.plugins)
      if (p.state === 'failed')
        out.push({
          item: p.key,
          mark: 'failed',
          name: p.name,
          text: t('ctx.needs.plugin'),
          action: 'show',
          server: null,
        });
    for (const problem of loaded.problems)
      out.push({
        item: `problem:${problem.file}`,
        mark: 'failed',
        name: baseName(problem.file),
        text: t('ctx.needs.file'),
        action: 'show',
        server: null,
      });
    return out;
  });

  async function signIn(item: ServerItem): Promise<void> {
    if (item.connector) {
      links.request(CONNECTOR_SETTINGS_URL);
      return;
    }
    // The sign-in goes on in the server's detail, which opens with it.
    onreveal(item.key);
    await sessions.extensions.signIn(session, item.server);
  }

  async function restart(item: ServerItem): Promise<void> {
    reads.after(await sessions.extensions.reconnect(session, item.server));
  }
</script>

<!-- Its note gives way first; each cut part is whole in its tooltip, unless the row's own (a file's
     path) is. -->
{#snippet content(row: SizeRow, low: boolean)}
  <span class="grid w-4 shrink-0 place-items-center"><Swatch group={row.group} {low} /></span>
  <CutText text={row.name} tip={!row.title} class="text-row" />
  {#if row.note}<CutText text={row.note} tip={!row.title} class="flex-1 text-label text-faint" />{:else}<span
      class="flex-1"
    ></span>{/if}
  <span class="shrink-0 text-row text-muted tabular-nums">{row.value}</span>
{/snippet}

<div class="flex min-w-0 flex-col" data-group="space">
  {#if space}
    {@const id = session.id}
    <div class="flex min-w-0 items-center gap-2.5">
      <p class="flex min-w-0 flex-1 items-baseline gap-source" data-space-used>
        <span class={['text-page tabular-nums', space.low && 'text-attention']}>{share(space.used)}</span>
        <CutText
          text={space.window === null
            ? t('ctx.space.usedPlain')
            : t('ctx.space.of', { window: share(space.window) })}
          class="text-muted"
        />
      </p>
      {#if lowLine === null}
        <!-- Its words end on the panel's line, its padding out. -->
        <Button
          variant="ghost"
          size="sm"
          class="-mr-2.5"
          {why}
          onclick={() => chatActions.askCompact(id)}
          data-compact-now
        >
          {t('ctx.usage.compact')}
        </Button>
      {/if}
    </div>
    <SpaceBar {space} class="mt-3" />
    {#if compacting}
      <p class="mt-2 flex min-h-7 items-center gap-2 text-row text-muted" role="status" data-compacting>
        <Spinner />{t('ctx.usage.compacting')}
      </p>
    {:else if lowLine !== null}
      <div class="mt-2 mb-1.5 flex min-w-0 items-center gap-2.5 text-row" data-space-low>
        <span class="min-w-0 flex-1 text-attention">{lowLine}</span>
        <Button
          variant="primary"
          size="sm"
          {why}
          onclick={() => chatActions.askCompact(id)}
          data-space-compact
        >
          {t('ctx.space.compactNow')}
        </Button>
      </div>
    {/if}
    {#if rows.length > 0}
      {@const low = space.low}
      <!-- Rows of a panel: 8 px from its edges and 8 of their own, their swatches in an icon's
           column and their words past it, as the needs' marks and words below. -->
      <div class="mt-2 -mx-2 flex flex-col" data-group="sizes">
        {#each rows as row (row.key)}
          {#if row.action}
            {@const action = row.action}
            <Tip text={row.title ?? ''}>
              {#snippet children({ props })}
                <Pressable
                  {...props}
                  inset
                  class="flex min-h-row min-w-0 items-center gap-icon rounded-sm px-2 text-left over:bg-hover"
                  onclick={() => press(row)}
                  data-size={row.key}
                  data-reveals={action.kind === 'reveal' ? `size:${row.key}` : undefined}
                >
                  {@render content(row, low)}
                </Pressable>
              {/snippet}
            </Tip>
          {:else}
            <div class="flex min-h-row min-w-0 items-center gap-icon px-2" data-size={row.key}>
              {@render content(row, low)}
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
    {:else if reading}
      <LoadingState scale="row" />
    {/if}
  {:else if error}
    <ErrorState
      scale="row"
      text={t('ctx.space.noAnswer')}
      actions={[{ label: t('ctx.tryAgain'), onclick: retry }]}
    />
  {:else if reading}
    <LoadingState scale="row" />
  {:else}
    <EmptyState scale="row" text={t('ctx.notReported')} />
  {/if}

  {#if problems.length > 0}
    <h3 class="mt-section flex items-baseline text-row font-semibold" data-group="attention">
      {t('ctx.needs.title')}<span class="ml-2 font-normal text-muted tabular-nums">{problems.length}</span>
    </h3>
    <div class="mt-1.5 -mx-2 flex flex-col">
      {#each problems as p (p.item)}
        <div class="flex min-h-row-card min-w-0 items-center gap-icon px-2" data-attention={p.item}>
          <StateMark state={p.mark} />
          <!-- What it says gives way before its name. -->
          <span class="flex min-w-0 flex-1 gap-1.5 text-row">
            <CutText text={p.name} tip class="font-medium" />
            <CutText text={p.text} tip class="flex-1 text-muted" />
          </span>
          {#if p.action === 'signIn' && p.server}
            {@const server = p.server}
            <Button
              size="sm"
              class="shrink-0"
              why={server.locked ? t('ctx.org') : undefined}
              onclick={() => void signIn(server)}
              data-attention-sign-in
              data-reveals={server.connector ? undefined : `needs:${server.key}`}
            >
              {t('ctx.signIn')}
            </Button>
          {:else if p.action === 'restart' && p.server}
            {@const server = p.server}
            <Button
              size="sm"
              class="shrink-0"
              why={server.locked ? t('ctx.org') : undefined}
              busy={session.parts.extensions.busy.has(serverKey(server.server))}
              onclick={() => void restart(server)}
              data-attention-restart
            >
              {t('ctx.restart')}
            </Button>
          {:else}
            {@const item = p.item}
            <Button
              size="sm"
              class="shrink-0"
              onclick={() => onreveal(item)}
              data-attention-show
              data-reveals="needs:{item}"
            >
              {t('ctx.show')}
            </Button>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>
