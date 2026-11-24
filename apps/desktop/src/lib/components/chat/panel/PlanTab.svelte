<script lang="ts">
  // The panel's Plan tab (brief 8.1; ux-patterns §2 item 5): the latest plan Claude asked to
  // approve, as a document, with Copy and "Export as Markdown". It comes from the chat's
  // events, so it stays after the answer and after a reload. Export writes only where the
  // user picks in the save dialog.
  import Check from '@lucide/svelte/icons/check';
  import ClipboardList from '@lucide/svelte/icons/clipboard-list';
  import Copy from '@lucide/svelte/icons/copy';
  import Download from '@lucide/svelte/icons/download';
  import { Button } from '$lib/components/ui/button/index.js';
  import { formatClock } from '$lib/chat/format';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import Markdown from '../../markdown/Markdown.svelte';
  import { exportMarkdown, planFileName } from './plan';
  import PanelEmpty from './PanelEmpty.svelte';
  import type { PanelTabProps } from './tabs';

  let { session }: PanelTabProps = $props();
  const t = i18n.t;

  let plan = $derived(session?.timeline.plan ?? null);
  let card = $derived(plan?.requestId ? sessions.card(plan.requestId) : undefined);
  let status = $derived.by((): MessageKey | null => {
    if (!card) return null;
    if (card.status === 'open' || card.status === 'sending') return 'panel.plan.status.open';
    if (card.status === 'answered')
      return card.answeredWith === 'keep-planning'
        ? 'panel.plan.status.declined'
        : 'panel.plan.status.approved';
    return 'panel.plan.status.closed';
  });

  let copied = $state(false);
  let saved = $state<'saved' | 'failed' | null>(null);

  async function copy(): Promise<void> {
    if (!plan) return;
    try {
      await navigator.clipboard.writeText(plan.text);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      // No clipboard access.
    }
  }

  async function save(): Promise<void> {
    if (!plan) return;
    const result = await exportMarkdown(plan.text, planFileName(plan.text));
    saved = result === 'cancelled' ? null : result;
    if (saved === 'saved') setTimeout(() => (saved = null), 2000);
  }
</script>

{#if !plan}
  <PanelEmpty icon={ClipboardList} text={t('panel.plan.empty')} />
{:else}
  <div class="flex min-h-0 flex-1 flex-col" data-plan-tab>
    <div class="flex shrink-0 flex-col gap-2 border-b border-border px-4 pt-2.5 pb-3">
      <p class="flex items-center gap-1.5 text-[12px] text-muted-foreground" data-plan-status>
        {#if status}<span class={status === 'panel.plan.status.open' ? 'text-state-attention' : 'text-body'}>
            {t(status)}
          </span><span class="text-faint">·</span>{/if}<span>
          {t('panel.plan.asOf', { time: formatClock(plan.ts) })}
        </span>
      </p>
      <div class="flex items-center gap-2">
        <Button size="sm" variant="outline" onclick={save} data-plan-export>
          <Download />{saved === 'saved' ? t('panel.plan.exported') : t('panel.plan.export')}
        </Button>
        <Button size="sm" variant="ghost" onclick={copy} data-plan-copy>
          {#if copied}<Check />{t('panel.plan.copied')}{:else}<Copy />{t('panel.plan.copy')}{/if}
        </Button>
      </div>
    </div>
    {#if saved === 'failed'}
      <p class="px-4 pt-2 text-[12px] text-state-error" role="alert">{t('panel.plan.exportFailed')}</p>
    {/if}
    <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3.5 select-text">
      <Markdown text={plan.text} compact />
    </div>
  </div>
{/if}
