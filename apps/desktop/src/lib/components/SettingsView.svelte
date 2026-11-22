<script lang="ts">
  import { i18n, LANGUAGE_NAMES, resolveLocale, type MessageKey } from '$lib/i18n/index.svelte';
  import type { LanguageSetting } from '$lib/i18n/index.svelte';
  import { app, settings, ui } from '$lib/stores';
  import { LANGUAGE_SETTINGS, THEMES, type ThemeSetting } from '$lib/stores/settings.svelte';
  import { SETTINGS_SECTIONS, type SettingsSection } from '$lib/stores/ui.svelte';
  import ExternalLink from './ExternalLink.svelte';
  import Icon from './Icon.svelte';
  import Mark from './Mark.svelte';

  const t = i18n.t;
  const sectionLabel: Record<SettingsSection, MessageKey> = {
    profiles: 'settings.profiles',
    vendors: 'settings.vendors',
    projectRules: 'settings.projectRules',
    notifications: 'settings.notifications',
    appearance: 'settings.appearance',
    performance: 'settings.performance',
    integrations: 'settings.integrations',
    experimental: 'settings.experimental',
    about: 'settings.about',
  };
  const placeholderBody: Partial<Record<SettingsSection, MessageKey>> = {
    profiles: 'settings.profiles.body',
    vendors: 'settings.vendors.body',
    projectRules: 'settings.projectRules.body',
    notifications: 'settings.notifications.body',
    performance: 'settings.performance.body',
    integrations: 'settings.integrations.body',
    experimental: 'settings.experimental.body',
  };
  const themeLabel: Record<ThemeSetting, MessageKey> = {
    dark: 'settings.theme.dark',
    light: 'settings.theme.light',
    system: 'settings.theme.system',
  };

  let osLanguage = $derived(LANGUAGE_NAMES[resolveLocale('system', app.info?.osLocale)]);
  let persisted = $derived(app.info?.storage === 'database');

  function languageLabel(language: LanguageSetting): string {
    return language === 'system'
      ? t('settings.language.systemWith', { language: osLanguage })
      : LANGUAGE_NAMES[language];
  }

  function onLanguageChange(event: Event & { currentTarget: HTMLSelectElement }): void {
    const value = LANGUAGE_SETTINGS.find((l) => l === event.currentTarget.value);
    if (value) void settings.setLanguage(value);
  }
</script>

<section class="settings" aria-labelledby="settings-title">
  <header class="top">
    <h1 id="settings-title">{t('settings.title')}</h1>
    <button type="button" class="close" aria-label={t('settings.close')} onclick={() => ui.closeSettings()}>
      <Icon name="close" />
      <kbd>Esc</kbd>
    </button>
  </header>

  <div class="body">
    <nav aria-label={t('settings.sections')}>
      {#each SETTINGS_SECTIONS as section (section)}
        <button
          type="button"
          aria-current={ui.section === section ? 'page' : undefined}
          onclick={() => (ui.section = section)}
        >
          {t(sectionLabel[section])}
        </button>
      {/each}
    </nav>

    <div class="content">
      <h2>{t(sectionLabel[ui.section])}</h2>

      {#if ui.section === 'appearance'}
        <fieldset class="field">
          <legend>{t('settings.theme')}</legend>
          <div class="themes">
            {#each THEMES as theme (theme)}
              <label class="theme-option" class:selected={settings.theme === theme}>
                <input
                  type="radio"
                  name="theme"
                  value={theme}
                  checked={settings.theme === theme}
                  onchange={() => settings.setTheme(theme)}
                />
                <span class="swatch" data-swatch={theme} aria-hidden="true">
                  <span></span><span></span><span></span>
                </span>
                <span>{t(themeLabel[theme])}</span>
              </label>
            {/each}
          </div>
        </fieldset>

        <div class="field">
          <label for="language-select" class="legend">{t('settings.language')}</label>
          <select id="language-select" value={settings.language} onchange={onLanguageChange}>
            {#each LANGUAGE_SETTINGS as language (language)}
              <option value={language}>{languageLabel(language)}</option>
            {/each}
          </select>
        </div>

        <p class="note">{persisted ? t('settings.saved') : t('settings.notPersisted')}</p>
      {:else if ui.section === 'about'}
        <div class="about">
          <div class="about-head">
            <Mark size={64} />
            <div>
              <p class="name">{t('app.name')}</p>
              <p class="tagline">{t('about.tagline')}</p>
            </div>
          </div>
          {#if app.info}
            <dl>
              <dt>{t('about.version')}</dt>
              <dd class="mono">{app.info.version}</dd>
              <dt>{t('about.build')}</dt>
              <dd class="mono">
                {app.info.build.target} · {app.info.build.profile} · Tauri {app.info.build.tauriVersion}
              </dd>
              <dt>{t('about.webview')}</dt>
              <dd class="mono">{app.info.build.webviewVersion ?? t('status.unknown')}</dd>
              <dt>{t('about.dataFolder')}</dt>
              <dd class="mono selectable">{app.info.dataRoot}</dd>
              <dt>{t('about.storage')}</dt>
              <dd>
                {app.info.storage === 'database' ? t('about.storage.database') : t('about.storage.memory')}
              </dd>
            </dl>
          {/if}
          <p class="notice">{t('about.notice')}</p>
          <p class="credits">
            {t('about.builtWith')}
            <ExternalLink href="https://tauri.app/" label="Tauri" />,
            <ExternalLink href="https://svelte.dev/" label="Svelte" />.
            {t('about.license')}
          </p>
        </div>
      {:else}
        <div class="coming">
          <span class="badge">{t('settings.comingNext')}</span>
          <p>{t(placeholderBody[ui.section] ?? 'settings.comingNext')}</p>
        </div>
      {/if}
    </div>
  </div>
</section>

<style>
  .settings {
    height: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg);
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 18px 28px 12px;
    border-bottom: 1px solid var(--border);
  }
  h1 {
    margin: 0;
    font-family: var(--font-display);
    font-size: var(--fs-xl);
    font-weight: 600;
  }
  .close {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text-muted);
  }
  .close:hover {
    background: var(--surface-hover);
    color: var(--text);
  }
  kbd {
    font-family: var(--font-mono);
    font-size: var(--fs-2xs);
    color: var(--text-faint);
  }

  .body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 200px 1fr;
  }
  nav {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 14px 10px;
    border-right: 1px solid var(--border);
    overflow-y: auto;
  }
  nav button {
    padding: 7px 12px;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text-muted);
    text-align: left;
  }
  nav button:hover {
    background: var(--surface-hover);
    color: var(--text);
  }
  nav button[aria-current='page'] {
    background: var(--surface-active);
    color: var(--text);
    box-shadow: inset 2px 0 0 var(--accent);
  }

  .content {
    padding: 22px 32px;
    overflow-y: auto;
    max-width: 720px;
  }
  h2 {
    margin: 0 0 18px;
    font-size: var(--fs-lg);
    font-weight: 600;
  }

  .field {
    margin: 0 0 22px;
    padding: 0;
    border: 0;
  }
  legend,
  .legend {
    display: block;
    margin-bottom: 10px;
    font-size: var(--fs-sm);
    font-weight: 600;
    color: var(--text-muted);
  }
  .themes {
    display: flex;
    gap: 10px;
  }
  .theme-option {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    width: 150px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    cursor: pointer;
  }
  .theme-option:hover {
    background: var(--surface-hover);
  }
  .theme-option.selected {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .theme-option:has(input:focus-visible) {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .theme-option input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  .swatch {
    display: grid;
    grid-template-columns: 1fr 2fr;
    grid-template-rows: 1fr 1fr;
    height: 56px;
    border-radius: var(--radius-sm);
    overflow: hidden;
    border: 1px solid var(--border);
  }
  .swatch span:first-child {
    grid-row: span 2;
  }
  .swatch[data-swatch='dark'] span:nth-child(1) {
    background: #0b1725;
  }
  .swatch[data-swatch='dark'] span:nth-child(2) {
    background: #08111c;
  }
  .swatch[data-swatch='dark'] span:nth-child(3) {
    background: linear-gradient(90deg, #ff6f61 30%, #08111c 30%);
  }
  .swatch[data-swatch='light'] span:nth-child(1) {
    background: #e2eaf1;
  }
  .swatch[data-swatch='light'] span:nth-child(2) {
    background: #eef3f7;
  }
  .swatch[data-swatch='light'] span:nth-child(3) {
    background: linear-gradient(90deg, #c8453a 30%, #eef3f7 30%);
  }
  .swatch[data-swatch='system'] span:nth-child(1) {
    background: linear-gradient(135deg, #0b1725 50%, #e2eaf1 50%);
  }
  .swatch[data-swatch='system'] span:nth-child(2) {
    background: linear-gradient(135deg, #08111c 50%, #eef3f7 50%);
  }
  .swatch[data-swatch='system'] span:nth-child(3) {
    background: linear-gradient(90deg, #ff6f61 15%, #c8453a 15% 30%, #eef3f7 30%);
  }

  select {
    min-width: 260px;
    padding: 6px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
  }
  .note {
    margin: 0;
    font-size: var(--fs-sm);
    color: var(--text-faint);
  }

  .coming {
    padding: 16px 18px;
    border: 1px dashed var(--border);
    border-radius: var(--radius-md);
    max-width: 560px;
  }
  .coming p {
    margin: 10px 0 0;
    color: var(--text-muted);
  }
  .badge {
    display: inline-block;
    padding: 1px 8px;
    border-radius: 999px;
    font-size: var(--fs-2xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--accent);
    background: var(--accent-soft);
  }

  .about {
    --mark-whorl: var(--bg);
  }
  .about-head {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 18px;
  }
  .name {
    margin: 0;
    font-family: var(--font-display);
    font-size: var(--fs-xl);
    font-weight: 600;
  }
  .tagline {
    margin: 2px 0 0;
    color: var(--text-muted);
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 6px 18px;
    margin: 0 0 18px;
    font-size: var(--fs-sm);
  }
  dt {
    color: var(--text-faint);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .selectable {
    user-select: text;
  }
  .notice {
    padding: 12px 14px;
    border-left: 2px solid var(--accent);
    background: var(--surface);
    border-radius: 0 var(--radius-md) var(--radius-md) 0;
    color: var(--text-muted);
    font-size: var(--fs-sm);
  }
  .credits {
    font-size: var(--fs-sm);
    color: var(--text-muted);
  }
</style>
