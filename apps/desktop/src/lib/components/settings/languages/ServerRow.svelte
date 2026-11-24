<script lang="ts">
  // One catalog entry in Settings › Language servers: name, version, languages, licence (with
  // the notice when it is off brief §12.4's list), source, size, status and its buttons. Every
  // button passes its click event on: the store refuses anything that is not the user's.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CircleArrowUp from '@lucide/svelte/icons/circle-arrow-up';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleDashed from '@lucide/svelte/icons/circle-dashed';
  import Download from '@lucide/svelte/icons/download';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import Trash from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import ExternalLink from '$lib/components/ExternalLink.svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { languageList, sizeLabel } from '$lib/lsp/languages';
  import { checksText, licenceNotice, rowStatus, statusText } from '$lib/lsp/model';
  import type { LspServer } from '$lib/lsp/port';
  import { lsp } from '$lib/stores';
  import { cn } from '$lib/utils';

  let { server }: { server: LspServer } = $props();

  const t = i18n.t;
  const VIA: Record<string, MessageKey> = {
    path: 'lsp.via.path',
    folder: 'lsp.via.folder',
    rustup: 'lsp.via.rustup',
    npmGlobal: 'lsp.via.npmGlobal',
  };

  let progress = $derived(lsp.progress[server.id]);
  let status = $derived(rowStatus(server, progress, lsp.failures[server.id]));
  let notice = $derived(licenceNotice(t, server));
  let runtime = $derived(server.runtime);
  let runtimeName = $derived(runtime ? (runtime.id === 'node' ? 'Node.js' : 'Java') : '');
  let isRuntime = $derived(server.kind !== 'server');
</script>

<li class="px-3.5 py-3" data-lsp-server={server.id} data-lsp-status={status.kind}>
  <div class="flex items-start gap-3">
    <span class="mt-0.5 shrink-0" aria-hidden="true">
      {#if status.kind === 'progress'}
        <LoaderCircle class="size-4 animate-spin text-muted-foreground" />
      {:else if status.kind === 'installed'}
        <CircleCheck class="size-4 text-state-done" />
      {:else if status.kind === 'update'}
        <CircleArrowUp class="size-4 text-state-attention" />
      {:else if status.kind === 'failed'}
        <CircleAlert class="size-4 text-state-error" />
      {:else}
        <CircleDashed class="size-4 text-faint" />
      {/if}
    </span>

    <div class="min-w-0 flex-1">
      <div class="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span class="text-[13px] font-medium text-foreground">{server.name}</span>
        <span class="font-mono text-[11.5px] text-muted-foreground select-text">
          {server.installed?.version ?? server.version}
        </span>
        {#if !isRuntime}
          <span class="truncate text-[12px] text-muted-foreground">{languageList(server.languages)}</span>
        {/if}
      </div>

      <p
        class="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] leading-5 text-muted-foreground"
      >
        <ExternalLink href={server.licenceUrl} label={server.licence} />
        <span aria-hidden="true">·</span>
        <span>
          {server.installed
            ? t('lsp.diskSize', { size: sizeLabel(server.installed.diskSize) })
            : t('lsp.downloadSize', { size: sizeLabel(server.downloadSize) })}
        </span>
      </p>
      <p class="truncate text-[12px] leading-5 text-muted-foreground" title={server.hosts.join(', ')}>
        {t('lsp.from', { source: server.sourceLabel })}
      </p>

      {#if isRuntime}
        <p class="mt-0.5 text-[12px] leading-5 text-muted-foreground">{t('lsp.runtimeFor')}</p>
      {/if}
      {#if server.note}
        <p class="mt-0.5 text-[12px] leading-5 text-muted-foreground">{server.note}</p>
      {/if}
      {#if runtime}
        <p
          class={cn(
            'mt-0.5 text-[12px] leading-5',
            runtime.ready ? 'text-muted-foreground' : 'text-state-attention',
          )}
        >
          {t(runtime.ready ? 'lsp.needs' : 'lsp.needsMissing', { runtime: runtimeName, min: runtime.min })}
        </p>
      {/if}
      {#if server.licenceNote}
        <p class="mt-0.5 text-[12px] leading-5 text-muted-foreground">{server.licenceNote}</p>
      {/if}

      {#if notice}
        <p
          class="mt-2 flex items-start gap-2 rounded-lg border border-state-attention/35 bg-state-attention/8 px-2.5 py-1.5 text-[12px] leading-5 text-body"
          data-lsp-notice
        >
          <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-state-attention" />
          <span>{notice}</span>
        </p>
      {/if}

      {#each server.found as found (found.path)}
        <div class="mt-1.5 flex items-center gap-2 text-[12px] leading-5 text-muted-foreground">
          <span class="shrink-0">{t('lsp.found', { via: t(VIA[found.via] ?? 'lsp.via.path') })}</span>
          <span
            class="min-w-0 flex-1 truncate text-left font-mono text-[11.5px] select-text [direction:rtl]"
            title={found.path}
          >
            <bdi>{found.path}</bdi>
          </span>
          {#if lsp.usesInstalled(server, found.path)}
            <span class="shrink-0 text-[11.5px] text-state-done">{t('lsp.inUse')}</span>
          {:else if !isRuntime}
            <Button size="sm" variant="ghost" onclick={(e) => void lsp.useInstalled(server, found, e)}>
              {t('lsp.useInstalled')}
            </Button>
          {/if}
        </div>
      {/each}

      {#if status.kind === 'progress'}
        <div class="mt-2 h-1 overflow-hidden rounded-full bg-hover" aria-hidden="true">
          <div
            class="h-full rounded-full bg-foreground/70 transition-[width] duration-150"
            style:width="{status.percent}%"
          ></div>
        </div>
      {/if}
      {#if status.kind === 'update' && server.update?.kind === 'available' && server.update.verifiable}
        <p class="mt-1 text-[11.5px] leading-5 text-muted-foreground">{t('lsp.notReviewed')}</p>
      {/if}
      {#if server.installed || status.kind === 'notInstalled'}
        <p class="mt-0.5 text-[11.5px] leading-5 text-faint">{checksText(t, server)}</p>
      {/if}
    </div>

    <div class="flex shrink-0 flex-col items-end gap-1.5">
      <span
        class={cn(
          'text-[12px] whitespace-nowrap',
          status.kind === 'failed' ? 'max-w-[180px] truncate text-state-error' : 'text-muted-foreground',
          status.kind === 'update' && 'text-state-attention',
        )}
        role={status.kind === 'failed' ? 'alert' : undefined}
        title={status.kind === 'failed' ? status.message : undefined}
      >
        {statusText(t, status)}
      </span>
      <div class="flex items-center gap-1">
        {#if status.kind === 'progress'}
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('lsp.cancelNamed', { name: server.name })}
            onclick={(e) => void lsp.cancel(server.id, e)}
          >
            <X />{t('lsp.cancel')}
          </Button>
        {:else if status.kind === 'update' && status.verifiable}
          <Button size="sm" variant="outline" onclick={(e) => void lsp.installUpdate(server.id, e)}>
            <Download />{t('lsp.installUpdate', { version: status.version })}
          </Button>
        {:else if !server.installed && server.available}
          <Button
            size="sm"
            variant="outline"
            aria-label={t('lsp.downloadNamed', { name: server.name })}
            onclick={(e) => void lsp.install(server.id, e)}
          >
            <Download />{status.kind === 'failed' ? t('lsp.retry') : t('lsp.download')}
          </Button>
        {/if}
        {#if server.installed && status.kind !== 'progress'}
          {#if status.kind === 'failed'}
            <Button size="sm" variant="outline" onclick={(e) => void lsp.install(server.id, e)}>
              {t('lsp.reinstall')}
            </Button>
          {/if}
          <Button
            size="sm"
            variant="ghost"
            class="hover:text-destructive"
            aria-label={t('lsp.removeNamed', { name: server.name })}
            onclick={(e) => void lsp.remove(server.id, e)}
          >
            <Trash />{t('lsp.remove')}
          </Button>
        {/if}
      </div>
    </div>
  </div>
</li>
