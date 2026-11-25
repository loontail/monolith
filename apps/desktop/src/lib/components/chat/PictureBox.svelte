<script lang="ts">
  // Pictures of one row in the lightbox, with what can be done with one: Copy, and its file when it
  // has one.
  import { IconButton, Lightbox } from '$lib/components/ui';
  import { Copy, File as FileIcon } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { copyPicture, type Picture } from './pictures';

  interface Props {
    pictures: readonly Picture[];
    /** Which one shows; null: none. */
    at: number | null;
    onchange: (at: number | null) => void;
  }

  let { pictures, at, onchange }: Props = $props();
  const t = i18n.t;

  let picture = $derived(at === null ? null : (pictures[at] ?? null));
  let src = $state<string | null>(null);
  let gone = $state(false);

  $effect(() => {
    const now = picture;
    src = null;
    gone = false;
    if (!now) return;
    let alive = true;
    void now
      .src()
      .catch(() => null)
      .then((found) => {
        if (!alive) return;
        src = found;
        gone = found === null;
      });
    return () => {
      alive = false;
    };
  });

  function step(by: number): void {
    if (at !== null) onchange((at + by + pictures.length) % pictures.length);
  }
  let several = $derived(pictures.length > 1);
</script>

<Lightbox
  open={picture !== null}
  label={picture?.label ?? ''}
  {src}
  failed={gone ? t('attachment.missing') : undefined}
  onprev={several ? () => step(-1) : undefined}
  onnext={several ? () => step(1) : undefined}
  onclose={() => onchange(null)}
>
  {#snippet actions()}
    {#if picture && src}
      {@const shown = picture}
      <IconButton label={t('ui.copy')} icon={Copy} onclick={() => void copyPicture(shown)} />
      {#if shown.open}
        <IconButton
          label={t('work.openFile')}
          icon={FileIcon}
          onclick={() => {
            onchange(null);
            shown.open?.();
          }}
        />
      {/if}
    {/if}
  {/snippet}
</Lightbox>
