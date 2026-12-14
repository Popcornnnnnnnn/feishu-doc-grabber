export const MESSAGES = {
  en: {
    appName: 'Feishu Grabber',
    settingsTitle: 'Settings',
    back: 'Back',
    onThisDevice: 'On this device',
    exportLegend: 'Export',
    formatLabel: 'Format',
    formatZip: 'ZIP archive',
    formatFolder: 'Folder',
    folderHint: 'Separate files, with images and attachments kept together.',
    askWhere: 'Ask where to save',
    askWhereHint: 'ZIP only',
    whiteboardsLabel: 'Whiteboards',
    whiteboardsAuto: 'Capture as screenshot',
    whiteboardsOff: 'Skip and mark missing',
    saveLocationLegend: 'Save location',
    subfolderLabel: 'Subfolder',
    subfolderPlaceholder: 'Chrome download folder',
    subfolderHelp: 'Optional. Relative to Chrome’s download folder.',
    chromeDownloadSettings: 'Chrome download settings',
    appearanceLegend: 'Appearance',
    themeLabel: 'Theme',
    themeSystem: 'System',
    themeLight: 'Light',
    themeDark: 'Dark',
    languageLabel: 'Language',
    languageAuto: 'Auto',
    languageZh: '简体中文',
    languageEn: 'English',
    settingsNote: 'Changes apply to your next export.',
    saveSettings: 'Save settings',
    unsavedChanges: 'Unsaved changes',
    noChanges: 'No changes',
    settingsSaved: 'Settings saved.',
    currentDocument: 'Current document',
    readingTab: 'Reading source tab…',
    noDocumentHeading: 'Open a Feishu document',
    exportScopeLabel: 'Export scope',
    scopeSingle: 'Current page only',
    scopeWikiTree: 'Wiki subtree (up to 30 pages)',
    markdownArchive: 'Markdown archive',
    markdownFolder: 'Markdown folder',
    archiveDesc: 'Images, attachments & report',
    folderTag: 'Folder',
    zipTag: '.zip',
    destAskWhere: 'Choose a save location for each ZIP',
    destPrefix: 'Save to: Chrome downloads',
    btnExport: 'Export',
    btnExportAgain: 'Export again',
    btnCancel: 'Cancel',
    btnDownloadAgain: 'Download ZIP again',
    btnSaveFolderAgain: 'Save folder again',
    btnDownloadPrev: 'Download previous ZIP',
    btnSavePrevFolder: 'Save previous folder',
    readyStatus: 'Ready to export.',
    switchStatus: 'Switch to a Feishu or Lark document to export it.',
    checkingStatus: 'Checking document…',
    exportingPrefix: 'Exporting',
    previousExport: 'Previous export',
    scopeGaps: {
      limit: 'Batch limit reached. Export the remaining subtree separately', children: 'Child list unverified',
      pagination: 'More pages remain', metadata: 'Missing node details', tree: 'Tree scan failed', repeat: 'Duplicate or circular reference',
    },
    resultComplete: 'All checks passed',
    resultDegraded: 'Some content needs review',
    resultIncomplete: 'Some content is missing',
    exportDetails: 'Export details',
    footerLocal: 'Local processing · Authorized docs only',
    footerLimit: '100 MB max',
    helpHtml: 'You can close this popup while exporting.<br>Keep Chrome and the source document open.',
    limitsSummary: 'Export limitations',
    limitsBody: 'Only documents you have permission to copy or export are supported. Wiki subtree exports up to 30 pages with localized assets; anything restricted or incomplete is listed in the report.',
    summarySingle: (files, kb) => `${files} files · ${kb} KB · Includes an integrity report`,
    summaryBatch: (docs, files, kb, restricted) => `${docs} docs · ${files} files · ${kb} KB${restricted ? ` · ${restricted} restricted skipped` : ''}`,
    friendlyChecks: {
      authorized_access: 'Authorized access verified.',
      body: 'Document text saved.',
      pagination: 'All document pages retrieved.',
      comments: (e) => `${e.comments?.threads || 0} comment thread(s) and ${e.comments?.replies || 0} reply/replies saved.`,
      structuredSheets: (e, media) => `${media?.exported || 0} embedded table(s) saved with cell values and formulas.`,
      whiteboards: (e, media) => `${media?.exported || 0} whiteboard(s) saved as page screenshots.`,
    },
  },
  zh: {
    appName: '飞书文档本地备份助手',
    settingsTitle: '设置',
    back: '返回',
    onThisDevice: '仅保存在本机',
    exportLegend: '导出选项',
    formatLabel: '导出格式',
    formatZip: 'ZIP 压缩包',
    formatFolder: '本地文件夹',
    folderHint: '按文件逐个保存，自动保留本地图片与附件相对路径。',
    askWhere: '每次询问保存位置',
    askWhereHint: '仅 ZIP',
    whiteboardsLabel: '画板导出',
    whiteboardsAuto: '自动截图保存',
    whiteboardsOff: '跳过并标记缺失',
    saveLocationLegend: '保存位置',
    subfolderLabel: '下载子目录',
    subfolderPlaceholder: '浏览器默认下载文件夹',
    subfolderHelp: '可选，填写浏览器下载目录下的相对路径（如 飞书备份）。',
    chromeDownloadSettings: '打开浏览器下载设置',
    appearanceLegend: '界面与语言',
    themeLabel: '外观主题',
    themeSystem: '跟随系统',
    themeLight: '浅色',
    themeDark: '深色',
    languageLabel: '界面语言',
    languageAuto: '自动识别',
    languageZh: '简体中文',
    languageEn: 'English',
    settingsNote: '修改将在下次导出时生效。',
    saveSettings: '保存设置',
    unsavedChanges: '有未保存更改',
    noChanges: '暂无更改',
    settingsSaved: '设置已保存。',
    currentDocument: '当前文档',
    readingTab: '正在识别当前标签页…',
    noDocumentHeading: '请先打开飞书文档页面',
    exportScopeLabel: '导出范围',
    scopeSingle: '仅导出当前文档',
    scopeWikiTree: '导出知识库目录树（含子文档，最多30篇）',
    markdownArchive: 'Markdown 离线归档',
    markdownFolder: 'Markdown 离线文件夹',
    archiveDesc: '含本地化图片、附件与完整性报告',
    folderTag: '文件夹',
    zipTag: '.zip',
    destAskWhere: '导出时手动选择 ZIP 保存位置',
    destPrefix: '保存位置：浏览器默认下载目录',
    btnExport: '开始导出',
    btnExportAgain: '重新导出',
    btnCancel: '取消',
    btnDownloadAgain: '再次下载 ZIP',
    btnSaveFolderAgain: '再次保存文件夹',
    btnDownloadPrev: '下载上次 ZIP',
    btnSavePrevFolder: '保存上次文件夹',
    readyStatus: '已就绪，点击开始本地备份。',
    switchStatus: '请先切换到您已登录且有查看权限的飞书文档页面。',
    checkingStatus: '正在检测文档…',
    exportingPrefix: '正在导出',
    previousExport: '上次导出记录',
    scopeGaps: {
      limit: '达到单批上限，请另行导出剩余目录', children: '子目录未核实',
      pagination: '还有分页未读取', metadata: '节点信息不全', tree: '目录扫描失败', repeat: '存在重复或循环引用',
    },
    resultComplete: '全部校验通过',
    resultDegraded: '部分内容需核对',
    resultIncomplete: '部分内容缺失或受限',
    exportDetails: '查看详情与提示',
    footerLocal: '纯本地处理 · 仅备份本人有权限文档',
    footerLimit: '上限 100 MB',
    helpHtml: '开始后可关闭弹窗，扩展会在后台完成打包。<br>导出期间请保持浏览器和原文档标签页开启。',
    limitsSummary: '使用边界说明',
    limitsBody: '仅支持备份本人账号有复制/导出权限的飞书文档与多维表格，遇到“禁止复制/禁止下载”文档会自动中止。知识库目录树单次最多支持 30 篇，图片自动本地化保存。',
    summarySingle: (files, kb) => `共 ${files} 个文件 · ${kb} KB · 含完整性校验报告`,
    summaryBatch: (docs, files, kb, restricted) => `共处理 ${docs} 篇文档 · ${files} 个文件 · ${kb} KB${restricted ? ` · 已跳过 ${restricted} 篇受限文档` : ''}`,
    friendlyChecks: {
      authorized_access: '已校验文档权限合规。',
      body: '文档正文已完整保存为 Markdown。',
      pagination: '分页内容已全部拉取完成。',
      comments: (e) => `已保存 ${e.comments?.threads || 0} 条评论与 ${e.comments?.replies || 0} 条回复。`,
      structuredSheets: (e, media) => `已导出 ${media?.exported || 0} 个内嵌电子表格及公式结果。`,
      whiteboards: (e, media) => `已将 ${media?.exported || 0} 个画板保存为高清截图。`,
    },
  },
};

export function resolveLanguage(setting = 'auto') {
  if (setting === 'zh' || setting === 'en') return setting;
  const navLang = (globalThis.chrome?.i18n?.getUILanguage?.() || globalThis.navigator?.language || 'en').toLowerCase();
  return navLang.startsWith('zh') ? 'zh' : 'en';
}

export function localizeWorkerMessage(message, lang) {
  if (!message || lang !== 'zh') return message;
  const exact = {
    'Starting export…': '正在初始化导出任务…',
    'Reading document': '正在读取文档内容…',
    'Reading Wiki structure': '正在读取知识库目录结构…',
    'Processing tables': '正在解析内嵌电子表格…',
    'Reading comments': '正在读取文档评论…',
    'Checking export integrity': '正在校验导出完整性…',
    'Preparing download': '正在生成下载文件…',
    'Preparing batch archive': '正在打包知识库压缩包…',
    'Packaging archive…': '正在打包 ZIP 压缩包…',
    'Saving ZIP…': '正在保存 ZIP 文件…',
    'Saving document folder…': '正在逐个保存文件到文件夹…',
    'ZIP saved to your Chrome download location.': 'ZIP 已保存到浏览器默认下载目录。',
    'Cancelling…': '正在取消…',
    'Export cancelled. No new files were saved.': '已取消导出，未保存新文件。',
    'Reading Bitable tables': '正在读取多维表格数据表…',
  };
  if (exact[message]) return exact[message];
  if (message.startsWith('Export stopped:')) {
    return '已停止导出：该文档限制复制或下载，本工具仅支持导出本人有权限的飞书文档。';
  }
  if (message.startsWith('Folder saved:')) {
    return message.replace('Folder saved:', '文件夹已保存：').replace('files', '个文件');
  }
  if (message.startsWith('Exporting ')) {
    return message.replace('Exporting ', '正在导出 ');
  }
  if (message.startsWith('Saving resource ')) {
    return message.replace('Saving resource ', '正在下载本地图片/附件 ').replace(' of ', ' / ');
  }
  if (message.startsWith('Capturing whiteboard ')) {
    return message.replace('Capturing whiteboard ', '正在截图保存画板 ').replace(' of ', ' / ');
  }
  if (message.startsWith('Saving files: ')) {
    return message.replace('Saving files: ', '正在保存文件：').replace(' of ', ' / ');
  }
  if (message.startsWith('Reading document page ')) {
    return message.replace('Reading document page ', '正在读取文档第 ') + ' 页…';
  }
  if (message.startsWith('Export cancelled.')) {
    return message.replace('Export cancelled.', '已取消导出。');
  }
  return message;
}
