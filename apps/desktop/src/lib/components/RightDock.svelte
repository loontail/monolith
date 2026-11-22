<script lang="ts">
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';
  import { PANES, type Pane } from '$lib/stores/ui.svelte';
  import Icon from './Icon.svelte';

  const t = i18n.t;
  const label: Record<Pane, MessageKey> = {
    changes: 'dock.changes',
    files: 'dock.files',
    plan: 'dock.plan',
    tasks: 'dock.tasks',
    usage: 'dock.usage',
    terminal: 'dock.terminal',
  };
  const placeholder: Record<Pane, MessageKey> = {
    changes: 'dock.placeholder.changes',
    files: 'dock.placeholder.files',
    plan: 'dock.placeholder.plan',
    tasks: 'dock.placeholder.tasks',
    usage: 'dock.placeholder.usage',
    terminal: 'dock.placeholder.terminal',
  };
</script>

<div class="dock">
  {#if ui.panes.length > 0}
    <div class="panes">
      {#each ui.panes as pane (pane)}
        <section class="pane" aria-labelledby="pane-{pane}">
          <header>
            <Icon name={pane} />
            <h2 id="pane-{pane}">{t(label[pane])}</h2>
            <button
              type="button"
              class="close"
              aria-label={t('dock.close', { pane: t(label[pane]) })}
              onclick={() => ui.togglePane(pane)}
            >
              <Icon name="close" size={14} />
            </button>
          </header>
          <div class="placeholder">
            <p>{t(placeholder[pane])}</p>
            <p class="note">{t('dock.placeholder.note')}</p>
          </div>
        </section>
      {/each}
    </div>
  {/if}

  <div class="rail" role="toolbar" aria-label={t('dock.label')} aria-orientation="vertical">
    {#each PANES as pane (pane)}
      <button
        type="button"
        aria-pressed={ui.isPaneOpen(pane)}
        aria-label={t(label[pane])}
        title={t(label[pane])}
        onclick={() => ui.togglePane(pane)}
      >
        <Icon name={pane} size={17} />
      </button>
    {/each}
  </div>
</div>

<style>
  .dock {
    grid-area: dock;
    display: flex;
    min-height: 0;
    border-left: 1px solid var(--border);
    background: var(--bg-sidebar);
  }

  .panes {
    width: var(--pane-w);
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-right: 1px solid var(--border);
  }
  .pane {
    flex: 1 1 0;
    min-height: 120px;
    display: flex;
    flex-direction: column;
    border-bottom: 1px solid var(--border);
  }
  .pane:last-child {
    border-bottom: 0;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px 8px 12px;
    color: var(--text-muted);
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: var(--fs-sm);
    font-weight: 600;
    color: var(--text);
  }
  .close {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-faint);
  }
  .close:hover {
    background: var(--surface-hover);
    color: var(--text);
  }
  .placeholder {
    flex: 1;
    margin: 0 12px 12px;
    padding: 14px;
    border: 1px dashed var(--border);
    border-radius: var(--radius-md);
    color: var(--text-muted);
    font-size: var(--fs-sm);
    overflow: auto;
  }
  .placeholder p {
    margin: 0;
  }
  .placeholder .note {
    margin-top: 6px;
    color: var(--text-faint);
    font-size: var(--fs-xs);
  }

  .rail {
    width: var(--rail-w);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 10px 0;
  }
  .rail button {
    position: relative;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text-faint);
  }
  .rail button:hover {
    background: var(--surface-hover);
    color: var(--text);
  }
  .rail button[aria-pressed='true'] {
    color: var(--accent);
    background: var(--accent-soft);
  }
  .rail button[aria-pressed='true']::before {
    content: '';
    position: absolute;
    left: -6px;
    top: 8px;
    bottom: 8px;
    width: 2px;
    border-radius: 2px;
    background: var(--accent);
  }
</style>
