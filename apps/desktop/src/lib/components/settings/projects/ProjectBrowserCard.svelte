<script lang="ts">
  // The browser profile a project's new tabs open as:
  // "Last used", or one of the browser profiles. Browser profiles are a kind of their own: nothing here
  // knows Git profiles or AI accounts. The choice is the user's pick in this menu.
  import { signOf } from '@monolith/design-system/identity';
  import { untrack } from 'svelte';
  import { BrowserProfileMark, Button, CardList, CutText, Menu, SettingRow } from '@monolith/design-system';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import { browser } from '$lib/stores';
  import RowState from '../RowState.svelte';

  let { project }: { project: ProjectItem } = $props();
  const t = i18n.t;

  /** The menu's value of "Last used". */
  const LAST = 'last';

  let reading = $state(true);
  let open = $state(false);
  let busy = $state(false);

  async function read(): Promise<void> {
    reading = true;
    await browser.ensure();
    await browser.refresh();
    reading = false;
  }

  $effect(() => {
    void project.id;
    untrack(() => void read());
  });

  let profiles = $derived(browser.profiles);
  let chosen = $derived(browser.projectProfile(project.id));
  let current = $derived(profiles.find((p) => p.id === chosen) ?? null);
  let label = $derived(current ? visibleText(current.label) : t('settings.projects.browser.lastUsed'));

  async function pick(profile: string | null): Promise<void> {
    open = false;
    if (profile === chosen) return;
    // What could not be kept, the browser's store says in a notice.
    busy = true;
    await browser.setProjectProfile(project.id, profile);
    busy = false;
  }
</script>

<CardList
  label={t('settings.projects.browserGroup')}
  density="settings"
  data-settings-group="browser-profile"
>
  {#if browser.status === null && reading}
    <RowState label={t('settings.projects.browser')} row="browser-profile" busy />
  {:else if browser.status === null}
    <RowState
      label={t('settings.projects.browser')}
      row="browser-profile"
      failed=""
      onretry={() => void read()}
    />
  {:else}
    <SettingRow label={t('settings.projects.browser')} data-setting-row="browser-profile">
      <Menu.Root kind="pick" bind:open>
        <Menu.Trigger>
          {#snippet child({ props })}
            <Button
              {...props}
              variant="select"
              size="sm"
              chevron
              {busy}
              class="max-w-pick shrink-0"
              aria-label={t('settings.projects.browser.pick', { label })}
              data-browser-profile-select={current?.id ?? LAST}
            >
              <span class="flex min-w-0 items-center gap-2">
                {#if current}<BrowserProfileMark
                    label={current.label}
                    color={current.color}
                    {...signOf(current)}
                    size={18}
                  />{/if}
                <CutText text={label} />
              </span>
            </Button>
          {/snippet}
        </Menu.Trigger>
        <Menu.Content width={POP_WIDTH.sm} align="end" label={t('settings.projects.browser')}>
          <Menu.Picks value={current?.id ?? LAST} label={t('settings.projects.browser')}>
            <Menu.Pick value={LAST} onselect={() => void pick(null)}>
              {t('settings.projects.browser.lastUsed')}
            </Menu.Pick>
            {#each profiles as profile (profile.id)}
              <Menu.Pick value={profile.id} onselect={() => void pick(profile.id)}>
                {#snippet leading()}
                  <BrowserProfileMark
                    label={profile.label}
                    color={profile.color}
                    {...signOf(profile)}
                    size={18}
                  />
                {/snippet}
                {visibleText(profile.label)}
              </Menu.Pick>
            {/each}
          </Menu.Picks>
        </Menu.Content>
      </Menu.Root>
    </SettingRow>
  {/if}
</CardList>
