<script lang="ts">
  // Settings › Editor and terminal › by language (W4-10): per language, code intelligence on or
  // off, format on save (off by default), and which server runs (W4-12's choice: Automatic,
  // a downloaded server, an installed one detection found, or a custom program). Every change
  // is a click; nothing here downloads or starts anything.
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { languageName } from '$lib/lsp/languages';
  import { type Choice, lspPort } from '$lib/lsp/port';
  import { errorText } from '$lib/lsp/store.svelte';
  import { lsp, notices } from '$lib/stores';
  import { languageSettings } from '$lib/workspace/lsp/settings.svelte';

  const t = i18n.t;

  $effect(() => {
    void languageSettings.load();
  });

  let overview = $derived(lsp.overview);
  let languages = $derived(
    [...(overview?.languages ?? [])].sort((a, b) => languageName(a.id).localeCompare(languageName(b.id))),
  );
  /** The language whose Custom inputs are open. */
  let custom = $state<string | null>(null);
  let program = $state('');
  let args = $state('');

  interface Option {
    value: string;
    label: string;
    choice: Choice | null;
  }

  function options(languageId: string): Option[] {
    const lang = overview?.languages.find((l) => l.id === languageId);
    if (!lang) return [];
    const out: Option[] = [{ value: 'auto', label: t('intel.settings.automatic'), choice: null }];
    for (const id of lang.servers) {
      const s = lsp.server(id);
      if (!s) continue;
      out.push({
        value: `managed:${id}`,
        label: t(s.installed ? 'intel.settings.managed' : 'intel.settings.managedMissing', { name: s.name }),
        choice: { kind: 'managed', server: id },
      });
      for (const f of s.found)
        out.push({
          value: `installed:${id}:${f.path}`,
          label: t('intel.settings.installed', { name: s.name, path: f.path }),
          choice: { kind: 'installed', server: id, path: f.path },
        });
    }
    out.push({ value: 'custom', label: t('intel.settings.custom'), choice: null });
    return out;
  }

  function current(languageId: string): string {
    const c = overview?.languages.find((l) => l.id === languageId)?.choice;
    if (!c) return custom === languageId ? 'custom' : 'auto';
    if (c.kind === 'managed') return `managed:${c.server}`;
    if (c.kind === 'installed') return `installed:${c.server}:${c.path}`;
    return 'custom';
  }

  async function choose(languageId: string, choice: Choice | null): Promise<void> {
    const r = await lspPort().setChoice(languageId, choice);
    if (r.status === 'error') notices.push('error', errorText(r.error));
    await lsp.load();
  }

  function onselect(languageId: string, event: Event & { currentTarget: HTMLSelectElement }): void {
    if (!event.isTrusted) return;
    const value = event.currentTarget.value;
    if (value === 'custom') {
      custom = languageId;
      const c = overview?.languages.find((l) => l.id === languageId)?.choice;
      program = c?.kind === 'custom' ? c.program : '';
      args = c?.kind === 'custom' ? c.args.join(' ') : '';
      return;
    }
    custom = null;
    const option = options(languageId).find((o) => o.value === value);
    void choose(languageId, option?.choice ?? null);
  }

  function saveCustom(languageId: string, event: MouseEvent): void {
    if (!event.isTrusted || !program.trim()) return;
    const list = args.match(/"[^"]*"|\S+/gu)?.map((a) => a.replace(/^"|"$/gu, '')) ?? [];
    void choose(languageId, { kind: 'custom', program: program.trim(), args: list }).then(
      () => (custom = null),
    );
  }
</script>

{#if overview}
  <section class="flex flex-col gap-3" aria-label={t('intel.settings.title')} data-language-features>
    <div>
      <h3 class="text-base font-medium text-fg">{t('intel.settings.title')}</h3>
      <p class="text-label leading-5 text-muted">{t('intel.settings.body')}</p>
    </div>
    {#if languages.length === 0}
      <p class="text-label text-muted">{t('intel.settings.none')}</p>
    {:else}
      <div class="divide-y divide-line rounded-md border border-line">
        {#each languages as lang (lang.id)}
          {@const on = languageSettings.enabled(lang.id)}
          <div class="flex flex-col gap-2 px-4 py-2.5 text-label" data-language={lang.id}>
            <div class="flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <span class="w-28 shrink-0 font-medium text-nav">{languageName(lang.id)}</span>
              <label class="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  class="size-3.5 accent-primary"
                  checked={on}
                  onchange={(e) =>
                    void languageSettings.set(lang.id, { enabled: e.currentTarget.checked }, e)}
                />
                {t('intel.settings.enabled')}
              </label>
              <label class="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  class="size-3.5 accent-primary"
                  disabled={!on}
                  checked={languageSettings.formatOnSave(lang.id)}
                  onchange={(e) =>
                    void languageSettings.set(lang.id, { formatOnSave: e.currentTarget.checked }, e)}
                />
                {t('intel.settings.formatOnSave')}
              </label>
              <label class="flex min-w-0 flex-1 items-center gap-1.5">
                <span class="shrink-0 text-muted">{t('intel.settings.server')}</span>
                <select
                  class="h-7 min-w-0 flex-1 rounded-sm border border-line-strong surface-card px-1.5 text-caption text-fg outline-none focus:border-fg"
                  value={current(lang.id)}
                  disabled={!on}
                  onchange={(e) => onselect(lang.id, e)}
                >
                  {#each options(lang.id) as o (o.value)}
                    <option value={o.value}>{o.label}</option>
                  {/each}
                </select>
              </label>
            </div>
            {#if custom === lang.id}
              <div class="flex flex-wrap items-center gap-2 pl-[7.25rem]">
                <input
                  class="h-7 min-w-[260px] flex-1 rounded-sm border border-line-strong surface-card px-2 font-mono text-caption text-fg outline-none focus:border-fg"
                  placeholder={t('intel.settings.customProgram')}
                  bind:value={program}
                />
                <input
                  class="h-7 min-w-[160px] flex-1 rounded-sm border border-line-strong surface-card px-2 font-mono text-caption text-fg outline-none focus:border-fg"
                  placeholder={t('intel.settings.customArgs')}
                  bind:value={args}
                />
                <Button size="sm" variant="secondary" onclick={(e) => saveCustom(lang.id, e)}>
                  {t('intel.settings.customSave')}
                </Button>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </section>
{/if}
