<script lang="ts">
  // The media viewer of a chat, over its column: every picture of the chat in the order they came
  // (ui/chat/media.ts), at the one that was clicked. A Markdown image counts once the core found its
  // file in the chat's roots, as the answer shows it; a Read's picture or page opens its file.
  import { onDestroy } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { chatMedia, type ChatMedia } from '$lib/chat/media';
  import type { ChatTimeline } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Resolved } from '$lib/workspace/links';
  import { mediaViewer } from './mediaViewer.svelte';
  import { chatPaths } from './paths';
  import PictureBox from './PictureBox.svelte';
  import { filePicture, imageAddress, localPicture, storedPicture, type Picture } from './pictures';

  let {
    chatId,
    timeline,
    visible = true,
  }: { chatId: string; timeline: ChatTimeline; visible?: boolean } = $props();
  const t = i18n.t;
  const paths = chatPaths();

  /** The picture shown; null while the viewer is closed, when nothing of the chat is looked at. */
  let key = $derived(visible ? mediaViewer.keyIn(chatId) : null);
  let open = $derived(key !== null);
  let media = $derived(open ? chatMedia(timeline.items, t, timeline.queued) : []);

  // ---- Markdown images: their files ----

  type Found = { found: Resolved; src: string } | null;
  /** What the core said of each image's address; one it has not answered yet is not there. */
  const found = new SvelteMap<string, Found>();
  /** The addresses asked about, answered or not: not state, only what is asked again. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const asked = new Set<string>();
  let alive = true;
  onDestroy(() => (alive = false));

  function hit(r: Resolved | null | undefined): Found | undefined {
    if (r === undefined) return undefined;
    const src = imageAddress(r);
    return r && src ? { found: r, src } : null;
  }

  $effect(() => {
    if (!paths) return;
    for (const m of media) {
      if (m.origin.kind !== 'markdown' || asked.has(m.key)) continue;
      asked.add(m.key);
      const { key } = m;
      void paths
        .resolve(m.origin.href)
        .catch(() => null)
        .then((r) => {
          if (alive) found.set(key, hit(r) ?? null);
        });
    }
  });

  // ---- The pictures ----

  /**
   * Each picture is made once: the one on screen keeps its address while the chat streams on. Not
   * state: what is made follows from `media` and `found`.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const made = new Map<string, Picture>();

  function pictureOf(m: ChatMedia, answers: ReadonlyMap<string, Found>): Picture | null {
    const known = made.get(m.key);
    if (known) return known;
    const o = m.origin;
    let one: Picture | null = null;
    if (o.kind === 'stored') {
      const path = m.file;
      const file = path && paths ? () => paths.resolve(path) : undefined;
      one = storedPicture(o.image, m.label, file);
    } else if (o.kind === 'local') one = localPicture(o.url, m.label);
    else {
      const answer = answers.get(m.key) ?? hit(paths?.peek(o.href));
      if (answer) one = filePicture(answer.found, answer.src, m.label);
    }
    if (!one) return null;
    const picture = { ...one, key: m.key };
    made.set(m.key, picture);
    return picture;
  }

  let pictures = $derived(media.flatMap((m) => pictureOf(m, found) ?? []));
  let at = $derived.by(() => {
    const i = key === null ? -1 : pictures.findIndex((p) => p.key === key);
    return i < 0 ? null : i;
  });
</script>

<PictureBox
  {pictures}
  {at}
  scope="area"
  onchange={(next) => {
    const to = next === null ? null : pictures[next];
    if (to) mediaViewer.show(chatId, to.key);
    else mediaViewer.close(chatId);
  }}
/>
