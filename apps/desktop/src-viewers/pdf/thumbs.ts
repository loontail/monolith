// Page thumbnails for the PDF viewer (W4-01): one button per page, drawn when it scrolls into
// view (at most a few at a time), redrawn after a rotation.

import type * as pdfjsLib from 'pdfjs-dist';

type Pdf = Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>;

const WIDTH = 150;
/** Pages beyond this get no thumbnail (the strip would be the cost). */
const MAX_THUMBS = 2000;

export class Thumbnails {
  readonly #root: HTMLElement;
  readonly #go: (page: number) => void;
  #pdf: Pdf | null = null;
  #rotation = 0;
  #observer: IntersectionObserver | null = null;
  #drawn = new Set<number>();
  #active = 0;

  constructor(root: HTMLElement, go: (page: number) => void) {
    this.#root = root;
    this.#go = go;
  }

  setDocument(pdf: Pdf): void {
    this.clear();
    this.#pdf = pdf;
    if (!this.#root.hidden) this.show(1);
  }

  clear(): void {
    this.#observer?.disconnect();
    this.#observer = null;
    this.#pdf = null;
    this.#drawn.clear();
    this.#root.replaceChildren();
  }

  /** Builds the strip (once per document) and scrolls to `page`. */
  show(page: number): void {
    const pdf = this.#pdf;
    if (!pdf) return;
    if (this.#root.childElementCount === 0) this.#build(pdf);
    this.current(page);
  }

  current(page: number): void {
    const items = this.#root.children;
    items[this.#active - 1]?.classList.remove('current');
    this.#active = page;
    const item = items[page - 1] as HTMLElement | undefined;
    item?.classList.add('current');
    if (!this.#root.hidden) item?.scrollIntoView({ block: 'nearest' });
  }

  rotate(rotation: number): void {
    this.#rotation = rotation;
    this.#drawn.clear();
    for (const canvas of this.#root.querySelectorAll('canvas')) canvas.width = 0;
    if (this.#pdf) {
      this.#observer?.disconnect();
      this.#observe();
    }
  }

  #build(pdf: Pdf): void {
    const count = Math.min(pdf.numPages, MAX_THUMBS);
    const frag = document.createDocumentFragment();
    for (let n = 1; n <= count; n++) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'thumb';
      button.dataset.page = String(n);
      button.append(document.createElement('canvas'));
      const label = document.createElement('span');
      label.textContent = String(n);
      button.append(label);
      button.addEventListener('click', () => this.#go(n));
      frag.append(button);
    }
    this.#root.append(frag);
    this.#observe();
  }

  #observe(): void {
    this.#observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const n = Number((e.target as HTMLElement).dataset.page);
          if (!this.#drawn.has(n)) void this.#draw(n, e.target as HTMLElement);
        }
      },
      { root: this.#root, rootMargin: '200px 0px' },
    );
    for (const child of this.#root.children) this.#observer.observe(child);
  }

  async #draw(n: number, button: HTMLElement): Promise<void> {
    const pdf = this.#pdf;
    const canvas = button.querySelector('canvas');
    if (!pdf || !canvas) return;
    this.#drawn.add(n);
    try {
      const page = await pdf.getPage(n);
      if (pdf !== this.#pdf) return;
      const base = page.getViewport({ scale: 1, rotation: (page.rotate + this.#rotation) % 360 });
      const ratio = window.devicePixelRatio || 1;
      const viewport = page.getViewport({
        scale: (WIDTH / base.width) * ratio,
        rotation: (page.rotate + this.#rotation) % 360,
      });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${WIDTH}px`;
      canvas.style.height = `${Math.floor(viewport.height / ratio)}px`;
      await page.render({ canvas, viewport }).promise;
    } catch {
      this.#drawn.delete(n);
    }
  }
}
