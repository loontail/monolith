<script lang="ts">
  // Settings › Command line (docs/design/ui-sessions.md 5): the install sessions start, its
  // absolute path, version and the gate result (`cli_status`), plus every install found.
  // Monolith never installs, updates or patches the CLI; the user updates it themselves.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import RotateCw from '@lucide/svelte/icons/rotate-cw';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cli } from '$lib/stores';
  import { cn } from '$lib/utils';

  const t = i18n.t;
  $effect(() => {
    if (cli.available && !cli.info && !cli.loading && !cli.error) void cli.load();
  });
  let info = $derived(cli.info);
</script>

{#if !cli.available}
  <div class="flex items-start gap-3 rounded-md border border-line px-4 py-3.5">
    <SquareTerminal class="mt-0.5 size-4 shrink-0 text-muted" />
    <div>
      <p class="text-base font-medium text-fg">{t('settings.cli.status')}</p>
      <p class="mt-0.5 text-label leading-5 text-muted">{t('settings.cli.statusNote')}</p>
    </div>
  </div>
{:else if !info}
  <div class="flex items-center gap-2.5 rounded-md border border-line px-4 py-3.5 text-base text-muted">
    {#if cli.error}
      <CircleAlert class="size-4 shrink-0 text-error" />
      <span class="min-w-0 flex-1 select-text">{t('cli.error', { message: cli.error.message })}</span>
      <Button size="sm" variant="outline" onclick={() => void cli.load()}>
        <RotateCw />{t('cli.recheck')}
      </Button>
    {:else}
      <LoaderCircle class="size-4 animate-spin" />{t('cli.checking')}
    {/if}
  </div>
{:else}
  <div class="flex flex-col gap-4">
    <div
      class={cn(
        'flex items-start gap-3 rounded-md border px-4 py-3.5',
        info.meetsGate ? 'border-line' : 'border-error/35',
      )}
      data-cli-gate={info.meetsGate ? 'ok' : 'refused'}
    >
      {#if info.meetsGate}
        <CircleCheck class="mt-0.5 size-4 shrink-0 text-ok" />
      {:else}
        <CircleAlert class="mt-0.5 size-4 shrink-0 text-error" />
      {/if}
      <div class="min-w-0 flex-1">
        <p class="text-base font-medium text-fg">
          {info.meetsGate
            ? t('cli.ready')
            : info.selected || info.candidates.length > 0
              ? t('cli.belowGate')
              : t('cli.notFound')}
        </p>
        <dl class="mt-2 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-label">
          <dt class="text-muted">{t('cli.path')}</dt>
          <dd class="font-mono text-caption break-all text-fg select-text">{info.selected ?? '—'}</dd>
          <dt class="text-muted">{t('cli.version')}</dt>
          <dd class="font-mono text-caption text-fg select-text">
            {info.version ?? t('cli.unknownVersion')}
          </dd>
          <dt class="text-muted">{t('cli.required')}</dt>
          <dd class="font-mono text-caption text-fg select-text">
            {t('cli.atLeast', { version: info.gate })}
          </dd>
        </dl>
        {#if info.problem}
          <p class="mt-2 text-label text-error select-text">{info.problem}</p>
        {/if}
        {#if !info.meetsGate}
          <p class="mt-2 text-label leading-5 text-muted">{t('cli.howToUpdate')}</p>
        {/if}
      </div>
      <Button size="sm" variant="ghost" disabled={cli.loading} onclick={() => void cli.load()}>
        {#if cli.loading}<LoaderCircle class="animate-spin" />{:else}<RotateCw />{/if}{t('cli.recheck')}
      </Button>
    </div>

    {#if info.overrideActive}
      <p
        class="flex items-center gap-2 rounded-md border border-attention-fill/35 bg-attention-fill/8 px-3 py-2 text-label text-nav"
      >
        <FlaskConical class="size-3.5 shrink-0 text-attention" />{t('cli.override')}
      </p>
    {/if}

    {#if info.candidates.length > 0}
      <div>
        <h3 class="text-label mb-2 text-faint">{t('cli.candidates')}</h3>
        <ul class="divide-y divide-line overflow-hidden rounded-md border border-line">
          {#each info.candidates as candidate (candidate.path)}
            <li class="flex items-center gap-3 px-3.5 py-2.5">
              {#if candidate.meetsGate}
                <CircleCheck class="size-3.5 shrink-0 text-ok" />
              {:else}
                <CircleAlert class="size-3.5 shrink-0 text-attention" />
              {/if}
              <span class="min-w-0 flex-1">
                <span
                  class="block truncate font-mono text-caption text-fg select-text"
                  title={candidate.path}
                >
                  {candidate.path}
                </span>
                <span class="block text-caption text-muted">{candidate.source}</span>
              </span>
              <span class="shrink-0 font-mono text-caption text-muted">
                {candidate.version ?? t('cli.unknownVersion')}
              </span>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>
{/if}
