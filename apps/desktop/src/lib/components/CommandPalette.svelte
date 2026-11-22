<script lang="ts">
  import { filterCommands, type Command } from '$lib/commands';
  import { i18n, LANGUAGE_NAMES, type MessageKey } from '$lib/i18n/index.svelte';
  import { SHORTCUT_LABELS } from '$lib/keys';
  import { settings, ui } from '$lib/stores';
  import { LANGUAGE_SETTINGS, THEMES, type ThemeSetting } from '$lib/stores/settings.svelte';
  import { PANES, type Pane } from '$lib/stores/ui.svelte';
  import Icon from './Icon.svelte';

  const t = i18n.t;
  const themeLabel: Record<ThemeSetting, MessageKey> = {
    dark: 'settings.theme.dark',
    light: 'settings.theme.light',
    system: 'settings.theme.system',
  };
  const paneLabel: Record<Pane, MessageKey> = {
    changes: 'dock.changes',
    files: 'dock.files',
    plan: 'dock.plan',
    tasks: 'dock.tasks',
    usage: 'dock.usage',
    terminal: 'dock.terminal',
  };

  let dialog: HTMLDialogElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();
  let query = $state('');
  let active = $state(0);

  let commands = $derived.by((): Command[] => [
    {
      id: 'settings',
      label: t('cmd.openSettings'),
      hint: SHORTCUT_LABELS.settings,
      run: () => ui.openSettings(),
    },
    { id: 'about', label: t('cmd.openAbout'), run: () => ui.openSettings('about') },
    ...THEMES.map((theme) => ({
      id: `theme-${theme}`,
      label: t('cmd.theme', { name: t(themeLabel[theme]) }),
      run: () => void settings.setTheme(theme),
    })),
    ...LANGUAGE_SETTINGS.map((language) => ({
      id: `language-${language}`,
      label: t('cmd.language', {
        name: language === 'system' ? t('settings.language.system') : LANGUAGE_NAMES[language],
      }),
      run: () => void settings.setLanguage(language),
    })),
    ...PANES.map((pane) => ({
      id: `pane-${pane}`,
      label: t('cmd.togglePane', { pane: t(paneLabel[pane]) }),
      run: () => ui.togglePane(pane),
    })),
  ]);
  let matches = $derived(filterCommands(commands, query));

  $effect(() => {
    if (!dialog) return;
    if (ui.paletteOpen && !dialog.open) {
      query = '';
      active = 0;
      dialog.showModal();
      input?.focus();
    }
    if (!ui.paletteOpen && dialog.open) dialog.close();
  });

  function run(command: Command | undefined): void {
    if (!command) return;
    ui.paletteOpen = false;
    command.run();
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      active = matches.length === 0 ? 0 : (active + 1) % matches.length;
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      active = matches.length === 0 ? 0 : (active - 1 + matches.length) % matches.length;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(matches[active]);
    }
  }
</script>

<dialog
  bind:this={dialog}
  class="palette"
  aria-label={t('palette.title')}
  onclose={() => (ui.paletteOpen = false)}
>
  <div class="field">
    <Icon name="command" />
    <input
      bind:this={input}
      bind:value={query}
      oninput={() => (active = 0)}
      {onkeydown}
      type="text"
      placeholder={t('palette.placeholder')}
      spellcheck="false"
      autocomplete="off"
      role="combobox"
      aria-expanded="true"
      aria-controls="palette-list"
      aria-activedescendant={matches[active] ? `cmd-${matches[active].id}` : undefined}
    />
  </div>
  <ul id="palette-list" role="listbox" aria-label={t('palette.title')}>
    {#each matches as command, index (command.id)}
      <!-- Keyboard use goes through the combobox input (arrows, Enter) above. -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li
        id="cmd-{command.id}"
        role="option"
        aria-selected={index === active}
        class:active={index === active}
        onmousemove={() => (active = index)}
        onclick={() => run(command)}
      >
        <span>{command.label}</span>
        {#if command.hint}<kbd>{command.hint}</kbd>{/if}
      </li>
    {/each}
  </ul>
  {#if matches.length === 0}
    <p class="none" role="status">{t('palette.empty')}</p>
  {/if}
  <p class="footer">{t('palette.footer')}</p>
</dialog>

<style>
  .palette {
    width: min(560px, calc(100vw - 48px));
    margin-top: 12vh;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow);
    overflow: hidden;
  }
  .palette::backdrop {
    background: var(--backdrop);
  }
  .field {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 14px;
    border-bottom: 1px solid var(--border);
    color: var(--text-faint);
  }
  input {
    flex: 1;
    border: 0;
    background: transparent;
    font-size: var(--fs-lg);
    user-select: text;
  }
  input::placeholder {
    color: var(--text-faint);
  }
  input:focus-visible {
    outline: none;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 6px;
    max-height: 320px;
    overflow-y: auto;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 7px 10px;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  li.active {
    background: var(--surface-hover);
    box-shadow: inset 2px 0 0 var(--accent);
  }
  ul:empty {
    display: none;
  }
  .none {
    margin: 0;
    padding: 13px 16px;
    color: var(--text-faint);
  }
  kbd {
    font-family: var(--font-mono);
    font-size: var(--fs-2xs);
    color: var(--text-faint);
  }
  .footer {
    margin: 0;
    padding: 8px 14px;
    border-top: 1px solid var(--border);
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
</style>
