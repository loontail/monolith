<script lang="ts">
  // The media viewer of a chat, over its column (or over the window, from the chat's Agents panel
  // while the chat is not on screen): every picture of the chat in the order they came
  // (ui/chat/media.ts), at the one that was clicked. A Markdown image counts once the core found its
  // file in the chat's roots, as the text shows it; one the list does not hold (a plan's, an agent's
  // report the timeline has not) comes after them while the viewer is open. A Read's picture or page
  // opens its file.
  import { onDestroy, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { chatMedia, markdownHref, markdownMedia, type ChatMedia } from '$lib/chat/media';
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
    scope = 'area',
  }: {
    chatId: string;
    timeline: ChatTimeline;
    /** This is where the chat's viewer is drawn now. */
    visible?: boolean;
    scope?: 'area' | 'window';
  } = $props();
  const t = i18n.t;
  const paths = chatPaths();

  /** The picture shown; null while the viewer is closed, when nothing of the chat is looked at. */
  let key = $derived(visible ? mediaViewer.keyIn(chatId) : null);
  let open = $derived(key !== null);

  /** Markdown images shown that the chat's list does not hold, while the viewer is open. */
  let extra = $state.raw<readonly ChatMedia[]>([]);
  let listed = $derived(open ? chatMedia(timeline.items, t, timeline.queued) : []);
  $effect.pre(() => {
    const now = key;
    if (now === null) {
      if (untrack(() => extra.length > 0)) extra = [];
      return;
    }
    const href = markdownHref(now);
    if (href === null) return;
    untrack(() => {
      if (listed.some((m) => m.key === now) || extra.some((m) => m.key === now)) return;
      const one = markdownMedia(href);
      if (one) extra = [...extra, one];
    });
  });
  let media = $derived(
    extra.length === 0 ? listed : [...listed, ...extra.filter((m) => !listed.some((l) => l.key === m.key))],
  );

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
      one = storedPicture(o.image, m.label, file, m.name);
    } else if (o.kind === 'local') one = localPicture(o.url, m.label, o.stored, m.name);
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

  // ---- The one shown goes ----

  /** Where the one shown stood among the media, and what it was called. Not state: only read when it went. */
  let last: { at: number; label: string } | null = null;
  // The one shown left the chat's pictures: the same picture under another key (a new message's
  // preview, stored once its chat was read again) is shown on; anything else closes the viewer.
  $effect.pre(() => {
    const now = key;
    if (now === null) return;
    const i = media.findIndex((m) => m.key === now);
    if (i >= 0) {
      last = { at: i, label: media[i]?.label ?? '' };
      return;
    }
    untrack(() => {
      const was = last;
      const same = was ? media[was.at] : undefined;
      if (same && was && same.label === was.label && same.origin.kind === 'stored')
        mediaViewer.show(chatId, same.key);
      else mediaViewer.close(chatId);
    });
  });
</script>

<PictureBox
  {pictures}
  {at}
  {scope}
  onchange={(next) => {
    const to = next === null ? null : pictures[next];
    if (to) mediaViewer.show(chatId, to.key);
    else mediaViewer.close(chatId);
  }}
/>
