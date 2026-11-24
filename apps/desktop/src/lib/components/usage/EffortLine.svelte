<script lang="ts">
  // The effort the chat picked against the one its CLI applies (`get_settings`
  // `applied.effort`, read by an open Usage view or the launch): "capped at …" when the CLI
  // runs a lower level (P27, cli-features A11). Shows nothing until the CLI said.
  import { EFFORT_LABEL } from '$lib/chat/composer';
  import { effortGap } from '$lib/chat/usage';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chipView } from '$lib/stores/options.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import type { Effort } from '$lib/runtime/types';
  import { cn } from '$lib/utils';

  let { session, class: className }: { session: LiveSession; class?: string } = $props();
  const t = i18n.t;

  let view = $derived(chipView(session, false));
  let applied = $derived(session.effective?.effort ?? null);
  let gap = $derived(effortGap(view.effort, view.ultracode, session.effective));
  const label = (level: Effort | 'ultracode'): string =>
    t(EFFORT_LABEL[level === 'ultracode' ? 'xhigh' : level]);
</script>

{#if applied}
  <p class={cn('flex flex-wrap items-baseline gap-x-1.5 text-[12.5px]', className)} data-effort-line>
    <span class="text-muted-foreground">{t('usage.effort')}</span>
    {#if view.effort}
      <span class="text-foreground">{label(view.effort)}</span>
      {#if gap}
        <span
          class={cn(gap.kind === 'capped' ? 'text-state-attention' : 'text-muted-foreground')}
          data-effort-gap={gap.kind}
        >
          · {t(gap.kind === 'capped' ? 'usage.effort.capped' : 'usage.effort.differs', {
            level: label(gap.level),
          })}
        </span>
      {/if}
    {:else}
      <span class="text-foreground">{t('usage.effort.applied', { level: label(applied) })}</span>
    {/if}
  </p>
{/if}
