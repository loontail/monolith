<script lang="ts">
  // Context, Loaded (context-tools.md 2.1): what the chat's CLI has loaded, group by group, with the
  // state of each thing and one detail open at a time; then the chat's session facts and "Manage
  // tools". A chat that does not run keeps what it last knew, under a line that offers Start.
  import {
    Button,
    CardList,
    copied,
    DetailRow,
    EmptyState,
    ErrorState,
    ItemRow,
    KeyValueRow,
    LoadingState,
    Pressable,
    Spinner,
    Tip,
  } from '$lib/components/ui';
  import { Bot, FileText } from '$lib/components/ui/icons';
  import { EFFORT_LABEL, modeName } from '$lib/chat/composer';
  import { isEffort, modelLabel } from '$lib/chat/models';
  import { effortGap } from '$lib/chat/usage';
  import { baseName, clock } from '$lib/context/format';
  import {
    agentItems,
    cliSessionId,
    groupMark,
    hookItems,
    instructionItems,
    pluginItems,
    problemText,
    serverItems,
    skillItems,
    toolCalls,
    usedSkills,
    type Row,
  } from '$lib/context/model';
  import type { ContextReads } from '$lib/context/reads';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import type { WsScope } from '$lib/ipc/bindings';
  import { accounts, app, layout, sessions, ui } from '$lib/stores';
  import { chipView } from '$lib/stores/options.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { openFile as openTab } from '$lib/workspace/open';
  import { pickedFile } from '$lib/workspace/roots';
  import HookDetail from './HookDetail.svelte';
  import PluginDetail from './PluginDetail.svelte';
  import { focusShown, showDetail } from './refocus';
  import ServerDetail from './ServerDetail.svelte';
  import SkillDetail from './SkillDetail.svelte';

  let { session, chat, reads }: { session: LiveSession; chat: SessionListItem; reads: ContextReads } =
    $props();
  const t = i18n.t;
  const program = t('ctx.program');
  /** Skills shown before "Show all". */
  const SKILLS_SHOWN = 8;
  const copy = copied();

  let ext = $derived(session.parts.extensions);
  let part = $derived(session.parts.context);
  let running = $derived(session.running);
  let launched = $derived(part.starts > 0 || session.init !== null);
  let starting = $derived(part.waking || (running && session.state === 'starting'));
  let report = $derived(session.timeline.contextReport?.report ?? null);
  let reportError = $derived(report ? null : (sessions.usage.viewErrors.get(session.id) ?? null));
  let filesError = $derived(part.files === null ? part.filesError : null);
  // What each group's sources told so far. Claude Code sends its init with the first message, so
  // a chat started with Start knows its servers from `mcp_status`, its skills, files and agents from
  // the context report and the `initialize` catalog, and its plugins only from an init. A group is
  // read while the process starts or the panel's read for it is on its way; a group whose sources
  // told nothing says "Not reported yet", one whose sources told no rows its empty words.
  let initCame = $derived(ext.loaded !== null);
  let mcpKnown = $derived(initCame || ext.serversAt !== null);
  let mcpReading = $derived(starting || ext.viewing);
  let reportKnown = $derived(initCame || report !== null);
  let reportReading = $derived(starting || sessions.usage.viewing.has(session.id));

  let servers = $derived(
    serverItems(
      {
        initServers: session.init?.mcpServers ?? [],
        part: ext,
        choices: ext.choices,
        launched: ext.launched,
        running,
        files: part.files,
      },
      t,
    ),
  );
  let calls = $derived(toolCalls(session.timeline.items));
  let used = $derived(
    usedSkills(session.timeline.items, [
      ...(ext.loaded?.skills ?? []),
      ...(report?.skills.items.map((s) => s.name) ?? []),
    ]),
  );
  let skills = $derived(
    skillItems({ init: ext.loaded, report, used, choices: ext.choices, files: part.files }, t),
  );
  let shownSkills = $derived(part.showAll ? skills : skills.slice(0, SKILLS_SHOWN));
  let files = $derived(instructionItems(report, t));
  let hooks = $derived(hookItems({ files: part.files, runs: part.hookRuns }, t).items);
  let problems = $derived(part.files?.problems ?? []);
  let agents = $derived(agentItems(ext.loaded, ext.catalog, report, t));
  let plugins = $derived(
    pluginItems(
      { init: ext.loaded, files: part.files, choices: ext.choices, launched: ext.launched, running },
      t,
    ),
  );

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

  async function openFile(path: string): Promise<void> {
    const file = await sessions.context.openFile(session, path);
    if (!file) return;
    const scope: WsScope = { kind: 'chat', id: session.id };
    openTab(
      file.path === '' ? pickedFile(scope, file.root) : { scope, base: file.root.path, path: file.path },
      null,
    );
  }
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

  // ---- Session ----

  let view = $derived(chipView(session));
  let sessionRows = $derived.by(() => {
    const rows: { key: string; name: string; value: string }[] = [];
    const account = accounts.view(chat.session.profileId);
    if (account) {
      const plan = account.plan?.label ?? null;
      const label = account.profile.label;
      rows.push({
        key: 'account',
        name: t('ctx.session.account'),
        value: plan ? t('ctx.session.accountPlan', { label, plan }) : label,
      });
    }
    rows.push({
      key: 'model',
      name: t('ctx.session.model'),
      value: modelLabel(session.models ?? [], view.model, view.runningModel) ?? t('effort.default'),
    });
    const effective = session.parts.options.effective;
    const gap = effortGap(view.effort, view.ultracode, effective);
    const word = (level: string | null): string =>
      level === null
        ? t('effort.default')
        : level === 'ultracode'
          ? t('effort.ultracode')
          : isEffort(level)
            ? t(EFFORT_LABEL[level])
            : level;
    const picked = view.ultracode ? 'ultracode' : view.effort;
    rows.push({
      key: 'effort',
      name: t('ctx.session.effort'),
      value:
        gap?.kind === 'capped'
          ? t('ctx.session.capped', { applied: word(gap.level), picked: word(picked) })
          : word(effective?.effort ?? picked),
    });
    rows.push({ key: 'mode', name: t('ctx.session.permissions'), value: modeName(view.mode, t) });
    const folder = session.init?.cwd ?? app.project(chat.session.projectId)?.path ?? null;
    if (folder) rows.push({ key: 'folder', name: t('ctx.session.folder'), value: folder });
    rows.push({
      key: 'extra',
      name: t('ctx.session.extra'),
      value: part.addDirs.length > 0 ? part.addDirs.map(baseName).join(', ') : t('ctx.none'),
    });
    if (part.cliVersion) rows.push({ key: 'cli', name: program, value: part.cliVersion });
    if (part.firstStart !== null) {
      const time = clock(part.firstStart);
      const n = part.resumes;
      rows.push({
        key: 'started',
        name: t('ctx.session.started'),
        value:
          n === 0
            ? time
            : n === 1
              ? t('ctx.session.resumedOnce', { time })
              : n === 2
                ? t('ctx.session.resumedTwice', { time })
                : t('ctx.session.resumedTimes', { time, count: n }),
      });
    }
    if (part.sources && part.sources.length > 0) {
      const WORD: Record<string, string> = {
        account: t('ctx.source.account'),
        project: t('ctx.source.project'),
        local: t('ctx.source.local'),
        organization: t('ctx.source.organization'),
        chat: t('ctx.source.chat'),
      };
      rows.push({
        key: 'sources',
        name: t('ctx.session.sources'),
        value: part.sources.map((s) => WORD[s] ?? s).join(', '),
      });
    }
    return rows;
  });
  let vendorId = $derived(cliSessionId(chat));

  function manage(): void {
    // Settings, Tools on the chat's account.
    ui.openSettings('tools', { account: chat.session.profileId });
  }
</script>

{#snippet row(item: Row, onclick?: () => void)}
  <ItemRow
    size="compact"
    mark={item.mark}
    title={item.name}
    source={item.source ?? undefined}
    status={item.status ?? undefined}
    selected={part.openItem === item.key}
    aria-expanded={onclick ? part.openItem === item.key : undefined}
    {onclick}
    data-item={item.key}
  />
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
    />
  {:else if rows === 0 && reading}
    <LoadingState scale="row" text={t('ctx.reading')} />
  {:else if rows === 0}
    <EmptyState scale="row" text={known ? empty : t('ctx.notReported')} />
  {/if}
{/snippet}

{#if !running || starting}
  <div class="flex min-h-[26px] items-center gap-2 text-label" data-process>
    {#if starting}
      <Spinner />
      <span class="text-muted">{t('ctx.starting')}</span>
    {:else}
      <span
        class="min-w-0 flex-1 truncate {part.wakeError ? 'text-error' : 'text-muted'}"
        role={part.wakeError ? 'alert' : undefined}
      >
        {part.wakeError
          ? part.wakeError.message || part.wakeError.code
          : launched
            ? t('ctx.notRunning', { program })
            : t('ctx.beforeLaunch')}
      </span>
      <Button variant="ghost" size="sm" onclick={() => void sessions.context.wake(session)} data-wake>
        {t('ctx.start')}
      </Button>
    {/if}
  </div>
{/if}

<CardList
  label={t('ctx.group.mcp')}
  fold
  open={opened.has('mcp')}
  onfold={(open) => fold('mcp', open)}
  mark={groupMark(servers)}
  data-group="mcp"
>
  {#each servers as item (item.key)}
    {@render row(item, () => toggle(item.key))}
    {#if part.openItem === item.key}
      <DetailRow data-detail={item.key}>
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
      <DetailRow data-detail={item.key}>
        <SkillDetail {session} {item} onopen={(p) => void openFile(p)} />
      </DetailRow>
    {/if}
  {/each}
  {#if skills.length > SKILLS_SHOWN && !part.showAll}
    <Pressable
      class="focus-inset flex h-[38px] w-full items-center px-[13px] text-left text-muted over:bg-hover"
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
{#if openError && !openErrorInFiles}<p class="-mt-3 text-label text-error" role="alert">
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
          icon={FileText}
          iconSize={14}
          title={item.name}
          source={item.source ?? undefined}
          onclick={() => void openFile(item.path)}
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
{#if openError && openErrorInFiles}<p class="-mt-3 text-label text-error" role="alert">
    {openError.text}
  </p>{/if}

<CardList
  label={t('ctx.group.hooks')}
  fold
  open={opened.has('hooks')}
  onfold={(open) => fold('hooks', open)}
  mark={groupMark(hooks)}
  busy={part.filesBusy && part.files !== null}
  data-group="hooks"
>
  {#each hooks as item (item.key)}
    {@render row(item, () => toggle(item.key))}
    {#if part.openItem === item.key}
      <DetailRow data-detail={item.key}><HookDetail {session} {item} /></DetailRow>
    {/if}
  {/each}
  {#each problems as problem (problem.file)}
    <div class="flex min-h-[38px] min-w-0 items-center px-[13px] text-label text-error" data-problem>
      <span class="truncate">{problemText(problem, t)}</span>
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
  mark={groupMark(plugins)}
  data-group="plugins"
>
  {#each plugins as item (item.key)}
    {@render row(item, () => toggle(item.key))}
    {#if part.openItem === item.key}
      <DetailRow data-detail={item.key}><PluginDetail {session} {item} {running} /></DetailRow>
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

<CardList
  label={t('ctx.group.session')}
  fold
  open={opened.has('session')}
  onfold={(open) => fold('session', open)}
  data-group="session"
>
  {#each sessionRows as r (r.key)}
    <KeyValueRow name={r.name} value={r.value} data-session-row={r.key} />
  {/each}
  {#if vendorId}
    <KeyValueRow name={t('ctx.session.id')} data-session-row="id">
      <Pressable
        class="mono truncate rounded-sm hover:underline"
        aria-label={t('ctx.session.copy')}
        onclick={() => void copy.write(vendorId ?? '')}
        data-copy-session
      >
        {copy.on ? t('ctx.copied') : vendorId.slice(0, 8)}
      </Pressable>
    </KeyValueRow>
  {/if}
</CardList>

<Button variant="ghost" size="sm" class="self-start" onclick={manage} data-manage-tools>
  {t('ctx.manage')}
</Button>
