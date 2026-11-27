<script lang="ts">
  // The effort chip and its menu (docs/design/redesign/chat.md 2.10): Default, the model's levels in
  // its order, and Ultracode last where the model has it. Picking a level turns Ultracode off. The
  // chip says what the CLI applies ("Medium"); a picked level it caps says so in the tooltip ("High,
  // capped"). Not shown for a model without levels.
  import { Button, Menu, Tip } from '$lib/components/ui';
  import { Gauge } from '$lib/components/ui/icons';
  import { EFFORT_LABEL } from '$lib/chat/composer';
  import { effortLevels, ultracodeBlock } from '$lib/chat/models';
  import { effortGap } from '$lib/chat/usage';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { EffectiveSettings, Effort, EffortSettings, ModelInfo } from '$lib/runtime/types';
  import { Cut } from './cut.svelte';
  import { composerWidth, NARROW } from './width';

  let {
    model,
    effort,
    ultracode,
    effective = null,
    tools = null,
    pending = false,
    later = false,
    disabled = false,
    side = 'top',
    onpick,
  }: {
    /** The model's catalog row. */
    model: ModelInfo | null;
    effort: Effort | null;
    ultracode: boolean;
    /** What the CLI reports it applies. */
    effective?: EffectiveSettings | null;
    /** The running CLI's tools (Ultracode needs workflows); null before it said. */
    tools?: readonly string[] | null;
    pending?: boolean;
    later?: boolean;
    disabled?: boolean;
    side?: 'top' | 'bottom';
    onpick: (settings: EffortSettings) => void;
  } = $props();

  const t = i18n.t;
  const ULTRACODE = 'ultracode';
  const DEFAULT = 'default';

  let levels = $derived(effortLevels(model));
  // What the running CLI says counts for the model it runs, not for a pick on its way.
  let canUltracode = $derived(
    ultracodeBlock(model, tools, pending ? null : (effective?.ultracodeAvailable ?? null)) === null,
  );
  let value = $derived(ultracode ? ULTRACODE : (effort ?? DEFAULT));
  /** Picked, but the model does not have it: it stays off, and the chip says what applies. */
  let off = $derived(ultracode && !canUltracode);
  let applied = $derived(effective?.effort && effective.effort !== 'ultracode' ? effective.effort : null);
  /** What the CLI applies, else what is picked. */
  let shown = $derived(applied ?? effort);
  let label = $derived(
    ultracode && !off ? t('effort.ultracode') : shown ? t(EFFORT_LABEL[shown]) : t('effort.default'),
  );
  let gap = $derived(effortGap(effort, ultracode, effective ?? null));
  const width = composerWidth();
  /** The chip shows its icon only, or less of its name than it has: its name is in its tooltip. */
  let narrow = $derived(width() < NARROW.effort);
  const cut = new Cut();
  let tip = $derived(
    later
      ? t('composer.later')
      : off
        ? t('effort.ultracode.off')
        : gap?.kind === 'capped' && effort
          ? t('effort.capped', { level: t(EFFORT_LABEL[effort]) })
          : narrow || cut.value
            ? label
            : '',
  );

  function pick(next: string): void {
    if (next === ULTRACODE) onpick({ effort, ultracode: true });
    else onpick({ effort: next === DEFAULT ? null : (next as Effort), ultracode: false });
  }
</script>

{#if levels.length > 0}
  <Menu.Root kind="pick">
    <Menu.Trigger {disabled}>
      {#snippet child({ props })}
        <Tip text={tip}>
          {#snippet children({ props: tipProps })}
            <Button
              {...props}
              {...tipProps}
              variant="ghost"
              size="chip"
              icon={Gauge}
              chevron
              busy={pending}
              class="min-w-0 shrink @max-[560px]/composer:shrink-0"
              aria-label={t('effort.chip', { effort: label })}
              data-chip="effort"
            >
              <span class="min-w-0 truncate @max-[560px]/composer:sr-only" {@attach cut.attach}>{label}</span>
            </Button>
          {/snippet}
        </Tip>
      {/snippet}
    </Menu.Trigger>
    <Menu.Content width={200} {side} align="start" label={t('effort.label')}>
      <Menu.Picks {value} onchange={pick}>
        <Menu.Pick value={DEFAULT}>{t('effort.default')}</Menu.Pick>
        {#each levels as level (level)}
          <Menu.Pick value={level}>{t(EFFORT_LABEL[level])}</Menu.Pick>
        {/each}
        {#if canUltracode || ultracode}
          <Menu.Pick
            value={ULTRACODE}
            why={canUltracode ? undefined : t('effort.ultracode.off')}
            detail={t('effort.ultracode.hint')}
          >
            {t('effort.ultracode')}
          </Menu.Pick>
        {/if}
      </Menu.Picks>
    </Menu.Content>
  </Menu.Root>
{/if}
