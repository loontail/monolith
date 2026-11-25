<script lang="ts">
  // An account's avatar in the views from before the redesign: `AccountAvatar` with the first letter
  // of the label, at the nearest of its sizes.
  import { AccountAvatar, type AccountAvatarProps } from '$lib/components/ui';
  import { initials } from '$lib/identity';

  let {
    label,
    color,
    size = 24,
    class: className,
  }: { label: string; color: string; size?: number; class?: string } = $props();

  type Size = NonNullable<AccountAvatarProps['size']>;
  const SIZES: readonly Size[] = [16, 18, 20, 22, 26, 28, 34, 44];
  let nearest = $derived(
    SIZES.reduce<Size>((best, next) => (Math.abs(next - size) < Math.abs(best - size) ? next : best), 16),
  );
</script>

<AccountAvatar letter={[...initials(label)][0] ?? '?'} {color} size={nearest} class={className} />
