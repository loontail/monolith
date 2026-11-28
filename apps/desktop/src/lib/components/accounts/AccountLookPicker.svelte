<script lang="ts">
  // How an AI account looks: its sign, each drawn on the account's mark as it would look, and its
  // colour. Linking an account and its page in Settings both choose here; the caller keeps it.
  import { accountLetter } from '$lib/accounts/names';
  import { AccountAvatar, ColorDots, GlyphTiles } from '$lib/components/ui';
  import { glyphItems } from '$lib/glyphNames';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { AVATAR_COLORS } from '$lib/identity';
  import type { AccountLook } from '$lib/runtime/types';

  let {
    label,
    look,
    onchange,
  }: {
    /** The account's name: its letter is the first sign. */
    label: string;
    look: AccountLook;
    onchange: (change: Partial<AccountLook>) => void;
  } = $props();

  const t = i18n.t;
  const COLOR_NAMES: readonly MessageKey[] = [
    'account.color.violet',
    'account.color.blue',
    'account.color.teal',
    'account.color.slate',
    'account.color.magenta',
    'account.color.indigo',
    'account.color.steel',
    'account.color.plum',
  ];
  let colors = $derived(
    AVATAR_COLORS.map((value, i) => ({ value, label: t(COLOR_NAMES[i] ?? 'account.look.color') })),
  );
  let letter = $derived(accountLetter(label));
</script>

<div class="flex min-w-0 flex-col gap-2.5" data-account-look>
  <GlyphTiles
    label={t('mark.glyphs')}
    items={glyphItems(t)}
    value={look.glyph}
    round
    onchange={(glyph) => onchange({ glyph })}
  >
    {#snippet mark(glyph)}<AccountAvatar {letter} {glyph} color={look.color} size={26} />{/snippet}
  </GlyphTiles>
  <ColorDots
    label={t('account.look.color')}
    items={colors}
    value={look.color.toLowerCase()}
    onchange={(color) => onchange({ color })}
  />
</div>
