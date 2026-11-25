<script lang="ts">
  // The home composer: the prompt box with the project and account chips plus the model,
  // permission mode and effort chips (brief 8.3 options live here). Send starts the chat
  // (session_start) and sends the typed text as its first message: both are the result of
  // that one click or Enter (docs/design/chat-structured.md 5). Nothing is sent later on
  // its own; a refused start keeps the text here. The draft (text, images, chips) lives in
  // the store and survives opening a chat (CU-16); the chips show their labels (P2-5); the
  // draft's first Fable pick asks once (L18). With the Worktree chip on (W2-11), Send opens
  // the create dialog instead; its Create makes the worktree and starts the chat there.
  //
  // W3-04: the account chip picks this draft's account only; `resolveAccount` decides it
  // otherwise, with a reason line. A signed-out account stays chosen and Send reads "Sign
  // in to <account>" (never a fall-over to another account, C5). A pick against the
  // project's own account or a "warn" folder rule shows a line above the box.
  import { projectMentions } from '$lib/chat/mentionSource';
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Folder from '@lucide/svelte/icons/folder';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import Info from '@lucide/svelte/icons/info';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import { untrack } from 'svelte';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { composerProject } from '$lib/chats';
  import { findModel, modelLabel, modelOffered } from '$lib/chat/models';
  import { startMode } from '$lib/chat/startMode';
  import { i18n } from '$lib/i18n/index.svelte';
  import { rowSignIn } from '$lib/accounts/model';
  import {
    accounts,
    addAccount,
    app,
    policy,
    projects,
    sessions,
    settings,
    ui,
    worktrees,
  } from '$lib/stores';
  import AccountContradiction from './composer/AccountContradiction.svelte';
  import FableConfirm from './composer/FableConfirm.svelte';
  import HomeAccountChip from './composer/HomeAccountChip.svelte';
  import OptionChips from './composer/OptionChips.svelte';
  import PromptBox from './composer/PromptBox.svelte';
  import { HOME_COMPOSER_CHIPS, type HomeChipProps } from './composer/slots';
  import type { Slot } from '$lib/slots';

  // Chips after the option chips come from the composer chip slot (./composer/slots.ts).
  let { homeChips = HOME_COMPOSER_CHIPS }: { homeChips?: Slot<HomeChipProps> } = $props();
  const t = i18n.t;
  const home = sessions.home;
  let options = $derived(home.options);
  let project = $derived(composerProject(app.projects, app.sessions, ui.composerProjectId));
  // W3-06b: the `@` picker lists the chosen project's folder.
  let homeMentions = $derived(project ? projectMentions(project.id) : null);
  // The chat's account (W3-04): the draft's pick, the project default, the longest folder
  // rule, the project's latest chat, the global default, the first signed-in account. A
  // removed account is never chosen; a signed-out one stays and reads "Sign in".
  let inputs = $derived(
    accounts.inputs(
      home.accountPick,
      project ? { id: project.id, path: project.path } : null,
      app.sessions,
      settings.defaultProfile,
    ),
  );
  let resolved = $derived(accounts.resolve(inputs));
  let account = $derived(resolved?.view ?? null);
  let profile = $derived(account?.profile ?? null);
  let signedIn = $derived(account ? rowSignIn(account) === 'signedIn' : false);
  let contradiction = $derived(accounts.contradiction(inputs));
  let contradictionKey = $derived(
    contradiction && project ? `${project.id}:${contradiction.picked.profile.id}` : null,
  );
  let ready = $derived(sessions.available && !!project && !project.missing && !!profile);
  // The account's model catalog as its CLI last reported it (a read; empty before any chat).
  let catalog = $derived(profile ? (sessions.profileModels.get(profile.id) ?? []) : []);
  $effect(() => {
    if (profile) void sessions.loadProfileModels(profile.id);
  });
  // A model the chosen account does not offer falls back to its default, with a note (T13).
  $effect(() => {
    const label = profile?.label;
    const offered = modelOffered(
      catalog,
      untrack(() => home.options.model),
    );
    if (label && !offered) untrack(() => home.dropModel(label));
  });
  let canSend = $derived(ready && signedIn && home.draft.trim() !== '' && !sessions.starting);
  // A signed-out account stays chosen: Send signs it in, and the draft stays.
  let signInAction = $derived(
    account && !signedIn && accounts.canAdd
      ? {
          label: t('account.chip.signInTo', { account: account.profile.label }),
          run: () => accounts.signInAgain(account),
        }
      : null,
  );
  // Auto is off where policy says so for this account and folder (docs/design/policy.md).
  $effect(() => {
    void policy.ensure(profile?.id ?? null, project?.id ?? null);
  });
  let autoPolicy = $derived(policy.autoOff(profile?.id ?? null, project?.id ?? null));
  // The draft's pick, else the mode of Settings, General.
  let mode = $derived(
    startMode(options.permissionMode, settings.get('chat.defaultPermission'), {
      policyOff: autoPolicy,
      model: findModel(catalog, options.model, null),
    }),
  );

  /** The user's Send: start the chat, then its first message (one action). */
  function start(): void {
    if (!canSend || !project || !profile) return;
    const projectId = project.id;
    const request = home.draftRequest(projectId, profile.id, mode, (id) => ui.openChat(id, projectId));
    if (worktrees.wants(projectId)) void worktrees.begin(request);
    else void sessions.start(request);
  }

  const chip =
    'flex h-8 max-w-[220px] min-w-0 items-center gap-1.5 rounded-full border border-line px-2.5 text-label text-nav transition-colors hover:border-line-strong hover:bg-hover hover:text-fg aria-expanded:bg-hover';

  async function chooseFolder(): Promise<void> {
    const added = await projects.addFromPicker();
    if (added) ui.composerProjectId = added.id;
  }
</script>

{#if contradiction && project && contradictionKey !== home.keptPick}
  <AccountContradiction
    project={project.name}
    picked={contradiction.picked.profile.label}
    expected={contradiction.expected.profile.label}
    reason={contradiction.reason}
    onUse={() => contradiction && home.pickAccount(contradiction.expected.profile.id)}
    onKeep={() => contradictionKey && home.keepPick(contradictionKey)}
  />
{/if}
{#if home.modelDropped}
  <p class="mb-2 flex items-start gap-2 px-1 text-label leading-5 text-muted" role="status">
    <Info class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
    {t('account.modelDropped', { account: home.modelDropped.account })}
  </p>
{/if}
{#if home.fableAsk}
  <FableConfirm
    draft
    model={modelLabel(catalog, home.fableAsk.model, null) ?? 'Fable'}
    onConfirm={() => home.confirmFable()}
    onCancel={() => home.cancelFable()}
  />
{/if}
<PromptBox
  value={home.draft}
  attachments={home.attachments}
  mentions={homeMentions}
  placeholder={t('home.placeholder')}
  label={t('home.composer')}
  {canSend}
  busy={sessions.starting}
  large
  autofocus
  sendLabel={ready ? t('home.send') : t('home.sendUnavailable')}
  sendAction={signInAction}
  onInput={(text) => home.editDraft(text)}
  onAttach={(added) => home.addAttachments(added)}
  onRemove={(id) => home.removeAttachment(id)}
  onSend={start}
>
  {#snippet chips()}
    {#if project}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <button
              type="button"
              {...props}
              class={chip}
              aria-label={`${t('home.project')}: ${project.name}`}
            >
              <Folder class="size-3.5 shrink-0 text-muted" />
              <span class="truncate">{project.name}</span>
              <ChevronDown class="size-3 shrink-0 text-faint" />
            </button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content side="top" align="start" class="w-64">
          <DropdownMenu.Group>
            <DropdownMenu.GroupHeading>{t('home.project')}</DropdownMenu.GroupHeading>
            {#each app.projects as item (item.id)}
              <DropdownMenu.Item onSelect={() => (ui.composerProjectId = item.id)}>
                <Folder />
                <span class="min-w-0 flex-1 truncate">{item.name}</span>
                {#if item.id === project.id}<Check class="text-fg" />{/if}
              </DropdownMenu.Item>
            {/each}
          </DropdownMenu.Group>
          <DropdownMenu.Separator />
          <DropdownMenu.Item onSelect={() => void chooseFolder()}>
            <FolderPlus />
            {t('home.chooseFolder')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {:else}
      <button type="button" class={chip} disabled={projects.busy} onclick={() => void chooseFolder()}>
        <FolderPlus class="size-3.5 shrink-0 text-muted" />
        <span class="truncate">{t('home.chooseFolder')}</span>
      </button>
    {/if}

    {#if account && resolved}
      <HomeAccountChip
        chosen={account}
        reason={resolved.reason}
        project={project ? { id: project.id, name: project.name } : null}
        onPick={(id) => home.pickAccount(id)}
      />
    {:else}
      <button type="button" class={chip} onclick={addAccount}>
        <UserPlus class="size-3.5 shrink-0 text-muted" />
        <span class="truncate">{t('home.noAccount')}</span>
      </button>
    {/if}

    <span class="mx-1 h-4 w-px bg-line" aria-hidden="true"></span>
    <OptionChips
      model={options.model}
      {catalog}
      {mode}
      effort={options.effort}
      ultracode={options.ultracode === true}
      {autoPolicy}
      onModel={(model) => home.pickModel(model, catalog)}
      onMode={(permissionMode) => home.setOptions({ permissionMode })}
      onEffort={(s) => home.setOptions({ effort: s.effort, ultracode: s.ultracode })}
    />
    {#each homeChips as chip (chip.id)}
      <chip.component projectId={project?.id ?? null} profileId={profile?.id ?? null} />
    {/each}
  {/snippet}
</PromptBox>
