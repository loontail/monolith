<script lang="ts">
  // Settings › Editor and terminal › servers (W4-12): the pinned catalog with each server's
  // status, size and licence; Download, Remove, Check for updates; the opt-in startup check
  // (off by default). Opening it reads the manager's state only: no request leaves Monolith
  // until a click.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import HardDrive from '@lucide/svelte/icons/hard-drive';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sizeLabel } from '$lib/lsp/languages';
  import { errorText } from '$lib/lsp/store.svelte';
  import { lsp } from '$lib/stores';
  import ServerRow from './ServerRow.svelte';

  const t = i18n.t;

  $effect(() => {
    if (lsp.available && !lsp.overview && !lsp.loading && !lsp.error) void lsp.load();
  });

  let overview = $derived(lsp.overview);
  let servers = $derived(lsp.servers.filter((s) => s.kind === 'server'));
  let runtimes = $derived(lsp.servers.filter((s) => s.kind !== 'server'));
  let lastCheck = $derived(
    overview?.lastCheck
      ? t('lsp.lastCheck', {
          when: new Date(overview.lastCheck).toLocaleString(undefined, {
            dateStyle: 'medium',
            timeStyle: 'short',
          }),
        })
      : t('lsp.neverChecked'),
  );
</script>

{#if !lsp.available}
  <p class="rounded-md border border-line px-4 py-3.5 text-base text-muted">
    {t('lsp.unavailable')}
  </p>
{:else if !overview}
  <div class="flex items-center gap-2.5 rounded-md border border-line px-4 py-3.5 text-base text-muted">
    {#if lsp.error}
      <CircleAlert class="size-4 shrink-0 text-error" />
      <span class="min-w-0 flex-1 select-text">{t('lsp.loadFailed', { message: errorText(lsp.error) })}</span>
      <Button size="sm" variant="outline" onclick={() => void lsp.load()}>{t('lsp.retry')}</Button>
    {:else}
      <LoaderCircle class="size-4 animate-spin" />{t('lsp.loading')}
    {/if}
  </div>
{:else}
  <section class="flex flex-col gap-5" aria-label={t('lsp.section')}>
    <div class="flex items-start gap-3 rounded-md border border-line px-4 py-3">
      <ShieldCheck class="mt-0.5 size-4 shrink-0 text-muted" />
      <div class="min-w-0 flex-1 text-label leading-5">
        <p class="text-fg">{t('lsp.noNetwork')}</p>
        <p class="text-muted">
          {lastCheck}
          {#if overview.diskUse > 0}
            <span class="ml-1 inline-flex items-center gap-1">
              <HardDrive class="size-3" />{t('lsp.diskUse', { size: sizeLabel(overview.diskUse) })}
            </span>
          {/if}
        </p>
      </div>
      <Button size="sm" variant="outline" disabled={lsp.checking} onclick={(e) => void lsp.checkUpdates(e)}>
        {#if lsp.checking}<LoaderCircle class="animate-spin" />{t('lsp.checking')}{:else}<RefreshCw />{t(
            'lsp.checkUpdates',
          )}{/if}
      </Button>
    </div>

    <label class="flex items-start gap-2.5 px-1 text-label leading-5">
      <input
        type="checkbox"
        class="mt-[3px] size-3.5 accent-primary"
        checked={overview.checkOnStart}
        onchange={(e) => void lsp.setCheckOnStart(e.currentTarget.checked, e)}
      />
      <span>
        <span class="text-fg">{t('lsp.checkOnStart')}</span>
        <span class="block text-muted">{t('lsp.checkOnStartHint')}</span>
      </span>
    </label>

    <div>
      <h3 class="text-label mb-2 text-faint">{t('lsp.servers')}</h3>
      <ul class="divide-y divide-line overflow-hidden rounded-md border border-line">
        {#each servers as server (server.id)}
          <ServerRow {server} />
        {/each}
      </ul>
    </div>

    {#if runtimes.length > 0}
      <div>
        <h3 class="text-label mb-2 text-faint">{t('lsp.runtimes')}</h3>
        <ul class="divide-y divide-line overflow-hidden rounded-md border border-line">
          {#each runtimes as server (server.id)}
            <ServerRow {server} />
          {/each}
        </ul>
      </div>
    {/if}
  </section>
{/if}
