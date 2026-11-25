<script lang="ts">
  // One language of Settings, Editor and terminal (accounts-settings.md 2.8): installed or found it has its
  // switch, else what there is to do about it. Every click hands its event on: the store refuses
  // one that is not the user's.
  import { Button, ProgressBar, SettingRow, Switch } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { megabytes } from '$lib/lsp/languages';
  import type { LspPhase } from '$lib/lsp/port';
  import { links, lsp } from '$lib/stores';
  import { activeLsp } from '$lib/workspace/lsp/active.svelte';
  import type { LanguageRow, RowButton } from '$lib/workspace/lsp/rows';

  let { row, oninstall }: { row: LanguageRow; oninstall: () => void } = $props();

  const t = i18n.t;
  const LABEL: Readonly<Record<RowButton, MessageKey>> = {
    install: 'settings.editor.install',
    update: 'settings.editor.update',
    tryAgain: 'ui.tryAgain',
    remove: 'settings.editor.remove',
    howTo: 'settings.editor.howTo',
    restart: 'ui.tryAgain',
  };
  const QUIET: readonly RowButton[] = ['install', 'howTo'];
  const PHASE: Readonly<Record<LspPhase, MessageKey>> = {
    downloading: 'settings.editor.phase.downloading',
    verifying: 'settings.editor.phase.verifying',
    installing: 'settings.editor.phase.installing',
    done: 'settings.editor.phase.installing',
  };

  /** The switch's own click: its handler gets only what it became. */
  let pressed: MouseEvent | null = null;

  /** What is said of it besides the bar. */
  let progress = $derived.by(() => {
    const p = row.progress;
    if (!p) return null;
    const percent = p.total > 0 ? (p.received / p.total) * 100 : 0;
    const text =
      p.phase === 'downloading' && p.total > 0
        ? t('settings.editor.part', { received: megabytes(p.received), total: megabytes(p.total) })
        : t(PHASE[p.phase]);
    return { percent, text };
  });

  function press(event: MouseEvent): void {
    const id = row.id;
    switch (row.button) {
      case 'install':
        oninstall();
        break;
      case 'update':
      case 'tryAgain':
        void lsp.install(id, event);
        break;
      case 'remove':
        void lsp.remove(id, event);
        break;
      case 'restart':
        void activeLsp.clients?.restartLanguage(id, event);
        break;
      case 'howTo':
        if (row.view.needs) void links.request(row.view.needs.page);
    }
  }
</script>

<SettingRow
  label={row.name}
  detail={row.detail?.text}
  detailTone={row.detail?.tone}
  data-setting-row={row.id}
  data-language-row={row.id}
  data-language-state={row.progress ? 'installing' : row.view.state}
  data-measure="language-row"
>
  {#if progress}
    <span class="flex items-center gap-[9px]">
      <ProgressBar value={progress.percent} tone="muted" width={120} label={progress.text} />
      <span class="text-label text-muted tabular-nums" role="status">{progress.text}</span>
    </span>
    <Button
      variant="ghost"
      size="sm"
      aria-label={t('settings.editor.of', { action: t('ui.cancel'), language: row.name })}
      onclick={(e: MouseEvent) => void lsp.cancel(row.id, e)}
    >
      {t('ui.cancel')}
    </Button>
  {:else}
    {#if row.button}
      <Button
        variant={QUIET.includes(row.button) ? 'quiet' : 'ghost'}
        size="sm"
        aria-label={t('settings.editor.of', { action: t(LABEL[row.button]), language: row.name })}
        onclick={press}
      >
        {t(LABEL[row.button])}
      </Button>
    {/if}
    {#if row.on !== null}
      <Switch
        checked={row.on}
        busy={row.id in lsp.switching}
        data-measure="setting-switch"
        onclickcapture={(e: MouseEvent) => (pressed = e)}
        onchange={(on) => {
          if (pressed) void lsp.set(row.id, on, pressed);
        }}
      />
    {/if}
  {/if}
</SettingRow>
