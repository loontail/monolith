<script lang="ts">
  // An account on a Git host: its picture, else its first letter on the pastel tile of a colour its
  // name picks, as an AI account's, with the host's mark at its corner. An organization or a group is
  // a rounded square, without a mark. The picture comes from the core as a `data:` address only.
  import { HOST_ACCOUNT_COLORS, identityMark } from './base/identity';
  import { cn } from './base/utils';
  import HostLogo from './HostLogo.svelte';
  import { named } from './tip';
  import type { HostAccountProps } from './types';

  let {
    name,
    picture = null,
    kind = null,
    size = 22,
    square = false,
    label,
    class: className,
    ...rest
  }: HostAccountProps = $props();

  /** The same name, the same colour. */
  function colourOf(text: string): string {
    let hash = 0;
    for (const c of text.toLowerCase()) hash = (hash * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
    return HOST_ACCOUNT_COLORS[hash % HOST_ACCOUNT_COLORS.length] ?? '';
  }

  let shown = $derived(picture !== null && picture.startsWith('data:image/') ? picture : null);
  let letter = $derived(([...name.trim()][0] ?? '?').toUpperCase());
  let mark = $derived(shown ? null : identityMark(colourOf(name)));
  let badge = $derived(size >= 40 ? 18 : size >= 34 ? 17 : 14);
</script>

<span
  {...named(label)}
  {...rest}
  class={cn('relative inline-flex shrink-0', className)}
  style:width="{size}px"
  style:height="{size}px"
  data-host-account
>
  <span
    class={cn(
      'grid size-full place-items-center overflow-hidden leading-font font-semibold select-none',
      square ? 'rounded-xs' : 'rounded-full',
      shown ? 'bg-selected' : 'identity-tile before:content-[attr(data-letters)]',
    )}
    style:font-size="{size >= 34 ? 16 : 12}px"
    style:--tile-from-light={mark?.tile.light.from}
    style:--tile-to-light={mark?.tile.light.to}
    style:--tile-from-dark={mark?.tile.dark.from}
    style:--tile-to-dark={mark?.tile.dark.to}
    style:--tile-ink={mark?.sign}
    style:--tile-edge={mark?.edge}
    data-letters={shown ? undefined : letter}
  >
    {#if shown}<img src={shown} alt="" draggable="false" class="size-full object-cover" />{/if}
  </span>
  {#if kind && !square}
    <span
      class="absolute -right-1 -bottom-1 grid place-items-center rounded-full border border-card bg-card"
      style:width="{badge}px"
      style:height="{badge}px"
      aria-hidden="true"
    >
      <HostLogo {kind} size={size >= 34 ? 12 : 10} />
    </span>
  {/if}
</span>
