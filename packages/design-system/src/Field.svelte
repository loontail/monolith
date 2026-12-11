<script lang="ts">
  // A label over its control, for stacked forms, quieter than what is typed in it. The control takes
  // the id and the description it is handed: `{#snippet children({ id, describedby, invalid })}<Input
  // {id} aria-describedby={describedby} {invalid} …/>{/snippet}`.
  import { cn } from './base/utils';
  import { noRowLabel } from './around';
  import type { FieldProps } from './types';

  let { label, error = null, hint, class: className, children, ...rest }: FieldProps = $props();

  const uid = $props.id();
  noRowLabel();
  let hintId = $derived(hint ? `${uid}-hint` : undefined);
  let errorId = $derived(error ? `${uid}-error` : undefined);
</script>

<!-- Words without a place to break (a path, an address) break anywhere: they must not widen the control. -->
<div {...rest} class={cn('grid grid-cols-[minmax(0,1fr)] gap-1.5', className)}>
  <label for="{uid}-control" class="text-label font-medium wrap-anywhere text-muted">{label}</label>
  {@render children({
    id: `${uid}-control`,
    describedby: [errorId, hintId].filter(Boolean).join(' ') || undefined,
    invalid: error !== null && error !== '',
  })}
  {#if error}<p id={errorId} class="text-label wrap-anywhere text-error" role="alert">{error}</p>{/if}
  {#if hint}<p id={hintId} class="text-label wrap-anywhere text-muted">{hint}</p>{/if}
</div>
