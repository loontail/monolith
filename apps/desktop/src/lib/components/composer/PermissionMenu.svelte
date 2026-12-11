<script lang="ts">
  // The permission plate and its menu: the modes, each with its sign, in their words with what each
  // does, Bypass among them, its words saying it is this chat's. A mode that cannot be had stays in
  // the menu with the reason. Bypass is per chat, behind Monolith's own question (hard constraint 7):
  // a chat that is not opted in asks it at this plate (bypass/BypassConfirm, which hangs from
  // `plate`), and so does New chat, for the chat its Send starts; once opted in, Bypass and the other
  // modes are picked without asking again, and another mode is how the chat leaves Bypass. While it
  // is on, the plate's words stay calm and its shield-off sign is amber, as its row's sign is in the
  // menu. While a pick of the chat is on its way (`waiting`) the plate and the other rows wait,
  // faded, and say so; the plate keeps the focus the closing menu or Bypass's question gives back to
  // it, and opens nothing until the pick is over. The menu hangs from the plate.
  import { Menu, Plate, Tip, type IconComponent } from '@monolith/design-system';
  import { FilePen, MapIcon, ShieldOff, ShieldQuestion, WandSparkles } from '@monolith/design-system/icons';
  import { BLOCK_TEXT, planHint, type BypassRow } from '$lib/bypass/model';
  import { MODE_HINT, MODE_LABEL, modeName } from '$lib/chat/composer';
  import { autoAvailable, modelTitle } from '$lib/chat/models';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import { modeOff } from '$lib/policy/model';
  import {
    BYPASS_MODE,
    PERMISSION_MODES,
    type ChatMode,
    type ModelInfo,
    type PermissionMode,
  } from '$lib/runtime/types';

  let {
    mode,
    model,
    autoPolicy = false,
    bypass = null,
    off = null,
    pending = false,
    later = false,
    afterTurn = false,
    waiting = false,
    disabled = false,
    onpick,
    onbypass,
    plate = $bindable(null),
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
    /**
     * A pick or another action of the chat is on its way: no pick is taken until it is over. The
     * plate waits too, still focusable (`disabled` is for what has no runtime, or a chat starting).
     */
    waiting?: boolean;
    disabled?: boolean;
    onpick: (mode: ChatMode) => void;
    /** Bypass while the chat (or New chat's draft) is not opted in: its question, at the plate. */
    onbypass?: () => void;
    /** The plate (the question about Bypass hangs from it). */
    plate?: HTMLButtonElement | null;
  } = $props();

  const t = i18n.t;
  /** The sign of each mode: what it asks before, or that it plans first or checks itself. */
  const SIGN: Readonly<Record<PermissionMode, IconComponent>> = {
    default: ShieldQuestion,
    acceptEdits: FilePen,
    plan: MapIcon,
    auto: WandSparkles,
  };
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

  /** While a pick is on its way the CLI takes no other: the plate and the rows say so and refuse. */
  let wait = $derived(waiting ? t('composer.why.wait') : undefined);

  /** Why the row of `m` cannot be picked: the mode is off here, or the wait. */
  function why(m: string): string | undefined {
    return reason(modeOff(m, { autoPolicy, autoSupported: autoAvailable(model) })) ?? waits(m);
  }

  /** The wait, for a row other than the mode the chat is in (picking that one changes nothing). */
  function waits(m: string): string | undefined {
    return m === mode ? undefined : wait;
  }

  let tip = $derived(
    later ? t(afterTurn ? 'composer.laterTurn' : 'composer.later') : (reason(off) ?? (cut ? label : '')),
  );

  /** Bypass was picked before it was turned on: its question takes the focus, not the plate. */
  let asking = false;
  let menuOpen = $state(false);

  function pick(value: string): void {
    asking = false;
    if (value !== BYPASS_MODE) onpick(value as ChatMode);
    else if (bypass?.kind === 'on') onpick(BYPASS_MODE);
    else if (bypass?.kind === 'setup') {
      asking = true;
      onbypass?.();
    }
  }
</script>

<!-- Each opening starts with the focus going back to the plate. -->
<Menu.Root
  kind="pick"
  bind:open={
    () => menuOpen,
    (next) => {
      if (next) asking = false;
      menuOpen = next;
    }
  }
>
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
            why={wait}
            class="max-w-pick shrink"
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
  <!-- Over its plate, its left at the plate's: a dropdown that opens up (down where that has no room). -->
  <Menu.Content
    width={POP_WIDTH.md}
    side="top"
    align="start"
    label={t('mode.label')}
    focusBack={() => !asking}
  >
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
        <!-- Its sign in amber, its words calm: the mode that never asks, in this chat alone. -->
        <Menu.Pick
          value={BYPASS_MODE}
          icon={ShieldOff}
          iconAttention
          why={bypass.kind === 'off' ? t(BLOCK_TEXT[bypass.reason]) : waits(BYPASS_MODE)}
          detail={t(bypass.kind === 'setup' ? 'mode.bypass.setup' : 'mode.bypass.hint')}
        >
          {t('mode.bypass')}
        </Menu.Pick>
      {/if}
    </Menu.Picks>
  </Menu.Content>
</Menu.Root>
