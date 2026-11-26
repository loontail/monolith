<script lang="ts">
  // Exactly what a plugin's or a marketplace's change runs (context-tools.md 2.8; D5): the command and
  // its folder, what it writes, whether Claude Code may go online, the marketplace's publisher; and a
  // command the marketplace declares, which runs only after its own click.
  import { CodeBlock } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { MessageKey } from '$lib/i18n/index.svelte';
  import { commandLine, TIER_KEY } from '$lib/tools/catalog';
  import type { LibraryPreview, MarketplaceTier, ShownCommand } from '$lib/tools/port';

  let {
    preview,
    shown = null,
    tier = null,
  }: { preview: LibraryPreview; shown?: ShownCommand | null; tier?: MarketplaceTier | null } = $props();

  const t = i18n.t;
  let writes = $derived(preview.writes.map((w) => t(`tools.write.${w}` as MessageKey)).join(', '));
</script>

<div class="grid min-w-0 gap-2.5" data-tools-review>
  {#if shown}
    <p data-tools-shown>
      {t('tools.shown.body', { marketplace: shown.marketplace ?? '', plugin: shown.pluginId ?? '' })}
    </p>
    <CodeBlock code={shown.command} />
    {#if shown.hiddenCharacters}<p class="text-attention">{t('tools.shown.hidden')}</p>{/if}
    {#if shown.truncated}<p class="text-error">{t('tools.shown.truncated')}</p>{/if}
  {/if}
  <p class="text-muted">
    {preview.folderPath ? t('tools.review.in', { path: preview.folderPath }) : t('tools.review.account')}
  </p>
  <CodeBlock code={commandLine(preview)} data-command-line />
  <p class="text-muted">{t('tools.review.writes', { files: writes })}</p>
  {#if preview.network}<p class="text-muted">{t('tools.review.network')}</p>{/if}
  {#if tier}<p class="text-muted" data-tools-tier={tier}>{t(TIER_KEY[tier])}</p>{/if}
  {#if preview.policyLocked}<p class="text-error" role="alert">{t('tools.locked')}</p>{/if}
</div>
