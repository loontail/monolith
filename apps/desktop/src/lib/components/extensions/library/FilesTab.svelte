<script lang="ts">
  // Skills, agents, commands and workflows, and output styles as files (W4-06): read from the
  // account's and the project's folders when the library opens; read-only.
  import { i18n } from '$lib/i18n/index.svelte';
  import type { MessageKey } from '$lib/i18n/index.svelte';
  import type { ExtensionFile } from '$lib/library/port';
  import { scopeKey } from '$lib/library/model';
  import { library } from '$lib/stores';

  let { kinds }: { kinds: readonly string[] } = $props();
  const t = i18n.t;

  const SOURCES = ['project', 'parent', 'personal', 'synced'] as const;
  const FLAGS: Readonly<Record<string, MessageKey>> = {
    allowedTools: 'library.flag.allowedTools',
    hooks: 'library.flag.hooks',
    injected: 'library.flag.injected',
    contextFork: 'library.flag.contextFork',
    mcpServers: 'library.flag.mcpServers',
    permissionMode: 'library.flag.permissionMode',
    modelInvocationOff: 'library.flag.modelInvocationOff',
    badHeader: 'library.flag.badHeader',
    tooLarge: 'library.flag.tooLarge',
    link: 'library.flag.link',
  };
  const clock = (ms: number) =>
    new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

  let files = $derived(library.opened?.files ?? null);
  let groups = $derived(
    SOURCES.map((source) => ({
      source,
      rows: (files?.files ?? []).filter((f) => f.source === source && kinds.includes(f.kind)),
    })).filter((g) => g.rows.length > 0),
  );
  const flagText = (f: ExtensionFile) => f.flags.map((x) => (FLAGS[x] ? t(FLAGS[x]) : x)).join(' · ');

  /** A skill's state, or the picked output style, as a settings file says. */
  function override(f: ExtensionFile): string | null {
    const s = (files?.switches ?? []).find((x) =>
      f.kind === 'skill'
        ? x.key === 'skillOverrides' && x.name === f.name
        : f.kind === 'outputStyle' && x.key === 'outputStyle' && x.value === f.name,
    );
    if (!s) return null;
    const key = scopeKey(s.scope);
    const scope = key ? t(key) : s.scope;
    return t('library.override', { state: f.kind === 'skill' ? s.value : t('library.plugin.on'), scope });
  }
</script>

{#if files}
  <p class="mb-2 text-right text-[11.5px] text-muted-foreground">
    {t('library.files.readAt', { time: clock(files.at) })}
  </p>
  {#if files.unreadable.length > 0}
    <p class="mb-2 text-[12px] text-state-attention">
      {t('library.files.unreadable', { names: files.unreadable.join(', ') })}
    </p>
  {/if}
  {#each groups as group (group.source)}
    <section class="mb-3" data-files-source={group.source}>
      <h3 class="mb-1 text-[12px] font-medium text-muted-foreground">{t(`library.files.${group.source}`)}</h3>
      <ul class="divide-y divide-border overflow-hidden rounded-lg border border-border">
        {#each group.rows as f (f.path)}
          {@const state = override(f)}
          <li class="px-3 py-1.5" data-file-row={f.name} title={f.path}>
            <p class="flex items-baseline gap-1.5 text-[12.5px]">
              <span class="truncate font-medium text-foreground">{f.name}</span>
              {#if f.kind === 'workflow'}
                <span class="shrink-0 text-[11px] text-faint">{t('library.files.workflow')}</span>
              {/if}
              {#if state}<span class="shrink-0 text-[11px] text-body">{state}</span>{/if}
              <span class="min-w-0 flex-1 truncate text-right text-[11px] text-state-attention">
                {flagText(f)}
              </span>
            </p>
            {#if f.description}
              <p class="truncate text-[11.5px] leading-4.5 text-muted-foreground" title={f.description}>
                {f.description}
              </p>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {:else}
    <p class="py-2 text-[12.5px] text-muted-foreground">{t('library.files.none')}</p>
  {/each}
  {#if files.truncated}<p class="text-[12px] text-muted-foreground">{t('library.files.truncated')}</p>{/if}
{/if}
