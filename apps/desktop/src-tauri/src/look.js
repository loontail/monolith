// The main window's start script (look.rs): runs in the page before its first line and puts the
// look on the root element, where the stylesheet reads it. look.rs calls it with what the user chose
// when the window was built, the values that are allowed and the grounds (Fog's, and each dark
// palette's). A page that is loaded again (its process ended, a reload) starts in the look the page
// applied last (src/lib/theme.svelte.ts keeps it in the window's session storage), as far as it is
// allowed. The root element may not be there yet: then as soon as it is, before anything is drawn. A
// viewer's frame has a look of its own.
({ chosen, themes, darkPalettes, textSizes, fonts, grounds, key }) => {
  if (window.top !== window) return;
  let applied = null;
  try {
    applied = JSON.parse(window.sessionStorage.getItem(key) ?? 'null');
  } catch {
    // No storage, or not JSON: the look the window was built with.
  }
  const allowed = {
    theme: themes,
    darkPalette: darkPalettes,
    textSize: textSizes,
    codeFont: Object.keys(fonts),
  };
  const pick = (name) => {
    const value = applied !== null && typeof applied === 'object' ? applied[name] : undefined;
    return allowed[name].includes(value) ? value : chosen[name];
  };
  const theme = pick('theme');
  const darkPalette = pick('darkPalette');
  const textSize = pick('textSize');
  const codeFont = pick('codeFont');
  const put = () => {
    const root = document.documentElement;
    if (!root) return false;
    const dark = theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : theme === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.palette = darkPalette;
    root.style.backgroundColor = dark ? grounds[darkPalette] : grounds.fog;
    root.dataset.textSize = textSize;
    root.style.setProperty('--code-font', fonts[codeFont]);
    return true;
  };
  if (!put()) new MutationObserver((_, seen) => put() && seen.disconnect()).observe(document, { childList: true });
}
