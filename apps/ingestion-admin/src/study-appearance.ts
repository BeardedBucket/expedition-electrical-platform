/// <reference types="vite/client" />
import colors from './study-appearance.css?raw';

const preference = 'expedition.study.appearance';
const frameSelector = '.reference-work iframe';

// The shell owns display preferences. The embedded review has its own document
// and allows inline styles only. Share the built stylesheet without reloading
// that document, reading the payload or sending a review message.
export function installStudyAppearance(button: HTMLButtonElement) {
  const host = button.ownerDocument;
  const tab = host.defaultView!;
  const root = new URL('/api/ingestion/research/', host.URL).href;
  let dark = false;
  try {
    dark = tab.sessionStorage.getItem(preference) === 'dark';
  } catch {
    // Private browsing can disallow storage. The switch still works in memory.
  }

  function paint(doc: Document, surface: 'host' | 'review') {
    if (!doc.head.querySelector('style[data-study-colors]')) {
      const style = doc.createElement('style');
      style.dataset.studyColors = surface;
      style.textContent = colors;
      doc.head.append(style);
    }
    doc.documentElement.dataset.studySurface = surface;
    doc.documentElement.dataset.studyTheme = dark ? 'dark' : 'light';
  }

  function paintReview() {
    const doc = host.querySelector<HTMLIFrameElement>(frameSelector)?.contentDocument;
    // Ignore unrelated frames, transient about:blank and access/error responses.
    // The paired operator assigns later studies an indexed sibling URL.
    // Match only direct same-origin review documents at those exact routes.
    if (!doc || !doc.URL.startsWith(root)) return;
    const path = doc.URL.slice(root.length);
    if (
      /^(?:exercises\/[1-9]\d*\/)?review\.html$/.test(path) &&
      doc.getElementById('payload') &&
      doc.getElementById('workspace')
    )
      paint(doc, 'review');
  }
  function refresh() {
    paint(host, 'host');
    button.setAttribute('aria-checked', String(dark));
    paintReview();
  }
  function toggle() {
    dark = !dark;
    refresh();
    try {
      tab.sessionStorage.setItem(preference, dark ? 'dark' : 'light');
    } catch {
      // A rejected preference write cannot affect a decision or its save.
    }
  }
  function loaded(event: Event) {
    if (event.target instanceof HTMLIFrameElement && event.target.matches(frameSelector))
      paintReview();
  }
  refresh();
  button.hidden = false;
  button.addEventListener('click', toggle);
  host.addEventListener('load', loaded, true);
  return () => {
    button.removeEventListener('click', toggle);
    host.removeEventListener('load', loaded, true);
  };
}

const button = document.querySelector<HTMLButtonElement>('#study-theme');
if (button) installStudyAppearance(button);
