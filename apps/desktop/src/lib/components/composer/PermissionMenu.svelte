<script lang="ts">
  // The permission chip and its menu (docs/design/redesign/chat.md 2.10): the modes in their words
  // with what each does, and in a chat Bypass after a divider. A mode that cannot be had stays in
  // the menu with the reason. Bypass is per chat, behind its dialog (brief 3.7): a chat that is not
  // opted in opens the dialog with it; New chat never offers it.
  import { Button, Menu, Tip } from '$lib/components/ui';
  import { Shield, ShieldOff } from '$lib/components/ui/icons';
  import { BLOCK_TEXT, planHint, type BypassRow } from '$lib/bypass/model';
  import { MODE_HINT, MODE_LABEL, modeName } from '$lib/chat/composer';
  import { autoAvailable, modelTitle } from '$lib/chat/models';
  import { i18n } from '$lib/i18n/index.svelte';
  import { modeOff } from '$lib/policy/model';
  import { BYPASS_MODE, PERMISSION_MODES, type ChatMode, type ModelInfo } from '$lib/runtime/types';
  import { Cut } from './cut.svelte';
  import { composerWidth, NARROW } from './width';

  let {
    mode,
    model,
    autoPolicy = false,
    bypass = null,
    off = null,
    pending = false,
    later = false,
    disabled = false,
    side = 'top',
    onpick,
    onbypass,
  }: {
    /** The mode the chip shows (what runs, or the pick on its way). */
    mode: string;
    /** The model's catalog row, when known (Auto needs a model that has it). */
    model: ModelInfo | null;
    /** The organization turns Auto off here. */
    autoPolicy?: boolean;
    /** The chat's Bypass row; null: New chat, which never offers it. */
    bypass?: BypassRow | null;
    /** New chat: why it asks first though Auto was wanted (the chip's tooltip). */
    off?: 'policy' | 'model' | null;
    pending?: boolean;
    later?: boolean;
    disabled?: boolean;
    side?: 'top' | 'bottom';
    onpick: (mode: ChatMode) => void;
    /** Bypass while the chat is not opted in: its dialog. */
    onbypass?: () => void;
  } = $props();

  const t = i18n.t;
  let bypassed = $derived(mode === BYPASS_MODE);
  let label = $derived(modeName(mode, t));
  const width = composerWidth();
  /** The chip shows its icon only, or less of its name than it has: its name is in its tooltip. */
  let narrow = $derived(width() < NARROW.mode);
  const cut = new Cut();

  function reason(kind: 'policy' | 'model' | null): string | undefined {
    if (kind === 'policy') return t('mode.off.policy');
    if (kind === 'model')
      return model ? t('mode.off.model', { model: modelTitle(model) }) : t('mode.off.unknown');
    return undefined;
  }

  function why(m: string): string | undefined {
    return reason(modeOff(m, { autoPolicy, autoSupported: autoAvailable(model) }));
  }

  let tip = $derived(later ? t('composer.later') : (reason(off) ?? (narrow || cut.value ? label : '')));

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
          <Button
            {...props}
            {...tip}
            variant="ghost"
            size="chip"
            icon={bypassed ? ShieldOff : Shield}
            chevron
            busy={pending}
            class="min-w-0 shrink @max-[500px]/composer:shrink-0"
            aria-label={t('mode.chip', { mode: label })}
            data-chip="mode"
            data-mode-chip={bypassed ? 'bypass' : undefined}
          >
            <span
              class={['min-w-0 truncate @max-[500px]/composer:sr-only', bypassed && 'text-attention']}
              {@attach cut.attach}
            >
              {label}
            </span>
          </Button>
        {/snippet}
      </Tip>
    {/snippet}
  </Menu.Trigger>
  <Menu.Content width={300} {side} align="start" label={t('mode.label')}>
    <Menu.Picks value={mode} onchange={pick}>
      {#each PERMISSION_MODES as m (m)}
        <Menu.Pick
          value={m}
          why={why(m)}
          detail={t(m === 'plan' ? planHint(bypass?.kind === 'on') : MODE_HINT[m])}
        >
          {t(MODE_LABEL[m])}
        </Menu.Pick>
      {/each}
      {#if bypass}
        <Menu.Divider />
        <Menu.Pick
          value={BYPASS_MODE}
          why={bypass.kind === 'off' ? t(BLOCK_TEXT[bypass.reason]) : undefined}
          detail={t('mode.bypass.hint')}
          tone="attention"
        >
          {t('mode.bypass')}
        </Menu.Pick>
      {/if}
    </Menu.Picks>
  </Menu.Content>
</Menu.Root>
