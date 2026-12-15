import { detectExportRestriction, safeName, validateDocumentURL } from './access.mjs';

const tokenOK = value => typeof value === 'string' && /^[A-Za-z0-9]+$/.test(value);
const kindOf = raw => ({ 0: 'folder', 4: 'folder', 2: 'docs', 22: 'docx', 8: 'bitable', 3: 'sheet' })[raw] || String(raw ?? 'unknown').toLowerCase();
const more = data => [true, 'true', 1, '1'].includes(data?.has_more) || Boolean(data?.next_page_token);

// A role (including viewer) is not evidence for a specific operation.
function permissions(records) {
  const flags = records.flatMap(r => [r, r?.actions, r?.permission, r?.permissions]).filter(Boolean);
  function state(keys) {
    const values = flags.flatMap(f => keys.filter(k => Object.hasOwn(f, k)).map(k => f[k]));
    if (values.some(v => [false, 0, '0', 'false', 2, '2'].includes(v))) return 'denied';
    return values.length && values.every(v => v === true) ? 'allowed' : 'unknown';
  }
  const noRead = flags.some(f => [f.forbid_read, f.disable_read].some(v => [true, 1, '1', 'true'].includes(v)));
  const read = noRead ? 'denied' : state(['read', 'can_read', 'view', 'can_view']);
  const copy = state(['copy', 'copyable', 'copy_able', 'can_copy', 'allow_copy']);
  if (state(['export', 'can_export', 'allow_export']) === 'denied') return { read, copy, export: 'denied' };
  return { read, copy, download: state(['download', 'can_download', 'allow_download']) };
}

export async function scanCatalog({ url, title, transport, signal = new AbortController().signal, limit = 5000, checkIds, progress = () => {} }) {
  const source = validateDocumentURL(url, { folder: true });
  const drive = source.pathname.startsWith('/drive/folder/');
  if (!drive && !source.pathname.startsWith('/wiki/')) throw new Error('Open a shared folder or a Wiki page.');
  const root = source.pathname.split('/').at(-1);
  const rows = [], gaps = [], seen = new Set();
  const gap = (reason, row) => gaps.push({ reason, title: row.title, url: row.url });
  const request = async (path, params) => {
    signal.throwIfAborted();
    const endpoint = new URL('/space/api/' + path + '/', source);
    endpoint.search = new URLSearchParams(params);
    const response = JSON.parse(await transport.request(endpoint.href));
    signal.throwIfAborted();
    if (response.code !== 0 || !response.data) throw new Error('Could not read the directory. Check access and rescan.');
    return response;
  };

  const rootResponse = drive ? null : await request('wiki/v2/tree/get_node', { wiki_token: root });
  const first = drive ? { token: root, type: 0, name: title || 'Drive' } : rootResponse.data;
  if (first.wiki_token && first.wiki_token !== root) throw new Error('Wiki root changed.');
  const wikiParams = { space_id: first.space_id, wiki_token: root, expand_shortcut: true };
  let tree = {}, treeComplete = false;
  if (!drive && first.space_id && first.has_child !== false && permissions([first, rootResponse]).read !== 'denied') {
    try {
      const info = await request('wiki/v2/tree/get_info', wikiParams);
      tree = info.data.tree || info.data;
      const levels = [info, info.data, tree];
      treeComplete = levels.some(level => level.has_more === false) && !levels.some(more);
    } catch {
      signal.throwIfAborted();
      gaps.push({ reason: 'tree', title: first.title, url: source.href });
    }
  }

  async function* driveChildren(parent) {
    const cursors = new Set();
    const params = { length: 50, token: parent.id };
    while (true) {
      const { data } = await request('explorer/v3/children/list', params);
      if (!Array.isArray(data.node_list)) return gap('children', parent);
      for (const id of data.node_list) {
        const item = data.entities?.nodes?.[id];
        if (!tokenOK(id) || !item || (item.token && item.token !== id)) gap('metadata', parent);
        else yield { id, item };
      }
      if (data.has_more === false) return;
      const label = data.last_label;
      if (data.has_more !== true || !label || cursors.has(label) || cursors.size >= 999) return gap('pagination', parent);
      cursors.add(label);
      params.last_label = label;
    }
  }

  const wikiId = entry => typeof entry === 'string' ? entry : entry?.wiki_token || entry?.node_token;
  async function* wikiChildren(parent, meta) {
    const id = parent.id;
    const hasChildren = Boolean(meta.has_child);
    const cached = tree.child_map?.[id];
    const paged = Object.hasOwn(meta, 'child_paging') || Object.hasOwn(first, 'child_paging');
    const hints = new Map((Array.isArray(cached) ? cached : []).map(entry => [wikiId(entry), entry]));
    const cursors = new Set();
    let cursor, count = 0;
    while (true) {
      let list, pool, next, complete;
      if (paged) {
        // The ordinary child list is a snapshot without an end marker.
        if (!tokenOK(meta.obj_token) || !Number.isInteger(meta.obj_type)) return gap('metadata', parent);
        const params = { wiki_token: id, obj_token: meta.obj_token, obj_type: meta.obj_type, length: 100, rank: 1, asc: false };
        if (cursor) params.last_label = cursor;
        const response = await request('wiki/v2/tree/get_node_child_paging_v2', params);
        const { data } = response;
        list = data.node_list;
        pool = data.nodes;
        if (typeof data.has_more !== 'boolean') return gap('pagination', parent);
        next = data.last_label;
        complete = data.has_more === false && !more(response) && !more(data);
      } else if (treeComplete && Array.isArray(cached) && (cached.length || !hasChildren)) {
        list = cached;
        complete = true;
      } else {
        if (!first.space_id) return gap('children', parent);
        const params = { ...wikiParams, wiki_token: id };
        if (cursor) params.page_token = cursor;
        const response = await request('wiki/v2/tree/get_node_child', params);
        const { data } = response;
        list = data[id] ?? data.items ?? data.children ?? data.nodes;
        pool = data.node_map;
        next = data.next_page_token || response.next_page_token;
        complete = (data.has_more === false || response.has_more === false) && !more(response) && !more(data);
      }
      if (!Array.isArray(list)) return gap('children', parent);
      for (const entry of list) {
        const child = wikiId(entry);
        if (!tokenOK(child)) { gap('metadata', parent); continue; }
        if (paged && (typeof entry !== 'string' || pool?.[child]?.wiki_token !== child
          || (pool[child].parent_wiki_token && pool[child].parent_wiki_token !== id))) {
          gap('metadata', parent);
          continue;
        }
        const hint = hints.get(child);
        hints.delete(child);
        const item = typeof entry === 'string' ? pool?.[child] || tree.nodes?.[child] || hint : entry;
        if (typeof item !== 'object' && !seen.has(child)) { gap('metadata', parent); continue; }
        count++;
        yield { id: child, item, prior: pool?.[child], hint: typeof hint === 'object' ? hint : null };
      }
      if (complete) {
        if (hints.size || (!count && hasChildren)) gap('children', parent);
        return;
      }
      if (!count && !next) return gap('children', parent);
      if (typeof next !== 'string' || !next || cursors.has(next) || cursors.size >= 999) return gap('pagination', parent);
      cursors.add(next);
      cursor = next;
    }
  }

  async function documentAccess(token, type) {
    if (!tokenOK(token) || ![2, 8, 22].includes(type)) return;
    const endpoint = new URL('/space/api/suite/permission/document/actions/state/', source);
    let response;
    try {
      response = JSON.parse(await transport.request(endpoint.href, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, type, actions: ['view', 'copy', 'export'] }),
      }));
    } catch {
      signal.throwIfAborted();
      return;
    }
    signal.throwIfAborted();
    if (response?.code !== 0 || !response.data?.actions) return;
    const { actions } = response.data;
    // This endpoint reports document export rights, not raw file downloads.
    const state = value => value === 1 ? 'allowed' : value === 2 ? 'denied' : 'unknown';
    const access = { read: state(actions.view), copy: state(actions.copy), export: state(actions.export) };
    if (detectExportRestriction(response) || actions.download === 2) access.export = 'denied';
    return access;
  }

  async function visit({ id, item, prior, hint }, parent, index) {
    signal.throwIfAborted();
    if (seen.has(id)) return gap('repeat', parent);
    seen.add(id);
    const meta = drive ? item : { ...tree.nodes?.[id], ...hint, ...prior, ...item };
    const records = [item, prior, hint, tree.nodes?.[id], id === root ? rootResponse : null].filter(Boolean);
    const objectTokens = new Set(records.map(r => r.obj_token).filter(Boolean));
    if (objectTokens.size > 1) return gap('metadata', parent || { title: 'Wiki', url: source.href });
    const kind = kindOf(drive ? meta.type : meta.obj_type);
    const folder = kind === 'folder';
    const object = drive ? meta.obj_token || id : id;
    if (!tokenOK(object) || (!drive && records.some(r => r.wiki_token && r.wiki_token !== id))) return gap('metadata', parent || { title: 'Wiki', url: source.href });
    const pathType = !drive ? 'wiki' : folder ? 'drive/folder' : kind === 'bitable' ? 'base' : kind;
    const format = ['docx', 'docs'].includes(kind) ? 'MD' : kind === 'bitable' ? 'CSV' : '';
    let access = permissions(records);
    const tables = meta.tables || meta.detail_info?.tables;
    const knownTables = Array.isArray(tables) && tables.length && tables.every(t => tokenOK(t?.table_id) && !detectExportRestriction(t));
    let blocked = '';
    if (Object.values(access).includes('denied') || records.some(r => detectExportRestriction(r))) blocked = 'restricted';
    else if (!folder && (!format || (format === 'CSV' && !knownTables))) blocked = 'unsupported';
    else if (!folder && Object.values(access).includes('unknown')) {
      if (!checkIds || checkIds.has(id)) {
        const token = drive ? object : meta.obj_token;
        access = await documentAccess(token, Number(drive ? meta.type : meta.obj_type)) ?? access;
      }
      if (Object.values(access).includes('denied')) blocked = 'restricted';
      else if (Object.values(access).includes('unknown')) blocked = 'unknown';
    }
    const name = safeName(meta.title || meta.name || id).toWellFormed();
    const segment = String(index).padStart(2, '0') + '-' + [...name].slice(0, 48).join('').replace(/[. ]+$/, '');
    const row = {
      tableList: format === 'CSV' && knownTables ? tables.map(t => ({ id: t.table_id, name: t.name || t.table_id })) : null,
      id, kind, objectToken: meta.obj_token || null, folder, format, access, blocked, title: name, depth: parent ? parent.depth + 1 : 0,
      path: parent ? parent.path + '/' + segment : segment,
      url: drive && !folder && !format ? null : `${source.origin}/${pathType}/${folder ? id : object}`,
      modified: Number(meta.edit_time || meta.detail_info?.edit_time) || null,
    };
    rows.push(row);
    progress(rows.length);
    // A page can forbid copying while its children are independently exportable.
    if (access.read === 'denied') return;
    if (records.some(more)) gap('pagination', row);
    const expand = drive ? folder : Boolean(tree.child_map?.[id]?.length) || ![false, 0].includes(meta.has_child);
    if (!expand) return;
    if (row.depth >= 50) return gap('children', row);
    if (rows.length >= limit) return gap('limit', row);
    try {
      let i = 0;
      for await (const child of drive ? driveChildren(row) : wikiChildren(row, meta)) {
        if (rows.length >= limit) {
          if (!gaps.some(g => g.reason === 'limit')) gap('limit', row);
          break;
        }
        await visit(child, row, ++i);
      }
    } catch {
      signal.throwIfAborted();
      gap('children', row);
    }
  }
  await visit({ id: root, item: first }, null, 1);
  if (!rows.length) throw new Error('Cannot verify the root node.');
  return { rows, gaps };
}
