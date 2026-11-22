<script lang="ts">
  import { i18n } from '$lib/i18n/index.svelte';
  import { SHORTCUT_LABELS } from '$lib/keys';
  import { ui } from '$lib/stores';
  import Icon from './Icon.svelte';
  import Mark from './Mark.svelte';

  const t = i18n.t;
</script>

<section class="session-area" aria-labelledby="session-empty-title">
  <div class="empty">
    <Mark size={132} unfurl />
    <h1 id="session-empty-title">{t('session.empty.title')}</h1>
    <p>{t('session.empty.body')}</p>
    <div class="actions">
      <button type="button" onclick={() => (ui.paletteOpen = true)}>
        <Icon name="command" />
        <span>{t('session.empty.palette')}</span>
        <kbd>{SHORTCUT_LABELS.palette}</kbd>
      </button>
      <button type="button" onclick={() => ui.openSettings()}>
        <Icon name="settings" />
        <span>{t('session.empty.settings')}</span>
        <kbd>{SHORTCUT_LABELS.settings}</kbd>
      </button>
    </div>
  </div>
</section>

<style>
  .session-area {
    height: 100%;
    display: grid;
    place-items: center;
    padding: 32px;
    background: radial-gradient(1200px 600px at 50% 115%, var(--accent-soft), transparent 60%), var(--bg);
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    max-width: 420px;
  }
  h1 {
    margin: 26px 0 6px;
    font-family: var(--font-display);
    font-size: var(--fs-xl);
    font-weight: 600;
    letter-spacing: 0.005em;
  }
  p {
    margin: 0;
    color: var(--text-muted);
  }
  .actions {
    display: flex;
    gap: 10px;
    margin-top: 22px;
  }
  button {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
  }
  button:hover {
    background: var(--surface-hover);
  }
  kbd {
    font-family: var(--font-mono);
    font-size: var(--fs-2xs);
    color: var(--text-faint);
  }
</style>
