import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { installStudyAppearance } from '../src/study-appearance';

const host = readFileSync('apps/ingestion-admin/index.html', 'utf8');
const review = readFileSync('scripts/reference_queue.html', 'utf8');
const path = '/api/ingestion/research/review.html';
let dispose: (() => void) | undefined;

function open() {
  // Use the real markup, without executing the study scripts or making requests.
  const page = new DOMParser().parseFromString(host, 'text/html');
  const button = page.querySelector<HTMLButtonElement>('#study-theme')!;
  const section = document.createElement('section');
  section.className = 'reference-work';
  document.body.replaceChildren(button, section);
  dispose = installStudyAppearance(button);
  return button;
}

function frame(url = path, content = review) {
  const element = document.createElement('iframe');
  element.src = url;
  document.querySelector('.reference-work')!.append(element);
  const doc = element.contentDocument!;
  const fragment = new DOMParser().parseFromString(content, 'text/html');
  for (const script of fragment.querySelectorAll('script:not([type="application/json"])'))
    script.remove();
  doc.replaceChildren(fragment.documentElement);
  element.dispatchEvent(new Event('load'));
  return doc;
}

afterEach(() => {
  dispose?.();
  vi.restoreAllMocks();
  sessionStorage.clear();
  document.body.replaceChildren();
  document.head.querySelector('style[data-study-colors]')?.remove();
  delete document.documentElement.dataset.studyTheme;
  delete document.documentElement.dataset.studySurface;
});

it('changes the host and current review in place without touching the draft or source', () => {
  const button = open();
  expect(button.type).toBe('button');
  expect(button.getAttribute('role')).toBe('switch');
  expect(button.getAttribute('aria-checked')).toBe('false');
  const doc = frame();
  const input = doc.querySelector<HTMLTextAreaElement>('#reason')!;
  input.value = 'Unsaved observation';
  const region = doc.getElementById('region')!;
  region.style.top = '32%';
  const paper = doc.getElementById('source')!;
  paper.scrollTop = 75;
  const original = doc.body.innerHTML;
  const message = vi.spyOn(window, 'postMessage');
  const fetch = vi.spyOn(window, 'fetch');
  button.focus();
  for (const dark of [true, false, true]) {
    button.click();
    expect(button.getAttribute('aria-checked')).toBe(String(dark));
    expect(document.activeElement).toBe(button);
    for (const d of [document, doc]) {
      expect(d.documentElement.dataset.studyTheme).toBe(dark ? 'dark' : 'light');
      expect(d.querySelectorAll('style[data-study-colors]')).toHaveLength(1);
    }
    expect(doc.querySelector('#reason')).toBe(input);
    expect(input.value).toBe('Unsaved observation');
    expect(paper.scrollTop).toBe(75);
    expect(doc.body.innerHTML).toBe(original);
  }
  expect(fetch).not.toHaveBeenCalled();
  expect(message).not.toHaveBeenCalled();
  expect(Object.values(sessionStorage)).toEqual(['dark']);
});

it('keeps the tab choice across a later review load and ignores unrelated and refused pages', () => {
  const button = open();
  button.click();
  dispose?.();
  expect(open().getAttribute('aria-checked')).toBe('true');
  const other = frame('/unrelated');
  expect(other.documentElement.dataset.studyTheme).toBeUndefined();
  other.defaultView!.frameElement!.remove();
  const refused = frame(path, '<p>Access refused</p>');
  expect(refused.documentElement.dataset.studyTheme).toBeUndefined();
  refused.defaultView!.frameElement!.remove();
  expect(frame().documentElement.dataset.studyTheme).toBe('dark');
});

it('themes subsequent operator reviews without styling unrelated paths', () => {
  const button = open();
  button.click();
  for (const tail of [
    'exercises/2/review.html',
    'exercises/0/review.html',
    'exercises/1/other.html',
    'review.html?unbound=1',
  ]) {
    const doc = frame('/api/ingestion/research/' + tail);
    expect(doc.documentElement.dataset.studyTheme).toBe(
      tail === 'exercises/2/review.html' ? 'dark' : undefined,
    );
    doc.defaultView!.frameElement!.remove();
  }
});

it('defaults to light and remains switchable in a private tab with storage disabled', () => {
  for (const method of ['getItem', 'setItem'] as const)
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException('Storage unavailable', 'SecurityError');
    });
  const button = open();
  expect(document.documentElement.dataset.studyTheme).toBe('light');
  button.click();
  expect(frame().documentElement.dataset.studyTheme).toBe('dark');
  button.click();
  expect(document.documentElement.dataset.studyTheme).toBe('light');
});
