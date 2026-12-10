// Saved creations (localStorage) and shareable links (config in the URL hash).

import { validateConfig, type SimulationConfig } from './schema';
import type { Primitive } from './sketch/primitives';

export interface Creation {
  id: string;
  title: string;
  createdAt: number;
  thumbnail: string;
  sketch: string; // Fabric JSON
  config: SimulationConfig;
}

const KEY = 'sketch2life.creations.v1';

export function listCreations(): Creation[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Creation[];
    return raw.filter((c) => validateConfig(c.config).config);
  } catch {
    return [];
  }
}

export function saveCreation(c: Omit<Creation, 'id' | 'createdAt'> & { id?: string }): Creation {
  const all = listCreations();
  const item: Creation = { ...c, id: c.id ?? crypto.randomUUID(), createdAt: Date.now() };
  const next = [item, ...all.filter((x) => x.id !== item.id)].slice(0, 30);
  for (let n = next.length; n > 0; n--) {
    try {
      localStorage.setItem(KEY, JSON.stringify(next.slice(0, n)));
      return item;
    } catch {
      /* quota exceeded: drop the oldest and retry */
    }
  }
  throw new Error('Browser storage is full.');
}

export function deleteCreation(id: string) {
  localStorage.setItem(KEY, JSON.stringify(listCreations().filter((c) => c.id !== id)));
}

/* ------------------------------------------------------------ share links */

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export interface SharePayload {
  config: SimulationConfig;
  sketch: Primitive[];
}

export async function encodeShare(p: SharePayload): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(p));
  const packed = await pipe(bytes, new CompressionStream('deflate-raw'));
  return b64url(packed);
}

export async function decodeShare(token: string): Promise<SharePayload | null> {
  try {
    const bytes = await pipe(fromB64url(token), new DecompressionStream('deflate-raw'));
    const data = JSON.parse(new TextDecoder().decode(bytes)) as SharePayload;
    const { config } = validateConfig(data.config);
    if (!config) return null;
    return { config: { ...config, source: 'shared' }, sketch: Array.isArray(data.sketch) ? data.sketch.slice(0, 400) : [] };
  } catch {
    return null;
  }
}
