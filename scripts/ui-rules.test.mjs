// The design system's lint rules (apps/desktop/eslint-rules),
// through ESLint with the app's parsers: `monolith/ui-tokens`, and what only the primitives may
// do (primitives.js).

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const app = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "apps",
  "desktop",
);
const require = createRequire(join(app, "package.json"));
const load = async (path) => (await import(pathToFileURL(path).href)).default;

const { Linter } = require("eslint");
const svelte = await load(require.resolve("eslint-plugin-svelte"));
const ts = await load(require.resolve("typescript-eslint"));
const rules = await load(join(app, "eslint-rules", "ui.js"));
const { PRIMITIVES_ONLY } = await import(
  pathToFileURL(join(app, "eslint-rules", "primitives.js")).href
);

const linter = new Linter({ configType: "flat" });
const config = [
  ...svelte.configs.base,
  { files: ["**/*.ts"], languageOptions: { parser: ts.parser } },
  {
    files: ["**/*.svelte"],
    languageOptions: { parserOptions: { parser: ts.parser } },
  },
  {
    files: ["**/*.svelte", "**/*.ts"],
    plugins: { monolith: rules },
    rules: { "monolith/ui-tokens": "error" },
  },
];
/** What the rule says about a source: the message ids, in order. */
function found(source, filename = "x.svelte") {
  const messages = linter.verify(source, config, { filename });
  for (const m of messages)
    assert.ok(m.ruleId === "monolith/ui-tokens", `${filename}: ${m.message}`);
  return messages.map((m) => m.messageId);
}
const inClass = (classes) => found(`<p class="${classes}">x</p>`);

test("the new names pass", () => {
  assert.deepEqual(
    inClass(
      "surface-card text-caption text-muted hover:bg-hover border-line-strong bg-attention-fill/8 ring-error/50 " +
        "rounded-sm rounded-t-md z-pop shadow-pop bg-diff-add text-code text-hero max-w-[420px] p-[3px] " +
        "data-[state=open]:animate-in ease-standard-not duration grid-cols-[auto_1fr] transition-colors",
    ),
    [],
  );
});

test("fixed colours do not pass, whatever their variants and shape", () => {
  for (const name of [
    "bg-white",
    "text-black",
    "border-white/10",
    "hover:bg-white/[0.06]",
    "bg-red-500",
    "dark:text-zinc-400/60",
    "text-[#a3a3a3]",
    "bg-[rgb(245_165_36/0.08)]",
    "bg-[color-mix(in_srgb,red_18%,transparent)]",
    "data-[x=y]:border-[hsl(1_2%_3%)]",
    "!bg-black",
  ])
    assert.deepEqual(inClass(name), ["colour"], name);
  // A mask's black is no colour of the page.
  assert.deepEqual(
    inClass("[mask-image:linear-gradient(to_right,black_50%,transparent)]"),
    [],
  );
});

test("a colour class has to build: the colours are the tokens and nothing else", () => {
  for (const name of [
    "bg-hovr",
    "text-mutd",
    "hover:border-lines",
    "ring-primry/40",
    "decoration-gray",
  ])
    assert.deepEqual(inClass(name), ["unknown"], name);
  // What is no colour, and the colours CSS has without the tokens.
  assert.deepEqual(
    inClass(
      "text-left text-ellipsis border-2 border-x outline-none ring-2 ring-inset bg-clip-padding " +
        "bg-transparent text-current border-inherit fill-none stroke-2 decoration-dotted " +
        "text-[var(--fg)] bg-(--hover) shadow-window",
    ),
    [],
  );
  // In expressions and scripts: a word of a colour class's form is a class wherever it stands.
  assert.deepEqual(
    found(
      `<script lang="ts">let on = true;</script><p class:text-fg={on} class:bg-nope={on} class={[on && 'text-mutd']}>x</p>`,
    ),
    ["unknown", "unknown"],
  );
  assert.deepEqual(
    found(
      `import { cn } from '$lib/utils'; export const a = cn('p-1', true && 'bg-hovr');`,
      "x.ts",
    ),
    ["unknown"],
  );
  // A tone held in a constant or a map, and the keys of an object of classes.
  const held = [
    `<script lang="ts">const TONE: Record<string, string> = { error: 'text-eror', ok: 'text-ok' }; let k = 'error';</script><p class={TONE[k]}>x</p>`,
    `<script lang="ts">const tone = 'text-eror';</script><p class={tone}>x</p>`,
    `<script lang="ts">let on = true;</script><p class={{ 'bg-hovr': on, 'text-fg': on }}>x</p>`,
    `<script lang="ts">let on = true;</script><p class={[{ 'bg-hovr': on }]}>x</p>`,
  ];
  for (const source of held)
    assert.deepEqual(found(source), ["unknown"], source);
  assert.deepEqual(
    found(
      `import { clsx } from 'clsx'; export const a = clsx({ 'bg-hovr': true, 'bg-hover': true });`,
      "x.ts",
    ),
    ["unknown"],
  );
  // The words of that form that are no class: a row of Settings, tailwind-merge's group of grounds.
  assert.deepEqual(
    found(
      `export const row = 'text-size'; export const groups = { 'bg-color': ['surface-card'] };`,
      "x.ts",
    ),
    [],
  );
});

test("names from before the redesign do not pass", () => {
  for (const name of [
    "text-foreground",
    "bg-background/60",
    "border-border",
    "divide-border-strong",
    "text-muted-foreground",
    "focus:border-ring",
    "bg-ring/40",
    "bg-code",
    "bg-code-head",
    "text-state-error",
    "data-[variant=destructive]:bg-destructive/10",
    "eyebrow",
    "shadow-popover",
  ])
    assert.deepEqual(inClass(name), ["old"], name);
});

test("sizes, radii, layers, times and shadows have names", () => {
  for (const name of [
    "text-[12px]",
    "text-[0.92em]",
    "text-sm",
    "text-xs/5",
    "hover:text-2xl",
  ])
    assert.deepEqual(inClass(name), ["size"], name);
  for (const name of [
    "rounded-[5px]",
    "rounded-t-[4px]",
    "rounded-2xl",
    "rounded px-2",
  ])
    assert.deepEqual(inClass(name), ["radius"], name);
  for (const name of ["z-50", "z-[60]", "-z-10"])
    assert.deepEqual(inClass(name), ["layer"], name);
  for (const name of ["duration-150", "ease-[cubic-bezier(0,0,1,1)]"])
    assert.deepEqual(inClass(name), ["motion"], name);
  for (const name of ["shadow-lg", "shadow-[0_1px_0_red]", "drop-shadow-md"])
    assert.deepEqual(inClass(name), ["shadow"], name);
});

test("classes in expressions and in scripts are read too", () => {
  assert.deepEqual(
    found(
      `<script lang="ts">let on = true;</script><p class={['p-1', on && 'bg-white']}>x</p>`,
    ),
    ["colour"],
  );
  assert.deepEqual(found('<p class={`p-1 ${"text-[11px]"} z-20`}>x</p>'), [
    "size",
    "layer",
  ]);
  assert.deepEqual(
    found(`<script>const box = 'rounded border p-1';</script>`),
    ["radius"],
  );
  assert.deepEqual(found(`export const box = 'h-6 bg-input';`, "x.ts"), [
    "old",
  ]);
  // A single word of a script is a word: `rounded` may be a name.
  assert.deepEqual(found(`export const shape = 'rounded';`, "x.ts"), []);
  assert.deepEqual(
    found(`<Thing triggerClass="text-white" title="bg-white is a class" />`),
    ["colour"],
  );
});

test("a component holds no colour values", () => {
  assert.deepEqual(found(`<path fill="#ff0000" />`), ["hex"]);
  assert.deepEqual(found(`<script>const c = '#a3a3a3cc';</script>`), ["hex"]);
  assert.deepEqual(found(`<p>x</p><style>p { color: #c42b1c; }</style>`), [
    "hex",
  ]);
  // Text with a hash, an id, a colour in a module: fine.
  assert.deepEqual(found(`<a href="#top">Issue #123456 is text</a>`), []);
  assert.deepEqual(found(`export const c = '#a3a3a3';`, "x.ts"), []);
});

test("no text under 12 px", () => {
  assert.deepEqual(found(`<p style:font-size="11px">x</p>`), ["small"]);
  assert.deepEqual(found(`<p style="font-size: 11.5px">x</p>`), ["small"]);
  assert.deepEqual(
    found(
      `<p>x</p><style>p { font-size: 9px; } q { font-size: 12px; }</style>`,
    ),
    ["small"],
  );
  assert.deepEqual(
    found(
      `export const theme = { '.a': { fontSize: '11.5px' }, b: { fontSize: 10 } };`,
      "x.ts",
    ),
    ["small", "small"],
  );
  assert.deepEqual(
    found(
      `export const theme = { '.a': { fontSize: '12px' }, b: { fontSize: 'var(--fs-code)' } };`,
      "x.ts",
    ),
    [],
  );
});

// ---- Primitives only ----

const primitivesConfig = [
  ...svelte.configs.base,
  {
    files: ["**/*.svelte"],
    languageOptions: { parserOptions: { parser: ts.parser } },
  },
  {
    files: ["**/*.svelte"],
    plugins: { monolith: rules },
    rules: PRIMITIVES_ONLY,
  },
];
/** What a component breaks: the message ids of `ui-classes`, the names of the other rules. */
function broken(source) {
  return linter
    .verify(source, primitivesConfig, { filename: "x.svelte" })
    .map((m) => {
      assert.ok(m.ruleId, m.message);
      return m.ruleId === "monolith/ui-classes"
        ? m.messageId
        : m.ruleId.replace(/^svelte\//, "");
    });
}
const withUi = (names, markup) =>
  broken(
    `<script lang="ts">import { ${names} } from '$lib/components/ui';</script>${markup}`,
  );

test("a component built from primitives passes", () => {
  assert.deepEqual(
    withUi(
      "Button, Dialog, ItemRow, Menu, Pressable, Switch",
      `<div class="surface-side flex gap-2 rounded-md p-3 text-row font-semibold leading-5 outline-none focus-inset">
        <Button variant="primary" class="ml-auto w-[200px] min-w-0 flex-1 text-left">Go</Button>
        <Switch checked={on} onchange={set} label="Tray" /><Switch bind:checked={on} label="Tray" />
        <ItemRow title="A title" /><Dialog title="Delete?" /><Menu.Item onselect={f}>x</Menu.Item>
        <Pressable class="h-7 rounded-sm px-2 text-muted hover:bg-hover">Own</Pressable>
        <span title="cut text">x</span>
      </div>`,
    ),
    [],
  );
});

test("only primitives render controls, and only they import what they are made of", () => {
  for (const element of [
    "button",
    "select",
    "input",
    "textarea",
    "kbd",
    "dialog",
    "progress",
    "meter",
    "details",
  ])
    assert.deepEqual(
      broken(`<${element} />`),
      ["no-restricted-html-elements"],
      element,
    );
  for (const source of [
    "bits-ui",
    "@lucide/svelte",
    "@lucide/svelte/icons/plus",
    "tailwind-variants",
    "$lib/components/ui/menu/menu",
    "$lib/components/ui/Button.svelte",
    "$lib/components/ui/press",
    "$lib/components/ui/icons/RawIcon.svelte",
  ])
    assert.deepEqual(
      broken(`<script>import x from '${source}';</script>{x}`),
      ["no-restricted-imports"],
      source,
    );
  for (const source of [
    "$lib/components/ui",
    "$lib/components/ui/icons",
    "$lib/utils",
  ])
    assert.deepEqual(
      broken(`<script>import x from '${source}';</script>{x}`),
      [],
      source,
    );
  assert.deepEqual(
    broken(
      `<script>import { invoke } from '@tauri-apps/api/core';</script>{invoke}`,
    ),
    ["no-restricted-imports"],
  );
});

test("what primitives draw is theirs", () => {
  const classes = (names) => broken(`<p class="${names}">x</p>`);
  assert.deepEqual(classes("rounded-full"), ["pill"]);
  assert.deepEqual(classes("rounded-t-full p-1"), ["pill"]);
  assert.deepEqual(classes("animate-spin"), ["motion"]);
  assert.deepEqual(classes("hover:animate-pulse"), ["motion"]);
  assert.deepEqual(classes("leading-[1.4]"), ["type"]);
  assert.deepEqual(classes("tracking-tight"), ["type"]);
  assert.deepEqual(classes("font-bold"), ["type"]);
  assert.deepEqual(classes("bg-card"), ["surface"]);
  assert.deepEqual(classes("bg-card/60 bg-hover"), []);
  assert.deepEqual(classes("outline-none"), ["outline"]);
  assert.deepEqual(classes("[scrollbar-width:thin]"), ["scroll"]);
  assert.deepEqual(classes("[scrollbar-color:red_blue]"), ["scroll"]);
  assert.deepEqual(classes("[scrollbar-gutter:stable]"), ["scroll"]);
  assert.deepEqual(broken(`<p class={['p-1', on && 'rounded-full']}>x</p>`), [
    "pill",
  ]);
  assert.deepEqual(
    broken(`<script>const c = 'flex bg-side';</script><p class={c}>x</p>`),
    ["surface"],
  );
  assert.deepEqual(
    broken("<p>x</p><style>p { scrollbar-width: thin; }</style>"),
    ["scroll"],
  );
  assert.deepEqual(
    broken("<p>x</p><style>p { scrollbar-color: red blue; }</style>"),
    ["scroll"],
  );
  assert.deepEqual(
    broken("<p>x</p><style>p::-webkit-scrollbar { width: 4px; }</style>"),
    ["scroll"],
  );
  assert.deepEqual(
    broken("<p>x</p><style>p { scrollbar-gutter: stable both-edges; }</style>"),
    ["scroll"],
  );
  assert.deepEqual(withUi("Thing", "<Thing strokeWidth={2} />"), ["stroke"]);
});

test("a control has a tooltip and no title", () => {
  assert.deepEqual(broken('<a href="x" title="Open">x</a>'), ["tooltip"]);
  assert.deepEqual(
    broken('<div role="tab" tabindex="0" title={name}>x</div>'),
    ["tooltip"],
  );
  assert.deepEqual(
    broken('<span title={name}>x</span><div role="img" title="x"></div>'),
    [],
  );
  assert.deepEqual(withUi("Button", '<Button title="Open">x</Button>'), [
    "tooltip",
  ]);
  assert.deepEqual(withUi("Button as B", "<B {title}>x</B>"), ["tooltip"]);
  assert.deepEqual(withUi("Menu", '<Menu.Item title="Open">x</Menu.Item>'), [
    "tooltip",
  ]);
  // A title that is one.
  assert.deepEqual(
    withUi(
      "Popover, KidRow",
      '<Popover.Head title="atlas" /><KidRow title="x" />',
    ),
    [],
  );
  // Not a primitive.
  assert.deepEqual(
    broken(
      `<script>import Card from './Card.svelte';</script><Card title="x" />`,
    ),
    [],
  );
});

test("the class of a primitive places it and nothing else", () => {
  const on = (names) => withUi("Button", `<Button class="${names}">x</Button>`);
  assert.deepEqual(
    on(
      "mt-2 ml-auto w-full max-w-[170px] min-w-0 flex-1 shrink-0 self-end justify-self-start h-full truncate",
    ),
    [],
  );
  for (const name of [
    "bg-selected",
    "text-muted",
    "text-label",
    "border-line",
    "h-9",
    "min-h-[92px]",
    "px-2",
    "rounded-sm",
    "font-semibold",
    "opacity-50",
    "hover:text-fg",
  ])
    assert.deepEqual(on(name), ["look"], name);
  assert.deepEqual(
    withUi("Button", `<Button class={['mt-2', on && 'text-error']}>x</Button>`),
    ["look"],
  );
});

test("a value is bound or has a listener", () => {
  assert.deepEqual(
    withUi("Switch", '<Switch bind:checked={on} onchange={set} label="x" />'),
    ["both"],
  );
  assert.deepEqual(
    withUi(
      "Segmented",
      '<Segmented bind:value onchange={set} label="x" items={items} />',
    ),
    ["both"],
  );
  // Svelte's own inputs do both.
  assert.deepEqual(
    broken(
      `<script>import Own from './Own.svelte';</script><Own bind:value onchange={set} />`,
    ),
    [],
  );
});
