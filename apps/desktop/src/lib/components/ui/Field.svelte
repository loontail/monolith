<script lang="ts">
  // A label over its control, for stacked forms (design-system.md 2.10). The control takes the id and
  // the description it is handed: `{#snippet children({ id, describedby, invalid })}<Input {id}
  // aria-describedby={describedby} {invalid} …/>{/snippet}`.
  import { cn } from '$lib/utils';
  import type { FieldProps } from './types';

  let { label, error = null, hint, class: className, children, ...rest }: FieldProps = $props();

  const uid = $props.id();
  let hintId = $derived(hint ? `${uid}-hint` : undefined);
  let errorId = $derived(error ? `${uid}-error` : undefined);
</script>

<div {...rest} class={cn('grid gap-1.5', className)}>
  <label for="{uid}-control">{label}</label>
  {@render children({
    id: `${uid}-control`,
    describedby: [errorId, hintId].filter(Boolean).join(' ') || undefined,
    invalid: error !== null && error !== '',
  })}
  {#if error}<p id={errorId} class="text-label text-error" role="alert">{error}</p>{/if}
  {#if hint}<p id={hintId} class="text-label text-muted">{hint}</p>{/if}
</div>
