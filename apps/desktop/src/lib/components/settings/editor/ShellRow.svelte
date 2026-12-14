<script lang="ts">
  // The shell of new terminals: the ones found on this computer, by name (Windows' on
  // Windows, zsh, bash, fish and PowerShell on a Mac). One that was chosen and is gone, or
  // was chosen on the other system, is said so; a terminal then starts the default one.
  import { onMount } from 'svelte';
  import { Select, Spinner } from '@monolith/design-system';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { settings } from '$lib/stores';
  import { shellPort, type ShellKind, type ShellsView } from '$lib/terminal/shells';
  import Late from '../Late.svelte';
  import RowState from '../RowState.svelte';
  import SettingLine from '../SettingLine.svelte';

  const t = i18n.t;
  const NAMES: Readonly<Record<ShellKind, MessageKey>> = {
    pwsh: 'settings.editor.shell.pwsh',
    windowsPowerShell: 'settings.editor.shell.windowsPowerShell',
    cmd: 'settings.editor.shell.cmd',
    gitBash: 'settings.editor.shell.gitBash',
    wsl: 'settings.editor.shell.wsl',
    zsh: 'settings.editor.shell.zsh',
    bash: 'settings.editor.shell.bash',
    fish: 'settings.editor.shell.fish',
  };

  let view = $state.raw<ShellsView | null>(null);
  let failed = $state<string | null>(null);

  async function read(): Promise<void> {
    failed = null;
    const result = await shellPort().detect();
    if (result.status === 'ok') view = result.data;
    else failed = result.error.message;
  }
  onMount(() => void read());

  let items = $derived(
    (view?.shells ?? []).map((shell) => ({
      value: shell.kind,
      label: shell.distribution
        ? t('settings.editor.shell.distribution', { name: shell.distribution })
        : t(NAMES[shell.kind]),
    })),
  );
  /** The shell a new terminal starts; null: the chosen one is gone, or there is none. */
  let value = $derived.by<ShellKind | null>(() => {
    const chosen = settings.get('terminal.defaultShell');
    const kind = chosen === 'auto' ? (view?.default ?? null) : chosen;
    return items.some((item) => item.value === kind) ? kind : null;
  });
</script>

{#if failed !== null}
  <RowState label={t('settings.editor.shell')} row="terminal-shell" {failed} onretry={() => void read()} />
{:else}
  <SettingLine setting="terminal.defaultShell" row="terminal-shell" label={t('settings.editor.shell')}>
    {#if view}
      <Select
        {value}
        {items}
        label={t('settings.editor.shell')}
        placeholder={t('settings.editor.shell.gone')}
        tone={value === null ? 'attention' : undefined}
        onchange={(kind) => void settings.set('terminal.defaultShell', kind)}
      />
    {:else}
      <Late><Spinner /></Late>
    {/if}
  </SettingLine>
{/if}
