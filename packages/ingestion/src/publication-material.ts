import { createHash } from 'node:crypto';
import { parse, type DefaultTreeAdapterMap } from 'parse5';
import * as pdf from 'pdfjs-dist/legacy/build/pdf.mjs';
import { preparePublication } from './publication-request.js';

type Source = Parameters<typeof preparePublication>;
export type PageAsset = {
  parent: string;
  uri: string;
  media: 'image/png' | 'image/jpeg';
  digest: string;
  bytes: Uint8Array;
};
const digest = (v: Uint8Array) => 'sha256:' + createHash('sha256').update(v).digest('hex');
// This is a passive dependency inventory. Never navigate, resolve redirects,
// run scripts or treat a similar filename on another page as the same image.
function references(markup: string, base: string) {
  const media = new Map<string, { uri: string; label: string; kind: string }>();
  const linked = new Set<string>();
  const visit = (node: DefaultTreeAdapterMap['node']) => {
    if ('tagName' in node) {
      const tag = node.tagName;
      const a = Object.fromEntries(node.attrs.map((x) => [x.name, x.value]));
      const add = (raw: string | undefined, kind: string) => {
        if (!raw) return;
        let uri: string;
        try {
          uri = new URL(raw, base).href;
        } catch {
          uri = raw;
        }
        if (kind === 'link') {
          linked.add(uri);
          return;
        }
        media.set(uri, { uri, kind, label: a.alt ?? a.title ?? '' });
      };
      if (['img', 'image', 'source', 'object', 'video', 'embed', 'iframe'].includes(tag))
        add(a.src ?? a.href ?? a.data, tag);
      add(a.poster, 'poster');
      if (a.srcset)
        for (const item of a.srcset.split(',')) add(item.trim().split(/\s+/)[0], 'srcset');
      if (['link', 'a', 'script'].includes(tag)) add(a.href ?? a.src, 'link');
      const style =
        tag === 'style'
          ? node.childNodes.map((n) => ('value' in n ? n.value : '')).join('')
          : a.style;
      if (style)
        for (const m of style.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)) add(m[1], 'style');
    }
    if ('childNodes' in node) node.childNodes.forEach(visit);
  };
  visit(parse(markup));
  return { media: [...media.values()], linked: [...linked] };
}
export async function discoveryMaterial(
  intake: Source[0],
  capture: Source[1],
  bytes: Uint8Array,
  companions: PageAsset[] = [],
) {
  // Native packet IDs are deliberately formed without requesting a single
  // extracted block. Retain the capture/edition outside the reader prompt.
  const { packets, plan } = preparePublication(intake, capture, bytes);
  const original = Uint8Array.from(bytes);
  const binding = {
    packet: packets[0]!.id,
    capture: plan.binding.source,
    identity: plan.binding.identity,
    edition: plan.binding.edition,
    media: capture.media_type!,
    digest: digest(original),
    bytes: original.length,
  };
  if (capture.media_type === 'application/pdf') {
    if (companions.length || !Buffer.from(original.subarray(0, 5)).equals(Buffer.from('%PDF-')))
      throw Error('Expected the original PDF');
    const task = pdf.getDocument({
      data: original.slice(),
      isEvalSupported: false,
      useWorkerFetch: false,
      stopAtErrors: true,
      verbosity: 0,
    });
    try {
      const doc = await task.promise;
      const pages = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const { width, height, rotation } = page.getViewport({ scale: 1 });
        if (!(width > 0 && height > 0)) throw Error('Invalid visual extent');
        pages.push({ number: i, width, height, rotation });
      }
      if (!pages.length) throw Error('No pages');
      return { binding, original, pages, assets: [], missing: [], linked: [] };
    } finally {
      await task.destroy();
    }
  }
  const markup = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(original);
  if (!capture.final_uri || !markup.trim() || digest(Buffer.from(markup)) !== binding.digest)
    throw Error('Cannot preserve HTML');
  const { media, linked } = references(markup, capture.final_uri);
  const assets: PageAsset[] = [];
  for (const m of media) {
    const matches = companions.filter((x) => x.uri === m.uri);
    if (matches.length !== 1) continue;
    const a = matches[0]!;
    const magic = Buffer.from(a.bytes.subarray(0, 8)).toString('hex');
    if (
      !/^https?:/.test(a.uri) ||
      a.parent !== binding.digest ||
      a.digest !== digest(a.bytes) ||
      !(a.media === 'image/png'
        ? magic === '89504e470d0a1a0a'
        : a.media === 'image/jpeg' && magic.startsWith('ffd8ff'))
    )
      throw Error('Wrong publication asset');
    assets.push({ ...a, bytes: Uint8Array.from(a.bytes) });
  }
  if (assets.length !== companions.length) throw Error('Unrelated or duplicate assets');
  return {
    binding,
    original,
    pages: [],
    linked,
    assets,
    missing: media.filter((m) => !assets.some((x) => x.uri === m.uri)),
  };
}
export type DiscoveryMaterial = Awaited<ReturnType<typeof discoveryMaterial>>;
