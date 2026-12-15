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

function nativeWiki({ grant = { view: 1, copy: 1, export: 1 }, stalled = false, revoked = false, parent = {}, parentGrant } = {}) {
  const calls = [];
  const base = fixtureTransport({ scenario: 'wiki-tree' });
  const node = (id, child) => ({ wiki_token: id, obj_type: 22, obj_token: 'Doc' + id, has_child: child, child_paging: null });
  const root = { ...node('Root', true), space_id: 'Space', ...parent };
  const children = { One: node('One', false), Two: node('Two', false) };
  if (revoked) children.Two.can_download = false;
  const transport = { ...base, async request(url, options) {
    const { pathname, searchParams } = new URL(url);
    const ok = data => JSON.stringify({ code: 0, data });
    if (pathname.endsWith('/get_node/')) return ok(root);
    if (pathname.endsWith('/get_info/')) return ok({ tree: { child_map: { Root: ['One'] }, nodes: { One: children.One } } });
    if (pathname.endsWith('/get_node_child/')) return ok({ Root: Object.values(children) });
    if (pathname.endsWith('/get_node_child_paging_v2/')) {
      const label = searchParams.get('last_label');
      calls.push(label);
      const list = !label ? ['One'] : label === 'a+b' ? [] : ['Two'];
      return ok({ node_list: list, nodes: children, has_more: label !== 'last', last_label: !label || stalled ? 'a+b' : 'last' });
    }
    if (pathname.endsWith('/permission/document/actions/state/')) {
      const body = JSON.parse(options.body);
      calls.push(body.token);
      assert.equal(options.method, 'POST');
      assert.deepEqual(body.actions, ['view', 'copy', 'export']);
      assert.equal(body.type, 22);
      if (grant === null) throw new Error('Unavailable');
      return ok({ actions: body.token === 'DocRoot' ? parentGrant ?? grant : grant });
    }
    throw new Error('Unexpected request');
  } };
  return { calls, transport };
}

const wikiURL = 'https://fixture.feishu.cn/wiki/Root';
test('native Wiki resolves object permissions and follows labels past an empty intermediate page', async () => {
  const { calls, transport } = nativeWiki();
  const { rows, gaps } = await scanCatalog({ url: wikiURL, transport });
  assert.deepEqual(gaps, []);
  assert.deepEqual(rows.map(row => [row.id, row.blocked]), [['Root', ''], ['One', ''], ['Two', '']]);
  assert.deepEqual(calls.filter(s => !s?.startsWith('Doc')), [null, 'a+b', 'last']);
  assert.deepEqual(calls.filter(s => s?.startsWith('Doc')).sort(), ['DocOne', 'DocRoot', 'DocTwo']);
});

test('permission errors, unknown values and explicit denials never authorize an export', async () => {
  for (const [grant, reason] of [[null, 'unknown'], [{ view: 1, copy: 1 }, 'unknown'],
    [{ view: 1, copy: 1, export: 3 }, 'unknown'], [{ view: 1, copy: 2, export: 1 }, 'restricted'],
    [{ view: 1, copy: 1, export: 2 }, 'restricted'], [{ view: 2, copy: 1, export: 1 }, 'restricted']]) {
    const { transport } = nativeWiki({ grant });
    const { rows } = await scanCatalog({ url: wikiURL, transport });
    assert.equal(rows[0].blocked, reason);
  }
  const { transport, calls } = nativeWiki({ revoked: true });
  const { rows } = await scanCatalog({ url: wikiURL, transport });
  assert.equal(rows.at(-1).blocked, 'restricted');
  assert.ok(!calls.includes('DocTwo'));
});

test('export restrictions on a readable Wiki parent leave authorized children selectable', async () => {
  for (const options of [
    { parent: { actions: { view: true, copy: false } } },
    { parent: { actions: { view: 1, export: 2 } } },
    { parentGrant: { view: 1, copy: 1, export: 2 } },
  ]) {
    const { transport } = nativeWiki(options);
    const catalog = await scanCatalog({ url: wikiURL, transport });
    assert.deepEqual(catalog.gaps, []);
    assert.equal(catalog.rows[0].blocked, 'restricted');
    const batch = createBatch(catalog, new Set(['Root', 'One', 'Two']), () => {});
    assert.deepEqual(batch.plan.map(row => row.id), ['One', 'Two']);
  }
});

test('a denied Wiki read excludes the branch without a listing failure', async () => {
  for (const options of [{ parent: { view: 2 } }, { parentGrant: { view: 2, copy: 1, export: 1 } }]) {
    const { transport, calls } = nativeWiki(options);
    const { rows, gaps } = await scanCatalog({ url: wikiURL, transport });
    assert.deepEqual(gaps, []);
    assert.deepEqual(rows.map(row => row.blocked), ['restricted']);
    assert.ok(!calls.includes(null));
  }
});

test('numeric denials anywhere in directory permissions take precedence over an affirmative probe', async () => {
  for (const key of ['view', 'copy', 'export', 'download']) {
    for (const field of [null, 'actions', 'permission', 'permissions']) {
      const flags = { [key]: 2 };
      const { transport, calls } = nativeWiki({ parent: field ? { [field]: flags } : flags });
      const { rows } = await scanCatalog({ url: wikiURL, transport });
      assert.equal(rows[0].blocked, 'restricted', (field || 'node') + '.' + key);
      assert.ok(!calls.includes('DocRoot'));
    }
  }
});

test('repeating native Wiki label leaves a gap even when earlier rows are eligible', async () => {
  const { transport } = nativeWiki({ stalled: true });
  const catalog = await scanCatalog({ url: wikiURL, transport });
  assert.ok(catalog.gaps.some(gap => gap.reason === 'pagination'));
  assert.throws(() => createBatch(catalog, new Set(['One']), () => {}), /Incomplete directory/);
});

test('a document export grant is rechecked only for queued Wiki files and can be revoked', async () => {
  const { transport } = nativeWiki();
  const catalog = await scanCatalog({ url: wikiURL, transport });
  assert.deepEqual(catalog.rows[1].access, { read: 'allowed', copy: 'allowed', export: 'allowed' });
  const batch = createBatch(catalog, new Set(['One']), () => {});
  const run = ({ transport }) => batch.run({ source: { url: wikiURL }, transport, signal: new AbortController().signal, progress: () => {} });
  await run(nativeWiki({ grant: null }));
  assert.equal(batch.pending().length, 1);
  const denied = nativeWiki({ grant: { view: 1, copy: 1, export: 2 } });
  await run(denied);
  assert.deepEqual(denied.calls.filter(s => s?.startsWith('Doc')), ['DocOne']);
  assert.equal(batch.results.get('One').status, 'restricted');
  assert.equal(batch.pending().length, 0);
});

test('Drive fills missing grants by document token without probing restricted items', async () => {
  const transport = fixtureTransport();
  const request = transport.request;
  const checks = [];
  transport.request = async (url, options) => {
    if (!url.endsWith('/permission/document/actions/state/')) return request(url, options);
    checks.push(JSON.parse(options.body).token);
    return JSON.stringify({ code: 0, data: { actions: { view: 1, copy: 1, export: 1, edit: 2 } } });
  };
  const catalog = await scanCatalog({ ...source, transport });
  assert.deepEqual(checks, ['Unknown']);
  assert.equal(catalog.rows.find(row => row.id === 'Unknown').blocked, '');
  assert.equal(catalog.rows.find(row => row.id === 'Locked').blocked, 'restricted');
});
