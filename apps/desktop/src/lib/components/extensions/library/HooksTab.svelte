<script lang="ts">
  // Hooks the settings files declare (W4-06): per file and event how many commands, and the
  // first one's program name; never its arguments. Read-only.
  import { i18n } from '$lib/i18n/index.svelte';
  import { scopeKey } from '$lib/library/model';
  import { library } from '$lib/stores';

  const t = i18n.t;
  let hooks = $derived(library.opened?.files.hooks ?? []);
  const scopeText = (scope: string) => {
    const key = scopeKey(scope);
    return key ? t(key) : scope;
  };
</script>

{#if library.opened}
  {#if hooks.length === 0}
    <p class="py-2 text-label text-muted">{t('library.hooks.none')}</p>
  {:else}
    <ul
      class="divide-y divide-line overflow-hidden rounded-md border border-line"
      aria-label={t('library.tab.hooks')}
    >
      {#each hooks as hook (`${hook.scope}\n${hook.event}`)}
        <li class="flex items-baseline gap-2 px-3 py-1.5 text-label" data-hook-row={hook.event}>
          <span class="truncate font-medium text-fg">{hook.event}</span>
          <span class="min-w-0 flex-1 truncate text-caption text-muted">
            {hook.program ?? ''}
          </span>
          <span class="shrink-0 text-caption text-muted">{scopeText(hook.scope)}</span>
          <span class="shrink-0 text-caption text-faint">
            {hook.count === 1
              ? t('library.hooks.count.one')
              : t('library.hooks.count', { count: hook.count })}
          </span>
        </li>
      {/each}
    </ul>
  {/if}
  <p class="mt-2 text-caption text-muted">{t('library.hooks.note')}</p>
{/if}
