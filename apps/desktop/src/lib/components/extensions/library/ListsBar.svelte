<script lang="ts">
  // The line above the CLI's lists (W4-06): Load or Refresh (a click asks the CLI), when they
  // were read, what could not be read, and what changed outside Dardanus since the last time.
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { library } from '$lib/stores';
  import type { Snippet } from 'svelte';

  let { children }: { children?: Snippet } = $props();
  const t = i18n.t;

  const clock = (ms: number) =>
    new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  let names = $derived(
    [...library.changes].map(([id, change]) => `${id.replace(/^@/u, '')} (${t(`library.change.${change}`)})`),
  );
  const message = (code: string | null, text: string) =>
    code === 'trustRequired' ? t('library.trustRequired') : t('library.partFailed', { message: text });
</script>

<div class="mb-2 flex min-h-7 items-center gap-2">
  {@render children?.()}
  <span class="min-w-0 flex-1 truncate text-right text-[11.5px] text-muted-foreground" aria-live="polite">
    {#if library.listing}{t('library.loading')}
    {:else if library.stale}{t('library.stale')}
    {:else if library.lists}{t('library.asOf', { time: clock(library.lists.asOf) })}{/if}
  </span>
  <Button
    variant={library.lists ? 'ghost' : 'outline'}
    size="sm"
    class="h-6 px-2 text-[12px]"
    disabled={library.listing}
    onclick={(e) => void library.load(e)}
    data-library-load
  >
    {#if library.listing}<LoaderCircle class="size-3.5 animate-spin" />{:else}<RefreshCw
        class="size-3.5"
      />{/if}
    {t(library.lists ? 'library.refresh' : 'library.load')}
  </Button>
</div>

{#if library.listsError}
  <p class="mb-2 text-[12.5px] text-state-error" role="alert">
    {library.listsError.code === 'trustRequired'
      ? t('library.trustRequired')
      : t('library.listsFailed', { message: library.listsError.message })}
  </p>
{/if}
{#each library.lists?.problems ?? [] as problem (problem.part)}
  <p class="mb-2 text-[12.5px] text-state-attention" role="alert" data-list-problem={problem.part}>
    {message(problem.code, problem.message)}
  </p>
{/each}
{#if names.length > 0}
  <p class="mb-2 text-[12px] leading-5 text-state-attention" data-outside-changes>
    {t(library.changedDuringChat ? 'library.change.duringChat' : 'library.change.outside', {
      names: names.join(', '),
    })}
  </p>
{/if}
{#if !library.lists && !library.listing && !library.listsError}
  <p class="text-[12.5px] leading-5 text-muted-foreground" data-not-loaded>{t('library.notLoaded')}</p>
{/if}
