<script lang="ts">
  // Settings › About: version, build, data folder, the non-affiliation notice and licences.
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { api } from '$lib/ipc/client';
  import { app, notices } from '$lib/stores';
  import ExternalLink from '../ExternalLink.svelte';
  import Mark from '../Mark.svelte';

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

<div class="mb-6 flex items-center gap-4" style:--mark-whorl="var(--card)">
  <span class="grid size-14 place-items-center rounded-2xl border border-border bg-hover">
    <Mark size={30} />
  </span>
  <div>
    <h2 class="text-[18px] leading-7 font-semibold text-foreground">{t('app.name')}</h2>
    <p class="text-[13px] text-muted-foreground">{t('about.tagline')}</p>
  </div>
</div>
{#if app.info}
  <dl class="mb-6 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2 text-[13px]">
    <dt class="text-muted-foreground">{t('about.version')}</dt>
    <dd class="font-mono text-[12.5px] text-foreground select-text">{app.info.version}</dd>
    <dt class="text-muted-foreground">{t('about.build')}</dt>
    <dd class="font-mono text-[12.5px] text-foreground select-text">
      {app.info.build.target} · {app.info.build.profile} · Tauri {app.info.build.tauriVersion}
    </dd>
    <dt class="text-muted-foreground">{t('about.webview')}</dt>
    <dd class="font-mono text-[12.5px] text-foreground select-text">
      {app.info.build.webviewVersion ?? t('about.unknown')}
    </dd>
    <dt class="text-muted-foreground">{t('about.dataFolder')}</dt>
    <dd class="font-mono text-[12.5px] break-all text-foreground select-text">
      {app.info.dataRoot}
    </dd>
    <dt class="text-muted-foreground">{t('about.storage')}</dt>
    <dd class="text-foreground">
      {app.info.storage === 'database' ? t('about.storage.database') : t('about.storage.memory')}
    </dd>
  </dl>
{/if}
<p
  class="mb-5 max-w-[560px] rounded-xl border border-border bg-hover px-4 py-3 text-[12.5px] leading-5 text-body select-text"
>
  {t('about.notice')}
</p>
<p class="mb-1 text-[12.5px] text-muted-foreground">
  {t('about.builtWith')}
  <ExternalLink href="https://tauri.app/" label="Tauri" />,
  <ExternalLink href="https://svelte.dev/" label="Svelte" />.
</p>
<p class="mb-6 text-[12.5px] text-muted-foreground">{t('about.license')}</p>
<Button variant="outline" onclick={() => void openLogs()}>
  <FolderOpen />
  {t('about.openLogs')}
</Button>
