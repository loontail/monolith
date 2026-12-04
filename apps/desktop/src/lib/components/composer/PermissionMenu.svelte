<script lang="ts">
  // The permission plate and its menu: the modes, each with its sign, in their words with what each
  // does, and Bypass in a group of its own, "This chat only". A mode that cannot be had stays in the
  // menu with the reason. Bypass is per chat, behind Monolith's own question (hard constraint 7): a
  // chat that is not opted in asks it at this plate (bypass/BypassConfirm, which hangs from `plate`),
  // and so does New chat, for the chat its Send starts; once opted in, Bypass and the other modes are
  // picked without asking again, and the opt-in is turned off from the menu's last row (without a
  // question: the chat goes to Ask first). While it is on, the plate's words stay calm and its
  // shield-off sign is amber, as its row's sign is in the menu. While a pick of the chat is on its
  // way (`waiting`) the plate and the other rows wait, faded, and say so; the plate keeps the focus
  // the closing menu or Bypass's question gives back to it, and opens nothing until the pick is over.
  import { Menu, Plate, Tip, type IconComponent } from '$lib/components/ui';
  import {
    FilePen,
    MapIcon,
    ShieldCheck,
    ShieldOff,
    ShieldQuestion,
    WandSparkles,
  } from '$lib/components/ui/icons';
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
  import { pickerBox } from './picker';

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
    onbypassOff,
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
    /** "Turn off Bypass for this chat": the chat's opt-in goes (a chat only, not New chat's draft). */
    onbypassOff?: () => void;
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

  /** An opted-in chat can turn its opt-in off, policy's block or not. */
  let canTurnOff = $derived(
    onbypassOff !== undefined &&
      (bypass?.kind === 'on' || (bypass?.kind === 'off' && bypass.canTurnOff === true)),
  );

  /** Bypass was picked before it was turned on: its question takes the focus, not the plate. */
  let asking = false;
  let menuOpen = $state(false);

  /** The value of "Turn off Bypass for this chat" among the picks. */
  const TURN_OFF = 'turnOffBypass';

  function pick(value: string): void {
    asking = false;
    if (value === TURN_OFF) onbypassOff?.();
    else if (value !== BYPASS_MODE) onpick(value as ChatMode);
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
  <!-- Over the composer, or under it where that has no room, at the plate's left. -->
  <Menu.Content
    width={300}
    over={() => pickerBox(plate)}
    side="top"
    offset={6}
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
        <Menu.Divider />
        <Menu.Label>{t('mode.thisChat')}</Menu.Label>
        <!-- Its sign in amber, its words calm: the mode that never asks. -->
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
      {#if canTurnOff}
        <!-- A row of the picks that is never the current one: it leaves Bypass for Ask first. -->
        <Menu.Pick value={TURN_OFF} icon={ShieldCheck} why={wait}>{t('mode.bypass.turnOff')}</Menu.Pick>
      {/if}
    </Menu.Picks>
  </Menu.Content>
</Menu.Root>
