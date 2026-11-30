<script lang="ts">
  // A mark that can be changed where it stands: the icon of an AI account, a browser profile or a
  // project in Settings and on a new project's card. `pen`: a round pencil at its corner (a page's
  // head); `cover`: the mark is the button, the pencil over it on hover and focus (a row). Either
  // opens the icon editor in a popover; Done and a press outside keep the draft, Cancel and Escape
  // leave the look as it was.
  import type { Snippet } from 'svelte';
  import { sameLook, type MarkLook } from '$lib/identity';
  import { cn } from '$lib/utils';
  import IconEditor from './icon-editor/IconEditor.svelte';
  import type { IconEditorProps } from './icon-editor/types';
  import { Pencil } from './icons';
  import Pressable from './Pressable.svelte';
  import PopoverContent from './PopoverContent.svelte';
  import PopoverRoot from './PopoverRoot.svelte';
  import PopoverTrigger from './PopoverTrigger.svelte';
  import { tipProps } from './tip';

  let {
    label,
    variant = 'pen',
    mark,
    editor,
    disabled = false,
    open = $bindable(false),
    ...rest
  }: {
    /** What the button does: "Change the icon of atlas". */
    label: string;
    variant?: 'pen' | 'cover';
    /** The mark as it is. */
    mark: Snippet;
    editor: Omit<IconEditorProps, 'oncancel' | 'ondraft' | 'flat'>;
    disabled?: boolean;
    open?: boolean;
    [key: `data-${string}`]: unknown;
  } = $props();

  /** The editor's box, px: two columns, its steps and its foot, and the panel's border. */
  const WIDTH = 642;
  const HEIGHT = 522;
  /** Px it keeps from the window's edges, and from its pencil. */
  const EDGE = 8;
  const GAP = 6;

  /** The button that opens it. */
  let pen = $state<HTMLButtonElement | null>(null);

  /**
   * Where it opens: under its pencil, from its left, where the window has room; else moved left and
   * up as far as it takes to be whole (over its own mark, at most).
   */
  function place(): DOMRect {
    const at = pen?.getBoundingClientRect() ?? new DOMRect();
    const x = Math.max(EDGE, Math.min(at.left, window.innerWidth - WIDTH - EDGE));
    const y = Math.max(EDGE, Math.min(at.bottom + GAP, window.innerHeight - HEIGHT - EDGE));
    return new DOMRect(x, y, 0, 0);
  }

  /** The draft, for a press outside that keeps it; null: nothing changed. */
  let draft: MarkLook | null = null;
  /** Closed by Done, Cancel or Escape: nothing else to do. */
  let settled = false;
  let was = false;

  $effect(() => {
    const now = open;
    if (now && !was) {
      draft = null;
      settled = false;
    }
    if (!now && was && !settled && draft && !sameLook(draft, editor.value)) void editor.onsave(draft);
    was = now;
  });

  async function save(look: MarkLook): Promise<string | null> {
    const wrong = await editor.onsave(look);
    if (wrong) return wrong;
    settled = true;
    open = false;
    return null;
  }

  function cancel(): void {
    settled = true;
    open = false;
  }
</script>

<span class="relative inline-grid shrink-0" {...rest}>
  <PopoverRoot bind:open>
    {#if variant === 'pen'}
      {@render mark()}
      <PopoverTrigger {disabled}>
        {#snippet child({ props })}
          <Pressable
            {...props}
            bind:ref={pen}
            class={cn(
              'absolute -right-[5px] -bottom-[5px] grid size-[22px] place-items-center rounded-full border border-line-strong bg-card text-muted ring-2 ring-(--surface) over:border-edge over:bg-selected over:text-fg',
              open && 'border-edge bg-selected text-fg',
            )}
            aria-label={label}
            {...tipProps({ text: label })}
            data-mark-pen
          >
            <Pencil size={12} />
          </Pressable>
        {/snippet}
      </PopoverTrigger>
    {:else}
      <PopoverTrigger {disabled}>
        {#snippet child({ props })}
          <Pressable
            {...props}
            bind:ref={pen}
            class="group relative grid place-items-center"
            style="border-radius: 28%"
            aria-label={label}
            {...tipProps({ text: label })}
            data-mark-pen
          >
            {@render mark()}
            <span
              class={cn(
                'mark-cover absolute inset-0 grid place-items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100',
                open && 'opacity-100',
              )}
              aria-hidden="true"
            >
              <Pencil size={12} />
            </span>
          </Pressable>
        {/snippet}
      </PopoverTrigger>
    {/if}
    <PopoverContent {label} width={WIDTH} over={place} offset={0} pad="list" class="p-0" onescape={cancel}>
      <IconEditor {...editor} onsave={save} oncancel={cancel} ondraft={(look) => (draft = look)} />
    </PopoverContent>
  </PopoverRoot>
</span>
