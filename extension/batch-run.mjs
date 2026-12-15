import { exportDocument, ExportRestrictedError } from './exporter.mjs';
import { scanCatalog } from './catalog.mjs';

const encode = text => new TextEncoder().encode(text);
async function hash(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

// Only replace this run's own, unchanged bytes. An interrupted document may
// have left some assets behind, and the user may have edited them meanwhile.
export function folderWriter(root) {
  const written = new Map();
  return async (path, bytes) => {
    const parts = path.split('/');
    const name = parts.pop();
    let dir = root;
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
    let file;
    try { file = await dir.getFileHandle(name); }
    catch (error) {
      if (error.name !== 'NotFoundError') throw error;
    }
    const digest = await hash(bytes);
    const read = async () => hash(await (await file.getFile()).arrayBuffer());
    if (file) {
      if (!written.has(path) || await read() !== written.get(path)) throw new Error(`Existing file was left untouched: ${path}`);
      if (written.get(path) === digest) return;
    } else {
      file = await dir.getFileHandle(name, { create: true });
      if ((await file.getFile()).size) throw new Error(`The output path is occupied: ${path}`);
      written.set(path, await hash(new Uint8Array()));
    }
    const stream = await file.createWritable();
    try {
      await stream.write(bytes);
      await stream.close();
    } catch (error) {
      await stream.abort().catch(() => {});
      throw error;
    }
    if (await read() !== digest) throw new Error(`File verification failed: ${path}`);
    written.set(path, digest);
  };
}

export function createBatch(catalog, selected, write) {
  if (catalog.gaps.length) throw new Error('Incomplete directory. Rescan before exporting.');
  const plan = catalog.rows.filter(row => !row.folder && !row.blocked && selected.has(row.id));
  if (!plan.length) throw new Error('Select at least one file.');
  const results = new Map();
  const excluded = catalog.rows.filter(row => !row.folder && row.blocked).map(({ title, path, blocked }) => ({ title, path, blocked }));
  const pending = () => plan.filter(row => {
    const result = results.get(row.id);
    return !result || result.retryable;
  });

  async function report() {
    const documents = plan.map(({ id, path, title, url }) => ({ path, title, url, status: 'pending', ...results.get(id) }));
    const verdict = documents.every(doc => doc.status === 'complete') ? 'complete' : 'incomplete';
    const lines = [`# ${catalog.rows[0].title}`, '', `Selected: ${documents.length} · ${verdict} · Excluded by checks: ${excluded.length}`, ''];
    for (const doc of documents) {
      const name = doc.title.replace(/[\\[\]]/g, '\\$&');
      const target = doc.output?.split('/').map(encodeURIComponent).join('/').replaceAll('(', '%28').replaceAll(')', '%29');
      lines.push(`- ${target ? `[${name}](${target})` : name} — ${doc.status}`);
    }
    await write('INDEX.md', encode(lines.join('\n') + '\n'));
    await write('export-report.json', encode(JSON.stringify({
      schemaVersion: 1, generatedAt: new Date().toISOString(), run: { mode: 'selected-folder', client: 'chrome-extension' },
      scope: { verdict, selected: documents.length, excluded }, documents,
    }, null, 2)));
  }

  async function run({ source, transport, signal, progress }) {
    const queue = pending();
    // Check membership and effective grants again, including on retries.
    const fresh = await scanCatalog({ ...source, transport, signal, checkIds: new Set(queue.map(row => row.id)) });
    if (fresh.gaps.length) throw new Error('Directory scan is incomplete. Check the source and try again.');
    const lookup = new Map(fresh.rows.map(row => [row.id, row]));
    try {
      for (const [i, original] of queue.entries()) {
        signal.throwIfAborted();
        const { id, title, path } = original;
        const row = lookup.get(id);
        const tick = (fraction = 0) => progress({ id, title, index: i + 1, total: queue.length, fraction: (i + fraction) / queue.length });
        tick();
        try {
          if (!row || row.url !== original.url || row.kind !== original.kind || row.objectToken !== original.objectToken) {
            throw new Error('The selected file is missing or has changed. Check the source before retrying.');
          }
          if (row.blocked === 'restricted') throw new ExportRestrictedError();
          if (row.blocked) throw new Error('The file format or access could not be verified.');
          const result = await exportDocument({
            url: row.url, batchNode: row, transport, captureBoards: false, signal,
            progress: ({ fraction }) => tick(fraction * 0.8),
          });
          const { output, integrity, issues, operationalStatus } = result.report.documents[0];
          const files = Object.entries(result.files);
          for (const [j, [name, bytes]] of files.entries()) {
            signal.throwIfAborted();
            await write(`${path}/${name}`, bytes);
            tick(0.8 + 0.2 * (j + 1) / files.length);
          }
          // Keep integrity separate from whether another folder attempt can help.
          const retryable = integrity.checks.some(({ name, status }) =>
            (status === 'fail' && ['pagination', 'images', 'attachments', 'sheetFallbacks', 'tables', 'block_structure'].includes(name))
            || (name === 'comments' && integrity.evidence.comments?.status === 'failed' && !integrity.evidence.comments.denied));
          results.set(id, { status: integrity.verdict, retryable, output: path + '/' + output, operationalStatus, integrity, issues });
        } catch (error) {
          signal.throwIfAborted();
          const restricted = error instanceof ExportRestrictedError;
          results.set(id, { status: restricted ? 'restricted' : 'failed', retryable: !restricted, issues: [error.message] });
        }
        tick(1);
      }
    } finally {
      await report();
    }
  }
  return { run, results, pending, plan, report };
}
