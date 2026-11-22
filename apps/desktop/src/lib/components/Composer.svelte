<script lang="ts">
  // The home composer: an autosizing text box, the project and account chips (brief 8.3
  // options live here), and a round send button that starts a chat (session_start). The
  // runtime takes no first prompt, so the text becomes the new chat's draft: the user sends
  // it with Enter once Claude Code is ready. Nothing is ever sent on its own.
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Folder from '@lucide/svelte/icons/folder';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { accountState } from '$lib/accounts/model';
  import { composerProject, defaultProfile } from '$lib/chats';
  import { sizeFor } from '$lib/terminal/theme';
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts, app, projects, sessions, settings, ui, addAccount } from '$lib/stores';
  import ProfileAvatar from './ProfileAvatar.svelte';

  const t = i18n.t;
  let draft = $state('');
  let project = $derived(composerProject(app.projects, app.sessions, ui.composerProjectId));
  let profile = $derived(defaultProfile(app.profiles, settings.defaultProfile));
  let profileState = $derived(
    profile ? accountState(accounts.view(profile.id) ?? { signIn: 'signedIn', removed: false }) : null,
  );
  let canStart = $derived(
    sessions.available && !!project && !project.missing && !!profile && !sessions.starting,
  );

  /** Starts the chat on the user's Send (or Enter); the text stays as its draft. */
  async function start(): Promise<void> {
    if (!canStart || !project || !profile) return;
    // The chat's terminal area, roughly, until the view measures itself.
    const width = window.innerWidth - (ui.sidebarOpen ? 264 : 0) - 32;
    const height = window.innerHeight - 44 - 56 - 32 - 96;
    const id = await sessions.start(project.id, profile.id, draft, sizeFor(width, height));
    if (!id) return;
    draft = '';
    ui.chatMode = 'terminal';
    ui.openChat(id, project.id);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.isComposing) return;
    event.preventDefault();
    void start();
  }

  const chip =
    'flex h-7 max-w-[220px] items-center gap-1.5 rounded-full border border-border px-2.5 text-[12.5px] text-body transition-colors duration-150 hover:border-border-strong hover:bg-hover hover:text-foreground aria-expanded:bg-hover';

  async function chooseFolder(): Promise<void> {
    const added = await projects.addFromPicker();
    if (added) ui.composerProjectId = added.id;
  }
</script>

<div
  class="rounded-2xl border border-border bg-composer transition-colors duration-150 focus-within:border-border-strong"
>
  <textarea
    class="block max-h-60 min-h-[76px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-[14px] leading-6 text-foreground outline-none placeholder:text-faint focus-visible:outline-none"
    style="field-sizing: content"
    placeholder={t('home.placeholder')}
    aria-label={t('home.composer')}
    spellcheck="true"
    {onkeydown}
    bind:value={draft}></textarea>

  <div class="flex items-center gap-1.5 px-2.5 pt-1 pb-2.5">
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
              <ChevronDown class="size-3.5 shrink-0 text-faint" />
            </button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="start" class="w-64">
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
              {#if profileState && profileState !== 'signedIn'}
                <CircleAlert
                  class="size-3.5 shrink-0 text-state-attention"
                  aria-label={t('account.state.needsSignIn')}
                />
              {/if}
              <ChevronDown class="size-3.5 shrink-0 text-faint" />
            </button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="start" class="w-60">
          <DropdownMenu.Group>
            <DropdownMenu.GroupHeading>{t('home.account')}</DropdownMenu.GroupHeading>
            {#each app.profiles as item (item.id)}
              <DropdownMenu.Item onSelect={() => void settings.setDefaultProfile(item.id)}>
                <ProfileAvatar label={item.label} color={item.color} size={18} />
                <span class="min-w-0 flex-1 truncate">{item.label}</span>
                {#if item.id === profile.id}<Check class="text-foreground" />{/if}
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

    <span class="flex-1"></span>

    {#if sessions.available}
      <button
        type="button"
        aria-label={t('home.send')}
        title={t('home.send')}
        disabled={!canStart}
        class="grid size-8 place-items-center rounded-full bg-primary text-primary-foreground transition-opacity duration-150 disabled:opacity-35"
        onclick={() => void start()}
      >
        {#if sessions.starting}<LoaderCircle class="size-4 animate-spin" />{:else}<ArrowUp
            class="size-4"
            strokeWidth={2.25}
          />{/if}
      </button>
    {:else}
      <Tooltip.Root>
        <Tooltip.Trigger>
          {#snippet child({ props })}
            <button
              type="button"
              {...props}
              aria-label={t('home.send')}
              aria-disabled="true"
              class="grid size-8 place-items-center rounded-full bg-primary text-primary-foreground opacity-35 transition-opacity duration-150"
            >
              <ArrowUp class="size-4" strokeWidth={2.25} />
            </button>
          {/snippet}
        </Tooltip.Trigger>
        <Tooltip.Content side="top">{t('home.sendUnavailable')}</Tooltip.Content>
      </Tooltip.Root>
    {/if}
  </div>
</div>
