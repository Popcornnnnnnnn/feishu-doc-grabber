import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtureTransport, reader } from '../tests/fixtures/extension-data.mjs';
import { exportWikiTree } from '../extension/exporter.mjs';
import { scanCatalog } from '../extension/catalog.mjs';
import { createBatch } from '../extension/batch-run.mjs';

function run(count, children) {
  const transport = fixtureTransport({ scenario: 'wiki-tree' });
  const request = transport.request.bind(transport);
  const nodes = Object.fromEntries(Array.from({ length: count }, (_, i) => [
    `Leaf${i}`, { wiki_token: `Leaf${i}`, actions: reader, obj_type: 22, title: 'Same', has_child: false },
  ]));
  transport.request = async (url, ...args) => {
    const u = new URL(url);
    const token = u.searchParams.get('wiki_token');
    if (u.pathname.endsWith('/get_info/')) {
      const child_map = children ? {} : { WikiRoot: Object.keys(nodes) };
      return JSON.stringify({ code: 0, data: { tree: { nodes, child_map, has_more: false } } });
    }
    if (u.pathname.endsWith('/get_node_child/')) return JSON.stringify({ code: 0, data: children(Object.values(nodes)) });
    if (u.pathname.endsWith('/get_node/') && nodes[token]) return JSON.stringify({ code: 0, data: nodes[token] });
    return request(url, ...args);
  };
  return exportWikiTree({ url: 'https://fixture.feishu.cn/wiki/WikiRoot', transport });
}

test('Wiki scope distinguishes 30 from 31 nodes and isolates duplicate titles', async () => {
  for (const n of [29, 30]) {
    const { report, files } = await run(n);
    assert.equal(report.documents.length, 30);
    assert.equal(new Set(report.documents.map(d => d.output)).size, 30);
    assert.ok(report.documents.every(d => files[d.output] && d.integrity.verdict === 'complete'));
    assert.equal(report.scope.verdict, n === 29 ? 'complete' : 'incomplete');
    if (n === 30) assert.equal(report.scope.gaps[0].reason, 'limit');
  }
});

for (const [scenario, children, reason] of [
  ['timeout', () => { throw new Error('timeout'); }, 'children'],
  ['unexpected empty branch', () => ({ items: [] }), 'children'],
  ['unread page', items => ({ items, has_more: true }), 'pagination'],
  ['unreadable child', () => ({ items: [{}] }), 'metadata'],
  ['cycle', () => ({ items: ['WikiRoot'] }), 'repeat'],
]) {
  test(`Wiki scope remains incomplete on ${scenario} even with a complete root`, async () => {
    const { report, files } = await run(1, children);
    assert.equal(report.run.mode, 'wiki-tree');
    assert.equal(report.documents[0].integrity.verdict, 'complete');
    assert.equal(report.scope.verdict, 'incomplete');
    assert.equal(report.scope.gaps[0].reason, reason);
    assert.match(new TextDecoder().decode(files['INDEX.md']), /INCOMPLETE/);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(files['export-report.json'])).scope, report.scope);
  });
}

test('a restriction in the directory cannot be lost during a second node lookup', async () => {
  const { report, files } = await run(1, items => ({ items: [{ ...items[0], actions: { can_download: false } }] }));
  assert.equal(report.documents[1].operationalStatus, 'restricted');
  assert.equal(report.documents[1].output, null);
  assert.ok(!Object.keys(files).some(name => name.includes('Same/')));
});

const source = { url: 'https://fixture.feishu.cn/drive/folder/Shared', title: 'Launch' };
const scan = scenario => scanCatalog({ ...source, transport: fixtureTransport({ scenario }) });
test('Drive requires a complete scan, keeps folders separate and verifies independent grants', async () => {
  const { rows, gaps } = await scan('complete');
  assert.deepEqual(gaps, []);
  assert.deepEqual(rows.filter(r => !r.folder && !r.blocked).map(r => r.id), ['Intro', 'One', 'Two', 'Price']);
  assert.equal(rows.find(r => r.id === 'Price').format, 'CSV');
  assert.equal(rows.find(r => r.id === 'Locked').blocked, 'restricted');
  assert.equal(rows.find(r => r.id === 'Unknown').blocked, 'unknown');
  assert.equal(rows.find(r => r.id === 'Slides').blocked, 'unsupported');
  assert.match(rows.find(r => r.id === 'One').path, /内容策划\/01-活动方案/);
  for (const scenario of ['drive-failure', 'drive-stuck']) {
    const partial = await scan(scenario);
    assert.ok(partial.gaps.some(g => g.reason === (scenario === 'drive-failure' ? 'children' : 'pagination')));
    assert.throws(() => createBatch(partial, new Set(['Intro']), () => {}), /Incomplete directory/);
  }
  await assert.rejects(scanCatalog({ url: 'https://fixture.feishu.cn.example.com/drive/folder/X' }));
});

test('a revoked grant blocks a retry before body retrieval and cannot be selected again in this run', async () => {
  const catalog = await scan('complete');
  const writes = [];
  const batch = createBatch(catalog, new Set(['Two', 'Locked', 'Unknown']), name => writes.push(name));
  const options = { source, signal: new AbortController().signal, progress: () => {} };
  await batch.run({ ...options, transport: fixtureTransport({ scenario: 'drive-retry' }) });
  assert.equal(batch.pending().length, 1);
  const transport = fixtureTransport();
  const request = transport.request;
  const calls = [];
  transport.request = async url => {
    calls.push(url);
    const result = JSON.parse(await request(url));
    result.data.entities.nodes.Two.actions.download = false;
    return JSON.stringify(result);
  };
  await batch.run({ ...options, transport });
  assert.equal(batch.pending().length, 0);
  assert.equal(batch.results.get('Two').status, 'restricted');
  assert.ok(calls.every(url => new URL(url).pathname === '/space/api/explorer/v3/children/list/'));
  assert.deepEqual([...new Set(writes)], ['INDEX.md', 'export-report.json']);
});

test('cancellation reports pending work, only incomplete items are resumed', async () => {
  const catalog = await scan('complete');
  const controller = new AbortController();
  const files = new Map();
  const batch = createBatch(catalog, new Set(['One', 'Two']), (name, bytes) => files.set(name, bytes));
  const transport = fixtureTransport();
  await assert.rejects(batch.run({ source, transport, signal: controller.signal, progress({ id }) {
    if (id === 'Two') controller.abort();
  } }), { name: 'AbortError' });
  const report = () => JSON.parse(new TextDecoder().decode(files.get('export-report.json')));
  assert.deepEqual(report().documents.map(d => d.status), ['complete', 'pending']);
  assert.deepEqual(batch.pending().map(r => r.id), ['Two']);
  await batch.run({ source, transport, signal: new AbortController().signal, progress: () => {} });
  assert.equal(report().scope.verdict, 'complete');
});

async function scanWikiPages(childPage, cached = []) {
  const transport = fixtureTransport({ scenario: 'wiki-tree' });
  const request = transport.request;
  transport.request = async url => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/get_info/')) {
      return JSON.stringify({ code: 0, data: { tree: { child_map: { WikiRoot: cached } } } });
    }
    if (pathname.endsWith('/get_node_child/')) {
      return JSON.stringify({ code: 0, data: childPage(searchParams.get('wiki_token'), searchParams.get('page_token')) });
    }
    return request(url);
  };
  return scanCatalog({ url: 'https://fixture.feishu.cn/wiki/WikiRoot', transport });
}

const leaf = { wiki_token: 'A', actions: reader, obj_type: 22, has_child: false };
test('Wiki verifies an unmarked cached list and follows child cursors to the end', async () => {
  const result = await scanWikiPages((_, cursor) => cursor === 'next+page'
    ? { items: [{ ...leaf, wiki_token: 'B' }], has_more: false }
    : { items: [leaf], has_more: true, next_page_token: 'next+page' }, [leaf]);
  assert.deepEqual(result.rows.map(row => row.id), ['WikiRoot', 'A', 'B']);
  assert.deepEqual(result.gaps, []);
});

test('Wiki cannot prove coverage from an unmarked or looping child response', async () => {
  for (const page of [{ items: [leaf] }, { items: [leaf], has_more: true, next_page_token: 'stuck' }]) {
    const result = await scanWikiPages(() => page, [leaf]);
    assert.ok(result.gaps.some(g => g.reason === 'pagination'));
  }
});

test('an explicitly exhausted empty child list verifies a leaf with no child flag', async () => {
  const result = await scanWikiPages(id => ({
    items: id === 'WikiRoot' ? [{ ...leaf, has_child: undefined }] : [], has_more: false,
  }));
  assert.deepEqual(result.gaps, []);
  assert.equal(result.rows.length, 2);
});

test('a skipped whiteboard stays incomplete without permanently filling the retry queue', async () => {
  const batch = createBatch(await scan('complete'), new Set(['One']), () => {});
  await batch.run({ source, signal: new AbortController().signal, progress: () => {}, transport: fixtureTransport({ scenario: 'whiteboard' }) });
  const result = batch.results.get('One');
  assert.equal(result.status, 'incomplete');
  assert.deepEqual(batch.pending(), []);
  assert.match(result.issues.join(' '), /single.page/i);
});

test('a missing document can reappear without being mistaken for a permission denial', async () => {
  const batch = createBatch(await scan('complete'), new Set(['Two']), () => {});
  const options = { source, signal: new AbortController().signal, progress: () => {} };
  const transport = fixtureTransport();
  const request = transport.request;
  transport.request = async url => {
    assert.match(url, /children\/list/);
    const result = JSON.parse(await request(url));
    result.data.node_list = result.data.node_list.filter(id => id !== 'Two');
    return JSON.stringify(result);
  };
  await batch.run({ ...options, transport });
  assert.equal(batch.results.get('Two').status, 'failed');
  assert.match(batch.results.get('Two').issues[0], /missing/i);
  assert.equal(batch.pending().length, 1);
  await batch.run({ ...options, transport: fixtureTransport() });
  assert.equal(batch.results.get('Two').status, 'complete');
});

test('transient comment errors can be repaired, denied comments stay degraded without retries', async () => {
  for (const denied of [false, true]) {
    const batch = createBatch(await scan('complete'), new Set(['One']), () => {});
    const transport = fixtureTransport();
    const request = transport.request;
    transport.request = url => {
      if (url.includes('/comment/')) throw new DOMException('Unavailable', denied ? 'NotAllowedError' : 'TimeoutError');
      return request(url);
    };
    const args = { source, signal: new AbortController().signal, progress: () => {} };
    await batch.run({ ...args, transport });
    assert.equal(batch.results.get('One').status, 'degraded');
    assert.equal(batch.pending().length, denied ? 0 : 1);
    if (!denied) {
      await batch.run({ ...args, transport: fixtureTransport() });
      assert.equal(batch.results.get('One').status, 'complete');
    }
  }
});
