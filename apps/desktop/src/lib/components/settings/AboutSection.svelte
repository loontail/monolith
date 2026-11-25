<script lang="ts">
  // Settings › About: version, build, data folder, the problems of the app that are not in the strip
  // over the content (shell.md 2.16), the non-affiliation notice and licences.
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import { Notice } from '$lib/components/ui';
  import { Button } from '$lib/components/ui/button/index.js';
  import { TriangleAlert } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { api } from '$lib/ipc/client';
  import { app, notices, problems } from '$lib/stores';
  import ExternalLink from '../ExternalLink.svelte';
  import Mark from '../Mark.svelte';
  import ProblemAction from '../shell/ProblemAction.svelte';

  const t = i18n.t;

  async function openLogs(): Promise<void> {
    try {
      const result = await api.openLogsFolder();
      if (result.status === 'error')
        notices.push('error', t('project.error.reveal', { message: result.error.message }));
    } catch (e) {
      notices.push('error', t('project.error.reveal', { message: String(e) }));
    }
  }
</script>

<div class="mb-6 flex items-center gap-4">
  <span class="grid size-14 place-items-center rounded-xl border border-line bg-hover">
    <Mark size={30} />
  </span>
  <div>
    <h2 class="text-page text-fg">{t('app.name')}</h2>
    <p class="text-base text-muted">{t('about.tagline')}</p>
  </div>
</div>
{#if app.info}
  <dl class="mb-6 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2 text-base">
    <dt class="text-muted">{t('about.version')}</dt>
    <dd class="font-mono text-code text-fg select-text">{app.info.version}</dd>
    <dt class="text-muted">{t('about.build')}</dt>
    <dd class="font-mono text-code text-fg select-text">
      {app.info.build.target} · {app.info.build.profile} · Tauri {app.info.build.tauriVersion}
    </dd>
    <dt class="text-muted">{t('about.webview')}</dt>
    <dd class="font-mono text-code text-fg select-text">
      {app.info.build.webviewVersion ?? t('about.unknown')}
    </dd>
    <dt class="text-muted">{t('about.dataFolder')}</dt>
    <dd class="font-mono text-code break-all text-fg select-text">
      {app.info.dataRoot}
    </dd>
    <dt class="text-muted">{t('about.storage')}</dt>
    <dd class="text-fg">
      {app.info.storage === 'database' ? t('about.storage.database') : t('about.storage.memory')}
    </dd>
  </dl>
{/if}
{#if problems.about.length > 0}
  <section class="mb-6 grid max-w-[560px] gap-2" aria-labelledby="about-problems" data-about-problems>
    <h3 id="about-problems" class="font-semibold text-fg">{t('about.problems')}</h3>
    {#each problems.about as problem (problem.id)}
      {#snippet act()}<ProblemAction action={problem.action} size="sm" variant="ghost" />{/snippet}
      <Notice
        icon={TriangleAlert}
        tone="attention"
        actions={problem.action ? act : undefined}
        data-problem={problem.id}
      >
        <span class="select-text">{t(problem.key, problem.params)}</span>
      </Notice>
    {/each}
  </section>
{/if}
<p
  class="mb-5 max-w-[560px] rounded-md border border-line bg-hover px-4 py-3 text-label leading-5 text-nav select-text"
>
  {t('about.notice')}
</p>
<p class="mb-1 text-label text-muted">
  {t('about.builtWith')}
  <ExternalLink href="https://tauri.app/" label="Tauri" />,
  <ExternalLink href="https://svelte.dev/" label="Svelte" />.
</p>
<p class="mb-6 text-label text-muted">{t('about.license')}</p>
<Button variant="outline" onclick={() => void openLogs()}>
  <FolderOpen />
  {t('about.openLogs')}
</Button>
