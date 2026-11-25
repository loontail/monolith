<script lang="ts">
  // Settings › General: the theme, the window (ADR 0027) and the notifications (AI-4).
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { app, settings } from '$lib/stores';
  import { THEMES, type Theme, type ThemeSetting } from '$lib/theme.svelte';
  import { cn } from '$lib/utils';
  import NotifyRows from './general/NotifyRows.svelte';
  import WindowRows from './general/WindowRows.svelte';

  const t = i18n.t;
  const themeLabel: Record<ThemeSetting, MessageKey> = {
    dark: 'settings.theme.dark',
    light: 'settings.theme.light',
    system: 'settings.theme.system',
  };

  let persisted = $derived(app.info?.storage === 'database');
</script>

{#snippet swatch(theme: ThemeSetting)}
  <span class="relative block h-[68px] overflow-hidden rounded-md border border-line" aria-hidden="true">
    {#if theme === 'system'}
      <span class="absolute inset-0 [clip-path:polygon(0_0,100%_0,0_100%)]">{@render mini('dark')}</span>
      <span class="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">
        {@render mini('light')}
      </span>
    {:else}
      {@render mini(theme)}
    {/if}
  </span>
{/snippet}

{#snippet mini(theme: Theme)}
  <!-- A themed subtree: the preview is drawn with the theme's own tokens. -->
  <span class="absolute inset-0 flex surface-ground" data-theme={theme}>
    <span class="w-[30%] border-r border-line surface-side">
      <span class="mx-2 mt-2.5 block h-1 rounded-full bg-muted"></span>
      <span class="mx-2 mt-1.5 block h-1 w-2/3 rounded-full bg-line-strong"></span>
    </span>
    <span class="flex flex-1 flex-col items-center justify-center gap-1.5 px-3">
      <span class="block h-1 w-1/2 rounded-full bg-muted"></span>
      <span
        class="flex h-4 w-full items-center justify-end rounded-xs border border-line-strong surface-card px-0.5"
      >
        <span class="size-2.5 rounded-xs bg-primary"></span>
      </span>
    </span>
  </span>
{/snippet}

<fieldset>
  <legend class="mb-3 text-base font-medium text-fg">{t('settings.theme')}</legend>
  <div class="grid max-w-[520px] grid-cols-3 gap-3">
    {#each THEMES as theme (theme)}
      <label
        class={cn(
          'group cursor-default rounded-md border border-line p-1.5 transition-colors hover:border-line-strong has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-primary',
          settings.theme === theme && 'border-fg hover:border-fg',
        )}
      >
        <input
          type="radio"
          name="theme"
          class="sr-only"
          value={theme}
          checked={settings.theme === theme}
          onchange={() => void settings.setTheme(theme)}
        />
        {@render swatch(theme)}
        <span class="flex items-center gap-2 px-1 pt-2 pb-0.5 text-base text-fg">
          <span
            class={cn(
              'grid size-3.5 place-items-center rounded-full border border-line-strong',
              settings.theme === theme && 'border-fg',
            )}
          >
            {#if settings.theme === theme}<span class="size-1.5 rounded-full bg-fg"></span>{/if}
          </span>
          {t(themeLabel[theme])}
        </span>
      </label>
    {/each}
  </div>
</fieldset>
<div class="mt-6 flex max-w-[520px] flex-col gap-6">
  <WindowRows />
  <NotifyRows />
</div>
<p class="mt-6 text-label text-faint">
  {persisted ? t('settings.saved') : t('settings.notPersisted')}
</p>
