// Whether quick open (W4-05, Ctrl+P) is showing, and the text it opens with.

class QuickOpenStore {
  open = $state(false);
  text = $state('');

  show(text = ''): void {
    this.text = text;
    this.open = true;
  }
}

export const quickOpen = new QuickOpenStore();
