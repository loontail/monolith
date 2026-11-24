<script lang="ts">
  // Settings › Language servers › servers (W4-12): the pinned catalog with each server's
  // status, size and licence; Download, Remove, Check for updates; the opt-in startup check
  // (off by default). Opening it reads the manager's state only: no request leaves Dardanus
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
  <p class="rounded-xl border border-border px-4 py-3.5 text-[13px] text-muted-foreground">
    {t('lsp.unavailable')}
  </p>
{:else if !overview}
  <div
    class="flex items-center gap-2.5 rounded-xl border border-border px-4 py-3.5 text-[13px] text-muted-foreground"
  >
    {#if lsp.error}
      <CircleAlert class="size-4 shrink-0 text-state-error" />
      <span class="min-w-0 flex-1 select-text">{t('lsp.loadFailed', { message: errorText(lsp.error) })}</span>
      <Button size="sm" variant="outline" onclick={() => void lsp.load()}>{t('lsp.retry')}</Button>
    {:else}
      <LoaderCircle class="size-4 animate-spin" />{t('lsp.loading')}
    {/if}
  </div>
{:else}
  <section class="flex flex-col gap-5" aria-label={t('lsp.section')}>
    <div class="flex items-start gap-3 rounded-xl border border-border px-4 py-3">
      <ShieldCheck class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div class="min-w-0 flex-1 text-[12.5px] leading-5">
        <p class="text-foreground">{t('lsp.noNetwork')}</p>
        <p class="text-muted-foreground">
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

    <label class="flex items-start gap-2.5 px-1 text-[12.5px] leading-5">
      <input
        type="checkbox"
        class="mt-[3px] size-3.5 accent-foreground"
        checked={overview.checkOnStart}
        onchange={(e) => void lsp.setCheckOnStart(e.currentTarget.checked, e)}
      />
      <span>
        <span class="text-foreground">{t('lsp.checkOnStart')}</span>
        <span class="block text-muted-foreground">{t('lsp.checkOnStartHint')}</span>
      </span>
    </label>

    <div>
      <h3 class="eyebrow mb-2 text-faint">{t('lsp.servers')}</h3>
      <ul class="divide-y divide-border overflow-hidden rounded-xl border border-border">
        {#each servers as server (server.id)}
          <ServerRow {server} />
        {/each}
      </ul>
    </div>

    {#if runtimes.length > 0}
      <div>
        <h3 class="eyebrow mb-2 text-faint">{t('lsp.runtimes')}</h3>
        <ul class="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {#each runtimes as server (server.id)}
            <ServerRow {server} />
          {/each}
        </ul>
      </div>
    {/if}
  </section>
{/if}
