<script lang="ts">
  // Settings › Terminal (W3-15): the shell new terminals start, and what a terminal is. The
  // list of installed shells is a read (`shells_detect`: file checks only); nothing starts
  // from here.
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, settings } from '$lib/stores';
  import { SHELL_SETTINGS, type ShellSetting } from '$lib/stores/settings.svelte';
  import { shellNameKey } from '$lib/terminal/names';
  import { shellPort, type ShellsView } from '$lib/terminal/shells';
  import { cn } from '$lib/utils';

  const t = i18n.t;
  let view = $state<ShellsView | null>(null);
  let persisted = $derived(app.info?.storage === 'database');

  $effect(() => {
    let live = true;
    void shellPort()
      .detect()
      .then((result) => {
        if (live && result.status === 'ok') view = result.data;
      });
    return () => {
      live = false;
    };
  });

  function programOf(option: ShellSetting): string | null {
    if (option === 'auto') return null;
    return view?.shells.find((s) => s.kind === option)?.program ?? null;
  }

  function installed(option: ShellSetting): boolean {
    return option === 'auto' || !view || programOf(option) !== null;
  }
</script>

<fieldset data-setting="default-shell">
  <legend class="mb-1 text-[13px] font-medium text-foreground">{t('settings.terminal.shell')}</legend>
  <p class="mb-3 text-[12.5px] text-muted-foreground">{t('settings.terminal.shellHint')}</p>
  <div class="flex max-w-[560px] flex-col overflow-hidden rounded-xl border border-border">
    {#each SHELL_SETTINGS as option, i (option)}
      {@const available = installed(option)}
      {@const program = programOf(option)}
      <label
        class={cn(
          'flex items-center gap-3 px-4 py-2.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-ring',
          i > 0 && 'border-t border-border',
          !available && 'opacity-50',
        )}
      >
        <input
          type="radio"
          name="default-shell"
          class="sr-only"
          value={option}
          disabled={!available}
          checked={settings.defaultShell === option}
          onchange={() => void settings.setDefaultShell(option)}
        />
        <span
          class={cn(
            'grid size-3.5 shrink-0 place-items-center rounded-full border border-border-strong',
            settings.defaultShell === option && 'border-foreground',
          )}
        >
          {#if settings.defaultShell === option}<span class="size-1.5 rounded-full bg-foreground"></span>{/if}
        </span>
        <span class="min-w-0 flex-1">
          <span class="block text-[13px] text-foreground">
            {option === 'auto' ? t('settings.terminal.auto') : t(shellNameKey(option))}
          </span>
          <span class="block truncate text-[12px] text-muted-foreground">
            {#if option === 'auto'}
              {t('settings.terminal.autoHint')}
            {:else if program}
              {program}
            {:else if view}
              {t('settings.terminal.missing')}
            {/if}
          </span>
        </span>
      </label>
    {/each}
  </div>
</fieldset>

<section class="mt-6 max-w-[560px]">
  <h3 class="mb-2 text-[13px] font-medium text-foreground">{t('settings.terminal.rules')}</h3>
  <ul class="flex list-disc flex-col gap-1.5 pl-5 text-[12.5px] leading-5 text-muted-foreground">
    <li>{t('settings.terminal.environment')}</li>
    <li>{t('settings.terminal.claude')}</li>
    <li>{t('settings.terminal.exit')}</li>
    <li>{t('settings.terminal.output')}</li>
  </ul>
</section>
<p class="mt-6 text-[12.5px] text-faint">
  {persisted ? t('settings.saved') : t('settings.notPersisted')}
</p>
