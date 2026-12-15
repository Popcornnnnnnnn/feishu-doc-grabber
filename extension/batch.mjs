import { validateDocumentURL } from './access.mjs';
import { scanCatalog } from './catalog.mjs';
import { createBrowserTransport } from './browser-transport.mjs';
import { createBatch, folderWriter } from './batch-run.mjs';
import { resolveLanguage, MESSAGES } from './i18n.mjs';
import { normalizeSettings } from './settings.mjs';

const $ = id => document.getElementById(id);
const settings = normalizeSettings((await chrome.storage.local.get('settings')).settings);
const lang = resolveLanguage(settings.language);
const t = (en, zh) => lang === 'zh' ? zh : en;
const sourceId = Number(new URLSearchParams(location.hash.slice(1)).get('tab'));
const labels = {
  restricted: t('Restricted', '权限受限'), unsupported: t('Unsupported', '暂不支持'), unknown: t('Unverified', '权限待核'),
  denied: t('Denied', '禁止'), allowed: t('Allowed', '允许'), complete: t('Verified', '已核验'),
  incomplete: t('Incomplete', '缺失'), failed: t('Failed', '失败'), degraded: t('Partial', '待核验'),
};
document.documentElement.lang = lang;
document.title = t('Batch export', '批量导出') + ' · Feishu Grabber';
if (settings.theme !== 'system') document.documentElement.dataset.theme = settings.theme;
$('hint').textContent = t('Select a folder to include matching descendants. Filters keep other selections. Keep this page and the source open.',
  '勾选目录可选中匹配的子项。筛选外的选择会保留并导出。请保持此页和来源页打开。');
$('query').placeholder = t('Search titles', '搜索文件标题');
$('query').setAttribute('aria-label', $('query').placeholder);
$('modified').textContent = t('Modified from', '修改日期');
$('through').textContent = t('through', '至');
$('clear').textContent = t('Clear filters', '清除筛选');
$('select').textContent = t('Select matches', '选中匹配项');
$('none').textContent = t('Clear all', '取消全选');
$('scan').textContent = t('Rescan', '重新扫描');
$('cancel').textContent = t('Stop', '停止');
const selection = new Set(), collapsed = new Set();
let source, catalog, batch, controller, output, detail, reportPending = false;
const files = () => catalog.rows.filter(r => !r.folder);
const selected = () => files().filter(r => selection.has(r.id));
const busy = () => Boolean(controller);
function notice(message = '', warning = false) {
  $('notice').textContent = message;
  $('notice').classList.toggle('error', warning);
}
function date(row) {
  if (!row.modified) return '';
  const d = new Date(row.modified * 1000);
  return isNaN(d) ? '' : [d.getFullYear(), ...[d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0'))].join('-');
}
function matches(row) {
  const from = $('from').value, to = $('to').value;
  return row.title.toLocaleLowerCase().includes($('query').value.trim().toLocaleLowerCase())
    && (!(from || to) || Boolean(date(row)) && (!from || date(row) >= from) && (!to || date(row) <= to));
}
function element(type, text = '', className = '') {
  const el = document.createElement(type);
  el.className = className;
  el.textContent = text;
  return el;
}
function icon(group, format) {
  const holder = element('span');
  // Static SVG only. Source metadata always goes through textContent.
  holder.innerHTML = group
    ? '<svg width="17" height="16" viewBox="0 0 20 18"><path fill="#e9ac41" d="M1 3Q1 1 3 1H8L10 3H17Q19 3 19 5V15Q19 17 17 17H3Q1 17 1 15Z"/><path stroke="#ffe3a4" d="M1 6H19"/></svg>'
    : '<svg width="17" height="18" viewBox="0 0 20 20"><path fill="currentColor" d="M3 1H12L17 6V19H3Z"/><path stroke="white" d="M6 9H14M6 12H14M6 15H11"/></svg>';
  holder.style.color = format === 'CSV' ? 'var(--green)' : format ? 'var(--accent)' : 'var(--muted)';
  return holder;
}
function drawRow(row, members, group, depth, key) {
  const tree = $('tree');
  const line = element('div', '', group ? 'row group' : 'row');
  line.style.setProperty('--indent', Math.min(8, depth) * 19 + 'px');
  const name = element('div', '', 'title');
  if (group) {
    const fold = element('button', collapsed.has(key) ? '▸' : '▾', 'fold');
    fold.setAttribute('aria-label', row.title);
    fold.setAttribute('aria-expanded', !collapsed.has(key));
    fold.onclick = () => { if (!collapsed.delete(key)) collapsed.add(key); draw(); };
    name.append(fold);
  } else name.append(element('span', '', 'spacer'));
  const box = element('input');
  box.type = 'checkbox';
  box.dataset.item = key;
  const count = members.filter(x => selection.has(x.id)).length;
  box.checked = members.length > 0 && count === members.length;
  box.indeterminate = count > 0 && count < members.length;
  box.disabled = busy() || !!batch || !members.length;
  box.onchange = () => {
    for (const item of members) box.checked ? selection.add(item.id) : selection.delete(item.id);
    draw();
    for (const input of tree.querySelectorAll('input')) if (input.dataset.item === key) input.focus({ preventScroll: true });
  };
  const label = element('label');
  label.title = row.path;
  label.append(box, icon(group, row.format), element('span', row.title));
  name.append(label);
  const result = batch?.results.get(row.id);
  const status = row.blocked || result?.status;
  const tag = group ? `${count} / ${members.length}` : labels[status] || row.format;
  const action = element(group ? 'span' : 'button', group ? '' : t('Preview', '预览'), 'inspect');
  action.setAttribute('aria-label', action.textContent + ' ' + row.title);
  action.onclick = () => { detail = detail === key ? null : key; draw(); };
  line.append(name, element('span', tag, 'tag ' + (group || !status ? '' : status === 'complete' ? 'good' : 'bad')),
    element('time', group ? '' : date(row)), action);
  tree.append(line);
  if (!group && detail === key) {
    const a = row.access;
    const save = a.export ? t('Export', '导出') + ' ' + labels[a.export] : t('Download', '下载') + ' ' + labels[a.download];
    const rights = [t('Read', '阅读') + ' ' + labels[a.read], t('Copy', '复制') + ' ' + labels[a.copy], save];
    const format = row.format === 'CSV' ? t('CSV per table', '按表导出 CSV') : t('Markdown · images · attachments · comments · tables', 'Markdown · 图片 · 附件 · 评论 · 表格');
    const lines = [row.title + (date(row) ? ' · ' + date(row) : ''), rights.join(' · '),
      row.blocked ? labels[row.blocked] : format, result?.output || row.path + '/', ...(result?.issues || [])];
    tree.append(element('div', lines.join('\n'), 'detail'));
  }
}

function draw() {
  $('scan').disabled = busy() || !source;
  $('scan').textContent = batch ? t('New export', '新建导出') : t('Rescan', '重新扫描');
  $('cancel').hidden = !busy();
  $('cancel').disabled = !!controller?.signal.aborted;
  $('meter').hidden = !busy();
  $('picker').hidden = !catalog;
  $('go').disabled = true;
  $('go').hidden = !catalog;
  if (!catalog) return;
  const { rows, gaps } = catalog;
  $('gaps').hidden = !gaps.length;
  $('gaps').textContent = [t('Incomplete directory. Rescan to continue.', '目录范围不完整，请重新扫描。'),
    ...gaps.map(g => MESSAGES[lang].scopeGaps[g.reason] + ' · ' + g.title)].join('\n');
  const eligible = files().filter(r => !r.blocked);
  const visible = new Set(files().filter(matches));
  const chosen = selected();
  const hidden = chosen.filter(r => !visible.has(r)).length;
  $('count').textContent = t(`${chosen.length} of ${eligible.length} eligible selected`, `已选 ${chosen.length} / ${eligible.length} 份可导出文件`)
    + (hidden ? t(` · ${hidden} outside filter`, ` · 筛选外已选 ${hidden} 份`) : '');
  $('select').disabled = busy() || !!batch || !eligible.some(r => visible.has(r));
  $('none').disabled = busy() || !!batch || !chosen.length;
  $('tree').replaceChildren();
  // Rows arrive in depth-first order. A Wiki branch can have its own page.
  function branch(i, depth) {
    const row = rows[i];
    let end = i + 1;
    while (end < rows.length && rows[end].depth > row.depth) end++;
    const group = row.folder || end > i + 1;
    if (group) {
      const descendants = rows.slice(i, end).filter(r => visible.has(r));
      if (!descendants.length && ($('query').value || $('from').value || $('to').value)) return end;
      const key = 'group-' + row.id;
      drawRow(row, descendants.filter(r => !r.blocked), true, depth++, key);
      if (collapsed.has(key)) return end;
    }
    if (visible.has(row)) drawRow(row, row.blocked ? [] : [row], false, depth, row.id);
    for (let j = i + 1; j < end;) j = branch(j, depth);
    return end;
  }
  branch(0, 0);
  if (!visible.size) $('tree').append(element('div', t('No matching files', '没有匹配文件'), 'detail'));
  const counts = ['restricted', 'unknown', 'unsupported'].map(k => [k, files().filter(r => r.blocked === k).length]);
  $('excluded').textContent = counts.filter(([, n]) => n).map(([k, n]) => labels[k] + ' × ' + n).join(' · ');
  const md = chosen.filter(r => r.format === 'MD').length;
  $('formats').textContent = `Markdown × ${md}　CSV × ${chosen.length - md}`;
  $('location').textContent = output?.name || t('Choose a local folder · Keep hierarchy', '选择本地保存位置 · 保留目录层级');
  const pending = batch?.pending().length ?? chosen.length;
  $('go').disabled = busy() || !!gaps.length || (!pending && !reportPending);
  $('go').textContent = !batch ? t(`Export ${pending} files`, `导出 ${pending} 份`)
    : pending ? t(`Retry ${pending} unfinished`, `只补未完成的 ${pending} 份`)
    : reportPending ? t('Retry report', '补存报告') : t('Finished', '已处理');
}

async function checkSource() {
  const tab = await chrome.tabs.get(sourceId);
  const url = validateDocumentURL(tab.url, { folder: true }).href;
  if (source && source.url !== url) throw new Error(t('Source changed. Reopen from the original tab.', '来源已变化，请从原页面重新打开。'));
  return { url, title: tab.title };
}
async function run(scanning) {
  if (busy()) return;
  controller = new AbortController();
  const { signal } = controller;
  $('meter').removeAttribute('value');
  draw();
  try {
    if (!scanning && !batch) {
      const folder = await showDirectoryPicker({ mode: 'readwrite' });
      signal.throwIfAborted();
      output = await folder.getDirectoryHandle(`Feishu-${crypto.randomUUID().slice(0, 12)}`, { create: true });
      batch = createBatch(catalog, selection, folderWriter(output));
      draw();
    }
    source = await checkSource();
    const transport = createBrowserTransport(sourceId, source.url, signal);
    if (scanning) {
      $('heading').textContent = source.title;
      $('source-type').textContent = new URL(source.url).pathname.startsWith('/wiki/') ? 'Wiki' : t('Shared folder', '共享文件夹');
      const initial = !catalog || !!batch;
      const previous = new Map(catalog?.rows.map(row => [row.id, row.url]));
      const next = await scanCatalog({ ...source, transport, signal, progress: n => notice(t(`Scanning · ${n} entries`, `扫描中 · ${n} 项`)) });
      const keep = next.rows.filter(r => !r.folder && !r.blocked && (initial || (selection.has(r.id) && previous.get(r.id) === r.url)));
      selection.clear();
      keep.forEach(r => selection.add(r.id));
      collapsed.clear();
      catalog = next;
      batch = output = detail = null;
      reportPending = false;
      notice(initial ? '' : t('Selections kept. Check new entries before exporting.', '已保留已有选择，请勾选新增项。'));
    } else {
      notice(t('Rechecking permissions…', '正在重新检查权限…'));
      reportPending = true;
      if (!batch.pending().length) await batch.report();
      else await batch.run({ source, transport, signal, progress: ({ title, index, total, fraction }) => {
        $('meter').value = fraction;
        notice(`${index} / ${total} · ${title}`);
      } });
      reportPending = false;
      const verified = [...batch.results.values()].filter(x => x.status === 'complete').length;
      const total = batch.plan.length;
      notice(t(`Verified ${verified} of ${total} selected · See INDEX.md and export-report.json`,
        `已核验 ${verified} / ${total} 份 · 详见 INDEX.md 和 export-report.json`), verified !== total);
    }
  } catch (error) {
    notice(error.name === 'AbortError' ? t('Stopped. Existing files are kept.', '已停止，已保存的文件会保留。') : error.message, true);
  } finally {
    controller = null;
    draw();
  }
}

$('cancel').onclick = () => { controller?.abort(); $('cancel').disabled = true; };
$('go').onclick = () => run(false);
$('scan').onclick = () => run(true);
$('none').onclick = () => { selection.clear(); draw(); };
$('select').onclick = () => { files().filter(r => !r.blocked && matches(r)).forEach(r => selection.add(r.id)); draw(); };
const filters = ['query', 'from', 'to'].map($);
for (const input of filters) input.oninput = () => { collapsed.clear(); draw(); };
$('clear').onclick = () => { filters.forEach(input => { input.value = ''; }); collapsed.clear(); draw(); };
window.addEventListener('beforeunload', event => {
  if (busy() && batch) { event.preventDefault(); event.returnValue = true; }
});
await run(true);
