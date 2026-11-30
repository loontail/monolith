<script lang="ts" module>
  import { textLinks } from '$lib/workspace/links';
  import type { AnsiRun } from '$lib/workspace/ansi';

  /** A run of a line, or one of its links. */
  interface Piece {
    run: AnsiRun;
    link: boolean;
  }

  /**
   * A line's runs, cut where its links begin and end. The links are found in the line's whole
   * text, so one a colour change runs through (Vite's address, its port in bold) stays one link,
   * in the colour it begins with.
   */
  function pieces(line: readonly AnsiRun[], links: boolean): Piece[] {
    const plain = line.map((run) => ({ run, link: false }));
    if (!links) return plain;
    const parts = textLinks(line.map((run) => run.text).join(''));
    if (parts.every((part) => part.t === 'text')) return plain;
    const spans: { run: AnsiRun; from: number }[] = [];
    let end = 0;
    for (const run of line) {
      spans.push({ run, from: end });
      end += run.text.length;
    }
    const cut = (from: number, to: number): AnsiRun[] =>
      spans
        .filter((s) => s.from < to && s.from + s.run.text.length > from)
        .map((s) => ({ ...s.run, text: s.run.text.slice(Math.max(0, from - s.from), to - s.from) }))
        .filter((run) => run.text !== '');
    const out: Piece[] = [];
    let at = 0;
    for (const part of parts) {
      const runs = cut(at, at + part.text.length);
      if (part.t === 'text') out.push(...runs.map((run) => ({ run, link: false })));
      else if (runs[0]) out.push({ run: { ...runs[0], text: part.text }, link: true });
      at += part.text.length;
    }
    return out;
  }
</script>

<script lang="ts">
  // A program's output as a terminal draws it, for a <pre>: its lines as runs of one colour and
  // weight each ($lib/workspace/ansi: the theme gives the 16 colours their values and keeps every
  // other colour readable). With `links`, its web addresses and paths are links, as the chat's.
  import type { Component } from 'svelte';
  import { look, paletteOf } from '$lib/theme.svelte';
  import { ansiInk } from '$lib/workspace/ansi';

  interface Props {
    lines: readonly (readonly AnsiRun[])[];
    links?: Component<{ text: string }> | null;
  }

  let { lines, links: Links = null }: Props = $props();
  const NL = String.fromCharCode(10);
</script>

<!-- prettier-ignore -->
{#each lines as line, l (l)}{#if l > 0}{NL}{/if}{#each pieces(line, Links !== null) as piece, r (r)}{@const ink = ansiInk(piece.run, paletteOf(look))}<span style:color={ink.color} style:background-color={ink.background} class={[piece.run.bold && 'font-semibold', piece.run.italic && 'italic', piece.run.underline && 'underline']}>{#if piece.link && Links}<Links text={piece.run.text} />{:else}{piece.run.text}{/if}</span>{/each}{/each}
