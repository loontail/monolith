<script lang="ts">
  // Context, Loaded: what the chat's CLI has loaded, group by group, each a section, a line between
  // two, with the state of each thing and one detail open at a time; then "Manage tools". A chat that
  // does not run keeps what it last knew, and says nothing of its process: it starts with the next
  // message. While it starts, a line says so.
  import {
    Button,
    CardList,
    CutText,
    DetailRow,
    EmptyState,
    ErrorState,
    ItemRow,
    LoadingState,
    Overdue,
    Pressable,
    Spinner,
    StateMark,
    Tip,
  } from '@monolith/design-system';
  import { Bot } from '@monolith/design-system/icons';
  import { baseName } from '$lib/context/format';
  import { groupMark, problemText, type Row } from '$lib/context/model';
  import type { ContextReads } from '$lib/context/reads';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { layout, sessions, ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import HookDetail from './HookDetail.svelte';
  import { loadedView, type LoadedView } from './loaded.svelte';
  import { openContextFile } from './open';
  import PluginDetail from './PluginDetail.svelte';
  import { focusShown, showDetail } from './refocus';
  import ServerDetail from './ServerDetail.svelte';
  import SkillDetail from './SkillDetail.svelte';

  interface Props {
    session: LiveSession;
    chat: SessionListItem;
    reads: ContextReads;
    /** What the chat loaded, as the panel's other pages see it; its own where none is given. */
    loaded?: LoadedView;
  }

  let { session, chat, reads, loaded = loadedView(() => session) }: Props = $props();
  const t = i18n.t;
  const program = t('ctx.program');
  /** Skills shown before "Show all". */
  const SKILLS_SHOWN = 8;

  let ext = $derived(session.parts.extensions);
  let part = $derived(session.parts.context);
  /**
   * The files are read again (on the panel's focus, a new process): the hooks' spinner comes only past
   * a moment, so a read that answers at once does not blink in their head.
   */
  const rereading = new Overdue(() => part.filesBusy && part.files !== null);
  let running = $derived(session.running);
  let starting = $derived(loaded.starting);
  let report = $derived(loaded.report);
  let reportError = $derived(report ? null : (sessions.usage.viewErrors.get(session.id) ?? null));
  let filesError = $derived(part.files === null ? part.filesError : null);
  // A group is read while the process starts or the panel's read for it is on its way; a group
  // whose sources told nothing says "Not reported yet", one whose sources told no rows its empty
  // words.
  let initCame = $derived(loaded.initCame);
  let mcpKnown = $derived(loaded.mcpKnown);
  let mcpReading = $derived(loaded.mcpReading);
  let reportKnown = $derived(loaded.reportKnown);
  let reportReading = $derived(loaded.reportReading);

  let servers = $derived(loaded.servers);
  let calls = $derived(loaded.calls);
  let skills = $derived(loaded.skills);
  let shownSkills = $derived(part.showAll ? skills : skills.slice(0, SKILLS_SHOWN));
  let files = $derived(loaded.files);
  let hooks = $derived(loaded.hooks);
  let problems = $derived(loaded.problems);
  let agents = $derived(loaded.agents);
  let plugins = $derived(loaded.plugins);

  let opened = $derived(new Set(layout.context.open));
  function fold(group: string, open: boolean): void {
    const rest = layout.context.open.filter((g) => g !== group);
    layout.setContext({ open: open ? [...rest, group] : rest });
  }

  function toggle(key: string): void {
    const opening = part.openItem !== key;
    part.openItem = opening ? key : null;
    // A row near the panel's bottom would open its detail out of sight.
    if (opening) void showDetail(key);
  }

  function showAllSkills(): void {
    part.showAll = true;
    void focusShown('[data-group="skills"] [data-item]', SKILLS_SHOWN);
  }

  const openFile = (path: string) => void openContextFile(session, path);
  let openError = $derived.by(() => {
    const failed = part.openError;
    if (!failed) return null;
    const name = baseName(failed.path);
    return {
      path: failed.path,
      text: failed.error.code === 'notFound' ? t('ctx.file.gone', { name }) : t('ctx.file.denied', { name }),
    };
  });
  let openErrorInFiles = $derived(!!openError && (files ?? []).some((f) => f.path === openError?.path));

  /**
   * The words of a folding card's rows stand where its label does, past the chevron's slot: 34 px
   * into the panel's rows, which reach 8 px from its edges (the label is 42 px in): the fold's 8 and
   * the slot's 16, then an icon's gap. A row with an icon has it in the chevron's column, its words
   * there by themselves.
   */
  const WORDS = 'pl-[calc(--spacing(6)+var(--space-icon))]';
  /** A card's state row, as its rows' words. */
  const STATE = 'in-data-card:pl-[calc(--spacing(6)+var(--space-icon))]';
  /** A row's unfolded part, its lines in where the row's words are. */
  const DETAIL = 'pr-[var(--row-x,var(--space-card-in))] pl-[calc(--spacing(6)+var(--space-icon))]';

  function manage(): void {
    // Settings, Tools on the chat's account.
    ui.openSettings('tools', { account: chat.session.profileId });
  }
</script>

<!-- Only a problem is marked: a failure by its red dot at the end, a sign-in by its amber word. A
     state that differs has its word; the usual one shows nothing and is said, unseen. -->
{#snippet row(item: Row, onclick?: () => void)}
  <ItemRow
    size="compact"
    class={WORDS}
    title={item.name}
    source={item.source ?? undefined}
    status={item.status ?? undefined}
    selected={part.openItem === item.key}
    aria-expanded={onclick ? part.openItem === item.key : undefined}
    {onclick}
    data-item={item.key}
    data-state={item.mark === 'none' ? undefined : item.mark}
  >
    {#snippet trailing()}
      {#if item.mark === 'failed'}<StateMark state="failed" />{/if}
      {#if item.unseen}<span class="sr-only">{item.unseen}</span>{/if}
    {/snippet}
  </ItemRow>
{/snippet}

<!-- A card's one state row: its read failed (also under rows it still shows), it is read, its
     sources told no rows (`known`: the empty words), or they told nothing yet. -->
{#snippet stateRow(
  rows: number,
  empty: string,
  error: { text: string; retry: () => void } | null,
  known: boolean,
  reading: boolean,
)}
  {#if error}
    <ErrorState
      scale="row"
      text={error.text}
      actions={[{ label: t('ctx.tryAgain'), onclick: error.retry }]}
      class={STATE}
    />
  {:else if rows === 0 && reading}
    <LoadingState scale="row" class={STATE} />
  {:else if rows === 0}
    <EmptyState scale="row" text={known ? empty : t('ctx.notReported')} class={STATE} />
  {/if}
{/snippet}

{#if starting}
  <div class="mx-2.5 flex min-h-control-sm items-center gap-2 text-label" data-process>
    <Spinner />
    <span class="text-muted">{t('ctx.starting')}</span>
  </div>
{/if}

<CardList
  label={t('ctx.group.mcp')}
  fold
  open={opened.has('mcp')}
  onfold={(open) => fold('mcp', open)}
  mark={groupMark(servers, opened.has('mcp'))}
  data-group="mcp"
>
  {#each servers as item (item.key)}
    {@render row(item, () => toggle(item.key))}
    {#if part.openItem === item.key}
      <DetailRow class={DETAIL} data-detail={item.key}>
        <ServerDetail {session} {item} {calls} {running} {reads} />
      </DetailRow>
    {/if}
  {/each}
  {@render stateRow(
    servers.length,
    t('ctx.empty.mcp'),
    ext.viewError
      ? {
          text: t('ctx.usage.noAnswer', { program }),
          retry: () => void sessions.extensions.viewRead(session.id, true).then((a) => reads.after(a)),
        }
      : null,
    mcpKnown,
    mcpReading,
  )}
</CardList>

<CardList
  label={t('ctx.group.skills')}
  fold
  open={opened.has('skills')}
  onfold={(open) => fold('skills', open)}
  data-group="skills"
>
  {#each shownSkills as item (item.key)}
    {@render row(item, () => toggle(item.key))}
    {#if part.openItem === item.key}
      <DetailRow class={DETAIL} data-detail={item.key}>
        <SkillDetail {session} {item} onopen={openFile} />
      </DetailRow>
    {/if}
  {/each}
  {#if skills.length > SKILLS_SHOWN && !part.showAll}
    <Pressable
      class="focus-inset flex min-h-row-card w-full items-center rounded-sm pr-[var(--row-x,var(--space-card-in))] pl-[calc(--spacing(6)+var(--space-icon))] text-left text-muted over:bg-hover"
      onclick={showAllSkills}
      data-show-all
    >
      {t('ctx.showAll')}
    </Pressable>
  {/if}
  {@render stateRow(
    skills.length,
    t('ctx.empty.skills'),
    filesError
      ? { text: t('ctx.filesFailed'), retry: () => void sessions.context.readFiles(session.id) }
      : null,
    reportKnown,
    reportReading,
  )}
</CardList>
{#if openError && !openErrorInFiles}<p class="mx-2.5 -mt-0.5 text-label text-error" role="alert">
    {openError.text}
  </p>{/if}

<CardList
  label={t('ctx.group.instructions')}
  fold
  open={opened.has('instructions')}
  onfold={(open) => fold('instructions', open)}
  data-group="instructions"
>
  {#each files ?? [] as item (item.key)}
    <Tip text={item.title}>
      {#snippet children({ props })}
        <ItemRow
          {...props}
          size="compact"
          file={{ name: item.name }}
          title={item.name}
          source={item.source ?? undefined}
          onclick={() => openFile(item.path)}
          data-item={item.key}
        />
      {/snippet}
    </Tip>
  {/each}
  {@render stateRow(
    files?.length ?? 0,
    t('ctx.empty.instructions'),
    reportError
      ? {
          text: t('ctx.usage.noAnswer', { program }),
          retry: () => void sessions.usage.viewReads(session.id, true),
        }
      : null,
    files !== null,
    reportReading,
  )}
</CardList>
{#if openError && openErrorInFiles}<p class="mx-2.5 -mt-0.5 text-label text-error" role="alert">
    {openError.text}
  </p>{/if}

<CardList
  label={t('ctx.group.hooks')}
  fold
  open={opened.has('hooks')}
  onfold={(open) => fold('hooks', open)}
  mark={groupMark(hooks, opened.has('hooks'))}
  busy={rereading.late}
  data-group="hooks"
>
  {#each hooks as item (item.key)}
    {@render row(item, () => toggle(item.key))}
    {#if part.openItem === item.key}
      <DetailRow class={DETAIL} data-detail={item.key}><HookDetail {session} {item} /></DetailRow>
    {/if}
  {/each}
  {#each problems as problem (problem.file)}
    <div
      class="flex min-h-row-card min-w-0 items-center pr-[var(--row-x,var(--space-card-in))] pl-[calc(--spacing(6)+var(--space-icon))] text-label text-error"
      data-problem
    >
      <CutText text={problemText(problem, t)} tip />
    </div>
  {/each}
  <!-- The files name the hooks: without them the runs are named after their events, and the card
       says why under them. -->
  {@render stateRow(
    hooks.length + problems.length,
    t('ctx.empty.hooks'),
    filesError
      ? { text: t('ctx.filesFailed'), retry: () => void sessions.context.readFiles(session.id) }
      : null,
    true,
    part.files === null,
  )}
</CardList>

<CardList
  label={t('ctx.group.agents')}
  fold
  open={opened.has('agents')}
  onfold={(open) => fold('agents', open)}
  data-group="agents"
>
  {#each agents as item (item.key)}
    <ItemRow
      size="compact"
      icon={Bot}
      iconSize={14}
      title={item.name}
      source={item.source ?? undefined}
      data-item={item.key}
    />
  {/each}
  {@render stateRow(
    agents.length,
    t('ctx.empty.agents'),
    reportError && !ext.loaded && !ext.catalog
      ? {
          text: t('ctx.usage.noAnswer', { program }),
          retry: () => void sessions.usage.viewReads(session.id, true),
        }
      : null,
    reportKnown || ext.catalog !== null,
    reportReading,
  )}
</CardList>

<CardList
  label={t('ctx.group.plugins')}
  fold
  open={opened.has('plugins')}
  onfold={(open) => fold('plugins', open)}
  mark={groupMark(plugins, opened.has('plugins'))}
  data-group="plugins"
>
  {#each plugins as item (item.key)}
    {@render row(item, () => toggle(item.key))}
    {#if part.openItem === item.key}
      <DetailRow class={DETAIL} data-detail={item.key}><PluginDetail {session} {item} {running} /></DetailRow>
    {/if}
  {/each}
  {@render stateRow(
    plugins.length,
    t('ctx.empty.plugins'),
    filesError
      ? { text: t('ctx.filesFailed'), retry: () => void sessions.context.readFiles(session.id) }
      : null,
    initCame,
    starting,
  )}
</CardList>

<!-- Loose under the sections, the last of the page: its plate in the panel's corner, 6 from its edge as
     from its foot (the body's), the island's 14 less those 6 round (`nested-1.5`), its words on the
     panel's 16 px line. -->
<Button
  variant="ghost"
  size="sm"
  corner="nested"
  class="self-start nested-1.5"
  onclick={manage}
  data-manage-tools
>
  {t('ctx.manage')}
</Button>
