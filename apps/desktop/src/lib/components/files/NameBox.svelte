<script lang="ts">
  // The name of a new file or folder, or a new name, in place of the row (files-editor.md 2.1). Enter
  // commits, Esc cancels; leaving the field commits a valid name and cancels an invalid one. What is
  // wrong shows under it.
  import { Input } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    value: string;
    /** For a rename of a file, the part before its extension is selected. */
    selectStem: boolean;
    problem: string | null;
    oncommit: (name: string, leaving: boolean) => void;
    oncancel: () => void;
    oninput: () => void;
  }

  let { value = $bindable(), selectStem, problem, oncommit, oncancel, oninput }: Props = $props();
  const t = i18n.t;
  const id = $props.id();

  let field: HTMLInputElement | null = $state(null);
  let done = false;
  /** A menu that closed gives the focus back to the list for a moment: the box takes it again. */
  const SETTLE_MS = 300;
  let shown = 0;

  $effect(() => {
    const el = field;
    if (!el) return;
    shown = performance.now();
    el.focus();
    const dot = el.value.lastIndexOf('.');
    el.setSelectionRange(0, selectStem && dot > 0 ? dot : el.value.length);
  });

  function onblur(): void {
    if (done) return;
    if (performance.now() - shown < SETTLE_MS) {
      requestAnimationFrame(() => field?.focus());
      return;
    }
    oncommit(value, true);
  }

  function onkeydown(event: KeyboardEvent): void {
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      oncommit(value, false);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      done = true;
      oncancel();
    }
  }
</script>

<span class="relative flex min-w-0 flex-1 items-center" data-name-box>
  <Input
    bind:ref={field}
    bind:value
    size="xs"
    invalid={problem !== null}
    aria-label={t('files.nameLabel')}
    aria-describedby={problem ? `${id}-problem` : undefined}
    class="min-w-0 flex-1"
    {onkeydown}
    oninput={() => oninput()}
    {onblur}
  />
  {#if problem}
    <span
      id="{id}-problem"
      class="absolute top-full right-0 left-0 z-sticky mt-1 rounded-sm border border-line-strong surface-card px-2 py-1 text-label text-error shadow-pop"
      role="alert"
    >
      {problem}
    </span>
  {/if}
</span>
