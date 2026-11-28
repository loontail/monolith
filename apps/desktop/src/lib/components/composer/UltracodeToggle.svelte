<script lang="ts">
  // Ultracode, a switch of its own beside the model plate: the effort levels leave it as it is. It
  // needs a model that takes Extra high and the Workflow tool; what the running CLI says about its
  // model decides once it said it. Where it cannot be had it stays in the row, off, and says why; a
  // pick of it is never shown as on there, but its ring holds a dot and a click takes the pick back,
  // so it does not come on unseen with a model that has it. Its tooltip says what it does. A narrow
  // row keeps its ring and a short name ("Ultra"); the whole name stays for the reader and the tooltip.
  import { Plate, Tip } from '$lib/components/ui';
  import { ultracodeBlock } from '$lib/chat/models';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { EffectiveSettings, Effort, EffortSettings, ModelInfo } from '$lib/runtime/types';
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
    onpick,
  }: {
    /** The model's catalog row; null while the catalog is not known. */
    model: ModelInfo | null;
    /** The picked level, which goes with the switch unchanged. */
    effort: Effort | null;
    ultracode: boolean;
    /** What the CLI reports it applies. */
    effective?: EffectiveSettings | null;
    /** The running CLI's tools (Ultracode needs workflows); null before it said. */
    tools?: readonly string[] | null;
    pending?: boolean;
    later?: boolean;
    disabled?: boolean;
    onpick: (settings: EffortSettings) => void;
  } = $props();

  const t = i18n.t;

  // What the running CLI says counts for the model it runs, not for a pick on its way.
  let block = $derived(
    ultracodeBlock(model, tools, pending ? null : (effective?.ultracodeAvailable ?? null)),
  );
  /** Picked on, where it cannot be on: off, and a click takes the pick back. */
  let held = $derived(ultracode && block !== null);
  let why = $derived(
    block === null || held
      ? undefined
      : block === 'unknownModel'
        ? t('effort.ultracode.unknown')
        : t('effort.ultracode.off'),
  );
  let on = $derived(ultracode && block === null);
  const width = composerWidth();
  let compact = $derived(width() < NARROW.ultracode);
  let tip = $derived(
    why
      ? ''
      : held
        ? t(block === 'unknownModel' ? 'effort.ultracode.heldUnknown' : 'effort.ultracode.held')
        : later
          ? t('composer.later')
          : compact
            ? t('effort.ultracode.tip')
            : t('effort.ultracode.hint'),
  );
</script>

<Tip text={tip}>
  {#snippet children({ props })}
    <Plate
      {...props}
      pressed={on}
      {held}
      {why}
      {disabled}
      {later}
      busy={pending}
      aria-label={compact ? t('effort.ultracode') : undefined}
      data-chip="ultracode"
      onclick={() => onpick({ effort, ultracode: !ultracode })}
    >
      {compact ? t('effort.ultracode.short') : t('effort.ultracode')}
    </Plate>
  {/snippet}
</Tip>
