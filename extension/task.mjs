import { validateDocumentURL } from './exporter.mjs';
import { DEFAULT_SETTINGS, normalizeSettings } from './settings.mjs';
import { MESSAGES, resolveLanguage, localizeWorkerMessage } from './i18n.mjs';

const $ = (id) => document.getElementById(id);
let sourceTab;
let currentState;
let pending = false;
let settings = { ...DEFAULT_SETTINGS };
let lang = resolveLanguage(settings.language);
const t = () => MESSAGES[lang] || MESSAGES.en;

const tabValue = new URLSearchParams(location.hash.slice(1)).get('tab');
const fixedTabId = tabValue && /^\d+$/.test(tabValue) ? Number(tabValue) : null;
let sourceWindowId;
let sourceRevision = 0;

function applyLanguage(settingValue = settings.language) {
  lang = resolveLanguage(settingValue);
  const m = t();
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.title = m.appName;
  $('app-title').textContent = m.appName;
  $('settings-heading').textContent = m.settingsTitle;
  $('settings-open').title = m.settingsTitle;
  $('settings-open').setAttribute('aria-label', m.settingsTitle);
  $('settings-back-label').textContent = m.back;
  $('settings-subtitle').textContent = m.onThisDevice;
  $('export-legend').textContent = m.exportLegend;
  $('format-setting-label').textContent = m.formatLabel;
  $('setting-format').options[0].textContent = m.formatZip;
  $('setting-format').options[1].textContent = m.formatFolder;
  $('folder-hint').textContent = m.folderHint;
  $('ask-label').childNodes[0].textContent = `${m.askWhere} `;
  $('ask-hint').textContent = m.askWhereHint;
  $('whiteboards-label').textContent = m.whiteboardsLabel;
  $('setting-whiteboards').options[0].textContent = m.whiteboardsAuto;
  $('setting-whiteboards').options[1].textContent = m.whiteboardsOff;
  $('location-legend').textContent = m.saveLocationLegend;
  $('subfolder-label').textContent = m.subfolderLabel;
  $('setting-subfolder').placeholder = m.subfolderPlaceholder;
  $('folder-location-help').textContent = m.subfolderHelp;
  $('chrome-download-settings').childNodes[0].textContent = `${m.chromeDownloadSettings} `;
  $('appearance-legend').textContent = m.appearanceLegend;
  $('theme-label').textContent = m.themeLabel;
  $('setting-theme').options[0].textContent = m.themeSystem;
  $('setting-theme').options[1].textContent = m.themeLight;
  $('setting-theme').options[2].textContent = m.themeDark;
  $('language-label').textContent = m.languageLabel;
  $('setting-language').options[0].textContent = m.languageAuto;
  $('setting-language').options[1].textContent = m.languageZh;
  $('setting-language').options[2].textContent = m.languageEn;
  $('settings-note').textContent = m.settingsNote;
  $('settings-save').textContent = m.saveSettings;
  $('doc-eyebrow').textContent = m.currentDocument;
  $('format-desc').textContent = m.archiveDesc;
  $('scope-label').textContent = m.exportScopeLabel;
  $('export-scope').options[0].textContent = m.scopeSingle;
  $('export-scope').options[1].textContent = m.scopeWikiTree;
  $('cancel').textContent = m.btnCancel;
  $('previous-label').textContent = m.previousExport;
  $('export-details-summary').textContent = m.exportDetails;
  $('footer-local').textContent = m.footerLocal;
  $('footer-limit').textContent = m.footerLimit;
  $('export-help').innerHTML = m.helpHtml;
  $('limits-summary').textContent = m.limitsSummary;
  $('limits-body').textContent = m.limitsBody;
  showFormat();
}

// Read the tab afresh after navigation; export snapshots describe a job, not
// the document currently selected in the browser.
async function refreshSource() {
  const revision = ++sourceRevision;
  let tab;
  try {
    tab = fixedTabId !== null ? await chrome.tabs.get(fixedTabId)
      : (await chrome.tabs.query({ active: true, ...(sourceWindowId === undefined ? { currentWindow: true } : { windowId: sourceWindowId }) }))[0];
    if (revision !== sourceRevision) return;
    sourceWindowId = tab?.windowId ?? sourceWindowId;
    validateDocumentURL(tab?.url, { folder: true });
  } catch { tab = null; }
  if (revision !== sourceRevision) return;
  sourceTab = tab;
  render(currentState);
}

function status(text, error = false) { $('status').textContent = text; $('status').className = error ? 'error' : ''; }
const cleanTitle = (title) => (title || 'Feishu document').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '').replace(/ - (飞书云文档|Feishu Docs|飞书)$/, '');

async function request(name, data = {}) {
  const response = await chrome.runtime.sendMessage({ target: 'export-service', command: name, ...data });
  if (response?.error || response?.value?.error) throw new Error(response.error || response.value.error);
  return response?.value;
}
async function command(name, data = {}) { return (await request(name, data))?.state || null; }

function applyTheme(theme) {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

function showFormat() {
  const m = t();
  $('format-label').textContent = settings.format === 'folder' ? m.markdownFolder : m.markdownArchive;
  $('format-extension').textContent = settings.format === 'folder' ? m.folderTag : m.zipTag;
  $('destination').textContent = settings.format === 'zip' && settings.askWhere ? m.destAskWhere
    : `${m.destPrefix}${settings.subfolder ? ` / ${settings.subfolder}` : ''}`;
}

function updateSettingsFields() {
  const folder = $('setting-format').value === 'folder';
  $('setting-ask').disabled = folder;
  $('folder-hint').hidden = !folder;
}

function settingsDraft() {
  return normalizeSettings({
    format: $('setting-format').value,
    subfolder: $('setting-subfolder').value,
    askWhere: $('setting-ask').checked,
    theme: $('setting-theme').value,
    whiteboards: $('setting-whiteboards').value,
    language: $('setting-language').value,
  });
}

function updateDraft() {
  const m = t();
  updateSettingsFields();
  $('clear-subfolder').hidden = !$('setting-subfolder').value;
  $('setting-subfolder').removeAttribute('aria-invalid');
  try {
    const changed = JSON.stringify(settingsDraft()) !== JSON.stringify(settings);
    $('settings-save').disabled = !changed;
    $('settings-status').className = '';
    $('settings-status').textContent = changed ? m.unsavedChanges : m.noChanges;
  } catch (error) {
    $('settings-save').disabled = true;
    $('setting-subfolder').setAttribute('aria-invalid', 'true');
    $('settings-status').className = 'error';
    $('settings-status').textContent = error.message;
  }
}

function settingsView(open) {
  $('settings-panel').hidden = !open;
  $('export-view').hidden = open;
  $('settings-open').hidden = open;
  $('settings-back').hidden = !open;
  if (open) {
    $('setting-format').value = settings.format;
    $('setting-subfolder').value = settings.subfolder;
    $('setting-ask').checked = settings.askWhere;
    $('setting-whiteboards').value = settings.whiteboards;
    $('setting-theme').value = settings.theme;
    $('setting-language').value = settings.language;
    updateDraft();
  } else {
    applyTheme(settings.theme);
    applyLanguage(settings.language);
    render(currentState);
  }
  window.scrollTo(0, 0);
}

$('settings-open').addEventListener('click', () => settingsView(true));
$('settings-back').addEventListener('click', () => settingsView(false));
$('setting-format').addEventListener('change', updateDraft);
$('setting-ask').addEventListener('change', updateDraft);
$('setting-whiteboards').addEventListener('change', updateDraft);
$('setting-subfolder').addEventListener('input', updateDraft);
$('setting-theme').addEventListener('change', () => { applyTheme($('setting-theme').value); updateDraft(); });
$('setting-language').addEventListener('change', () => { applyLanguage($('setting-language').value); updateDraft(); });
$('clear-subfolder').addEventListener('click', () => {
  $('setting-subfolder').value = '';
  updateDraft();
  $('setting-subfolder').focus();
});
$('chrome-download-settings').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://settings/downloads' }));
$('settings-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('settings-save').disabled = true;
  try {
    const value = settingsDraft();
    settings = (await request('settings-save', { settings: value })).settings;
    applyTheme(settings.theme);
    applyLanguage(settings.language);
    showFormat();
    $('settings-status').className = 'success';
    $('settings-status').textContent = t().settingsSaved;
  } catch (error) {
    $('settings-status').className = 'error';
    $('settings-status').textContent = error.message;
  } finally {
    try { $('settings-save').disabled = JSON.stringify(settingsDraft()) === JSON.stringify(settings); }
    catch { $('settings-save').disabled = true; }
  }
});

function showResult(result) {
  const m = t();
  const docs = result.report.documents || [];
  const isBatch = docs.length > 1 || result.report.run?.mode === 'wiki-tree';
  const restrictedCount = docs.filter((d) => d.operationalStatus === 'restricted').length;
  const gaps = result.report.scope?.gaps || [];
  const worstVerdict = result.report.scope?.verdict === 'incomplete' || docs.some((d) => d.integrity?.verdict === 'incomplete') ? 'incomplete'
    : docs.some((d) => d.integrity?.verdict === 'degraded') ? 'degraded' : 'complete';
  const labels = { complete: m.resultComplete, degraded: m.resultDegraded, incomplete: m.resultIncomplete };

  $('result-heading').textContent = labels[worstVerdict];
  $('verdict').textContent = worstVerdict.toUpperCase();
  $('verdict').className = `badge ${worstVerdict}`;
  const kb = (result.totalBytes / 1024).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en', { maximumFractionDigits: 0 });
  $('summary').textContent = isBatch
    ? m.summaryBatch(docs.length, result.fileCount, kb, restrictedCount)
    : m.summarySingle(result.fileCount, kb);

  $('checks').replaceChildren();
  const allIssues = gaps.map(({ reason, title }) => `${m.scopeGaps[reason]} · ${title}`);
  if (gaps.length) $('summary').textContent += ` · ${allIssues[0]}`;
  if (isBatch) {
    for (const doc of docs) {
      const st = doc.operationalStatus === 'restricted' ? 'fail'
        : doc.integrity?.verdict === 'complete' ? 'pass' : doc.integrity?.verdict === 'degraded' ? 'warn' : 'fail';
      const item = document.createElement('li');
      const icon = document.createElement('span');
      icon.className = `check-mark ${st}`;
      icon.textContent = st === 'pass' ? '✓' : '!';
      const detail = document.createElement('span');
      detail.textContent = `${doc.title}${doc.operationalStatus === 'restricted' ? (lang === 'zh' ? '（受限跳过）' : ' (restricted, skipped)') : ''}`;
      item.append(icon, detail);
      $('checks').append(item);
      for (const issue of doc.issues || []) allIssues.push(`${doc.title}: ${issue}`);
    }
  } else if (docs[0]) {
    const { integrity, issues } = docs[0];
    for (const check of integrity.checks) {
      const evidence = integrity.evidence;
      const media = evidence.media?.[check.name];
      if (check.status === 'pass' && (media?.expected === 0 || ['authorized_access', 'block_recognition', 'block_structure', 'renderability', 'sheetFallbacks'].includes(check.name))) continue;
      const entry = m.friendlyChecks[check.name];
      const text = check.status === 'pass' && entry
        ? (typeof entry === 'function' ? entry(evidence, media) : entry)
        : check.detail;
      const item = document.createElement('li');
      const icon = document.createElement('span');
      icon.className = `check-mark ${check.status}`;
      icon.textContent = check.status === 'pass' ? '✓' : '!';
      const detail = document.createElement('span');
      detail.textContent = text;
      item.append(icon, detail);
      $('checks').append(item);
    }
    allIssues.push(...issues);
  }
  $('issues').replaceChildren();
  for (const issue of allIssues) { const item = document.createElement('li'); item.textContent = issue; $('issues').append(item); }
  $('issue-details').hidden = !allIssues.length;
  $('result').hidden = false;
}

function render(state) {
  currentState = state;
  const m = t();
  const running = state?.status === 'running';
  const busy = running || state?.status === 'saving';
  const sameDocument = !!(sourceTab && state?.source && validateDocumentURL(sourceTab.url, { folder: true }).href === state.source.url);
  const previous = !!state?.source && !sameDocument && !busy;
  const path = sourceTab ? new URL(sourceTab.url).pathname : '';
  const isWiki = path.startsWith('/wiki/');
  const folder = path.startsWith('/drive/folder/');
  $('choose-files').hidden = !isWiki && !folder;
  $('choose-files').disabled = pending || busy;
  $('choose-files').className = folder ? '' : 'secondary';
  $('choose-files').textContent = lang === 'zh' ? '选择文件…' : 'Choose files…';
  $('doc-eyebrow').textContent = folder ? (lang === 'zh' ? '共享文件夹' : 'Shared folder') : m.currentDocument;
  document.querySelector('.export-options').hidden = folder;
  $('export-help').hidden = folder;
  $('footer-limit').hidden = folder;
  $('export').hidden = folder;

  $('document-heading').textContent = sourceTab ? cleanTitle(sourceTab.title) : m.noDocumentHeading;
  $('source').textContent = sourceTab ? new URL(sourceTab.url).hostname : '';
  $('wiki-scope-row').hidden = !isWiki;
  $('export-scope').disabled = pending || busy;
  $('export').disabled = pending || busy || !sourceTab;
  $('export').textContent = sameDocument ? m.btnExportAgain : m.btnExport;
  $('active-job').hidden = !busy || sameDocument;
  $('active-job').textContent = busy && !sameDocument ? `${m.exportingPrefix}: ${cleanTitle(state.source.title)}` : '';
  $('previous-export').hidden = !previous;
  $('previous-title').textContent = previous ? cleanTitle(state.source.title) : '';
  $('previous-status').textContent = previous ? localizeWorkerMessage(state.message, lang) : '';
  $('previous-download').hidden = !previous || !state.canDownload;
  $('previous-download').disabled = pending || busy;
  $('previous-download').textContent = state?.settings?.format === 'folder' ? m.btnSavePrevFolder : m.btnDownloadPrev;
  $('cancel').hidden = !running && !(state?.status === 'saving' && state.settings?.format === 'folder');
  $('cancel').disabled = pending;
  $('download').hidden = !sameDocument || !state?.canDownload;
  $('download').disabled = pending || busy;
  $('download').textContent = state?.settings?.format === 'folder' ? m.btnSaveFolderAgain : m.btnDownloadAgain;
  $('progress-area').hidden = !busy;
  $('progress').value = state?.progress || 0;
  $('result').hidden = !sameDocument || !state?.result;
  if (sameDocument && state?.result) showResult(state.result);
  const rawMessage = sameDocument || busy ? state?.message : null;
  const message = rawMessage ? localizeWorkerMessage(rawMessage, lang) : folder
    ? (lang === 'zh' ? '含子目录。可按标题和修改日期筛选。' : 'Includes subfolders. Filter by title and modification date.') : null;
  status(message || (sourceTab ? m.readyStatus : m.switchStatus), sameDocument && state?.status === 'error');
}

async function perform(name, data) {
  if (pending) return;
  pending = true;
  if (name === 'start') currentState = null;
  render(currentState);
  try { render(await command(name, data)); }
  catch (error) { status(localizeWorkerMessage(error.message, lang), true); }
  finally {
    pending = false;
    const busy = ['running', 'saving'].includes(currentState?.status);
    $('choose-files').disabled = busy;
    $('export').disabled = busy || !sourceTab;
    $('export-scope').disabled = busy;
    $('cancel').disabled = false;
    $('download').disabled = busy;
    $('previous-download').disabled = busy;
  }
}

$('choose-files').addEventListener('click', async () => {
  const source = sourceTab;
  if (!source) return;
  const url = chrome.runtime.getURL('extension/batch.html') + '#tab=' + source.id;
  await chrome.tabs.create({ url });
});
$('export').addEventListener('click', async () => {
  await refreshSource();
  if (sourceTab && !new URL(sourceTab.url).pathname.startsWith('/drive/folder/')) {
    const isWiki = validateDocumentURL(sourceTab.url).pathname.startsWith('/wiki/');
    const mode = isWiki ? $('export-scope').value : 'single';
    await perform('start', { source: { id: sourceTab.id, url: sourceTab.url }, mode });
  }
});
$('cancel').addEventListener('click', () => perform('cancel'));
$('download').addEventListener('click', () => perform('download-again'));
$('previous-download').addEventListener('click', () => perform('download-again'));

chrome.tabs.onUpdated.addListener((id, change, tab) => {
  const relevant = fixedTabId !== null ? id === fixedTabId : tab.active && tab.windowId === sourceWindowId;
  if (relevant && (change.url !== undefined || change.title !== undefined || change.status === 'complete')) void refreshSource();
});
chrome.tabs.onActivated.addListener(({ windowId }) => {
  if (fixedTabId === null && windowId === sourceWindowId) void refreshSource();
});
chrome.tabs.onRemoved.addListener((id) => {
  if (id === sourceTab?.id || id === fixedTabId) void refreshSource();
});
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.target === 'export-state' && sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL('extension/offscreen.html')) render(message.state);
});

// An already-installed unpacked build can receive files without bringing Chrome
// forward. On its next user-opened popup, reload to register the new manifest.
if (chrome.runtime.getManifest().version !== '0.4.0') {
  status('Updating Feishu Grabber. Click the toolbar icon again when it is ready.');
  chrome.runtime.reload();
} else {
  try {
    settings = (await request('settings-get')).settings;
    applyTheme(settings.theme);
  } catch (error) { status(`Could not load settings: ${error.message}`, true); }
  applyLanguage(settings.language);
  await refreshSource();
  try { render(await command('snapshot')); }
  catch (error) { render(null); status(localizeWorkerMessage(error.message, lang), true); }
}
