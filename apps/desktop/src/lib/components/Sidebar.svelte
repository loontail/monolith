<script lang="ts">
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { SHORTCUT_LABELS } from '$lib/keys';
  import { groupSessions, safeColor } from '$lib/sessions';
  import { app, ui } from '$lib/stores';
  import { FILTERS, type Filter } from '$lib/stores/ui.svelte';
  import Icon from './Icon.svelte';
  import Mark from './Mark.svelte';

  const t = i18n.t;
  const filterLabel: Record<Filter, MessageKey> = {
    account: 'sidebar.filter.account',
    vendor: 'sidebar.filter.vendor',
    status: 'sidebar.filter.status',
  };

  let groups = $derived(groupSessions(app.sessions, ui.search));
  let inboxCount = $derived(app.sessions.reduce((n, s) => n + s.openInteractions, 0));
  let backgroundCount = $derived(
    app.sessions.filter((s) => !s.session.archived && s.session.status.state === 'background').length,
  );
  let archivedCount = $derived(app.sessions.filter((s) => s.session.archived).length);
</script>

<aside class="sidebar" aria-label={t('sidebar.label')}>
  <header class="brand">
    <Mark size={24} />
    <span class="wordmark">{t('app.name')}</span>
  </header>

  <div class="new">
    <button class="new-session" type="button" disabled aria-describedby="new-session-hint">
      <Icon name="plus" />
      <span>{t('sidebar.newSession')}</span>
      <kbd>Ctrl+Shift+N</kbd>
    </button>
    <p id="new-session-hint" class="hint">{t('sidebar.newSessionHint')}</p>
  </div>

  <label class="search">
    <Icon name="search" />
    <span class="visually-hidden">{t('sidebar.search')}</span>
    <input type="search" placeholder={t('sidebar.search')} bind:value={ui.search} spellcheck="false" />
  </label>

  <div class="chips" role="group" aria-label={t('sidebar.filters')}>
    {#each FILTERS as filter (filter)}
      <button
        type="button"
        class="chip"
        aria-pressed={ui.filters[filter]}
        onclick={() => ui.toggleFilter(filter)}
      >
        {t(filterLabel[filter])}
      </button>
    {/each}
  </div>

  <nav class="nav">
    <button type="button" class="nav-item">
      <Icon name="inbox" />
      <span>{t('sidebar.inbox')}</span>
      <span class="count" class:live={inboxCount > 0}>{inboxCount}</span>
    </button>
  </nav>

  <section class="sessions" aria-labelledby="sessions-heading">
    <h2 id="sessions-heading" class="eyebrow">{t('sidebar.sessions')}</h2>
    {#if groups.length > 0}
      {#each groups as group (group.projectPath)}
        <div class="group">
          <h3 class="group-name" title={group.projectPath}>{group.name}</h3>
          <ul>
            {#each group.items as item (item.session.id)}
              <li>
                <button type="button" class="session" data-state={item.session.status.state}>
                  <span class="status-dot" aria-hidden="true"></span>
                  <span class="title">{item.session.title}</span>
                  <span
                    class="profile"
                    style:--profile-color={safeColor(item.profileColor)}
                    title={item.profileLabel}
                  ></span>
                  {#if item.runningSubagents > 0}
                    <span class="count live">{item.runningSubagents}</span>
                  {/if}
                </button>
              </li>
            {/each}
          </ul>
        </div>
      {/each}
    {:else if ui.search.trim() !== '' && app.sessions.length > 0}
      <p class="empty-note">{t('sidebar.noMatches', { query: ui.search.trim() })}</p>
    {:else}
      <div class="empty">
        <p class="empty-title">{t('sidebar.empty.title')}</p>
        <p class="empty-body">{t('sidebar.empty.body')}</p>
      </div>
    {/if}
  </section>

  <nav class="nav bottom">
    <button type="button" class="nav-item">
      <Icon name="background" />
      <span>{t('sidebar.background')}</span>
      <span class="count">{backgroundCount}</span>
    </button>
    <button type="button" class="nav-item">
      <Icon name="archive" />
      <span>{t('sidebar.archived')}</span>
      <span class="count">{archivedCount}</span>
    </button>
    <button
      type="button"
      class="nav-item"
      aria-current={ui.view === 'settings' ? 'page' : undefined}
      onclick={() => (ui.view === 'settings' ? ui.closeSettings() : ui.openSettings())}
    >
      <Icon name="settings" />
      <span>{t('sidebar.settings')}</span>
      <kbd>{SHORTCUT_LABELS.settings}</kbd>
    </button>
  </nav>
</aside>

<style>
  .sidebar {
    grid-area: sidebar;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg-sidebar);
    border-right: 1px solid var(--border);
    --mark-whorl: var(--bg-sidebar);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 14px 16px 10px;
  }
  .wordmark {
    font-family: var(--font-display);
    font-size: var(--fs-lg);
    font-weight: 600;
    letter-spacing: 0.02em;
  }

  .new {
    padding: 4px 12px 10px;
  }
  .new-session {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px 10px;
    border: 1px dashed var(--border);
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text-muted);
  }
  .new-session span {
    flex: 1;
    text-align: left;
  }
  .hint {
    margin: 6px 2px 0;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }

  kbd {
    font-family: var(--font-mono);
    font-size: var(--fs-2xs);
    color: var(--text-faint);
    padding: 1px 5px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .search {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 12px;
    padding: 0 10px;
    height: 30px;
    border-radius: var(--radius-md);
    background: var(--surface);
    border: 1px solid transparent;
    color: var(--text-faint);
  }
  .search:focus-within {
    border-color: var(--focus);
  }
  .search input {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    font-size: var(--fs-sm);
    user-select: text;
  }
  .search input::placeholder {
    color: var(--text-faint);
  }
  .search input:focus-visible {
    outline: none;
  }

  .chips {
    display: flex;
    gap: 6px;
    padding: 10px 12px 6px;
  }
  .chip {
    padding: 2px 10px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--text-muted);
    font-size: var(--fs-xs);
  }
  .chip:hover {
    background: var(--surface-hover);
  }
  .chip[aria-pressed='true'] {
    border-color: var(--accent);
    color: var(--accent);
    background: var(--accent-soft);
  }

  .nav {
    display: flex;
    flex-direction: column;
    padding: 4px 8px;
  }
  .nav.bottom {
    border-top: 1px solid var(--border);
    padding: 6px 8px 8px;
  }
  .nav-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text-muted);
    text-align: left;
  }
  .nav-item span:not(.count) {
    flex: 1;
  }
  .nav-item:hover {
    background: var(--surface-hover);
    color: var(--text);
  }
  .nav-item[aria-current='page'] {
    background: var(--surface-active);
    color: var(--text);
  }

  .count {
    min-width: 20px;
    padding: 0 6px;
    border-radius: 999px;
    font-family: var(--font-mono);
    font-size: var(--fs-2xs);
    line-height: 18px;
    text-align: center;
    color: var(--text-faint);
    background: var(--surface);
  }
  .count.live {
    color: var(--on-accent);
    background: var(--accent);
  }

  .sessions {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 8px 8px 12px;
  }
  .eyebrow {
    margin: 6px 8px 8px;
    font-size: var(--fs-2xs);
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--text-faint);
  }
  .group-name {
    margin: 10px 8px 4px;
    font-size: var(--fs-xs);
    font-weight: 600;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .session {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 5px 8px;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    text-align: left;
  }
  .session:hover {
    background: var(--surface-hover);
  }
  .session .title {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--text-faint);
  }
  .session[data-state='working'] .status-dot {
    background: var(--ok);
  }
  .session[data-state='blocked'] .status-dot {
    background: var(--accent);
  }
  .profile {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    background: var(--profile-color);
  }

  .empty {
    margin: 4px 8px;
    padding: 14px 12px;
    border-radius: var(--radius-md);
    border: 1px dashed var(--border);
  }
  .empty-title {
    margin: 0 0 4px;
    color: var(--text-muted);
    font-weight: 600;
  }
  .empty-body,
  .empty-note {
    margin: 0;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .empty-note {
    margin: 4px 8px;
  }
</style>
