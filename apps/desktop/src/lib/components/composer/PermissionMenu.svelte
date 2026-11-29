<script lang="ts">
  // The permission plate and its menu: the modes, each with its sign, in their words with what each
  // does, and Bypass in a group of its own, "This chat only". A mode that cannot be had stays in the
  // menu with the reason. Bypass is per chat, behind its dialog (hard constraint 7): a chat that is
  // not opted in opens the dialog with it, and so does New chat, for the chat its Send starts. While
  // it is on, the plate is a calm amber, as its row is in the menu (its sign, name, line and check).
  import { Menu, Plate, Tip, type IconComponent } from '$lib/components/ui';
  import { FilePen, MapIcon, ShieldOff, ShieldQuestion, WandSparkles } from '$lib/components/ui/icons';
  import { BLOCK_TEXT, planHint, type BypassRow } from '$lib/bypass/model';
  import { MODE_HINT, MODE_LABEL, modeName } from '$lib/chat/composer';
  import { autoAvailable, modelTitle } from '$lib/chat/models';
  import { i18n } from '$lib/i18n/index.svelte';
  import { modeOff } from '$lib/policy/model';
  import {
    BYPASS_MODE,
    PERMISSION_MODES,
    type ChatMode,
    type ModelInfo,
    type PermissionMode,
  } from '$lib/runtime/types';
  import { besideField } from './width';

  let {
    mode,
    model,
    autoPolicy = false,
    bypass = null,
    off = null,
    pending = false,
    later = false,
    afterTurn = false,
    disabled = false,
    onpick,
    onbypass,
  }: {
    /** The mode the plate shows (what runs, or the pick on its way). */
    mode: string;
    /** The model's catalog row, when known (Auto needs a model that has it). */
    model: ModelInfo | null;
    /** The organization turns Auto off here. */
    autoPolicy?: boolean;
    /** The chat's Bypass row (New chat's: the draft's); null: no Bypass row. */
    bypass?: BypassRow | null;
    /** New chat: why it asks first though Auto was wanted (the plate's tooltip). */
    off?: 'policy' | 'model' | null;
    pending?: boolean;
    later?: boolean;
    /** A turn runs: what applies later applies after its answer (the tooltip says so). */
    afterTurn?: boolean;
    disabled?: boolean;
    onpick: (mode: ChatMode) => void;
    /** Bypass while the chat (or New chat's draft) is not opted in: its dialog. */
    onbypass?: () => void;
  } = $props();

  const t = i18n.t;
  /** The sign of each mode: what it asks before, or that it plans first or checks itself. */
  const SIGN: Readonly<Record<PermissionMode, IconComponent>> = {
    default: ShieldQuestion,
    acceptEdits: FilePen,
    plan: MapIcon,
    auto: WandSparkles,
  };
  /**
   * The menu opens over the composer's field or under the plate, at the plate's left: whichever side
   * it takes where the other has no room, it leaves the field clear.
   */
  const beside = besideField();
  let plate = $state<HTMLButtonElement | null>(null);
  let over = $derived(beside(plate));
  let bypassed = $derived(mode === BYPASS_MODE);
  let label = $derived(modeName(mode, t));
  /** The plate shows less of its name than it has: its name is in its tooltip. */
  let cut = $state(false);

  function reason(kind: 'policy' | 'model' | null): string | undefined {
    if (kind === 'policy') return t('mode.off.policy');
    if (kind === 'model')
      return model ? t('mode.off.model', { model: modelTitle(model) }) : t('mode.off.unknown');
    return undefined;
  }

  function why(m: string): string | undefined {
    return reason(modeOff(m, { autoPolicy, autoSupported: autoAvailable(model) }));
  }

  let tip = $derived(
    later ? t(afterTurn ? 'composer.laterTurn' : 'composer.later') : (reason(off) ?? (cut ? label : '')),
  );

  function pick(value: string): void {
    if (value !== BYPASS_MODE) onpick(value as ChatMode);
    else if (bypass?.kind === 'on') onpick(BYPASS_MODE);
    else if (bypass?.kind === 'setup') onbypass?.();
  }
</script>

<Menu.Root kind="pick">
  <Menu.Trigger {disabled}>
    {#snippet child({ props })}
      <Tip text={tip}>
        {#snippet children({ props: tip })}
          <Plate
            {...props}
            {...tip}
            bind:ref={plate}
            bind:cut
            chevron
            tone={bypassed ? 'attention' : undefined}
            {later}
            busy={pending}
            class="max-w-[180px] shrink"
            aria-label={t('mode.chip', { mode: label })}
            data-chip="mode"
            data-mode-chip={bypassed ? 'bypass' : undefined}
          >
            {label}
          </Plate>
        {/snippet}
      </Tip>
    {/snippet}
  </Menu.Trigger>
  <Menu.Content width={300} {over} side="top" offset={6} align="start" label={t('mode.label')}>
    <Menu.Label>{t('mode.label')}</Menu.Label>
    <Menu.Picks value={mode} onchange={pick}>
      {#each PERMISSION_MODES as m (m)}
        <Menu.Pick
          value={m}
          icon={SIGN[m]}
          why={why(m)}
          detail={t(m === 'plan' ? planHint(bypass?.kind === 'on') : MODE_HINT[m])}
        >
          {t(MODE_LABEL[m])}
        </Menu.Pick>
      {/each}
      {#if bypass}
        <Menu.Divider />
        <Menu.Label>{t('mode.thisChat')}</Menu.Label>
        <!-- Amber, its sign and name as its line: the mode that never asks. -->
        <Menu.Pick
          value={BYPASS_MODE}
          icon={ShieldOff}
          attention
          why={bypass.kind === 'off' ? t(BLOCK_TEXT[bypass.reason]) : undefined}
          detail={t(bypass.kind === 'setup' ? 'mode.bypass.setup' : 'mode.bypass.hint')}
          tone="attention"
        >
          {t('mode.bypass')}
        </Menu.Pick>
      {/if}
    </Menu.Picks>
  </Menu.Content>
</Menu.Root>
