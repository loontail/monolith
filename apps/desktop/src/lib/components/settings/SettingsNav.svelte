<script lang="ts">
  // The menu of the Settings window: a vertical list of tabs. The mouse switches as its button goes
  // down (NavRow); Up, Down, Home and End switch at once; Enter and Right go into the page.
  import { NavRow } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SettingsSection } from '$lib/settings/sections';
  import { SETTINGS } from './sections';

  let {
    section,
    onselect,
    onenter,
  }: { section: SettingsSection; onselect: (section: SettingsSection) => void; onenter: () => void } =
    $props();

  const t = i18n.t;
  const groups = [0, 1, 2, 3].map((group) => SETTINGS.filter((entry) => entry.group === group));

  let list = $state<HTMLElement>();

  function go(to: number): void {
    const entry = SETTINGS[to];
    if (!entry) return;
    onselect(entry.id);
    list?.querySelector<HTMLElement>(`[data-section="${entry.id}"]`)?.focus();
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const at = SETTINGS.findIndex((entry) => entry.id === section);
    const last = SETTINGS.length - 1;
    const moves: Record<string, () => void> = {
      ArrowDown: () => go(at === last ? 0 : at + 1),
      ArrowUp: () => go(at === 0 ? last : at - 1),
      Home: () => go(0),
      End: () => go(last),
      ArrowRight: onenter,
      Enter: onenter,
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    move();
  }
</script>

<!-- Rows stand 2 px apart, so two lit ones never touch; groups 16. -->
<!-- svelte-ignore a11y_interactive_supports_focus (its tabs have the focus) -->
<div
  bind:this={list}
  role="tablist"
  aria-orientation="vertical"
  aria-label={t('settings.sections')}
  class="grid gap-4"
  {onkeydown}
>
  {#each groups as group, i (i)}
    {#if group.length > 0}
      <div class="grid gap-0.5" role="presentation">
        {#each group as entry (entry.id)}
          {@const open = entry.id === section}
          <NavRow
            id="settings-tab-{entry.id}"
            role="tab"
            aria-selected={open}
            aria-controls={open ? 'settings-page' : undefined}
            aria-current={undefined}
            tabindex={open ? 0 : -1}
            icon={entry.icon}
            iconSize={16}
            label={t(entry.label)}
            selected={open}
            data-section={entry.id}
            data-measure="settings-nav-row"
            onclick={() => onselect(entry.id)}
          />
        {/each}
      </div>
    {/if}
  {/each}
</div>
