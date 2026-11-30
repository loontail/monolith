<script lang="ts">
  // An account on a Git host: its picture, else its first letter on a colour its name picks, with
  // the host's mark at its corner. An organization or a group is a rounded square, without a mark.
  // The picture comes from the core as a `data:` address only.
  import { AUTHOR_RINGS, identityMark } from '$lib/identity';
  import { cn } from '$lib/utils';
  import HostLogo from './HostLogo.svelte';
  import { named } from './tip';
  import type { HostAccountProps } from './types';

  let {
    name,
    picture = null,
    kind = null,
    flavour = null,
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
    return AUTHOR_RINGS[hash % AUTHOR_RINGS.length] ?? '';
  }

  let shown = $derived(picture !== null && picture.startsWith('data:image/') ? picture : null);
  let letter = $derived(([...name.trim()][0] ?? '?').toUpperCase());
  let fill = $derived(identityMark(colourOf(name)).fill);
  let badge = $derived(size >= 40 ? 18 : 14);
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
      'grid size-full place-items-center overflow-hidden leading-none font-semibold select-none',
      square ? 'rounded-xs' : 'rounded-full',
      shown ? 'bg-selected' : 'identity-fill before:content-[attr(data-letters)]',
    )}
    style:font-size="{size >= 40 ? 16 : 12}px"
    style:--fill-from={shown ? undefined : fill[0]}
    style:--fill-mid={shown ? undefined : fill[1]}
    style:--fill-to={shown ? undefined : fill[2]}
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
      <HostLogo {kind} {flavour} size={size >= 40 ? 12 : 10} />
    </span>
  {/if}
</span>
