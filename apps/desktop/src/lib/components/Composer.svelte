<script lang="ts">
  // The home composer: an autosizing text box, the project and account chips (brief 8.3
  // options live here), and a round send button that stays disabled until the session
  // runtime exists. Nothing typed here is ever sent anywhere yet.
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Folder from '@lucide/svelte/icons/folder';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { composerProject, defaultProfile } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, projects, settings, ui } from '$lib/stores';
  import ProfileAvatar from './ProfileAvatar.svelte';

  const t = i18n.t;
  let draft = $state('');
  let project = $derived(composerProject(app.projects, app.sessions, ui.composerProjectId));
  let profile = $derived(defaultProfile(app.profiles, settings.defaultProfile));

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
          <DropdownMenu.Item onSelect={() => ui.openSettings('accounts')}>
            <UserPlus />
            {t('account.addMenu')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {:else}
      <button type="button" class={chip} onclick={() => ui.openSettings('accounts')}>
        <UserPlus class="size-3.5 shrink-0 text-muted-foreground" />
        <span class="truncate">{t('home.noAccount')}</span>
      </button>
    {/if}

    <span class="flex-1"></span>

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
  </div>
</div>
