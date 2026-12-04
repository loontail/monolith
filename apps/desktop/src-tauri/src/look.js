// The main window's start script (look.rs): runs in the page before its first line and puts the
// look on the root element, where the stylesheet reads it. look.rs calls it with what the user chose
// when the window was built, the values that are allowed and the grounds of both themes. A page that
// is loaded again (its process ended, a reload) starts in the look the page applied last
// (src/lib/theme.svelte.ts keeps it in the window's session storage), as far as it is allowed. It
// also says whether the system's material is under the window (`data-material`) and whether macOS
// asks for less transparency (`data-reduce-transparency`), which the glass reads
// (src/lib/glass.ts). The root element may not be there yet: then as soon as it is, before
// anything is drawn. A viewer's frame has a look of its own.
({ chosen, themes, textSizes, fonts, grounds, key, material, reduceTransparency }) => {
  if (window.top !== window) return;
  let applied = null;
  try {
    applied = JSON.parse(window.sessionStorage.getItem(key) ?? 'null');
  } catch {
    // No storage, or not JSON: the look the window was built with.
  }
  const allowed = {
    theme: themes,
    textSize: textSizes,
    codeFont: Object.keys(fonts),
  };
  const pick = (name) => {
    const value = applied !== null && typeof applied === 'object' ? applied[name] : undefined;
    return allowed[name].includes(value) ? value : chosen[name];
  };
  const theme = pick('theme');
  const textSize = pick('textSize');
  const codeFont = pick('codeFont');
  const put = () => {
    const root = document.documentElement;
    if (!root) return false;
    const dark = theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : theme === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    root.style.backgroundColor = dark ? grounds.dark : grounds.light;
    root.dataset.textSize = textSize;
    root.style.setProperty('--code-font', fonts[codeFont]);
    if (material === true) root.dataset.material = '';
    if (typeof reduceTransparency === 'boolean') root.dataset.reduceTransparency = String(reduceTransparency);
    return true;
  };
  if (!put()) new MutationObserver((_, seen) => put() && seen.disconnect()).observe(document, { childList: true });
}
