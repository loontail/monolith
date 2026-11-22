<script lang="ts">
  // The Dardanus glyph from the app icon (assets/icon/dardanus.svg) without its tile:
  // a coiled shell carrying a sea anemone. Colours follow the theme.
  let { size = 24, unfurl = false }: { size?: number; unfurl?: boolean } = $props();
  const uid = $props.id();
</script>

<svg
  class="mark"
  class:unfurl
  width={(size * 488) / 708}
  height={size}
  viewBox="268 188 488 708"
  aria-hidden="true"
  focusable="false"
>
  <defs>
    <clipPath id="disc-{uid}">
      <circle cx="512" cy="652" r="236" />
    </clipPath>
  </defs>
  <g class="tentacles" fill="none" stroke-linecap="round" stroke-width="30">
    <path class="a" d="M447 372 C388.5 357.9 367.9 289.7 332.3 291.7" />
    <path class="b" d="M468.7 372 C454 315.4 386.3 298.2 387.8 263.4" />
    <path class="a" d="M490.3 372 C448 314.3 468.4 235.7 436.8 210.3" />
    <path class="b" d="M512 372 C534 311.8 490 251.6 512 221.5" />
    <path class="a" d="M533.7 372 C534.2 300.4 597.4 249.6 587.2 210.3" />
    <path class="b" d="M555.3 372 C605.3 341.7 602.4 271.9 636.2 263.4" />
    <path class="a" d="M577 372 C610.3 321.9 681.4 325.8 691.7 291.7" />
  </g>
  <path class="column" d="M453 450 L437 376 Q437 358 455 358 L569 358 Q587 358 587 376 L571 450 Z" />
  <circle class="shell" cx="512" cy="652" r="236" />
  <g clip-path="url(#disc-{uid})">
    <path
      class="whorl"
      transform="translate(425.8 705.3)"
      fill="none"
      stroke-width="30"
      stroke-linecap="round"
      d="M8 0 A8 8 0 0 1 0 8 A12.9 12.9 0 0 1 -12.9 -4.9 A20.9 20.9 0 0 1 8 -25.9 A33.9 33.9 0 0 1 41.9 8 A54.8 54.8 0 0 1 -12.9 62.8 A88.7 88.7 0 0 1 -101.7 -25.9 A143.6 143.6 0 0 1 41.9 -169.4 A232.3 232.3 0 0 1 274.2 62.8"
    />
  </g>
</svg>

<style>
  .mark {
    flex: none;
    display: block;
    overflow: visible;
  }
  .a {
    stroke: var(--coral);
  }
  .b {
    stroke: var(--coral-hi);
  }
  .column {
    fill: var(--coral);
  }
  .shell {
    fill: var(--text);
  }
  .whorl {
    stroke: var(--mark-whorl, var(--bg));
  }
  .tentacles {
    transform-box: fill-box;
    transform-origin: 50% 100%;
  }
  .unfurl .tentacles {
    animation: unfurl 900ms var(--ease) both;
  }
  @keyframes unfurl {
    from {
      transform: scale(0.55, 0.35);
      opacity: 0;
    }
    to {
      transform: none;
      opacity: 1;
    }
  }
</style>
