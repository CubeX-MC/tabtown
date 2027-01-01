// Offline recovery only. No network, identity key or application-startup hook.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import * as Y from 'yjs';
import {
  createNativeRegistry, isChunkKey, NATIVE_MAP, normalizeRoomId, readNativeDoc, SPONSOR_MAP, writeNativeDoc,
} from 'tabtown-core';
import { chunkStatePath } from '../packages/daemon/dist/adapters/chunkStore.js';

const { values: { state, room, out } } = parseArgs({
  options: { state: { type: 'string' }, room: { type: 'string' }, out: { type: 'string' } },
});
if (!state || !out || !room || room !== normalizeRoomId(room)) {
  throw new Error('Provide --state <backup/state.json> --room <canonical room ID> --out <new directory>');
}

const entries = JSON.parse(await readFile(state, 'utf8'))['state:natives'];
if (!Array.isArray(entries) || !entries.length) throw new Error('No state:natives snapshots found');
const registry = createNativeRegistry();
const chunks = new Set();
const expectedIds = new Set();
const sponsorIds = new Set();
for (const entry of entries) {
  if (!Array.isArray(entry) || entry.length !== 2) throw new Error('Invalid state:natives entry');
  const [chunk, encoded] = entry;
  if (!isChunkKey(chunk) || chunks.has(chunk)) throw new Error('Invalid or repeated chunk');
  chunks.add(chunk);
  if (typeof encoded !== 'string' || !encoded) throw new Error(`Invalid snapshot in ${chunk}`);
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) throw new Error(`Invalid base64 in ${chunk}`);
  const source = new Y.Doc();
  try {
    Y.applyUpdate(source, bytes);
    for (const id of source.getMap(NATIVE_MAP).keys()) expectedIds.add(id);
    for (const id of source.getMap(SPONSOR_MAP).keys()) sponsorIds.add(id);
    readNativeDoc(source, registry);
  } finally {
    source.destroy();
  }
}

// Rebuild from the registry's verified records only. Do not import old props or other maps.
const residents = registry.list();
if (!residents.length || residents.length !== expectedIds.size ||
    residents.some(r => !expectedIds.has(r.nativeId) || !isChunkKey(r.chunk))) {
  throw new Error('Missing or unverifiable native records. No files written.');
}
// Exclusive creation prevents a second export from overwriting live room data.
await mkdir(out, { mode: 0o700 });
const destinations = new Set(residents.map(r => r.chunk));
let sponsors = 0;
for (const chunk of destinations) {
  const doc = new Y.Doc();
  try {
    for (const { nativeId } of registry.list(chunk)) writeNativeDoc(doc, registry, nativeId);
    sponsors += doc.getMap(SPONSOR_MAP).size;
    const path = chunkStatePath(out, room, chunk);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, Y.encodeStateAsUpdate(doc), { flag: 'wx', mode: 0o600 });
  } finally {
    doc.destroy();
  }
}
console.log(JSON.stringify({ room, chunks: destinations.size, residents: residents.length, sponsors, sourceSponsors: sponsorIds.size }));
