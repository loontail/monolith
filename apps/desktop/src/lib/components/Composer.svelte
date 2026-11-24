<script lang="ts">
  // The home composer: the prompt box with the project and account chips plus the model,
  // permission mode and effort chips (brief 8.3 options live here). Send starts the chat
  // (session_start) and sends the typed text as its first message: both are the result of
  // that one click or Enter (docs/design/chat-structured.md 5). Nothing is sent later on
  // its own; a refused start keeps the text here. With the Worktree chip on (W2-11), Send
  // opens the create dialog instead; its Create makes the worktree and starts the chat there.
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import Folder from '@lucide/svelte/icons/folder';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { composerProject } from '$lib/chats';
  import type { DraftAttachment } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { rowSignIn } from '$lib/accounts/model';
  import { DEFAULT_OPTIONS, type ChatOptions } from '$lib/runtime/types';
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
  import AccountSignIn from './accounts/AccountSignIn.svelte';
  import OptionChips from './composer/OptionChips.svelte';
  import PromptBox from './composer/PromptBox.svelte';
  import { HOME_COMPOSER_CHIPS, type HomeChipProps } from './composer/slots';
  import ProfileAvatar from './ProfileAvatar.svelte';
  import type { Slot } from '$lib/slots';

  // Chips after the option chips come from the composer chip slot (./composer/slots.ts).
  let { homeChips = HOME_COMPOSER_CHIPS }: { homeChips?: Slot<HomeChipProps> } = $props();
  const t = i18n.t;
  let draft = $state('');
  let attachments = $state.raw<DraftAttachment[]>([]);
  let options = $state.raw<ChatOptions>(DEFAULT_OPTIONS);
  let project = $derived(composerProject(app.projects, app.sessions, ui.composerProjectId));
  // The live accounts with their live sign-in state (profiles.md T2): a removed account is
  // never listed or chosen; a signed-out one is listed and reads "Sign in".
  let account = $derived(accounts.defaultView(settings.defaultProfile));
  let profile = $derived(account?.profile ?? null);
  let signedIn = $derived(account ? rowSignIn(account) === 'signedIn' : false);
  let ready = $derived(sessions.available && !!project && !project.missing && !!profile);
  // The account's model catalog as its CLI last reported it (a read; empty before any chat).
  let catalog = $derived(profile ? (sessions.profileModels.get(profile.id) ?? []) : []);
  $effect(() => {
    if (profile) void sessions.loadProfileModels(profile.id);
  });
  let canSend = $derived(ready && draft.trim() !== '' && !sessions.starting);
  // Auto is off where policy says so for this account and folder (docs/design/policy.md).
  $effect(() => {
    void policy.ensure(profile?.id ?? null, project?.id ?? null);
  });
  let autoPolicy = $derived(policy.autoOff(profile?.id ?? null, project?.id ?? null));
  let mode = $derived(
    autoPolicy && options.permissionMode === 'auto' ? 'default' : (options.permissionMode ?? 'default'),
  );

  /** The user's Send: start the chat, then its first message (one action). */
  function start(): void {
    if (!canSend || !project || !profile) return;
    const text = draft;
    const sent = attachments;
    const projectId = project.id;
    const request = {
      projectId,
      profileId: profile.id,
      options,
      text,
      attachments: sent,
      // Also after the trust gate, when the user's "Trust this folder" continued it.
      onStarted: (id: string) => {
        if (draft === text) draft = '';
        attachments = attachments.filter((a) => !sent.includes(a));
        ui.openChat(id, projectId);
      },
    };
    if (worktrees.wants(projectId)) void worktrees.begin(request);
    else void sessions.start(request);
  }

  const chip =
    'flex h-8 max-w-[220px] min-w-0 items-center gap-1.5 rounded-full border border-border px-2.5 text-[12.5px] text-body transition-colors duration-150 hover:border-border-strong hover:bg-hover hover:text-foreground aria-expanded:bg-hover';

  async function chooseFolder(): Promise<void> {
    const added = await projects.addFromPicker();
    if (added) ui.composerProjectId = added.id;
  }
</script>

<PromptBox
  value={draft}
  {attachments}
  placeholder={t('home.placeholder')}
  label={t('home.composer')}
  {canSend}
  busy={sessions.starting}
  large
  autofocus
  sendLabel={ready ? t('home.send') : t('home.sendUnavailable')}
  onInput={(text) => (draft = text)}
  onAttach={(added) => (attachments = [...attachments, ...added])}
  onRemove={(id) => (attachments = attachments.filter((a) => a.id !== id))}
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
              <Folder class="size-3.5 shrink-0 text-muted-foreground" />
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
                {#if item.id === project.id}<Check class="text-foreground" />{/if}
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
        <FolderPlus class="size-3.5 shrink-0 text-muted-foreground" />
        <span class="truncate">{t('home.chooseFolder')}</span>
      </button>
    {/if}

    {#if profile}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <button
              type="button"
              {...props}
              class={chip}
              aria-label={`${t('home.account')}: ${profile.label}`}
            >
              <ProfileAvatar label={profile.label} color={profile.color} size={16} />
              <span class="truncate">{profile.label}</span>
              {#if !signedIn}
                <CircleAlert class="size-3.5 shrink-0 text-state-attention" aria-hidden="true" />
                <span class="sr-only">{t('account.signIn')}</span>
              {/if}
              <ChevronDown class="size-3 shrink-0 text-faint" />
            </button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content side="top" align="start" class="w-64">
          <DropdownMenu.Group>
            <DropdownMenu.GroupHeading>{t('home.account')}</DropdownMenu.GroupHeading>
            {#each accounts.live as item (item.profile.id)}
              <DropdownMenu.Item
                class="h-10"
                data-account-row={item.profile.id}
                onSelect={() => void settings.setDefaultProfile(item.profile.id)}
              >
                <ProfileAvatar label={item.profile.label} color={item.profile.color} size={18} />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-[13px] leading-4 text-foreground">
                    {item.profile.label}
                  </span>
                  <AccountSignIn view={item} />
                </span>
                {#if item.profile.id === profile.id}<Check class="text-foreground" />{/if}
              </DropdownMenu.Item>
            {/each}
          </DropdownMenu.Group>
          <DropdownMenu.Separator />
          <DropdownMenu.Item onSelect={addAccount}>
            <UserPlus />
            {t('account.addMenu')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {:else}
      <button type="button" class={chip} onclick={addAccount}>
        <UserPlus class="size-3.5 shrink-0 text-muted-foreground" />
        <span class="truncate">{t('home.noAccount')}</span>
      </button>
    {/if}

    <span class="mx-1 h-4 w-px bg-border" aria-hidden="true"></span>
    <OptionChips
      model={options.model}
      {catalog}
      {mode}
      effort={options.effort}
      ultracode={options.ultracode === true}
      compact
      {autoPolicy}
      onModel={(model) => (options = { ...options, model })}
      onMode={(permissionMode) => (options = { ...options, permissionMode })}
      onEffort={(s) => (options = { ...options, effort: s.effort, ultracode: s.ultracode })}
    />
    {#each homeChips as chip (chip.id)}
      <chip.component projectId={project?.id ?? null} profileId={profile?.id ?? null} />
    {/each}
  {/snippet}
</PromptBox>
