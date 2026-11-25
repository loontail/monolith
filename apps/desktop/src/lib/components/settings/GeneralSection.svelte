<script lang="ts">
  // Settings › General: the theme, the window (ADR 0027) and the notifications (AI-4).
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { app, settings } from '$lib/stores';
  import { THEMES, type ThemeSetting } from '$lib/stores/settings.svelte';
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
  <span class="relative block h-[68px] overflow-hidden rounded-lg border border-border" aria-hidden="true">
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

{#snippet mini(theme: 'dark' | 'light')}
  <span class={cn('absolute inset-0 flex', theme === 'dark' ? 'bg-black' : 'bg-white')}>
    <span
      class={cn(
        'w-[30%] border-r',
        theme === 'dark' ? 'border-white/8 bg-[#0a0a0a]' : 'border-black/8 bg-[#f7f7f7]',
      )}
    >
      <span class={cn('mx-2 mt-2.5 block h-1 rounded-full', theme === 'dark' ? 'bg-white/20' : 'bg-black/15')}
      ></span>
      <span
        class={cn(
          'mx-2 mt-1.5 block h-1 w-2/3 rounded-full',
          theme === 'dark' ? 'bg-white/12' : 'bg-black/10',
        )}
      ></span>
    </span>
    <span class="flex flex-1 flex-col items-center justify-center gap-1.5 px-3">
      <span class={cn('block h-1 w-1/2 rounded-full', theme === 'dark' ? 'bg-white/30' : 'bg-black/25')}
      ></span>
      <span
        class={cn(
          'flex h-4 w-full items-center justify-end rounded-[5px] border px-0.5',
          theme === 'dark' ? 'border-white/10 bg-[#0f0f0f]' : 'border-black/10 bg-white',
        )}
      >
        <span class={cn('size-2.5 rounded-full', theme === 'dark' ? 'bg-white' : 'bg-black')}></span>
      </span>
    </span>
  </span>
{/snippet}

<fieldset>
  <legend class="mb-1 text-[13px] font-medium text-foreground">{t('settings.theme')}</legend>
  <p class="mb-3 text-[12.5px] text-muted-foreground">{t('settings.themeHint')}</p>
  <div class="grid max-w-[520px] grid-cols-3 gap-3">
    {#each THEMES as theme (theme)}
      <label
        class={cn(
          'group cursor-default rounded-xl border border-border p-1.5 transition-colors duration-150 hover:border-border-strong has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
          settings.theme === theme && 'border-foreground/60 hover:border-foreground/60',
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
        <span class="flex items-center gap-2 px-1 pt-2 pb-0.5 text-[13px] text-foreground">
          <span
            class={cn(
              'grid size-3.5 place-items-center rounded-full border border-border-strong',
              settings.theme === theme && 'border-foreground',
            )}
          >
            {#if settings.theme === theme}<span class="size-1.5 rounded-full bg-foreground"></span>{/if}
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
<p class="mt-6 text-[12.5px] text-faint">
  {persisted ? t('settings.saved') : t('settings.notPersisted')}
</p>
