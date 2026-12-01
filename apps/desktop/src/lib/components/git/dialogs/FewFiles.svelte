<script lang="ts">
  // Files a question names, in a card: three at most, each its name and then its folder, and under
  // them how many more there are, a click that shows them all in the same card, which then scrolls.
  // The card is as high for one file as for forty, until the rest is asked for; then the focus goes
  // to the card where it scrolls, else to the dialog, never out of it.
  import { tick } from 'svelte';
  import { fullText, Pressable, scrollStop } from '$lib/components/ui';
  import { ChevronDown, File } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { split } from '$lib/git/changes';
  import { i18n } from '$lib/i18n/index.svelte';

  let { paths, most = 3 }: { paths: readonly string[]; most?: number } = $props();
  const t = i18n.t;

  let all = $state(false);
  let box = $state<HTMLElement>();
  let shown = $derived(all ? paths : paths.slice(0, most));
  let more = $derived(paths.length - shown.length);
</script>

<div
  bind:this={box}
  class={[
    'overflow-hidden rounded-md border border-line [&>*+*]:border-t [&>*+*]:border-line',
    all && 'max-h-[264px] overflow-y-auto focus-inset',
  ]}
  {@attach scrollStop}
  data-few-files
>
  {#each shown as path, i (i)}
    {@const { name, folder } = split(path)}
    <div class="flex h-8 min-w-0 items-center gap-2 px-3 text-row" data-few-file>
      <File size={14} class="shrink-0 text-faint" />
      <!-- The folder takes only what the name leaves: it gives way first, the name once it is gone. -->
      <span class="min-w-0 flex-[0_1_auto] truncate select-text" use:fullText>{visibleText(name)}</span>
      {#if folder}
        <span class="min-w-0 flex-[1_1_0%] truncate text-label text-faint select-text" use:fullText>
          {visibleText(folder)}
        </span>
      {/if}
    </div>
  {/each}
  {#if more > 0}
    <Pressable
      class="flex h-8 w-full items-center gap-2 px-3 text-left text-row text-muted over:bg-hover focus-inset"
      aria-expanded="false"
      onclick={async () => {
        all = true;
        await tick();
        requestAnimationFrame(() => {
          const to = box?.hasAttribute('tabindex') ? box : box?.closest<HTMLElement>('[role$="dialog"]');
          to?.focus({ preventScroll: true });
        });
      }}
      data-few-more
    >
      <ChevronDown size={14} class="shrink-0 text-faint" />
      {t('git.dialog.moreFiles', { n: more })}
    </Pressable>
  {/if}
</div>
