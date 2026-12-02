<script lang="ts">
  // New chat: a chat before its first message. Its header says where it starts and under which
  // account ("New chat in" the project, named: the side bar's switcher changes it, and the branch or
  // worktree, picked here; the account at the right, where a chat has its own) and has the panels'
  // buttons; the page one group in its optical centre over the field of signs (home/GlyphField): the
  // heading, what is missing before a chat can start and a notice when the last Send did not start
  // one, then the composer as one card as wide as a chat's: the task, and at its foot Attach, the
  // model with its effort, permission and Ultracode, the `@` and `/` keys and Send. The project's
  // Files stands beside it from the start (Changes on its button), so a file opens before anything
  // is written, in a tab of the project's set; nothing starts a chat but Send, which starts it and
  // sends its first message, text, files or both, as the result of that one click (hard constraint
  // 4); the chat's composer then comes down from the card's place (home/arrival.ts). The draft lives
  // in its store and is there again when the tab comes back.
  //
  // The account: the draft's pick in this project, else what the
  // project was used with, else the latest chats'. A pick ends with its project, so another project
  // shows its own account. A signed-out account stays chosen and Sign in stands in Send's place (never
  // a fall-over to another account, hard constraint 5).
  //
  // Bypass (hard constraint 7): the mode menu offers it where the account's policy for the project
  // allows it; its pick asks Monolith's own question at the plate, whose "Turn on" makes this draft's
  // chat start with its opt-in (and its flag, so it switches to and from Bypass at once), in Bypass.
  // Other modes picked after keep the opt-in. It is the draft's alone: never remembered, never a
  // default (the home store).
  import { untrack } from 'svelte';
  import { signedIn as hasSignIn } from '$lib/accounts/signin';
  import { bypassBlock, bypassRow } from '$lib/bypass/model';
  import { composerProject, lastActivity } from '$lib/chats';
  import { projectMentions, worktreeMentions } from '$lib/chat/mentionSource';
  import { findModel, modelLabel, modelName, modelOffered } from '$lib/chat/models';
  import { startMode, startModeOff } from '$lib/chat/startMode';
  import { git } from '$lib/git';
  import { Button, CodeText, ConfirmDialog, IconButton, Notice, ProjectMark, Tip } from '$lib/components/ui';
  import { ArrowUp, CircleAlert, Folder, Info } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId } from '$lib/ipc/client';
  import { oneRepository } from '$lib/projects/folder';
  import { BYPASS_MODE, type ChatMode } from '$lib/runtime/types';
  import {
    accounts,
    app,
    notices,
    policy,
    projectMeta,
    projectSettings,
    sessions,
    settings,
    ui,
    worktrees,
  } from '$lib/stores';
  import { chatCommands, type ChatCommands } from '$lib/stores/sessions.svelte';
  import AccountChip from './accounts/AccountChip.svelte';
  import BypassConfirm from './bypass/BypassConfirm.svelte';
  import { programPage } from './accounts/program';
  import RefusalNotice from './chat/dock/RefusalNotice.svelte';
  import { keyOf, Newest } from './chat/dock/newest.svelte';
  import { Cut, keepFirst } from './composer/cut.svelte';
  import ModelMenu from './composer/ModelMenu.svelte';
  import PermissionMenu from './composer/PermissionMenu.svelte';
  import PromptBox from './composer/PromptBox.svelte';
  import StartMenu from './composer/StartMenu.svelte';
  import { handOver } from './home/arrival';
  import GlyphField from './home/GlyphField.svelte';
  import { holeAround, type Hole } from './home/glyphs';
  import FirstSteps from './shell/FirstSteps.svelte';
  import HeaderBar from './shell/HeaderBar.svelte';

  const t = i18n.t;
  const home = sessions.home;

  // ---- The project, the worktree, the account ----

  let project = $derived(composerProject(app.projects, app.sessions, ui.composerProjectId));
  let projectId = $derived(project?.id ?? null);
  // Picks end with the project they were made in.
  $effect(() => home.inProject(projectId));
  $effect(() => void worktrees.ensure());
  let projectWorktrees = $derived(worktrees.of(projectId));
  let worktree = $derived(worktrees.get(home.worktreeFor(projectId)) ?? null);
  /** Git found no repository in the project's folder: no worktree can be made. */
  let noRepository = $derived(projectId ? git.project(projectId).folder?.state === 'none' : false);

  // The branch of the project's folder, for the header, where the folder is one repository, as the
  // side bar's switcher says it: a folder of several is no one branch, and the chat starts in the
  // folder. Its repository is watched while New chat shows (reads only). What the reads change is no
  // reason to read again.
  let usable = $derived(project !== null && !project.missing);
  $effect(() => {
    const id = projectId;
    if (!id || !usable) return;
    return untrack(() => {
      void git.ensure(id);
      return git.attach(id);
    });
  });
  let repos = $derived(projectId ? git.project(projectId).repos : []);
  let single = $derived(oneRepository(repos));
  /** How many repositories a folder that is no one repository holds. */
  let several = $derived(single ? 0 : repos.filter((r) => r.kind !== 'worktree').length);
  let folderRepo = $derived(single ? (repos.find((r) => r.kind === 'root') ?? null) : null);
  let folderState = $derived(folderRepo?.problem === null ? git.repo(folderRepo.id) : undefined);
  $effect(() => folderState?.look('panel'));
  let head = $derived(folderState?.head?.label ?? folderRepo?.brief?.head.label ?? null);
  /** Where in the project it starts can be picked: a branch to name, repositories, or worktrees. */
  let places = $derived(
    usable && (head !== null || several > 0 || projectWorktrees.length > 0 || worktree !== null),
  );
  /** The project's name is longer than its room: it is in the tooltip. */
  const nameCut = new Cut();

  let account = $derived(accounts.resolve(home.pickFor(projectId), projectId, app.sessions));
  let profile = $derived(account?.profile ?? null);
  let signedIn = $derived(account ? hasSignIn(account) : false);

  // An account that is removed while it is chosen: another one is, and that is said.
  let chosen: { id: string; label: string } | null = null;
  $effect(() => {
    const next = account ? { id: account.profile.id, label: account.profile.label } : null;
    const gone = chosen && chosen.id !== next?.id ? chosen : null;
    chosen = next;
    if (!gone) return;
    const view = untrack(() => accounts.view(gone.id));
    if (untrack(() => accounts.ready) && (!view || view.removed))
      notices.push('info', t('account.wasRemoved', { account: gone.label }));
  });

  // ---- Model, permission, effort ----

  // What the last new chat picked, once the settings are read, unless this draft picked already.
  $effect(() => {
    if (settings.loaded) untrack(() => home.useDefaults(settings.get('chat.defaults.claude')));
  });
  let options = $derived(home.options);
  let profileId = $derived(profile?.id ?? null);
  let catalog = $derived(profileId ? (sessions.profileModels.get(profileId) ?? []) : []);
  let catalogState = $derived(profileId ? sessions.options.catalogState(profileId) : null);
  // The account's kept catalog, read once when it is chosen; without one, the menu's open asks the
  // account's CLI, as Try again does.
  $effect(() => {
    const id = profileId;
    if (id) untrack(() => void sessions.loadProfileModels(id));
  });
  // A model the chosen account does not offer falls back to its default, and that is said: also
  // the remembered one, which may come after the catalog.
  $effect(() => {
    const label = profile?.label;
    const model = home.options.model;
    if (label && model && !modelOffered(catalog, model))
      untrack(() => home.dropModel(label, modelName(model) ?? model));
  });
  $effect(() => {
    void policy.ensure(profile?.id ?? null, projectId);
  });
  let autoPolicy = $derived(policy.autoOff(profile?.id ?? null, projectId));
  let info = $derived(findModel(catalog, options.model, null));
  // Bypass where the account's policy for the project allows it; on once its dialog said so here.
  let bypass = $derived(
    bypassRow(
      bypassBlock({ removed: false, views: [policy.view(profileId, projectId), policy.view(profileId)] }),
      home.bypassIn(projectId, profileId),
    ),
  );
  let bypassed = $derived(bypass.kind === 'on' && options.permissionMode === BYPASS_MODE);
  /** The mode plate: Bypass's question hangs from it. */
  let modePlate = $state<HTMLButtonElement | null>(null);
  // The draft's pick, else the mode of Settings, General; Ask first where Auto is not to be had.
  let auto = $derived({ policyOff: autoPolicy, model: info });
  let mode = $derived<ChatMode>(
    bypassed ? BYPASS_MODE : startMode(options.permissionMode, settings.get('chat.defaultPermission'), auto),
  );
  let modeOff = $derived(
    bypassed ? null : startModeOff(options.permissionMode, settings.get('chat.defaultPermission'), auto),
  );

  /** The model and effort a new chat starts with next time: this draft's. */
  function remember(): void {
    const { model, effort, ultracode } = home.options;
    void settings.set('chat.defaults.claude', { model, effort, ultracode: ultracode === true });
  }

  /** True: the pick asks first, and the model menu closes for its dialog. */
  function pickModel(model: string | null): boolean {
    const asks = home.pickModel(model, catalog);
    if (!asks) remember();
    return asks;
  }

  // ---- The `/` list: what chats of this project and account last knew ----

  /** The newest such chat's commands, without those that need a terminal, with its skills. */
  let commands = $derived.by((): ChatCommands | null => {
    if (!projectId || !profileId) return null;
    const id = profileId;
    const chats = app.sessions
      .filter((c) => c.session.projectId === projectId && c.session.profileId === id)
      .sort((a, b) => lastActivity(b) - lastActivity(a));
    for (const chat of chats) {
      const live = sessions.get(chat.session.id);
      const known = live ? chatCommands(live) : null;
      if (known && known.items.length > 0) return known;
    }
    return null;
  });
  // `@` lists the folder the chat will run in: the picked worktree's, else the project's.
  let mentions = $derived(
    worktree ? worktreeMentions(worktree.id) : projectId ? projectMentions(projectId) : null,
  );

  // ---- Send ----

  let starting = $derived(sessions.starting);
  let why = $derived(
    !sessions.available
      ? t('composer.why.runtime')
      : !project
        ? t('home.why.project')
        : project.missing
          ? t('home.why.missing')
          : !profile
            ? t('home.why.account')
            : null,
  );
  let canSend = $derived(why === null && signedIn && home.sendable && !starting);

  /** The page: the card's place is handed over to the chat it starts. */
  let page = $state<HTMLElement | null>(null);

  /** The user's Send: the chat starts, then its first message goes (one action). */
  function start(): void {
    if (!canSend || !project || !profile) return;
    const id = project.id;
    const at = page;
    void sessions.start(
      home.draftRequest(id, profile.id, mode, (chat) => {
        handOver(chat, at?.querySelector('[data-composer]') ?? null);
        ui.chatStarted(chat, id);
      }),
    );
  }

  // ---- The field of signs keeps away from the heading and the card ----

  let stage = $state<HTMLElement | null>(null);
  let group = $state<HTMLElement | null>(null);
  let hole = $state.raw<Hole | null>(null);
  /** Where the group stands in the page: when either changes size, and when a short window scrolls. */
  function measureHole(): void {
    if (!stage || !group) return;
    const [o, i] = [stage.getBoundingClientRect(), group.getBoundingClientRect()];
    hole = holeAround({ x: i.left - o.left, y: i.top - o.top, width: i.width, height: i.height });
  }
  $effect(() => {
    const [outer, inner] = [stage, group];
    if (!outer || !inner || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => measureHole());
    watch.observe(outer);
    watch.observe(inner);
    return () => watch.disconnect();
  });

  // ---- A missing folder ----

  let locating = $state(false);
  /** Why the last Locate did not move the project. */
  let notLocated = $state.raw<{ projectId: ProjectId; reason: string } | null>(null);

  /** "Locate": the project is in the folder the user picks; it is no longer missing. */
  async function locate(id: ProjectId): Promise<void> {
    notLocated = null;
    locating = true;
    try {
      const moved = await projectSettings.locate(id);
      if (!moved.ok && moved.reason !== null) notLocated = { projectId: id, reason: moved.reason };
    } finally {
      locating = false;
    }
  }

  // ---- Notices: the newest of what holds ----

  type Item =
    | { key: string; kind: 'refusal' }
    | { key: string; kind: 'dropped'; account: string; model: string }
    | { key: string; kind: 'file'; text: string }
    | { key: string; kind: 'missing'; id: ProjectId; name: string }
    | { key: string; kind: 'notLocated'; reason: string };
  let problem = $state.raw<{ text: string } | null>(null);
  let items = $derived.by((): Item[] => {
    const out: Item[] = [];
    if (sessions.startError) out.push({ key: keyOf('refusal', sessions.startError), kind: 'refusal' });
    if (home.modelDropped)
      out.push({ key: keyOf('dropped', home.modelDropped), kind: 'dropped', ...home.modelDropped });
    if (problem) out.push({ key: keyOf('file', problem), kind: 'file', text: problem.text });
    if (project?.missing)
      out.push({ key: `missing:${project.id}`, kind: 'missing', id: project.id, name: project.name });
    if (notLocated?.projectId === projectId)
      out.push({ key: keyOf('notLocated', notLocated), kind: 'notLocated', reason: notLocated.reason });
    return out;
  });
  const newest = new Newest(() => items);
  let notice = $derived(newest.top);
  let refusedAccount = $derived(
    (home.refused && accounts.view(home.refused.profileId)?.profile.label) ?? profile?.label ?? '',
  );

  /** A refused start's Sign in: the account that start was for, never another (hard constraint 5). */
  function signInRefused(): void {
    const id = home.refused?.profileId ?? null;
    sessions.dismissStartError();
    if (id) void accounts.signInAgain(id);
  }
</script>

<!-- The project, by its name and square: no menu, the side bar's switcher changes it. Its name gives
     way down to its first characters, as the plate's does. -->
{#snippet named(shown: NonNullable<typeof project>)}
  {@const look = projectMeta.look(shown)}
  <Tip text={nameCut.value ? shown.name : ''}>
    {#snippet children({ props })}
      <span {...props} class="flex min-w-0 items-center gap-[7px] font-medium text-fg" data-new-chat-project>
        <ProjectMark
          glyph={look.glyph}
          letters={look.letters}
          color={look.color}
          emoji={look.emoji}
          size={16}
        />
        <span class="grid max-w-[200px] grid-cols-[minmax(var(--keep),max-content)]" style="--keep: 0px">
          <span class="min-w-0 truncate" {@attach nameCut.attach} {@attach keepFirst(shown.name)}>
            {shown.name}
          </span>
        </span>
      </span>
    {/snippet}
  </Tip>
{/snippet}

<!-- Where in the project it starts: its folder, a worktree, or a new one. -->
{#snippet place(shown: NonNullable<typeof project>)}
  <StartMenu
    project={shown}
    worktrees={projectWorktrees}
    {worktree}
    {head}
    repositories={several}
    look={projectMeta.look(shown)}
    worktreesState={worktrees.listState}
    newWorktreeWhy={noRepository ? t('git.state.none') : null}
    disabled={starting}
    onworktree={(id) => projectId && home.pickWorktree(projectId, id)}
    onnewworktree={() => {
      const id = projectId;
      if (id)
        git.newWorktree({
          projectId: id,
          forChat: true,
          oncreated: (made) => made.worktreeId && home.pickWorktree(id, made.worktreeId),
        });
    }}
    onretryworktrees={() => void worktrees.reload()}
    onopen={() => void git.ensure(shown.id)}
  />
{/snippet}

<section
  bind:this={page}
  class="@container/chat flex h-full min-h-0 min-w-0 flex-col surface-ground"
  aria-labelledby="new-chat-title"
  data-new-chat
>
  <!-- "New chat in" the project and where in it, the account at the right, where a chat has its own.
       The project's panels have nothing to show before there is a project. -->
  <HeaderBar panels={project !== null}>
    <!-- Its parts 10 px apart; a slash stands between the project and where in it, as in a path, as
         far from the plate's sign as from the name (the plate's own 8 px are in that room). -->
    <span class="flex min-w-0 items-center gap-2.5">
      <span class="shrink-0 font-semibold">{t('shell.tab.new')}</span>
      {#if project}
        <span class="shrink-0 text-faint">{t('home.in')}</span>
        <!-- The name and the plate give way down to their first characters. -->
        <span class="flex min-w-0 items-center gap-2.5">
          {@render named(project)}
          {#if places}
            <span class="-mr-2 shrink-0 text-faint" aria-hidden="true" data-new-chat-slash>/</span>
            {@render place(project)}
          {/if}
        </span>
      {/if}
    </span>
    {#snippet end()}
      {#if account}
        <AccountChip value={account} onpick={(id) => home.pickAccount(id, projectId)} />
      {/if}
    {/snippet}
  </HeaderBar>

  <!-- The page over the field of signs, which follows the pointer anywhere on it. -->
  <div bind:this={stage} class="relative isolate flex min-h-0 flex-1 flex-col" data-new-stage>
    <GlyphField {hole} />
    <div
      class="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-6 @max-[420px]/chat:px-4"
      onscroll={measureHole}
    >
      <!-- One group, its centre 30 px over the middle: the heading and the card as wide as a chat's
           composer. -->
      <div class="m-auto w-full max-w-[700px] pt-8 pb-[92px]">
        <div bind:this={group} class="flex flex-col items-center gap-[30px]" data-new-group>
          <h1 id="new-chat-title" class="text-center text-display text-balance text-fg">
            {t('home.title')}
          </h1>
          <div class="grid w-full grid-cols-[minmax(0,1fr)] gap-2" data-dock>
            <div class="mb-1.5 w-full empty:hidden"><FirstSteps /></div>
            {#if notice?.kind === 'refusal' && sessions.startError}
              <RefusalNotice
                error={sessions.startError}
                account={refusedAccount}
                busy={starting}
                idle={() => sessions.idleChats(home.refused?.profileId ?? '')}
                onsignin={signInRefused}
                onretry={() => {
                  const request = home.refused;
                  sessions.dismissStartError();
                  if (request) void sessions.start(request);
                }}
                onprogram={() => void programPage()}
                onstopidle={(ids) => void sessions.stopIdleAndStart(ids)}
                onnewchat={() => sessions.dismissStartError()}
                onclose={() => sessions.dismissStartError()}
              />
            {:else if notice?.kind === 'dropped'}
              <Notice icon={Info} onclose={() => (home.modelDropped = null)}>
                {t('home.modelDropped', { account: notice.account, model: notice.model })}
              </Notice>
            {:else if notice?.kind === 'file'}
              <Notice icon={CircleAlert} tone="attention" onclose={() => (problem = null)}>
                {notice.text}
              </Notice>
            {:else if notice?.kind === 'missing'}
              {@const id = notice.id}
              <Notice
                icon={Folder}
                tone="attention"
                action={{ label: t('home.locate'), busy: locating, onclick: () => void locate(id) }}
              >
                {t('home.missing', { project: notice.name })}
              </Notice>
            {:else if notice?.kind === 'notLocated'}
              <Notice icon={CircleAlert} tone="attention" onclose={() => (notLocated = null)}>
                {t('home.notLocated', { reason: notice.reason })}
              </Notice>
            {/if}

            <PromptBox
              value={home.draft}
              files={home.attachments}
              placeholder={t('home.placeholder')}
              label={t('home.composer')}
              disabled={starting}
              autofocus
              {commands}
              {mentions}
              onInput={(text) => home.editDraft(text)}
              onAttach={(added) => home.addAttachments(added)}
              onRemoveFile={(id) => home.removeAttachment(id)}
              onProblem={(text) => (problem = { text })}
              onSend={start}
              card
            >
              {#snippet chips()}
                <ModelMenu
                  {catalog}
                  model={options.model}
                  loading={catalogState === 'loading'}
                  failed={catalogState && catalogState !== 'loading' ? catalogState.message : null}
                  disabled={starting || !profile}
                  effort={options.effort}
                  ultracode={options.ultracode === true}
                  onpick={pickModel}
                  onpickEffort={(effort) => {
                    home.pickEffort(effort, options.ultracode === true);
                    remember();
                  }}
                  onpickUltracode={(ultracode) => {
                    home.pickEffort(options.effort, ultracode);
                    remember();
                  }}
                  onretry={() => profile && void sessions.checkProfileModels(profile.id)}
                  onload={() => profile && void sessions.checkProfileModels(profile.id)}
                />
                <PermissionMenu
                  bind:plate={modePlate}
                  {mode}
                  model={info}
                  {autoPolicy}
                  {bypass}
                  off={modeOff}
                  disabled={starting}
                  onpick={(permissionMode) => home.pickMode(permissionMode)}
                  onbypass={() => {
                    const [project, account] = [projectId, profileId];
                    if (project && account) sessions.bypass.askDraft(() => home.pickBypass(project, account));
                  }}
                />
              {/snippet}
              {#snippet aside()}
                <!-- What `@` and `/` do; a narrow card leaves its plates the room. -->
                <span
                  class="mr-2.5 flex shrink-0 items-center gap-[5px] text-caption whitespace-nowrap text-faint @max-[560px]/composer:hidden"
                  data-new-chat-keys
                >
                  <CodeText>@</CodeText><span class="mr-1.5">{t('home.keys.file')}</span>
                  <CodeText>/</CodeText><span>{t('home.keys.command')}</span>
                </span>
              {/snippet}
              {#snippet end()}
                {#if account && !signedIn && sessions.available}
                  <Button
                    variant="primary"
                    data-send-action
                    onclick={() => void accounts.signInAgain(account.profile.id)}
                  >
                    {t('account.signIn.action')}
                  </Button>
                {:else}
                  <IconButton
                    variant="primary"
                    size="lg"
                    round
                    icon={ArrowUp}
                    label={t('home.send')}
                    tip="top"
                    why={why ?? undefined}
                    disabled={why === null && !canSend && !starting}
                    busy={starting}
                    data-send
                    data-measure="send"
                    onclick={start}
                  />
                {/if}
              {/snippet}
            </PromptBox>
          </div>
        </div>
      </div>
    </div>
  </div>
</section>

<ConfirmDialog
  open={home.fableAsk !== null}
  title={t('model.credits.title', {
    model: (home.fableAsk && modelLabel(catalog, home.fableAsk.model, null)) ?? t('model.default'),
  })}
  text={t('model.credits.text')}
  confirm={{ label: t('model.credits.use') }}
  onconfirm={() => {
    home.confirmFable();
    remember();
  }}
  oncancel={() => home.cancelFable()}
/>
<BypassConfirm sessionId={null} anchor={modePlate} />
