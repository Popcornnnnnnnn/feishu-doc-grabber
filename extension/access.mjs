export class ExportRestrictedError extends Error {
  constructor(message = 'Export stopped: this document restricts copying or downloading. Feishu Grabber only exports documents you have permission to copy or export.') {
    super(message);
    this.name = 'ExportRestrictedError';
    this.code = 'EXPORT_RESTRICTED';
  }
}

const RESTRICTED_CONTROL_VALUES = new Set([1, 2, '1', '2', 'forbid', 'forbidden', 'denied', 'disable', 'disabled']);
const RESTRICTION_FALSE_KEYS = ['read', 'can_read', 'can_view', 'view', 'copy', 'copyable', 'copy_able', 'can_copy', 'allow_copy', 'export', 'can_export', 'allow_export', 'download', 'can_download', 'allow_download'];
const RESTRICTION_TRUE_KEYS = ['forbid_read', 'forbid_copy', 'forbid_export', 'forbid_download', 'disable_copy', 'disable_export', 'disable_download', 'copy_forbid', 'export_forbid'];

function inspectPermissionRecord(record) {
  if (!record || typeof record !== 'object') return null;
  for (const key of RESTRICTION_FALSE_KEYS) {
    if ([false, 0, '0', 'false'].includes(record[key])) return `Permission flag "${key}" is disabled.`;
  }
  for (const key of RESTRICTION_TRUE_KEYS) {
    if ([true, 1, '1', 'true'].includes(record[key])) return `Permission flag "${key}" is enabled.`;
  }
  for (const key of ['copy_control', 'export_control', 'download_control']) {
    if (RESTRICTED_CONTROL_VALUES.has(record[key])) return `Permission control "${key}" is restricted (${record[key]}).`;
  }
  return null;
}

export function detectExportRestriction(parsedClientVars, canonicalNode = null, html = '') {
  const candidates = [];
  for (const container of [parsedClientVars?.data, parsedClientVars, canonicalNode?.data, canonicalNode]) {
    if (!container || typeof container !== 'object') continue;
    candidates.push(container);
    for (const nestedKey of ['actions', 'permission', 'permissions', 'security_setting', 'securitySetting', 'security', 'authority', 'perm', 'extra']) {
      if (container[nestedKey] && typeof container[nestedKey] === 'object') candidates.push(container[nestedKey]);
    }
  }
  for (const candidate of candidates) {
    const reason = inspectPermissionRecord(candidate);
    if (reason) return reason;
  }
  if (typeof html === 'string' && html) {
    if (/"(?:copyable|copy_able|can_copy|allow_copy|allow_export|can_export|allow_download|can_download)"\s*:\s*false/i.test(html)) {
      return 'Document metadata disables copying, exporting, or downloading.';
    }
    if (/"(?:forbid_copy|forbid_export|forbid_download|disable_copy|disable_export|disable_download|copy_forbid)"\s*:\s*true/i.test(html)) {
      return 'Document metadata marks copying, exporting, or downloading as forbidden.';
    }
  }
  return null;
}

export function validateDocumentURL(value, { folder = false } = {}) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Open a Feishu or Lark document, then click the extension icon.'); }
  const isFolder = folder && /^\/drive\/folder\/[A-Za-z0-9]+\/?$/.test(url.pathname);
  if (url.protocol !== 'https:' || url.username || url.password || url.port
      || !/(^|\.)(feishu\.cn|larkoffice\.com|larksuite\.com)$/.test(url.hostname)
      || (!isFolder && !/^\/(docx|wiki|docs|base)\/[A-Za-z0-9]+\/?$/.test(url.pathname))) {
    throw new Error('Open a Feishu or Lark document, then click the extension icon.');
  }
  url.pathname = url.pathname.replace(/\/$/, '');
  url.hash = '';
  url.search = '';
  return url;
}

export function safeName(value) {
  const name = String(value || 'Untitled').normalize('NFC')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 120).toWellFormed().replace(/[. ]+$/g, '');
  return /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name) ? `_${name}` : name || 'Untitled';
}
