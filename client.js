/**
 * Browser half of dsh-taskkit (本地工作流).
 *
 * Hand-authored static DSH Client module: no JSX, no TypeScript, no runtime
 * imports beyond the host-provided React runtime. Communicates with the Host
 * half solely via DSH 0.4.0-rc.2 owner-authenticated Fetch routes on
 * /api/dsh-taskkit/rpc and /api/dsh-taskkit/events.
 */
window.__ModuleLoader__.load({
  id: 'dsh-taskkit',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef } = React

    const NAMESPACE = 'dsh-taskkit'
    const PANEL_ID = 'taskkit'
    const RPC_ROUTE = 'api/dsh-taskkit/rpc'
    const EVENTS_ROUTE = 'api/dsh-taskkit/events'
    const MAX_CLIENT_LOG_LINES = 2000

    const MESSAGES = Object.freeze({
      en: Object.freeze({
        'app.title': 'Local workflows',
        'app.subtitle': 'Deterministic local script pipelines — zero AI tokens at runtime.',
        'toolbar.refresh': 'Refresh',
        'toolbar.refreshAria': 'Reload recipes from external directory',
        'toolbar.openConfig': 'Config folder',
        'toolbar.openConfigAria': 'Open external configuration directory',
        'toolbar.aiCreate': 'AI create',
        'toolbar.aiCreateAria': 'Draft a new recipe in dsh chat',
        'toolbar.settings': 'Settings',
        'toolbar.settingsAria': 'Open workflow workbench settings',
        'filter.all': 'All',
        'filter.ungrouped': 'Ungrouped',
        'filter.searchPlaceholder': 'Search workflows, groups, tags...',
        'filter.searchAria': 'Search workflows',
        'filter.clearSearch': 'Clear search',
        'backup.bannerTitle': 'Unrestored file backup(s) detected from a previous session',
        'backup.bannerDesc': 'A prior run exited unexpectedly before restoring modified files. Restore them now to return them to their exact original bytes.',
        'backup.restoreAll': 'Restore affected files',
        'backup.restoring': 'Restoring...',
        'backup.restoreOne': 'Restore',
        'backup.empty': 'No residual backups. All patched files are clean.',
        'parseError.title': 'Some recipe files could not be parsed',
        'parseError.reveal': 'Locate file',
        'card.steps': '{n} steps',
        'card.stepOne': '1 step',
        'card.lastSuccess': 'Last OK: {time}',
        'card.neverRun': 'Never run',
        'card.openDir': 'Open working folder',
        'card.openOutput': 'Open last output',
        'card.run': 'Run',
        'card.running': 'Running',
        'card.waiting': 'Confirm',
        'empty.title': 'No workflows yet',
        'empty.description': 'Create a declarative YAML or JSON recipe in your external recipes directory. Recipes never live inside the plugin repo.',
        'empty.aiBtn': 'Create with AI',
        'empty.sampleBtn': 'Generate sample workflow',
        'empty.filteredTitle': 'No matching workflows',
        'empty.filteredDesc': 'Try clearing the search query or selecting a different group.',
        'empty.resetFilter': 'Reset filters',
        'empty.pathLabel': 'Recipes folder',
        'empty.note': '100% local deterministic execution. User data is isolated outside Git.',
        'status.loading': 'Loading local workflows...',
        'status.offline': 'Host bridge unreachable. Reload or confirm the Host half is active.',
        'status.retry': 'Retry',
        'drawer.eyebrow': 'Local workflows',
        'drawer.close': 'Close panel',
        'drawer.revealRecipe': 'Locate recipe file',
        'drawer.history': 'History',
        'drawer.backToRun': 'Back to runner',
        'drawer.settingsTitle': 'Settings',
        'drawer.dryRunTitle': 'Dry run preview',
        'drawer.inputsTitle': 'Parameters',
        'drawer.resetDefaults': 'Reset defaults',
        'drawer.varPreview': 'Expanded variables preview',
        'drawer.secretMaskNote': 'Secret (masked in logs, never saved)',
        'drawer.noInputs': 'This workflow has no input parameters.',
        'drawer.stepsTitle': 'Pipeline steps',
        'drawer.skipStep': 'Skip',
        'drawer.runFromHere': 'Run from here',
        'drawer.startRun': 'Start run',
        'drawer.previewChanges': 'Dry run',
        'drawer.previewFromHere': 'Preview from here',
        'drawer.stopRestore': 'Stop & restore',
        'drawer.confirmPrompt': 'Manual checkpoint',
        'drawer.confirmInputsTitle': 'Parameters for next stage',
        'drawer.confirmOpenPath': 'Open folder',
        'drawer.confirmContinue': 'Continue',
        'drawer.confirmAbort': 'Abort & restore',
        'drawer.groupLabel': 'Group',
        'drawer.groupPlaceholder': 'Group name (empty = ungrouped)',
        'drawer.groupSave': 'Save',
        'drawer.groupSaved': 'Group updated',
        'drawer.deleteRecipe': 'Delete workflow',
        'drawer.deleteConfirmTitle': 'Delete "{name}"?',
        'drawer.deleteConfirmDesc': 'Removes the recipe file in recipes/ along with its run history and saved parameters. Your scripts and business folders are untouched.',
        'drawer.deleteConfirmBtn': 'Confirm delete',
        'drawer.cancel': 'Cancel',
        'drawer.clearRunState': 'Clear status',
        'drawer.clearSkips': 'Clear skips ({n})',
        'drawer.collapse': 'Collapse',
        'drawer.expand': 'Expand',
        'drawer.dismiss': 'Dismiss',
        'drawer.lastUsedChip': 'Last used: {val}',
        'drawer.globalInputs': 'Shared parameters',
        'drawer.stageRunOnly': 'Run stage',
        'drawer.stagePreview': 'Preview stage',
        'drawer.stageStartFrom': 'From stage',
        'drawer.stepDetails': 'Details',
        'drawer.stepConfig': 'Configuration',
        'drawer.stepOutputs': 'Outputs',
        'drawer.stepLogs': 'Step logs',
        'drawer.logsAutoScrollPaused': 'Scroll paused (jump to bottom to resume)',
        'drawer.logsTitle': 'Live log console',
        'drawer.copyLogs': 'Copy logs',
        'drawer.askDsh': 'Send to dsh',
        'drawer.logsTruncated': '{n} earlier lines truncated to keep memory low.',
        'drawer.noLogs': 'No output yet. Run or preview the workflow to inspect activity.',
        'drawer.failedTitle': 'Step failed',
        'drawer.restoredNote': 'Restored {n} original file(s) automatically.',
        'drawer.restoreErrorNote': 'Failed to restore {n} file(s). Check backups in Settings.',
        'step.pending': 'Pending',
        'step.running': 'Running',
        'step.waiting_confirm': 'Waiting confirm',
        'step.succeeded': 'Succeeded',
        'step.failed': 'Failed',
        'step.aborted': 'Aborted',
        'step.skipped': 'Skipped',
        'step.will_skip': 'Will skip',
        'stepType.patch_file': 'Patch file',
        'stepType.exec': 'Command',
        'stepType.unzip': 'Unzip',
        'stepType.confirm': 'Confirm',
        'stepType.file_op': 'File op',
        'run.succeeded': 'Succeeded',
        'run.failed': 'Failed',
        'run.aborted': 'Aborted',
        'run.running': 'Running',
        'run.waiting_confirm': 'Waiting confirm',
        'history.title': 'Run history',
        'history.empty': 'No run history recorded for this workflow yet.',
        'history.duration': '{ms} ms',
        'history.sec': '{s} s',
        'history.inputsLabel': 'Inputs',
        'dryRun.summaryOk': 'All checks passed. Review the exact changes below before running.',
        'dryRun.summaryErr': '{n} blocking error(s) found. Resolve them before running.',
        'dryRun.noDiff': 'No content change (matched text is identical).',
        'dryRun.matches': '{actual}/{expected} match(es)',
        'dryRun.restoreYes': 'Auto-restore',
        'dryRun.restoreNo': 'Persistent',
        'dryRun.cumulative': 'Cumulative',
        'dryRun.scopeNote': '{active} step(s) active, {skipped} skipped.',
        'dryRun.captureKeys': 'Captures',
        'dryRun.confirmInputsList': 'Mid-run inputs',
        'dryRun.outputsTitle': 'Expected outputs',
        'outputs.title': 'Run outputs',
        'outputs.openDir': 'Open folder',
        'outputs.openFile': 'Open',
        'outputs.reveal': 'Locate',
        'outputs.copyPath': 'Copy path',
        'outputs.missing': 'Not found',
        'outputs.kindDir': 'Folder',
        'outputs.kindFile': 'File',
        'dryRun.matchedZip': 'Latest zip',
        'dryRun.noZipWarning': 'Current match warning',
        'dryRun.verifyList': 'Verify exists',
        'dryRun.backBtn': 'Back to edit',
        'dryRun.confirmRunBtn': 'Confirm & run',
        'settings.dataDir': 'External data directory',
        'settings.dataDirHint': 'Stores recipes/, state.json, history/, and backups/. Must be outside the plugin source and any Git repo.',
        'settings.encoding': 'Default terminal encoding',
        'settings.encodingAuto': 'Auto (UTF-8 / GBK fallback)',
        'settings.encodingUtf8': 'UTF-8',
        'settings.encodingGbk': 'GBK (Windows Chinese)',
        'settings.historyLimit': 'History retention per workflow',
        'settings.save': 'Save settings',
        'settings.saving': 'Saving...',
        'settings.saved': 'Settings saved',
        'settings.browse': 'Browse',
        'settings.browseAria': 'Choose external data directory',
        'settings.browseUnavailable': 'Native folder picker is unavailable here; enter the path manually.',
        'settings.backupsTitle': 'Residual file backups',
        'settings.sampleTitle': 'Sample workflow',
        'settings.sampleDesc': 'Create or overwrite the sanitized two-stage sample recipe in your external recipes/ folder.',
        'settings.sampleBtn': 'Generate / reset sample',
        'toast.deleted': 'Workflow deleted',
        'toast.recipeRemoved': 'Current workflow was removed',
        'toast.copied': 'Copied to clipboard',
        'toast.aiOpened': 'Draft opened in dsh chat',
        'toast.aiFallback': 'Chat unavailable — prompt copied to clipboard',
        'toast.refreshed': 'Recipes refreshed',
        'toast.sampleCreated': 'Sample workflow generated in external recipes folder',
        'toast.restored': 'Restored {n} file(s)',
        'toast.restorePartial': 'Restored {ok}, failed {fail}',
        'toast.desktopUnavailable': 'Desktop file manager unavailable here',
        'toast.opened': 'Opened in system file manager',
        'toast.aborted': 'Abort requested — stopping and restoring files',
        'group.collapse': 'Collapse group',
        'group.expand': 'Expand group',
        'common.unknownError': 'Unknown error',
        'common.boolOn': 'Enabled',
        'common.boolOff': 'Disabled',
      }),
      zh: Object.freeze({
        'app.title': '本地工作流',
        'app.subtitle': '本地确定性流水线工作台 —— 运行期零大模型、零 Token 消耗。',
        'toolbar.refresh': '刷新',
        'toolbar.refreshAria': '从外部目录重新加载配方',
        'toolbar.openConfig': '配置目录',
        'toolbar.openConfigAria': '打开外部配置目录',
        'toolbar.aiCreate': 'AI 录单',
        'toolbar.aiCreateAria': '跳转到 dsh 对话区生成新任务配方',
        'toolbar.settings': '设置',
        'toolbar.settingsAria': '打开工作台设置',
        'filter.all': '全部',
        'filter.ungrouped': '未分组',
        'filter.searchPlaceholder': '搜索任务名、分组或标签...',
        'filter.searchAria': '搜索任务',
        'filter.clearSearch': '清空搜索',
        'backup.bannerTitle': '检测到上次异常退出未还原的文件备份',
        'backup.bannerDesc': '上一次运行在还原文件前意外中断。点击下方按钮可将受影响文件按原始字节完整还原。',
        'backup.restoreAll': '还原受影响文件',
        'backup.restoring': '正在还原...',
        'backup.restoreOne': '还原',
        'backup.empty': '没有残留备份，所有修改过的文件均已还原。',
        'parseError.title': '部分配方文件解析失败',
        'parseError.reveal': '定位文件',
        'card.steps': '{n} 个步骤',
        'card.stepOne': '1 个步骤',
        'card.lastSuccess': '上次成功：{time}',
        'card.neverRun': '尚未运行',
        'card.openDir': '打开关联目录',
        'card.openOutput': '打开产出目录',
        'card.run': '运行',
        'card.running': '运行中',
        'card.waiting': '待确认',
        'empty.title': '还没有本地工作流',
        'empty.description': '在外部 recipes/ 目录中添加声明式 YAML 或 JSON 配方文件。用户配置与插件源码彻底隔离，绝不写入 Git 仓库。',
        'empty.aiBtn': '通过 AI 录单创建任务',
        'empty.sampleBtn': '生成示例任务',
        'empty.filteredTitle': '没有匹配的任务',
        'empty.filteredDesc': '尝试清空搜索词或切换其他分组。',
        'empty.resetFilter': '重置筛选',
        'empty.pathLabel': '配方目录',
        'empty.note': '100% 本地确定性运行，数据隔离于外部独立目录。',
        'status.loading': '正在加载本地工作流...',
        'status.offline': '无法连接 Host 服务，请刷新或确认插件 Host 端已启用。',
        'status.retry': '重试',
        'drawer.eyebrow': '本地工作流',
        'drawer.close': '关闭抽屉',
        'drawer.revealRecipe': '在系统管理器中定位配方文件',
        'drawer.history': '历史记录',
        'drawer.backToRun': '返回执行',
        'drawer.settingsTitle': '设置',
        'drawer.dryRunTitle': '运行前预览 (Dry Run)',
        'drawer.inputsTitle': '运行参数',
        'drawer.resetDefaults': '重置默认',
        'drawer.varPreview': '变量展开预览',
        'drawer.secretMaskNote': '敏感参数（日志自动脱敏为 ***，绝不落盘）',
        'drawer.noInputs': '此任务无需填写参数。',
        'drawer.stepsTitle': '执行步骤',
        'drawer.skipStep': '跳过',
        'drawer.runFromHere': '从此步重跑',
        'drawer.startRun': '开始运行',
        'drawer.previewChanges': '预览改动 (Dry Run)',
        'drawer.previewFromHere': '从此步预览',
        'drawer.stopRestore': '停止并还原',
        'drawer.confirmPrompt': '人工检查卡点',
        'drawer.confirmInputsTitle': '后续阶段参数（可补充或修改）',
        'drawer.confirmOpenPath': '打开目录',
        'drawer.confirmContinue': '继续执行',
        'drawer.confirmAbort': '终止并还原',
        'drawer.groupLabel': '分组',
        'drawer.groupPlaceholder': '输入分组名（留空=未分组）',
        'drawer.groupSave': '保存分组',
        'drawer.groupSaved': '分组已更新',
        'drawer.deleteRecipe': '删除任务',
        'drawer.deleteConfirmTitle': '确认删除任务「{name}」？',
        'drawer.deleteConfirmDesc': '会删除 recipes/ 中的配方文件及其运行历史和已保存参数，不会删除你的脚本或业务目录。',
        'drawer.deleteConfirmBtn': '确认删除',
        'drawer.cancel': '取消',
        'drawer.clearRunState': '清空本次状态',
        'drawer.clearSkips': '取消全部跳过 ({n})',
        'drawer.collapse': '收起',
        'drawer.expand': '展开',
        'drawer.dismiss': '关闭提示',
        'drawer.lastUsedChip': '上次运行：{val}',
        'drawer.globalInputs': '全局参数',
        'drawer.stageRunOnly': '仅跑本阶段',
        'drawer.stagePreview': '预览本阶段',
        'drawer.stageStartFrom': '从此阶段起',
        'drawer.stepDetails': '详情',
        'drawer.stepConfig': '配置摘要',
        'drawer.stepOutputs': '步骤输出',
        'drawer.stepLogs': '本步日志',
        'drawer.logsAutoScrollPaused': '已暂停跟滚（回到底部恢复）',
        'drawer.logsTitle': '实时日志台',
        'drawer.copyLogs': '复制日志',
        'drawer.askDsh': '发给 dsh 排查',
        'drawer.logsTruncated': '已自动截断较早的 {n} 行日志以保持低内存占用。',
        'drawer.noLogs': '暂无日志输出，运行或预览任务后在此查看。',
        'drawer.failedTitle': '步骤执行失败',
        'drawer.restoredNote': '已自动按原始字节还原 {n} 个文件。',
        'drawer.restoreErrorNote': '有 {n} 个文件未能自动还原，请在设置中查看残留备份。',
        'step.pending': '待执行',
        'step.running': '运行中',
        'step.waiting_confirm': '等待人工确认',
        'step.succeeded': '成功',
        'step.failed': '失败',
        'step.aborted': '已中止',
        'step.skipped': '已跳过',
        'step.will_skip': '下次跳过',
        'stepType.patch_file': '文件补丁',
        'stepType.exec': '命令执行',
        'stepType.unzip': '解压归档',
        'stepType.confirm': '人工确认',
        'stepType.file_op': '文件操作',
        'run.succeeded': '成功',
        'run.failed': '失败',
        'run.aborted': '已中止',
        'run.running': '运行中',
        'run.waiting_confirm': '等待确认',
        'history.title': '历史执行记录',
        'history.empty': '该任务暂无历史执行记录。',
        'history.duration': '{ms} 毫秒',
        'history.sec': '{s} 秒',
        'history.inputsLabel': '参数',
        'dryRun.summaryOk': '所有预检已通过，请核对下方改动详情后执行。',
        'dryRun.summaryErr': '发现 {n} 个阻塞错误，请先修正后再运行。',
        'dryRun.noDiff': '内容无变化（匹配结果与原文相同）。',
        'dryRun.matches': '匹配 {actual}/{expected} 次',
        'dryRun.restoreYes': '结束自动还原',
        'dryRun.restoreNo': '持久写入',
        'dryRun.cumulative': '叠加预览',
        'dryRun.scopeNote': '将执行 {active} 步，跳过 {skipped} 步。',
        'dryRun.captureKeys': '捕获变量',
        'dryRun.confirmInputsList': '卡点补参项',
        'dryRun.outputsTitle': '预期产出物',
        'outputs.title': '本次产出物',
        'outputs.openDir': '打开目录',
        'outputs.openFile': '打开',
        'outputs.reveal': '定位',
        'outputs.copyPath': '复制路径',
        'outputs.missing': '未生成',
        'outputs.kindDir': '目录',
        'outputs.kindFile': '文件',
        'dryRun.matchedZip': '最新匹配压缩包',
        'dryRun.noZipWarning': '当前未匹配到压缩包',
        'dryRun.verifyList': '校验产出文件',
        'dryRun.backBtn': '返回修改',
        'dryRun.confirmRunBtn': '确认并运行',
        'settings.dataDir': '外部配置目录',
        'settings.dataDirHint': '存放 recipes/、state.json、history/ 与 backups/。禁止设在插件源码目录或任何 Git 仓库内。',
        'settings.encoding': '默认终端编码',
        'settings.encodingAuto': '自动识别 (UTF-8 / GBK 回退)',
        'settings.encodingUtf8': 'UTF-8',
        'settings.encodingGbk': 'GBK (Windows 中文)',
        'settings.historyLimit': '单任务历史保留条数',
        'settings.save': '保存设置',
        'settings.saving': '保存中...',
        'settings.saved': '设置已保存',
        'settings.browse': '选择目录',
        'settings.browseAria': '选择外部配置目录',
        'settings.browseUnavailable': '当前环境不支持原生目录选择器，请手动输入路径。',
        'settings.backupsTitle': '残留文件备份',
        'settings.sampleTitle': '示例任务',
        'settings.sampleDesc': '在外部 recipes/ 目录中生成或覆盖最新的脱敏两阶段示例配方。',
        'settings.sampleBtn': '生成 / 重置示例任务',
        'toast.deleted': '已删除任务配方',
        'toast.recipeRemoved': '当前任务已被移除',
        'toast.copied': '已复制到剪贴板',
        'toast.aiOpened': '已在 dsh 对话区预填草稿',
        'toast.aiFallback': '对话区不可用，提示词已复制到剪贴板',
        'toast.refreshed': '已刷新任务配方',
        'toast.sampleCreated': '已在外部 recipes/ 目录生成脱敏示例任务',
        'toast.restored': '已还原 {n} 个文件',
        'toast.restorePartial': '还原成功 {ok} 个，失败 {fail} 个',
        'toast.desktopUnavailable': '当前环境不支持打开系统文件管理器',
        'toast.opened': '已在系统文件管理器中打开',
        'toast.aborted': '已发出中止请求，正在清理进程并还原文件',
        'group.collapse': '折叠分组',
        'group.expand': '展开分组',
        'common.unknownError': '未知错误',
        'common.boolOn': '已开启',
        'common.boolOff': '已关闭',
      }),
    })

    // Verified native DSH theme sprite symbol ids (all end in -regular).
    const ICONS = Object.freeze({
      workflow: 'dsw-icon-checklist-outline-regular',
      layers: 'dsw-icon-layers-outline-regular',
      details: 'dsw-icon-inspect-outline-regular',
      close: 'dsw-icon-close-outline-regular',
      check: 'dsw-icon-check-circle-outline-regular',
      clock: 'dsw-icon-clock-outline-regular',
      search: 'dsw-icon-search-outline-regular',
      plus: 'dsw-icon-plus-outline-regular',
      chevronDown: 'dsw-icon-chevron-down-outline-regular',
      chevronUp: 'dsw-icon-chevron-up-outline-regular',
      chevronRight: 'dsw-icon-chevron-right-outline-regular',
      settings: 'dsw-icon-settings-outline-regular',
      info: 'dsw-icon-info-outline-regular',
      play: 'dsw-icon-play-outline-regular',
      stop: 'dsw-icon-stop-fill-regular',
      trash: 'dsw-icon-trash-outline-regular',
      refresh: 'dsw-icon-refresh-outline-regular',
      folderOpen: 'dsw-icon-folder-open-outline-regular',
      clip: 'dsw-icon-paperclip-outline-regular',
      warning: 'dsw-icon-warning-outline-regular',
      code: 'dsw-icon-code-outline-regular',
      terminal: 'dsw-icon-terminal-outline-regular',
    })

    const CSS = `
.dtk-page {
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  font-family: var(--dsw-font-family);
  font-size: 14px;
  line-height: 1.5;
}
.dtk-page *,
.dtk-page *::before,
.dtk-page *::after {
  box-sizing: border-box;
}
.dtk-toolbar {
  flex: 0 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  min-height: 68px;
  padding: 16px clamp(20px, 4vw, 40px);
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base);
}
html[data-platform='darwin'] .dtk-toolbar {
  padding-top: calc(16px + var(--dsh-frame-top-clearance, 0px));
}
.dtk-heading {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.dtk-heading-mark {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-card-tile-fill);
}
.dtk-heading-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dtk-heading-copy h1 {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 18px;
  font-weight: 500;
  line-height: 26px;
}
.dtk-heading-copy p {
  margin: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dtk-toolbar-actions {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.dtk-filter-bar {
  flex: 0 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
  padding: 12px clamp(20px, 4vw, 40px);
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base);
}
.dtk-pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dtk-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 11px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  color: var(--dsw-alias-label-secondary);
  background: transparent;
  font: inherit;
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
  cursor: pointer;
}
.dtk-pill[aria-pressed='true'] {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-appearance-selected-fill);
  border-color: var(--dsw-alias-border-selected);
  font-weight: 500;
}
@media (hover: hover) {
  .dtk-pill:hover {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
.dtk-search-wrap {
  position: relative;
  display: flex;
  align-items: center;
  flex: 0 1 260px;
  min-width: 180px;
}
.dtk-search-icon {
  position: absolute;
  left: 10px;
  display: inline-flex;
  color: var(--dsw-alias-label-tertiary);
  pointer-events: none;
}
.dtk-input,
.dtk-select,
.dtk-textarea {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--dsw-radius-md);
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-border-l3);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
}
.dtk-search-input {
  padding-left: 32px;
  padding-right: 30px;
}
.dtk-search-clear {
  position: absolute;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  color: var(--dsw-alias-label-tertiary);
  background: transparent;
  cursor: pointer;
}
@media (hover: hover) {
  .dtk-search-clear:hover {
    color: var(--dsw-alias-label-primary);
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
.dtk-textarea {
  height: auto;
  min-height: 68px;
  padding: 8px 10px;
  resize: vertical;
}
.dtk-input::placeholder,
.dtk-textarea::placeholder {
  color: var(--dsw-alias-label-tertiary);
}
.dtk-input:focus-visible,
.dtk-select:focus-visible,
.dtk-textarea:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
.dtk-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--dsw-radius-md);
  color: var(--dsw-alias-label-primary);
  background: transparent;
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
}
.dtk-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.dtk-button--sm {
  height: 28px;
  padding: 0 10px;
  border-radius: var(--dsw-radius-sm);
  font-size: 12px;
}
.dtk-button--outline {
  box-shadow: inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-border-l3);
}
.dtk-button--primary {
  color: var(--dsw-alias-label-primary-foreground);
  background: var(--dsw-alias-button-primary-fill);
}
.dtk-button--danger {
  color: var(--dsw-alias-state-error-primary);
  box-shadow: inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-state-error-primary);
  background: var(--dsw-alias-interactive-bg-hover-danger);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, var(--dsw-alias-bg-base));
}
@media (hover: hover) {
  .dtk-button--outline:not(:disabled):hover,
  .dtk-button--ghost:not(:disabled):hover {
    background: var(--dsw-alias-interactive-bg-hover);
  }
  .dtk-button--primary:not(:disabled):hover {
    background: var(--dsw-alias-button-primary-hover);
  }
  .dtk-button--danger:not(:disabled):hover {
    color: var(--dsw-alias-label-primary-foreground);
    background: var(--dsw-alias-state-error-primary);
  }
}
.dtk-button:not(:disabled):active {
  background: var(--dsw-alias-interactive-bg-active);
}
.dtk-button--primary:not(:disabled):active {
  background: var(--dsw-alias-button-primary-dimmed);
}
.dtk-icon-button {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  color: var(--dsw-alias-label-secondary);
  background: transparent;
  cursor: pointer;
}
.dtk-icon-button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
@media (hover: hover) {
  .dtk-icon-button:not(:disabled):hover {
    color: var(--dsw-alias-label-primary);
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
.dtk-button:focus-visible,
.dtk-icon-button:focus-visible,
.dtk-pill:focus-visible,
.dtk-switch:focus-visible,
.dtk-group-toggle:focus-visible,
.dtk-disclosure-btn:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.dtk-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-2);
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
  white-space: nowrap;
}
.dtk-badge--success {
  color: var(--dsw-alias-state-success-primary);
  border-color: var(--dsw-alias-state-success-primary);
  background: var(--dsw-alias-state-success-tertiary);
}
.dtk-badge--warn {
  color: var(--dsw-alias-state-warn-label);
  border-color: var(--dsw-alias-state-warn-primary);
  background: var(--dsw-alias-state-warn-tertiary);
}
.dtk-badge--error {
  color: var(--dsw-alias-state-error-primary);
  border-color: var(--dsw-alias-state-error-primary);
  background: var(--dsw-alias-interactive-bg-hover-danger);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, var(--dsw-alias-bg-base));
}
.dtk-badge--business {
  color: var(--dsw-alias-state-business-primary);
  border-color: var(--dsw-alias-state-business-primary);
  background: var(--dsw-alias-appearance-selected-fill);
}
.dtk-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  scrollbar-gutter: stable;
}
.dtk-content {
  width: 100%;
  max-width: calc(1120px + 2 * clamp(20px, 4vw, 40px));
  margin: 0 auto;
  padding: 20px clamp(20px, 4vw, 40px) 48px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.dtk-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  padding: 12px 16px;
  border: 0.5px solid var(--dsw-alias-state-warn-primary);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-state-warn-tertiary);
  color: var(--dsw-alias-label-primary);
}
.dtk-banner--error {
  border-color: var(--dsw-alias-state-error-primary);
  border-left: 3px solid var(--dsw-alias-state-error-primary);
  background: var(--dsw-alias-interactive-bg-hover-danger);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, var(--dsw-alias-bg-base));
  color: var(--dsw-alias-label-primary);
}
.dtk-banner--error .dtk-banner-copy strong {
  color: var(--dsw-alias-state-error-primary);
}
.dtk-banner--error .dtk-banner-copy span {
  color: var(--dsw-alias-label-primary);
}
.dtk-banner-main {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
  flex: 1 1 280px;
}
.dtk-banner-icon {
  flex: none;
  margin-top: 2px;
  color: var(--dsw-alias-state-warn-label);
}
.dtk-banner--error .dtk-banner-icon {
  color: var(--dsw-alias-state-error-primary);
}
.dtk-banner-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dtk-banner-copy strong {
  font-size: 13px;
  font-weight: 500;
}
.dtk-banner-copy span {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
.dtk-parse-list {
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dtk-parse-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
.dtk-parse-item code {
  font-family: var(--ds-font-family-code);
  color: var(--dsw-alias-label-primary);
}
.dtk-group-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dtk-group-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  padding: 2px 6px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  color: var(--dsw-alias-label-secondary);
  background: transparent;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
@media (hover: hover) {
  .dtk-group-toggle:hover {
    color: var(--dsw-alias-label-primary);
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
.dtk-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  gap: 14px;
}
.dtk-task-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 14px;
  padding: 16px 18px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-card-fill);
  transition: background var(--ds-transition-duration-fast, 0.1s) var(--ds-ease-in-out, ease);
}
@media (hover: hover) {
  .dtk-task-card:hover {
    background: var(--dsw-alias-card-fill-hover);
  }
}
.dtk-task-top {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.dtk-task-title-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.dtk-task-title {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  line-height: 22px;
  color: var(--dsw-alias-label-primary);
  word-break: break-word;
}
.dtk-task-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--dsw-alias-label-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.dtk-task-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 2px;
}
.dtk-task-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 10px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
}
.dtk-task-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
}
.dtk-task-meta span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dtk-task-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
}
.dtk-card {
  width: 100%;
  overflow: hidden;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-card-fill);
}
.dtk-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: clamp(44px, 7vw, 76px) 24px;
  text-align: center;
}
.dtk-empty-art {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 60px;
  height: 60px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-card-tile-fill);
}
.dtk-empty h3 {
  margin: 4px 0 0;
  color: var(--dsw-alias-label-primary);
  font-size: 16px;
  font-weight: 500;
  line-height: 24px;
}
.dtk-empty p {
  max-width: 540px;
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.65;
}
.dtk-empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 6px;
}
.dtk-empty-path {
  font-family: var(--ds-font-family-code);
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
  background: var(--dsw-alias-bg-layer-1);
  padding: 4px 10px;
  border-radius: var(--dsw-radius-sm);
  border: 0.5px solid var(--dsw-alias-border-l1);
  word-break: break-all;
}
.dtk-empty-note {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
}
.dtk-empty-note svg {
  color: var(--dsw-alias-state-success-primary);
}
.dtk-toast {
  position: fixed;
  z-index: 1100;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: fit-content;
  min-width: 0;
  max-width: min(420px, calc(100vw - 32px));
  padding: 9px 16px;
  border-radius: var(--dsw-radius-md);
  color: var(--dsw-alias-toast-label);
  background: var(--dsw-alias-toast-bg);
  box-shadow: var(--dsw-elevation-prominent);
  font-family: var(--dsw-font-family);
  font-size: 13px;
  line-height: 1.45;
  text-align: center;
  word-break: break-word;
  pointer-events: none;
}
.dtk-overlay {
  position: fixed;
  z-index: 1000;
  inset: 0;
  overflow: clip;
  pointer-events: none;
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family);
  font-size: 14px;
  line-height: 1.5;
}
.dtk-overlay[data-drawer-open='true'] {
  pointer-events: auto;
}
.dtk-overlay *,
.dtk-overlay *::before,
.dtk-overlay *::after {
  box-sizing: border-box;
}
.dtk-scrim {
  position: absolute;
  z-index: 30;
  inset: var(--dsh-frame-chrome-top, 0px) 0 0;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  background: var(--dsw-alias-bg-mask-1);
  transition:
    opacity var(--ds-transition-duration, 0.2s) var(--ds-ease-in-out, ease),
    visibility 0s linear var(--ds-transition-duration, 0.2s);
}
.dtk-overlay[data-drawer-open='true'] .dtk-scrim {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transition: opacity var(--ds-transition-duration, 0.2s) var(--ds-ease-in-out, ease);
}
.dtk-drawer {
  position: absolute;
  z-index: 31;
  top: var(--dsh-frame-top-clearance, 0px);
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  width: clamp(360px, 44vw, 540px);
  max-width: calc(100vw - 48px);
  overflow: hidden;
  border-left: 0.5px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
  box-shadow: var(--dsw-elevation-prominent);
  opacity: 1;
  visibility: hidden;
  transform: translateX(100%);
  transition:
    transform var(--ds-transition-duration, 0.2s) var(--ds-ease-in-out, ease),
    visibility 0s linear var(--ds-transition-duration, 0.2s);
}
.dtk-drawer[data-drawer-size='compact'] {
  width: clamp(340px, 34vw, 420px);
  max-width: calc(100vw - 48px);
}
.dtk-drawer[data-drawer-size='wide'] {
  width: clamp(420px, 52vw, 640px);
  max-width: calc(100vw - 48px);
}
.dtk-overlay[data-drawer-open='true'] .dtk-drawer {
  visibility: visible;
  transform: translateX(0);
  will-change: transform;
  transition: transform var(--ds-transition-duration, 0.2s) var(--ds-ease-in-out, ease);
}
.dtk-drawer:focus {
  outline: none;
}
.dtk-drawer-header {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 14px 22px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.dtk-drawer-heading {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dtk-drawer-eyebrow {
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 16px;
}
.dtk-drawer-heading h2 {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 16px;
  font-weight: 500;
  line-height: 24px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dtk-drawer-head-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
}
.dtk-drawer-pinned {
  flex: 0 0 auto;
  max-height: 42%;
  overflow: auto;
  padding: 12px 22px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dtk-drawer-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 18px 22px 24px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.dtk-drawer-footer {
  flex: 0 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 22px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
}
.dtk-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dtk-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.dtk-section-head h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.dtk-form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px;
  padding: 14px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-base);
}
.dtk-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.dtk-field label {
  font-size: 12px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
  display: flex;
  align-items: center;
  gap: 4px;
}
.dtk-field-hint {
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
}
.dtk-switch-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 32px;
}
.dtk-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 36px;
  height: 20px;
  padding: 2px;
  border: 0;
  border-radius: 999px;
  background: var(--dsw-alias-border-l3);
  cursor: pointer;
}
.dtk-switch[aria-checked='true'] {
  background: var(--dsw-alias-state-business-primary);
}
.dtk-switch-thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--dsw-alias-label-primary-foreground);
  transform: translateX(0);
  transition: transform var(--ds-transition-duration-fast, 0.1s) var(--ds-ease-in-out, ease);
}
.dtk-switch[aria-checked='true'] .dtk-switch-thumb {
  transform: translateX(16px);
}
.dtk-disclosure-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 0;
  border: 0;
  color: var(--dsw-alias-label-secondary);
  background: transparent;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.dtk-var-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--ds-font-family-code);
  font-size: 12px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-sm);
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
}
.dtk-var-table td {
  padding: 6px 10px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
  vertical-align: top;
  word-break: break-all;
}
.dtk-var-table tr:last-child td {
  border-bottom: 0;
}
.dtk-var-table td:first-child {
  color: var(--dsw-alias-label-tertiary);
  white-space: nowrap;
  width: 34%;
}
.dtk-stepper {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dtk-step-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-base);
}
.dtk-step-card[data-status='running'],
.dtk-step-card[data-status='waiting_confirm'] {
  border-color: var(--dsw-alias-state-business-primary);
}
.dtk-step-card[data-status='failed'] {
  border-color: var(--dsw-alias-state-error-primary);
}
.dtk-step-card[data-status='succeeded'] {
  border-color: var(--dsw-alias-state-success-primary);
}
.dtk-step-card[data-status='skipped'] {
  opacity: 0.65;
}
.dtk-step-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.dtk-step-left {
  flex: 1 1 0;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dtk-step-index {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  font-size: 11px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-2);
  border: 0.5px solid var(--dsw-alias-border-l2);
}
.dtk-step-card[data-status='succeeded'] .dtk-step-index {
  color: var(--dsw-alias-state-success-primary);
  border-color: var(--dsw-alias-state-success-primary);
  background: var(--dsw-alias-state-success-tertiary);
}
.dtk-step-card[data-status='failed'] .dtk-step-index {
  color: var(--dsw-alias-state-error-primary);
  border-color: var(--dsw-alias-state-error-primary);
  background: var(--dsw-alias-interactive-bg-hover-danger);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, var(--dsw-alias-bg-base));
}
.dtk-step-card[data-status='running'] .dtk-step-index,
.dtk-step-card[data-status='waiting_confirm'] .dtk-step-index {
  color: var(--dsw-alias-state-business-primary);
  border-color: var(--dsw-alias-state-business-primary);
  background: var(--dsw-alias-appearance-selected-fill);
}
.dtk-step-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dtk-step-right {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
}
.dtk-step-subrow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  padding-left: 30px;
}
.dtk-step-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.dtk-step-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}
.dtk-skip-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
.dtk-rerun-btn {
  opacity: 0.78;
  transition: opacity var(--ds-transition-duration-fast, 0.1s) ease;
}
.dtk-step-card:hover .dtk-rerun-btn,
.dtk-step-card:focus-within .dtk-rerun-btn {
  opacity: 1;
}
.dtk-confirm-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--dsw-radius-sm);
  border: 0.5px solid var(--dsw-alias-state-warn-primary);
  background: var(--dsw-alias-state-warn-tertiary);
  font-size: 13px;
}
.dtk-confirm-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.dtk-step-error {
  font-family: var(--ds-font-family-code);
  font-size: 12px;
  padding: 8px 10px;
  border-radius: var(--dsw-radius-sm);
  border: 0.5px solid var(--dsw-alias-state-error-primary);
  border-left: 3px solid var(--dsw-alias-state-error-primary);
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover-danger);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, var(--dsw-alias-bg-base));
  word-break: break-word;
}
.dtk-stage-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1);
}
.dtk-stage-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 6px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.dtk-stage-title {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dtk-stage-title strong {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.dtk-stage-title span {
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
}
.dtk-stage-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.dtk-group-edit-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-base);
}
.dtk-group-edit-row label {
  font-size: 12px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
  white-space: nowrap;
}
.dtk-hint-chip {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  padding: 1px 7px;
  margin-top: 2px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-2);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
@media (hover: hover) {
  .dtk-hint-chip:hover {
    color: var(--dsw-alias-label-primary);
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
.dtk-step-detail {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: var(--dsw-radius-sm);
  border: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  font-size: 12px;
}
.dtk-step-detail-logs {
  max-height: 140px;
  overflow: auto;
  font-family: var(--ds-font-family-code);
  font-size: 11px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-all;
}
.dtk-step-title-btn {
  flex: 1 1 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dtk-confirm-form {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 10px;
  padding: 10px;
  border-radius: var(--dsw-radius-sm);
  border: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base);
}
.dtk-outputs-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border: 0.5px solid var(--dsw-alias-state-success-primary);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-state-success-tertiary);
}
.dtk-outputs-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.dtk-output-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 8px 10px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-base);
}
.dtk-output-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1 1 200px;
}
.dtk-output-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.dtk-output-path {
  font-family: var(--ds-font-family-code);
  font-size: 11px;
  color: var(--dsw-alias-label-secondary);
  word-break: break-all;
}
.dtk-output-actions {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.dtk-console {
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-base);
  overflow: hidden;
}
.dtk-console-body {
  max-height: 280px;
  overflow: auto;
  padding: 10px 12px;
  font-family: var(--ds-font-family-code);
  font-size: var(--dsh-code-font-size, 12px);
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
}
.dtk-log-group-head {
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
  margin: 8px 0 4px;
  padding-bottom: 2px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.dtk-log-group-head:first-child {
  margin-top: 0;
}
.dtk-log-line--stderr {
  color: var(--dsw-alias-state-error-primary);
}
.dtk-log-line--system {
  color: var(--dsw-alias-label-tertiary);
}
.dtk-diff-box {
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-sm);
  overflow: auto;
  background: var(--dsw-alias-bg-layer-1);
  font-family: var(--ds-font-family-code);
  font-size: 12px;
  line-height: 1.5;
}
.dtk-diff-hunk {
  padding: 3px 10px;
  color: var(--dsw-alias-label-tertiary);
  background: var(--dsw-alias-bg-layer-2);
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.dtk-diff-line {
  display: grid;
  grid-template-columns: 38px 38px 18px 1fr;
  padding: 0 8px;
  white-space: pre-wrap;
  word-break: break-all;
}
.dtk-diff-line--add {
  background: var(--dsw-alias-state-success-tertiary);
  color: var(--dsw-alias-state-success-primary);
}
.dtk-diff-line--remove {
  background: var(--dsw-alias-interactive-bg-hover-danger);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, var(--dsw-alias-bg-base));
  color: var(--dsw-alias-state-error-primary);
}
.dtk-diff-ln {
  color: var(--dsw-alias-label-tertiary);
  text-align: right;
  padding-right: 8px;
  user-select: none;
}
.dtk-code-line {
  font-family: var(--ds-font-family-code);
  font-size: 12px;
  padding: 6px 10px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-1);
  border: 0.5px solid var(--dsw-alias-border-l1);
  word-break: break-all;
  white-space: pre-wrap;
}
.dtk-history-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-base);
  font-size: 12px;
}
.dtk-history-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.dtk-backup-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-base);
  font-size: 12px;
}
.dtk-backup-path {
  font-family: var(--ds-font-family-code);
  color: var(--dsw-alias-label-primary);
  word-break: break-all;
}
@media (max-width: 640px) {
  .dtk-heading-copy p {
    display: none;
  }
  .dtk-search-wrap {
    flex: 1 1 100%;
  }
  .dtk-rerun-btn {
    opacity: 1;
  }
  .dtk-drawer,
  .dtk-drawer[data-drawer-size] {
    width: 100%;
    max-width: 100%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .dtk-scrim,
  .dtk-drawer,
  .dtk-overlay[data-drawer-open='true'] .dtk-scrim,
  .dtk-overlay[data-drawer-open='true'] .dtk-drawer,
  .dtk-switch-thumb,
  .dtk-task-card {
    transition: none;
  }
}
`

    function Glyph({ name, size = 16 }) {
      const id = ICONS[name]
      return h(
        'svg',
        {
          width: size,
          height: size,
          'data-icon': id,
          'aria-hidden': true,
          focusable: 'false',
        },
        h('use', { href: '#' + id }),
      )
    }

    function TaskkitIcon({ size }) {
      return h(Glyph, { name: 'workflow', size })
    }

    function fmtMsg(template, vars) {
      if (!vars) return template
      return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : ''))
    }

    function formatShortTime(iso) {
      if (!iso) return ''
      try {
        const d = new Date(iso)
        if (Number.isNaN(d.getTime())) return String(iso)
        const pad = (n) => String(n).padStart(2, '0')
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
      } catch {
        return String(iso)
      }
    }

    function pad2(n) {
      return String(n).padStart(2, '0')
    }

    function resolveClientDynamicDefault(val) {
      if (typeof val !== 'string') return val
      const now = new Date()
      const y = now.getFullYear()
      const m = now.getMonth()
      const d = now.getDate()
      if (val === 'today') return `${y}-${pad2(m + 1)}-${pad2(d)}`
      if (val === 'yesterday') {
        const prev = new Date(y, m, d - 1)
        return `${prev.getFullYear()}-${pad2(prev.getMonth() + 1)}-${pad2(prev.getDate())}`
      }
      if (val === 'current_month') return `${y}-${pad2(m + 1)}`
      if (val === 'last_month') {
        const prev = new Date(y, m - 1, 1)
        return `${prev.getFullYear()}-${pad2(prev.getMonth() + 1)}`
      }
      if (val === 'last_month_start') {
        const prev = new Date(y, m - 1, 1)
        return `${prev.getFullYear()}-${pad2(prev.getMonth() + 1)}-01`
      }
      if (val === 'last_month_end') {
        const prev = new Date(y, m, 0)
        return `${prev.getFullYear()}-${pad2(prev.getMonth() + 1)}-${pad2(prev.getDate())}`
      }
      return val
    }

    function buildInitialInputs(recipe, savedInputs) {
      const out = {}
      const saved = savedInputs && typeof savedInputs === 'object' ? savedInputs : {}
      for (const input of recipe.inputs || []) {
        const canRestore = !input.secret && input.remember !== false
        if (canRestore && Object.hasOwn(saved, input.key) && saved[input.key] !== undefined) {
          out[input.key] = saved[input.key]
        } else if (input.default !== undefined) {
          out[input.key] = resolveClientDynamicDefault(input.default)
        } else if (input.type === 'boolean') {
          out[input.key] = false
        } else {
          out[input.key] = ''
        }
      }
      return out
    }

    function formatPreviewDate(raw, fmt) {
      const s = String(raw || '').trim()
      const m1 = s.match(/^(\d{4})-(\d{2})-(\d{2})$/)
      const m2 = s.match(/^(\d{4})\/(\d{2})\/(\d{2})$/)
      const m3 = s.match(/^(\d{4})(\d{2})(\d{2})$/)
      const m4 = s.match(/^(\d{4})-(\d{2})$/)
      const m = m1 || m2 || m3 || m4
      if (!m) return ''
      const year = m[1]
      const month = m[2]
      const day = m[3] || '01'
      const table = {
        YYYY: year,
        YY: year.slice(-2),
        MM: month,
        M: String(Number(month)),
        DD: day,
        D: String(Number(day)),
      }
      return fmt.replace(/YYYY|YY|MM|DD|M|D/g, (tok) => table[tok])
    }

    function redactClientText(text, recipe, values, extraValues) {
      let out = String(text || '')
      const seen = new Set()
      const collectFrom = (list) => {
        for (const inp of list || []) {
          if (!inp || !inp.secret) continue
          const v1 = values?.[inp.key]
          if (typeof v1 === 'string' && v1.length > 0) seen.add(v1)
          const v2 = extraValues?.[inp.key]
          if (typeof v2 === 'string' && v2.length > 0) seen.add(v2)
        }
      }
      collectFrom(recipe?.inputs)
      for (const step of recipe?.steps || []) {
        if (step?.type === 'confirm' && Array.isArray(step.inputs)) {
          collectFrom(step.inputs)
        }
      }
      const secrets = Array.from(seen).sort((a, b) => b.length - a.length)
      for (const sec of secrets) {
        if (out.includes(sec)) out = out.split(sec).join('***')
      }
      return out
    }

    function redactGenericSecrets(text) {
      return String(text || '')
        .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1***')
        .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s]+)(@)/g, '$1***$3')
    }

    function getTransportFetch() {
      const carrier = globalThis.__DSH_TRANSPORT__ && globalThis.__DSH_TRANSPORT__.fetch
      if (typeof carrier === 'function') return carrier
      return (input, init) => globalThis.fetch(input, init)
    }

    async function callRpc(method, params) {
      const send = getTransportFetch()
      const url = new URL(RPC_ROUTE, document.baseURI)
      const res = await send(url.href, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method, params: params || {} }),
      })
      let data
      try {
        data = await res.json()
      } catch {
        throw new Error(`HTTP ${res.status}`)
      }
      if (!data || data.ok !== true) {
        const msg = data && data.error && data.error.message ? data.error.message : `HTTP ${res.status}`
        throw new Error(msg)
      }
      return data.value
    }

    async function copyToClipboard(text) {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(text)
          return true
        } catch {
          // Fallback below
        }
      }
      try {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.setAttribute('readonly', '')
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        const ok = document.execCommand('copy')
        document.body.removeChild(ta)
        return ok
      } catch {
        return false
      }
    }

    function statusBadgeClass(status) {
      if (status === 'succeeded') return 'dtk-badge dtk-badge--success'
      if (status === 'failed') return 'dtk-badge dtk-badge--error'
      if (status === 'waiting_confirm' || status === 'aborted') return 'dtk-badge dtk-badge--warn'
      if (status === 'running') return 'dtk-badge dtk-badge--business'
      return 'dtk-badge'
    }

    function buildAiCreatePrompt(recipesDir) {
      return [
        '请帮我为 dsh-taskkit（本地工作流）编写一个任务配方 YAML 文件。',
        `保存目录（外部配置目录，禁止写入插件源码或 Git 仓库）：${recipesDir}`,
        '配方精简规范：',
        '- 顶层字段：id、name、description、group、tags、workdir（可选）、stages（可选）、inputs、steps',
        '- 分阶段能力：顶层 stages 定义 [{ id, name, description }]；inputs 与 steps 均可通过 stage 归属阶段，支持「仅跑本阶段 / 预览本阶段 / 从此阶段起」',
        '- inputs 支持类型：date / month / text / select / boolean / path / secret；支持 remember（动态日期默认 false，不被旧 state 覆盖）',
        '- 动态默认值：today / yesterday / current_month / last_month_start / last_month_end',
        '- 变量占位：{{key}}、日期格式 {{key:YYYYMMDD}} / {{key:YYYY-MM-DD}} / {{key:YYYY/MM/DD}} / {{key:YYYYMM}}、步骤输出 {{steps.<id>.<field>}}',
        '- 可选产出物声明：顶层 output_dir（目录快捷写法）或 outputs: [{ label, path, kind: file|dir|auto, stage? }]（支持变量与通配符选最新文件），运行完成后置顶展示一键打开/定位/复制按钮',
        '- 5 种步骤 type：patch_file（pattern+replace 支持 $1/$2 捕获组且保护 PHP $var，或 start_marker+end_marker，支持 encoding/expected_matches/restore_after/literal_replace）、exec（command/args/cwd/env/timeout/encoding/capture 正则捕获）、unzip（src/dest/verify_exists）、confirm（message/open_path/inputs 中场补参）、file_op（op: copy|move|check_exists）',
        '- 敏感参数请设 secret: true；Windows 路径与正则优先使用单引号包裹。',
        '下面我将粘贴我的脚本路径与执行顺序，请先确认各阶段参数、捕获变量与匹配正则，再生成并写入配方文件：',
      ].join('\n')
    }

    function buildAiTroubleshootPrompt(recipe, runSnapshot, failedStep, inputValues, confirmInputValues) {
      const stepDef = (recipe?.steps || []).find((s) => s.id === failedStep?.id) || {}
      const safeDef = Object.assign({}, stepDef)
      if (safeDef.env && typeof safeDef.env === 'object' && !Array.isArray(safeDef.env)) {
        const maskedEnv = {}
        for (const [ek, ev] of Object.entries(safeDef.env)) {
          const isSensKey = /(KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL)/i.test(ek)
          const isTemplateOnly = typeof ev === 'string' && /^\{\{[^}]+\}\}$/.test(ev.trim())
          maskedEnv[ek] = isSensKey && !isTemplateOnly ? '***' : ev
        }
        safeDef.env = maskedEnv
      }
      const safeJson = redactGenericSecrets(redactClientText(JSON.stringify(safeDef, null, 2), recipe, inputValues, confirmInputValues))
      const tailLogs = (failedStep?.logs || [])
        .slice(-40)
        .map((l) => `[${l.stream}] ${l.text}`)
        .join('\n')
      const safeLogs = redactGenericSecrets(redactClientText(tailLogs, recipe, inputValues, confirmInputValues))
      const safeErr = redactGenericSecrets(redactClientText(failedStep?.error || runSnapshot?.error || '', recipe, inputValues, confirmInputValues))
      return [
        '本地工作流执行失败，请帮我排查原因并给出修复建议：',
        `任务：${recipe?.name || runSnapshot?.recipeId} (${recipe?.id || ''})`,
        `配方文件：${recipe?.filePath || ''}`,
        `失败步骤：${failedStep?.name || ''} (${failedStep?.id || ''}, type=${failedStep?.type || ''})`,
        `退出码：${failedStep?.exitCode !== null && failedStep?.exitCode !== undefined ? failedStep.exitCode : 'N/A'}`,
        `错误信息：${safeErr}`,
        '步骤配置：',
        safeJson,
        '尾部日志（已脱敏）：',
        safeLogs || '(无日志输出)',
      ].join('\n')
    }

    function createTaskkitPage(hostCtx) {
      return function TaskkitPage({ t, useDocumentPortal }) {
        const Portal = useDocumentPortal()

        const [loading, setLoading] = useState(true)
        const [loadError, setLoadError] = useState(null)
        const [settings, setSettings] = useState({ dataDir: '', defaultEncoding: 'auto', historyLimit: 30 })
        const [paths, setPaths] = useState({ dataDir: '', recipesDir: '', backupsDir: '', historyDir: '', stateFile: '' })
        const [recipes, setRecipes] = useState([])
        const [parseErrors, setParseErrors] = useState([])
        const [savedInputsByRecipe, setSavedInputsByRecipe] = useState({})
        const [collapsedGroups, setCollapsedGroups] = useState([])
        const [lastSuccessByRecipe, setLastSuccessByRecipe] = useState({})
        const [lastOutputsByRecipe, setLastOutputsByRecipe] = useState({})
        const [residualBackups, setResidualBackups] = useState([])
        const [desktopAvailable, setDesktopAvailable] = useState(false)
        const [activeRunsByRecipe, setActiveRunsByRecipe] = useState({})

        const [activeGroup, setActiveGroup] = useState('__all__')
        const [searchQuery, setSearchQuery] = useState('')
        const [restoringBackups, setRestoringBackups] = useState(false)

        // Drawer state
        const [drawerOpen, setDrawerOpen] = useState(false)
        const [drawerView, setDrawerView] = useState('workbench') // 'workbench' | 'dryrun' | 'history' | 'settings'
        const [selectedRecipeId, setSelectedRecipeId] = useState(null)
        const [formInputs, setFormInputs] = useState({})
        const [skippedByRecipe, setSkippedByRecipe] = useState({})
        const [varPreviewOpen, setVarPreviewOpen] = useState(false)
        const [logsOpen, setLogsOpen] = useState(true)
        const [outputsExpanded, setOutputsExpanded] = useState(true)
        const [dryRunResult, setDryRunResult] = useState(null)
        const [dryRunBusy, setDryRunBusy] = useState(false)
        const [startBusy, setStartBusy] = useState(false)
        const [confirmBusy, setConfirmBusy] = useState(false)
        const [sampleBusy, setSampleBusy] = useState(false)
        const [historyList, setHistoryList] = useState([])
        const [historyLoading, setHistoryLoading] = useState(false)
        const [lastRunScope, setLastRunScope] = useState(null)
        const [formError, setFormError] = useState(null)
        const [confirmInputs, setConfirmInputs] = useState({})
        const [confirmError, setConfirmError] = useState(null)
        const [expandedStepIds, setExpandedStepIds] = useState([])
        const [groupDraft, setGroupDraft] = useState('')
        const [groupSaving, setGroupSaving] = useState(false)
        const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
        const [deleteBusy, setDeleteBusy] = useState(false)
        const [autoScrollPaused, setAutoScrollPaused] = useState(false)

        // Settings form state
        const [settingsDraft, setSettingsDraft] = useState({ dataDir: '', defaultEncoding: 'auto', historyLimit: 30 })
        const [settingsError, setSettingsError] = useState(null)
        const [settingsSaving, setSettingsSaving] = useState(false)
        const [pickingDir, setPickingDir] = useState(false)

        // Toast state
        const [toastMsg, setToastMsg] = useState(null)
        const toastTimerRef = useRef(null)

        const pageRef = useRef(null)
        const drawerRef = useRef(null)
        const drawerBodyRef = useRef(null)
        const confirmBoxRef = useRef(null)
        const triggerRef = useRef(null)
        const closeRef = useRef(null)
        const logScrollRef = useRef(null)
        const autoScrollRef = useRef(true)
        const lastConfirmKeyRef = useRef(null)
        const lastFinishedRunRef = useRef(null)
        const drawerViewRef = useRef(drawerView)
        drawerViewRef.current = drawerView
        const drawerOpenRef = useRef(drawerOpen)
        drawerOpenRef.current = drawerOpen
        const selectedRecipeIdRef = useRef(selectedRecipeId)
        selectedRecipeIdRef.current = selectedRecipeId
        const activeGroupRef = useRef(activeGroup)
        activeGroupRef.current = activeGroup
        const recipesRef = useRef(recipes)
        recipesRef.current = recipes
        const confirmDeleteOpenRef = useRef(confirmDeleteOpen)
        confirmDeleteOpenRef.current = confirmDeleteOpen

        const purgeRecipeClientState = (recipeIds, reason) => {
          const idList = Array.isArray(recipeIds) ? recipeIds.filter(Boolean) : []
          if (idList.length === 0) return
          const idSet = new Set(idList)
          const removeKeys = (obj) => {
            const next = Object.assign({}, obj)
            let changed = false
            for (const id of idList) {
              if (Object.hasOwn(next, id)) {
                delete next[id]
                changed = true
              }
            }
            return changed ? next : obj
          }
          setActiveRunsByRecipe((prev) => {
            const next = Object.assign({}, prev)
            let changed = false
            for (const id of idList) {
              const cur = next[id]
              if (cur && (cur.status === 'running' || cur.status === 'waiting_confirm')) continue
              if (Object.hasOwn(next, id)) {
                delete next[id]
                changed = true
              }
            }
            return changed ? next : prev
          })
          setSavedInputsByRecipe(removeKeys)
          setSkippedByRecipe(removeKeys)
          setLastSuccessByRecipe(removeKeys)
          setLastOutputsByRecipe(removeKeys)

          if (selectedRecipeIdRef.current && idSet.has(selectedRecipeIdRef.current)) {
            if (reason === 'deleted') {
              setDrawerOpen(false)
              setSelectedRecipeId(null)
              setDryRunResult(null)
              setHistoryList([])
              setFormError(null)
              setConfirmError(null)
              setConfirmDeleteOpen(false)
              setExpandedStepIds([])
            } else if (reason === 'reset') {
              setDryRunResult(null)
              setHistoryList([])
              setFormError(null)
              setConfirmError(null)
              setExpandedStepIds([])
            }
          }
        }

        const reconcileRecipeList = (nextRecipes, removedIds) => {
          const list = Array.isArray(nextRecipes) ? nextRecipes : []
          const nextIds = new Set(list.map((r) => r.id))
          const goneSet = new Set(Array.isArray(removedIds) ? removedIds : [])
          for (const prevR of recipesRef.current || []) {
            if (prevR && !nextIds.has(prevR.id)) goneSet.add(prevR.id)
          }
          const goneIds = Array.from(goneSet)
          const wasOpenDeleted = Boolean(
            selectedRecipeIdRef.current
            && goneSet.has(selectedRecipeIdRef.current)
            && drawerOpenRef.current
            && drawerViewRef.current !== 'settings',
          )
          if (goneIds.length > 0) {
            purgeRecipeClientState(goneIds, 'deleted')
          }
          if (activeGroupRef.current !== '__all__' && !list.some((r) => (r.group || '') === activeGroupRef.current)) {
            setActiveGroup('__all__')
          }
          if (wasOpenDeleted) {
            showToast(t('toast.recipeRemoved'))
          }
        }

        const showToast = (message) => {
          setToastMsg(message)
          if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
          toastTimerRef.current = setTimeout(() => {
            setToastMsg(null)
            toastTimerRef.current = null
          }, 3000)
        }

        const applyBootstrapData = (data) => {
          setSettings(data.settings || { dataDir: '', defaultEncoding: 'auto', historyLimit: 30 })
          setSettingsDraft(data.settings || { dataDir: '', defaultEncoding: 'auto', historyLimit: 30 })
          setPaths(data.paths || {})
          setRecipes(Array.isArray(data.recipes) ? data.recipes : [])
          setParseErrors(Array.isArray(data.parseErrors) ? data.parseErrors : [])
          setSavedInputsByRecipe(data.state?.inputsByRecipe || {})
          setCollapsedGroups(Array.isArray(data.state?.collapsedGroups) ? data.state.collapsedGroups : [])
          setLastSuccessByRecipe(data.lastSuccessByRecipe || {})
          setLastOutputsByRecipe(data.lastOutputsByRecipe || {})
          setResidualBackups(Array.isArray(data.residualBackups) ? data.residualBackups : [])
          setDesktopAvailable(Boolean(data.desktopAvailable))
          if (Array.isArray(data.activeRuns)) {
            const byRecipe = {}
            for (const run of data.activeRuns) {
              if (run && run.recipeId) byRecipe[run.recipeId] = run
            }
            setActiveRunsByRecipe((prev) => Object.assign({}, prev, byRecipe))
          }
          setLoadError(null)
          setLoading(false)
        }

        const loadBootstrap = async () => {
          setLoading(true)
          try {
            const data = await callRpc('bootstrap', {})
            applyBootstrapData(data)
          } catch (err) {
            setLoadError(err instanceof Error ? err.message : String(err))
            setLoading(false)
          }
        }

        useEffect(() => {
          void loadBootstrap()
          return () => {
            if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
          }
        }, [])

        // Subscribe to Host NDJSON event stream + connection/reset.
        useEffect(() => {
          let cancelled = false
          let ctrl = null
          let retryTimer = null

          const handleEvent = (evt) => {
            if (!evt || typeof evt !== 'object') return
            if (evt.type === 'recipe:purged' && evt.recipeId) {
              purgeRecipeClientState([evt.recipeId], evt.reason || 'deleted')
              return
            }
            if (evt.type === 'recipes:changed') {
              if (Array.isArray(evt.recipes)) {
                setRecipes(evt.recipes)
                reconcileRecipeList(evt.recipes, evt.removedRecipeIds)
              }
              if (Array.isArray(evt.parseErrors)) setParseErrors(evt.parseErrors)
              if (evt.lastSuccessByRecipe) setLastSuccessByRecipe(evt.lastSuccessByRecipe)
              if (evt.lastOutputsByRecipe) setLastOutputsByRecipe(evt.lastOutputsByRecipe)
              return
            }
            if (evt.type === 'backups:changed') {
              if (Array.isArray(evt.residualBackups)) {
                setResidualBackups(evt.residualBackups)
              } else {
                callRpc('refreshRecipes', {}).then((d) => {
                  if (!cancelled && Array.isArray(d.residualBackups)) setResidualBackups(d.residualBackups)
                }).catch(() => {})
              }
              return
            }
            if (evt.type === 'run:update' && evt.run) {
              const r = evt.run
              setActiveRunsByRecipe((prev) => Object.assign({}, prev, { [r.recipeId]: r }))
              if (r.status === 'succeeded' && r.finishedAt) {
                setLastSuccessByRecipe((prev) => Object.assign({}, prev, { [r.recipeId]: r.finishedAt }))
                if (Array.isArray(r.outputs) && r.outputs.length > 0) {
                  setLastOutputsByRecipe((prev) => Object.assign({}, prev, { [r.recipeId]: r.outputs }))
                }
              }
              return
            }
            if (evt.type === 'step:update' && evt.recipeId && evt.step) {
              setActiveRunsByRecipe((prev) => {
                const cur = prev[evt.recipeId]
                if (!cur || cur.runId !== evt.runId) return prev
                const nextSteps = cur.steps.map((s) => (s.id === evt.step.id ? Object.assign({}, s, evt.step) : s))
                return Object.assign({}, prev, { [evt.recipeId]: Object.assign({}, cur, { steps: nextSteps }) })
              })
              return
            }
            if (evt.type === 'step:log' && evt.recipeId && evt.stepId && evt.entry) {
              setActiveRunsByRecipe((prev) => {
                const cur = prev[evt.recipeId]
                if (!cur || cur.runId !== evt.runId) return prev
                const nextSteps = cur.steps.map((s) => {
                  if (s.id !== evt.stepId) return s
                  const logs = s.logs.concat([evt.entry])
                  const trimmed = logs.length > MAX_CLIENT_LOG_LINES ? logs.slice(logs.length - MAX_CLIENT_LOG_LINES) : logs
                  return Object.assign({}, s, { logs: trimmed, truncatedLines: evt.truncatedLines ?? s.truncatedLines })
                })
                return Object.assign({}, prev, { [evt.recipeId]: Object.assign({}, cur, { steps: nextSteps }) })
              })
            }
          }

          const connect = async () => {
            if (cancelled) return
            ctrl = new AbortController()
            try {
              const send = getTransportFetch()
              const url = new URL(EVENTS_ROUTE, document.baseURI)
              const res = await send(url.href, { method: 'GET', signal: ctrl.signal })
              if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
              const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
              let buf = ''
              while (!cancelled) {
                const { done, value } = await reader.read()
                if (done) break
                buf += value
                let idx = buf.indexOf('\n')
                while (idx >= 0) {
                  const line = buf.slice(0, idx).trim()
                  buf = buf.slice(idx + 1)
                  if (line) {
                    try {
                      handleEvent(JSON.parse(line))
                    } catch {
                      // Ignore malformed line
                    }
                  }
                  idx = buf.indexOf('\n')
                }
              }
            } catch {
              // Reconnect below
            }
            if (!cancelled) {
              retryTimer = setTimeout(() => { void connect() }, 2500)
            }
          }

          void connect()
          const disposeReset = hostCtx && typeof hostCtx.on === 'function'
            ? hostCtx.on('connection/reset', () => { void loadBootstrap() })
            : null

          return () => {
            cancelled = true
            if (retryTimer) clearTimeout(retryTimer)
            if (ctrl) ctrl.abort()
            if (typeof disposeReset === 'function') disposeReset()
          }
        }, [])

        // Drawer inert background lock, Escape handling, and Tab focus trap.
        useEffect(() => {
          const page = pageRef.current
          const drawer = drawerRef.current
          if (page !== null) page.inert = drawerOpen
          if (drawer !== null) drawer.inert = !drawerOpen
          if (!drawerOpen) return undefined

          closeRef.current?.focus({ preventScroll: true })

          const onKeyDown = (event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              if (confirmDeleteOpenRef.current) {
                setConfirmDeleteOpen(false)
              } else if (drawerViewRef.current === 'dryrun' || drawerViewRef.current === 'history') {
                setDrawerView('workbench')
              } else {
                setDrawerOpen(false)
              }
              return
            }
            if (event.key !== 'Tab' || drawer === null) return

            const focusable = Array.from(drawer.querySelectorAll(
              'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            )).filter((element) => !element.hasAttribute('inert') && element.getClientRects().length > 0)

            if (focusable.length === 0) {
              event.preventDefault()
              drawer.focus({ preventScroll: true })
              return
            }

            const first = focusable[0]
            const last = focusable[focusable.length - 1]
            const current = document.activeElement

            if (event.shiftKey) {
              if (current === first || !drawer.contains(current)) {
                event.preventDefault()
                last.focus()
              }
            } else if (current === last || !drawer.contains(current)) {
              event.preventDefault()
              first.focus()
            }
          }

          const onFocusIn = (event) => {
            if (drawer !== null && event.target instanceof Node && !drawer.contains(event.target)) {
              closeRef.current?.focus({ preventScroll: true })
            }
          }

          document.addEventListener('keydown', onKeyDown, true)
          document.addEventListener('focusin', onFocusIn, true)
          return () => {
            document.removeEventListener('keydown', onKeyDown, true)
            document.removeEventListener('focusin', onFocusIn, true)
            if (pageRef.current !== null) pageRef.current.inert = false
            triggerRef.current?.focus({ preventScroll: true })
          }
        }, [drawerOpen])

        const selectedRecipe = recipes.find((r) => r.id === selectedRecipeId) || null
        const skippedStepIds = selectedRecipe ? (skippedByRecipe[selectedRecipe.id] || []) : []
        const activeRun = selectedRecipe ? (activeRunsByRecipe[selectedRecipe.id] || null) : null
        const isRunning = Boolean(activeRun && (activeRun.status === 'running' || activeRun.status === 'waiting_confirm'))
        const sampleRun = activeRunsByRecipe['sample-monthly-report'] || null
        const isSampleRunning = Boolean(sampleRun && (sampleRun.status === 'running' || sampleRun.status === 'waiting_confirm'))

        // Reset drawer body scroll to top when opening or switching view/recipe.
        useEffect(() => {
          if (drawerOpen && drawerBodyRef.current) {
            drawerBodyRef.current.scrollTop = 0
          }
        }, [drawerOpen, drawerView, selectedRecipeId])

        // Reconcile open workbench if the selected recipe is hot-edited on disk.
        useEffect(() => {
          if (!selectedRecipe) return
          const validStepIds = new Set((selectedRecipe.steps || []).map((s) => s.id))
          setSkippedByRecipe((prev) => {
            const cur = prev[selectedRecipe.id]
            if (!Array.isArray(cur) || cur.length === 0) return prev
            const filtered = cur.filter((id) => validStepIds.has(id))
            return filtered.length === cur.length ? prev : Object.assign({}, prev, { [selectedRecipe.id]: filtered })
          })
          setExpandedStepIds((prev) => {
            const filtered = prev.filter((id) => validStepIds.has(id))
            return filtered.length === prev.length ? prev : filtered
          })
          const defaults = buildInitialInputs(selectedRecipe, savedInputsByRecipe[selectedRecipe.id])
          setFormInputs((prev) => {
            let changed = false
            const next = Object.assign({}, prev)
            for (const inp of selectedRecipe.inputs || []) {
              if (!Object.hasOwn(next, inp.key)) {
                next[inp.key] = defaults[inp.key]
                changed = true
              }
            }
            return changed ? next : prev
          })
        }, [selectedRecipe])

        // Auto-expand pinned outputs card when a run finishes.
        const finishedRunKey = activeRun && !isRunning && activeRun.finishedAt
          ? `${activeRun.runId}:${activeRun.finishedAt}`
          : null
        useEffect(() => {
          if (finishedRunKey && lastFinishedRunRef.current !== finishedRunKey) {
            lastFinishedRunRef.current = finishedRunKey
            setOutputsExpanded(true)
          }
        }, [finishedRunKey])

        // Initialize mid-run confirm.inputs once per checkpoint activation and scroll it into view.
        const currentConfirmKey = activeRun && activeRun.status === 'waiting_confirm' && activeRun.activeConfirm
          ? `${activeRun.runId}:${activeRun.activeConfirm.stepId}`
          : null
        useEffect(() => {
          if (!currentConfirmKey) {
            lastConfirmKeyRef.current = null
            setConfirmError(null)
            return
          }
          if (lastConfirmKeyRef.current !== currentConfirmKey) {
            lastConfirmKeyRef.current = currentConfirmKey
            const defs = activeRun?.activeConfirm?.defaultValues || {}
            setConfirmInputs(Object.assign({}, defs))
            setConfirmError(null)
            setTimeout(() => {
              confirmBoxRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
            }, 60)
          }
        }, [currentConfirmKey])

        // Auto-scroll live log console when at bottom.
        const totalLogLines = activeRun
          ? activeRun.steps.reduce((acc, s) => acc + (s.logs ? s.logs.length : 0), 0)
          : 0
        useEffect(() => {
          if (!logsOpen || !autoScrollRef.current) return
          const el = logScrollRef.current
          if (el) el.scrollTop = el.scrollHeight
        }, [totalLogLines, logsOpen])

        const pickDirectoryWithFallback = async () => {
          let picked = undefined
          let tried = false
          const desktopPicker = globalThis.__DSH_DIRECTORY_PICKER__
          if (desktopPicker && typeof desktopPicker.pick === 'function') {
            tried = true
            picked = await desktopPicker.pick()
          } else {
            const uiWorkspace = hostCtx && typeof hostCtx.get === 'function' ? hostCtx.get('uiWorkspace') : undefined
            if (uiWorkspace && typeof uiWorkspace.pickDirectory === 'function') {
              tried = true
              picked = await uiWorkspace.pickDirectory()
            }
          }
          if (!tried) {
            const res = await callRpc('pickDirectory', {})
            picked = res && typeof res.path === 'string' ? res.path : null
          }
          return typeof picked === 'string' && picked.trim() !== '' ? picked.trim() : null
        }

        const sendToDsh = async (prompt) => {
          const uiWorkspace = hostCtx && typeof hostCtx.get === 'function' ? hostCtx.get('uiWorkspace') : undefined
          if (uiWorkspace && typeof uiWorkspace.startSession === 'function') {
            try {
              uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'append' })
              showToast(t('toast.aiOpened'))
              return
            } catch {
              // Fall through to clipboard copy
            }
          }
          const ok = await copyToClipboard(prompt)
          showToast(ok ? t('toast.aiFallback') : t('common.unknownError'))
        }

        const openRecipeDrawer = (recipe, event) => {
          if (event && event.currentTarget) triggerRef.current = event.currentTarget
          setSelectedRecipeId(recipe.id)
          setFormInputs(buildInitialInputs(recipe, savedInputsByRecipe[recipe.id]))
          setDryRunResult(null)
          setLastRunScope(null)
          setFormError(null)
          setConfirmError(null)
          setExpandedStepIds([])
          setOutputsExpanded(true)
          setGroupDraft(recipe.group || '')
          setConfirmDeleteOpen(false)
          setDrawerView('workbench')
          setDrawerOpen(true)
        }

        const openSettingsDrawer = (event) => {
          if (event && event.currentTarget) triggerRef.current = event.currentTarget
          setSettingsDraft(Object.assign({}, settings))
          setSettingsError(null)
          setDrawerView('settings')
          setDrawerOpen(true)
        }

        const closeDrawer = () => {
          setDrawerOpen(false)
        }

        const handleRefresh = async () => {
          try {
            const data = await callRpc('refreshRecipes', {})
            const nextRecipes = Array.isArray(data.recipes) ? data.recipes : []
            setRecipes(nextRecipes)
            setParseErrors(Array.isArray(data.parseErrors) ? data.parseErrors : [])
            if (data.lastSuccessByRecipe) setLastSuccessByRecipe(data.lastSuccessByRecipe)
            if (data.lastOutputsByRecipe) setLastOutputsByRecipe(data.lastOutputsByRecipe)
            if (Array.isArray(data.residualBackups)) setResidualBackups(data.residualBackups)
            reconcileRecipeList(nextRecipes)
            showToast(t('toast.refreshed'))
          } catch (err) {
            showToast(err instanceof Error ? err.message : t('common.unknownError'))
          }
        }

        const handleOpenPath = async (targetPath) => {
          try {
            await callRpc('openPath', { path: targetPath })
            showToast(t('toast.opened'))
          } catch (err) {
            showToast(err instanceof Error ? err.message : t('toast.desktopUnavailable'))
          }
        }

        const handleRevealPath = async (targetPath) => {
          try {
            await callRpc('revealPath', { path: targetPath })
            showToast(t('toast.opened'))
          } catch (err) {
            showToast(err instanceof Error ? err.message : t('toast.desktopUnavailable'))
          }
        }

        const handleOpenConfigDir = async () => {
          try {
            await callRpc('openConfigDir', {})
            showToast(t('toast.opened'))
          } catch (err) {
            showToast(err instanceof Error ? err.message : t('toast.desktopUnavailable'))
          }
        }

        const handlePickDataDir = async () => {
          setPickingDir(true)
          try {
            const picked = await pickDirectoryWithFallback()
            if (picked) {
              setSettingsDraft((prev) => Object.assign({}, prev, { dataDir: picked }))
              setSettingsError(null)
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : ''
            showToast(msg || t('settings.browseUnavailable'))
          } finally {
            setPickingDir(false)
          }
        }

        const handlePickInputPath = async (inputKey, isConfirm) => {
          try {
            const picked = await pickDirectoryWithFallback()
            if (!picked) return
            if (isConfirm) {
              setConfirmInputs((prev) => Object.assign({}, prev, { [inputKey]: picked }))
              setConfirmError(null)
            } else {
              setFormInputs((prev) => Object.assign({}, prev, { [inputKey]: picked }))
              setFormError(null)
            }
          } catch (err) {
            showToast((err instanceof Error ? err.message : '') || t('settings.browseUnavailable'))
          }
        }

        const handleDeleteRecipe = async () => {
          if (!selectedRecipe) return
          const deletedId = selectedRecipe.id
          setDeleteBusy(true)
          try {
            const res = await callRpc('deleteRecipe', { recipeId: deletedId })
            const nextRecipes = Array.isArray(res.recipes) ? res.recipes : []
            purgeRecipeClientState([deletedId], 'deleted')
            setRecipes(nextRecipes)
            setParseErrors(Array.isArray(res.parseErrors) ? res.parseErrors : [])
            if (res.lastSuccessByRecipe) setLastSuccessByRecipe(res.lastSuccessByRecipe)
            if (res.lastOutputsByRecipe) setLastOutputsByRecipe(res.lastOutputsByRecipe)
            reconcileRecipeList(nextRecipes, [deletedId])
            setConfirmDeleteOpen(false)
            setSelectedRecipeId(null)
            setDrawerOpen(false)
            showToast(t('toast.deleted'))
          } catch (err) {
            setFormError(err instanceof Error ? err.message : t('common.unknownError'))
            setConfirmDeleteOpen(false)
          } finally {
            setDeleteBusy(false)
          }
        }

        const handleSaveRecipeGroup = async () => {
          if (!selectedRecipe) return
          setGroupSaving(true)
          try {
            const res = await callRpc('updateRecipeGroup', {
              recipeId: selectedRecipe.id,
              group: groupDraft,
            })
            if (Array.isArray(res.recipes)) setRecipes(res.recipes)
            if (Array.isArray(res.parseErrors)) setParseErrors(res.parseErrors)
            if (res.lastSuccessByRecipe) setLastSuccessByRecipe(res.lastSuccessByRecipe)
            if (res.lastOutputsByRecipe) setLastOutputsByRecipe(res.lastOutputsByRecipe)
            showToast(t('drawer.groupSaved'))
          } catch (err) {
            setFormError(err instanceof Error ? err.message : t('common.unknownError'))
          } finally {
            setGroupSaving(false)
          }
        }

        const handleCreateSample = async () => {
          if (sampleBusy) return
          setSampleBusy(true)
          try {
            const data = await callRpc('createSampleRecipe', {})
            const nextRecipes = Array.isArray(data.recipes) ? data.recipes : []
            purgeRecipeClientState(['sample-monthly-report'], 'reset')
            setRecipes(nextRecipes)
            setParseErrors(Array.isArray(data.parseErrors) ? data.parseErrors : [])
            if (data.lastSuccessByRecipe) setLastSuccessByRecipe(data.lastSuccessByRecipe)
            if (data.lastOutputsByRecipe) setLastOutputsByRecipe(data.lastOutputsByRecipe)
            reconcileRecipeList(nextRecipes)
            if (selectedRecipeIdRef.current === 'sample-monthly-report') {
              const refreshed = nextRecipes.find((r) => r.id === 'sample-monthly-report')
              if (refreshed) {
                setFormInputs(buildInitialInputs(refreshed, {}))
                setGroupDraft(refreshed.group || '')
              }
            }
            showToast(t('toast.sampleCreated'))
          } catch (err) {
            showToast(err instanceof Error ? err.message : t('common.unknownError'))
          } finally {
            setSampleBusy(false)
          }
        }

        const handleRestoreAllBackups = async () => {
          setRestoringBackups(true)
          try {
            const res = await callRpc('restoreAllBackups', {})
            setResidualBackups(Array.isArray(res.residualBackups) ? res.residualBackups : [])
            const okCount = Array.isArray(res.restored) ? res.restored.length : 0
            const failCount = Array.isArray(res.failed) ? res.failed.length : 0
            if (failCount > 0) {
              showToast(fmtMsg(t('toast.restorePartial'), { ok: okCount, fail: failCount }))
            } else {
              showToast(fmtMsg(t('toast.restored'), { n: okCount }))
            }
          } catch (err) {
            showToast(err instanceof Error ? err.message : t('common.unknownError'))
          } finally {
            setRestoringBackups(false)
          }
        }

        const handleRestoreOneBackup = async (backupId) => {
          try {
            const res = await callRpc('restoreBackup', { backupId })
            setResidualBackups(Array.isArray(res.residualBackups) ? res.residualBackups : [])
            showToast(fmtMsg(t('toast.restored'), { n: 1 }))
          } catch (err) {
            showToast(err instanceof Error ? err.message : t('common.unknownError'))
          }
        }

        const handleSaveSettings = async (e) => {
          e.preventDefault()
          setSettingsSaving(true)
          setSettingsError(null)
          try {
            const res = await callRpc('saveSettings', {
              dataDir: settingsDraft.dataDir,
              defaultEncoding: settingsDraft.defaultEncoding,
              historyLimit: Number(settingsDraft.historyLimit),
            })
            setSettings(res.settings)
            setSettingsDraft(res.settings)
            setPaths(res.paths)
            const nextRecipes = Array.isArray(res.recipes) ? res.recipes : []
            setRecipes(nextRecipes)
            if (Array.isArray(res.parseErrors)) setParseErrors(res.parseErrors)
            if (res.lastSuccessByRecipe) setLastSuccessByRecipe(res.lastSuccessByRecipe)
            if (res.lastOutputsByRecipe) setLastOutputsByRecipe(res.lastOutputsByRecipe)
            if (Array.isArray(res.residualBackups)) setResidualBackups(res.residualBackups)
            if (res.dataDirChanged) {
              setSavedInputsByRecipe(res.state?.inputsByRecipe || {})
              setCollapsedGroups(Array.isArray(res.state?.collapsedGroups) ? res.state.collapsedGroups : [])
              const activeMap = {}
              for (const run of (Array.isArray(res.activeRuns) ? res.activeRuns : [])) {
                if (run && run.recipeId) activeMap[run.recipeId] = run
              }
              setActiveRunsByRecipe(activeMap)
              setSkippedByRecipe({})
              setActiveGroup('__all__')
              setSelectedRecipeId(null)
              setDryRunResult(null)
              setHistoryList([])
            } else {
              reconcileRecipeList(nextRecipes)
            }
            showToast(t('settings.saved'))
          } catch (err) {
            setSettingsError(err instanceof Error ? err.message : t('common.unknownError'))
          } finally {
            setSettingsSaving(false)
          }
        }

        const handleDryRun = async (scope) => {
          if (!selectedRecipe) return
          const runScope = scope && typeof scope === 'object' ? scope : {}
          setDryRunBusy(true)
          setFormError(null)
          setLastRunScope(runScope)
          try {
            const result = await callRpc('dryRun', {
              recipeId: selectedRecipe.id,
              inputs: formInputs,
              skippedStepIds,
              startFromStepId: runScope.startFromStepId || undefined,
              onlyStageId: runScope.onlyStageId || undefined,
              startFromStageId: runScope.startFromStageId || undefined,
            })
            setDryRunResult(result)
            setDrawerView('dryrun')
          } catch (err) {
            setFormError(err instanceof Error ? err.message : t('common.unknownError'))
          } finally {
            setDryRunBusy(false)
          }
        }

        const handleStartRun = async (scope) => {
          if (!selectedRecipe || startBusy) return
          const runScope = scope && typeof scope === 'object' ? scope : {}
          setStartBusy(true)
          setFormError(null)
          setDrawerView('workbench')
          setLogsOpen(true)
          autoScrollRef.current = true
          setAutoScrollPaused(false)
          try {
            const run = await callRpc('startRun', {
              recipeId: selectedRecipe.id,
              inputs: formInputs,
              skippedStepIds,
              startFromStepId: runScope.startFromStepId || undefined,
              onlyStageId: runScope.onlyStageId || undefined,
              startFromStageId: runScope.startFromStageId || undefined,
            })
            setActiveRunsByRecipe((prev) => Object.assign({}, prev, { [selectedRecipe.id]: run }))
            const safeSaved = {}
            for (const inp of selectedRecipe.inputs || []) {
              if (!inp.secret) safeSaved[inp.key] = formInputs[inp.key]
            }
            setSavedInputsByRecipe((prev) => Object.assign({}, prev, { [selectedRecipe.id]: safeSaved }))
          } catch (err) {
            setFormError(err instanceof Error ? err.message : t('common.unknownError'))
          } finally {
            setStartBusy(false)
          }
        }

        const handleAbortRun = async () => {
          if (!activeRun) return
          showToast(t('toast.aborted'))
          try {
            const snap = await callRpc('abortRun', { runId: activeRun.runId })
            if (snap && snap.recipeId) {
              setActiveRunsByRecipe((prev) => Object.assign({}, prev, { [snap.recipeId]: snap }))
            }
          } catch (err) {
            showToast(err instanceof Error ? err.message : t('common.unknownError'))
          }
        }

        const handleConfirmDecision = async (decision) => {
          if (!activeRun || confirmBusy) return
          setConfirmBusy(true)
          setConfirmError(null)
          try {
            await callRpc('confirmStep', {
              runId: activeRun.runId,
              decision,
              inputs: decision === 'continue' ? confirmInputs : {},
            })
          } catch (err) {
            const msg = err instanceof Error ? err.message : t('common.unknownError')
            setConfirmError(msg)
          } finally {
            setConfirmBusy(false)
          }
        }

        const handleOpenHistory = async () => {
          if (!selectedRecipe) return
          setDrawerView('history')
          setHistoryLoading(true)
          try {
            const list = await callRpc('listHistory', { recipeId: selectedRecipe.id })
            setHistoryList(Array.isArray(list) ? list : [])
          } catch (err) {
            showToast(err instanceof Error ? err.message : t('common.unknownError'))
          } finally {
            setHistoryLoading(false)
          }
        }

        const toggleGroupCollapsed = (groupName) => {
          const exists = collapsedGroups.includes(groupName)
          const next = exists ? collapsedGroups.filter((g) => g !== groupName) : collapsedGroups.concat([groupName])
          setCollapsedGroups(next)
          callRpc('saveUiState', { collapsedGroups: next }).catch(() => {})
        }

        const toggleSkipStep = (stepId) => {
          if (!selectedRecipe) return
          const rid = selectedRecipe.id
          setSkippedByRecipe((prev) => {
            const cur = prev[rid] || []
            const next = cur.includes(stepId) ? cur.filter((id) => id !== stepId) : cur.concat([stepId])
            return Object.assign({}, prev, { [rid]: next })
          })
        }

        const handleClearSkips = () => {
          if (!selectedRecipe) return
          const rid = selectedRecipe.id
          setSkippedByRecipe((prev) => {
            if (!Object.hasOwn(prev, rid)) return prev
            const next = Object.assign({}, prev)
            delete next[rid]
            return next
          })
        }

        const handleClearRunState = () => {
          if (!selectedRecipe || isRunning) return
          const rid = selectedRecipe.id
          setActiveRunsByRecipe((prev) => {
            if (!Object.hasOwn(prev, rid)) return prev
            const next = Object.assign({}, prev)
            delete next[rid]
            return next
          })
          setSkippedByRecipe((prev) => {
            if (!Object.hasOwn(prev, rid)) return prev
            const next = Object.assign({}, prev)
            delete next[rid]
            return next
          })
          setDryRunResult(null)
          setFormError(null)
          setExpandedStepIds([])
        }

        // Group filtering & search
        const groupSet = []
        for (const r of recipes) {
          const g = r.group || ''
          if (!groupSet.includes(g)) groupSet.push(g)
        }
        const normalizedQuery = searchQuery.trim().toLowerCase()
        const filteredRecipes = recipes.filter((r) => {
          if (activeGroup !== '__all__' && (r.group || '') !== activeGroup) return false
          if (!normalizedQuery) return true
          const hay = [r.name, r.description, r.group, r.id, (r.tags || []).join(' ')].join(' ').toLowerCase()
          return hay.includes(normalizedQuery)
        })

        // Organize filtered recipes by group
        const groupedBuckets = []
        const bucketMap = {}
        for (const r of filteredRecipes) {
          const gKey = r.group || ''
          if (!Object.hasOwn(bucketMap, gKey)) {
            const b = { key: gKey, label: gKey || t('filter.ungrouped'), items: [] }
            bucketMap[gKey] = b
            groupedBuckets.push(b)
          }
          bucketMap[gKey].items.push(r)
        }

        const renderInputField = (inp, opts) => {
          const isConfirm = Boolean(opts && opts.isConfirm)
          const store = isConfirm ? confirmInputs : formInputs
          const disabled = isConfirm ? false : isRunning
          const val = Object.hasOwn(store, inp.key) ? store[inp.key] : ''
          const setVal = (next) => {
            if (isConfirm) {
              setConfirmInputs((prev) => Object.assign({}, prev, { [inp.key]: next }))
              if (confirmError) setConfirmError(null)
            } else {
              setFormInputs((prev) => Object.assign({}, prev, { [inp.key]: next }))
              if (formError) setFormError(null)
            }
          }
          const fieldId = isConfirm ? `dtk-cf-${inp.key}` : `dtk-in-${inp.key}`
          const isSecret = Boolean(inp.secret || inp.type === 'secret')

          let control
          if (inp.type === 'date') {
            control = h('input', {
              id: fieldId,
              type: 'date',
              className: 'dtk-input',
              value: String(val || ''),
              disabled,
              onChange: (e) => setVal(e.target.value),
            })
          } else if (inp.type === 'month') {
            control = h('input', {
              id: fieldId,
              type: 'month',
              className: 'dtk-input',
              value: String(val || ''),
              disabled,
              onChange: (e) => setVal(e.target.value),
            })
          } else if (inp.type === 'select') {
            control = h(
              'select',
              {
                id: fieldId,
                className: 'dtk-select',
                value: String(val || ''),
                disabled,
                onChange: (e) => setVal(e.target.value),
              },
              (inp.options || []).map((opt) => h('option', { key: opt.value, value: opt.value }, opt.label)),
            )
          } else if (inp.type === 'boolean') {
            const checked = Boolean(val)
            control = h(
              'div',
              { className: 'dtk-switch-row' },
              h(
                'button',
                {
                  id: fieldId,
                  type: 'button',
                  role: 'switch',
                  'aria-checked': checked ? 'true' : 'false',
                  className: 'dtk-switch',
                  disabled,
                  onClick: () => setVal(!checked),
                },
                h('span', { className: 'dtk-switch-thumb' }),
              ),
              h('span', { className: 'dtk-field-hint' }, checked ? t('common.boolOn') : t('common.boolOff')),
            )
          } else if (inp.type === 'path') {
            control = h(
              'div',
              { style: { display: 'flex', gap: '6px' } },
              h('input', {
                id: fieldId,
                type: 'text',
                className: 'dtk-input',
                value: String(val || ''),
                placeholder: inp.placeholder || '',
                disabled,
                onChange: (e) => setVal(e.target.value),
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dtk-button dtk-button--outline',
                  disabled,
                  'aria-label': t('settings.browseAria'),
                  onClick: () => handlePickInputPath(inp.key, isConfirm),
                },
                h(Glyph, { name: 'folderOpen', size: 14 }),
              ),
            )
          } else {
            control = h('input', {
              id: fieldId,
              type: isSecret ? 'password' : 'text',
              className: 'dtk-input',
              value: String(val || ''),
              placeholder: inp.placeholder || '',
              autoComplete: isSecret ? 'new-password' : 'off',
              disabled,
              onChange: (e) => setVal(e.target.value),
            })
          }

          const savedMap = !isConfirm && selectedRecipe ? (savedInputsByRecipe[selectedRecipe.id] || {}) : {}
          const lastUsedVal = !isConfirm && !isSecret && inp.remember === false && Object.hasOwn(savedMap, inp.key) ? String(savedMap[inp.key] ?? '') : ''
          const showLastUsedChip = lastUsedVal !== '' && lastUsedVal !== String(val ?? '')

          return h(
            'div',
            { key: inp.key, className: 'dtk-field' },
            h(
              'label',
              { htmlFor: fieldId },
              inp.label || inp.key,
              inp.required ? h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, '*') : null,
            ),
            control,
            showLastUsedChip
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'dtk-hint-chip',
                    disabled,
                    onClick: () => setVal(lastUsedVal),
                  },
                  fmtMsg(t('drawer.lastUsedChip'), { val: lastUsedVal }),
                )
              : null,
            isSecret
              ? h('span', { className: 'dtk-field-hint' }, t('drawer.secretMaskNote'))
              : (inp.description ? h('span', { className: 'dtk-field-hint' }, inp.description) : null),
          )
        }

        const renderVarPreview = () => {
          if (!selectedRecipe || !selectedRecipe.inputs || selectedRecipe.inputs.length === 0) return null
          const rows = []
          for (const inp of selectedRecipe.inputs) {
            const val = formInputs[inp.key]
            const displayVal = inp.secret ? (val ? '***' : '') : String(val ?? '')
            rows.push({ key: `{{${inp.key}}}`, value: displayVal })
            if (inp.type === 'date') {
              for (const fmt of ['YYYYMMDD', 'YYYY-MM-DD', 'YYYY/MM/DD', 'YYYYMM']) {
                rows.push({ key: `{{${inp.key}:${fmt}}}`, value: formatPreviewDate(displayVal, fmt) || '-' })
              }
            } else if (inp.type === 'month') {
              for (const fmt of ['YYYYMM', 'YYYY-MM']) {
                rows.push({ key: `{{${inp.key}:${fmt}}}`, value: formatPreviewDate(displayVal, fmt) || '-' })
              }
            }
          }
          return h(
            'div',
            null,
            h(
              'button',
              {
                type: 'button',
                className: 'dtk-disclosure-btn',
                'aria-expanded': varPreviewOpen ? 'true' : 'false',
                onClick: () => setVarPreviewOpen((v) => !v),
              },
              h(Glyph, { name: varPreviewOpen ? 'chevronDown' : 'chevronRight', size: 14 }),
              t('drawer.varPreview'),
            ),
            varPreviewOpen
              ? h(
                  'table',
                  { className: 'dtk-var-table', style: { marginTop: '6px' } },
                  h(
                    'tbody',
                    null,
                    rows.map((r) => h('tr', { key: r.key }, h('td', null, r.key), h('td', null, r.value))),
                  ),
                )
              : null,
          )
        }

        const renderOutputsCard = (items, titleText, isPreview, opts) => {
          if (!Array.isArray(items) || items.length === 0) return null
          const collapsible = Boolean(opts && opts.collapsible)
          const expanded = collapsible ? Boolean(opts.expanded) : true
          return h(
            'div',
            { className: 'dtk-outputs-card' },
            h(
              'div',
              { className: 'dtk-outputs-head' },
              h(
                'div',
                { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: 0 } },
                h(Glyph, { name: 'folderOpen', size: 15 }),
                h('span', null, `${titleText} (${items.length})`),
              ),
              collapsible
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'dtk-button dtk-button--sm dtk-button--ghost',
                      'aria-expanded': expanded ? 'true' : 'false',
                      onClick: opts.onToggle,
                    },
                    h(Glyph, { name: expanded ? 'chevronUp' : 'chevronDown', size: 13 }),
                    expanded ? t('drawer.collapse') : t('drawer.expand'),
                  )
                : null,
            ),
            expanded ? items.map((item, idx) => {
              const isDir = item.kind === 'dir'
              const missing = !isPreview && item.exists === false
              return h(
                'div',
                { key: `${item.path}-${idx}`, className: 'dtk-output-row' },
                h(
                  'div',
                  { className: 'dtk-output-info' },
                  h(
                    'div',
                    { className: 'dtk-output-meta' },
                    h('span', null, item.label || item.path),
                    h('span', { className: 'dtk-badge' }, isDir ? t('outputs.kindDir') : t('outputs.kindFile')),
                    missing ? h('span', { className: 'dtk-badge dtk-badge--warn' }, t('outputs.missing')) : null,
                  ),
                  h('span', { className: 'dtk-output-path' }, item.path),
                ),
                h(
                  'div',
                  { className: 'dtk-output-actions' },
                  !isPreview && !missing
                    ? (isDir
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'dtk-button dtk-button--sm dtk-button--primary',
                              onClick: () => handleOpenPath(item.path),
                            },
                            h(Glyph, { name: 'folderOpen', size: 13 }),
                            t('outputs.openDir'),
                          )
                        : h(
                            React.Fragment,
                            null,
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'dtk-button dtk-button--sm dtk-button--primary',
                                onClick: () => handleOpenPath(item.path),
                              },
                              t('outputs.openFile'),
                            ),
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'dtk-button dtk-button--sm dtk-button--outline',
                                onClick: () => handleRevealPath(item.path),
                              },
                              t('outputs.reveal'),
                            ),
                          ))
                    : null,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dtk-button dtk-button--sm dtk-button--ghost',
                      onClick: async () => {
                        const ok = await copyToClipboard(item.path)
                        showToast(ok ? t('toast.copied') : t('common.unknownError'))
                      },
                    },
                    h(Glyph, { name: 'clip', size: 13 }),
                    t('outputs.copyPath'),
                  ),
                ),
              )
            }) : null,
          )
        }

        const renderWorkbenchPinned = () => {
          if (!selectedRecipe || drawerView !== 'workbench') return null
          const failedStep = activeRun && activeRun.failedStepId
            ? activeRun.steps.find((s) => s.id === activeRun.failedStepId)
            : null
          const showOutputs = Boolean(activeRun && !isRunning && Array.isArray(activeRun.outputs) && activeRun.outputs.length > 0)
          const showRestoredNote = Boolean(activeRun && !isRunning && !failedStep && activeRun.restoredFiles && activeRun.restoredFiles.length > 0)
          const showRestoreErrors = Boolean(activeRun && activeRun.restoreErrors && activeRun.restoreErrors.length > 0)
          if (!confirmDeleteOpen && !formError && !failedStep && !showOutputs && !showRestoredNote && !showRestoreErrors) {
            return null
          }
          return h(
            'div',
            { className: 'dtk-drawer-pinned' },
            confirmDeleteOpen
              ? h(
                  'div',
                  { className: 'dtk-banner dtk-banner--error', role: 'alert' },
                  h(
                    'div',
                    { className: 'dtk-banner-main' },
                    h('span', { className: 'dtk-banner-icon' }, h(Glyph, { name: 'warning', size: 16 })),
                    h(
                      'div',
                      { className: 'dtk-banner-copy' },
                      h('strong', null, fmtMsg(t('drawer.deleteConfirmTitle'), { name: selectedRecipe.name })),
                      h('span', null, t('drawer.deleteConfirmDesc')),
                    ),
                  ),
                  h(
                    'div',
                    { style: { display: 'flex', gap: '6px' } },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dtk-button dtk-button--sm dtk-button--danger',
                        disabled: deleteBusy,
                        onClick: handleDeleteRecipe,
                      },
                      t('drawer.deleteConfirmBtn'),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dtk-button dtk-button--sm dtk-button--outline',
                        disabled: deleteBusy,
                        onClick: () => setConfirmDeleteOpen(false),
                      },
                      t('drawer.cancel'),
                    ),
                  ),
                )
              : null,
            formError
              ? h(
                  'div',
                  { className: 'dtk-banner dtk-banner--error', role: 'alert' },
                  h(
                    'div',
                    { className: 'dtk-banner-main' },
                    h('span', { className: 'dtk-banner-icon' }, h(Glyph, { name: 'warning', size: 15 })),
                    h('div', { className: 'dtk-banner-copy' }, h('span', null, formError)),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dtk-icon-button',
                      title: t('drawer.dismiss'),
                      'aria-label': t('drawer.dismiss'),
                      onClick: () => setFormError(null),
                    },
                    h(Glyph, { name: 'close', size: 14 }),
                  ),
                )
              : null,
            failedStep
              ? h(
                  'div',
                  { className: 'dtk-banner dtk-banner--error' },
                  h(
                    'div',
                    { className: 'dtk-banner-main' },
                    h('span', { className: 'dtk-banner-icon' }, h(Glyph, { name: 'warning', size: 16 })),
                    h(
                      'div',
                      { className: 'dtk-banner-copy' },
                      h('strong', null, `${t('drawer.failedTitle')}: ${failedStep.name}`),
                      h('span', null, failedStep.error || activeRun.error || ''),
                      activeRun.restoredFiles && activeRun.restoredFiles.length > 0
                        ? h('span', null, fmtMsg(t('drawer.restoredNote'), { n: activeRun.restoredFiles.length }))
                        : null,
                    ),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dtk-button dtk-button--sm dtk-button--primary',
                      onClick: () => sendToDsh(buildAiTroubleshootPrompt(selectedRecipe, activeRun, failedStep, formInputs, confirmInputs)),
                    },
                    h(Glyph, { name: 'terminal', size: 14 }),
                    t('drawer.askDsh'),
                  ),
                )
              : null,
            showRestoreErrors
              ? h(
                  'div',
                  { className: 'dtk-banner dtk-banner--error' },
                  h('span', null, fmtMsg(t('drawer.restoreErrorNote'), { n: activeRun.restoreErrors.length })),
                )
              : null,
            showOutputs
              ? renderOutputsCard(activeRun.outputs, t('outputs.title'), false, {
                  collapsible: true,
                  expanded: outputsExpanded,
                  onToggle: () => setOutputsExpanded((v) => !v),
                })
              : null,
            showRestoredNote
              ? h(
                  'div',
                  { className: 'dtk-field-hint', style: { display: 'flex', alignItems: 'center', gap: '6px' } },
                  h(Glyph, { name: 'check', size: 14 }),
                  fmtMsg(t('drawer.restoredNote'), { n: activeRun.restoredFiles.length }),
                )
              : null,
          )
        }

        const renderWorkbenchBody = () => {
          if (!selectedRecipe) return null
          const stepStatesById = {}
          if (activeRun) {
            for (const s of activeRun.steps) stepStatesById[s.id] = s
          }

          const allLogsText = activeRun
            ? activeRun.steps
                .filter((s) => s.logs && s.logs.length > 0)
                .map((s) => `=== ${s.name} (${s.id}) ===\n` + s.logs.map((l) => `[${l.stream}] ${l.text}`).join('\n'))
                .join('\n\n')
            : ''

          return h(
            React.Fragment,
            null,
            // Quick group editor
            h(
              'div',
              { className: 'dtk-group-edit-row' },
              h('label', { htmlFor: 'dtk-recipe-group-input' }, t('drawer.groupLabel')),
              h('input', {
                id: 'dtk-recipe-group-input',
                type: 'text',
                list: 'dtk-group-suggestions',
                className: 'dtk-input',
                style: { flex: '1 1 160px', width: 'auto', height: '28px', fontSize: '12px' },
                placeholder: t('drawer.groupPlaceholder'),
                value: groupDraft,
                disabled: isRunning || groupSaving,
                onChange: (e) => setGroupDraft(e.target.value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter' && !isRunning && !groupSaving && groupDraft.trim() !== (selectedRecipe.group || '')) {
                    e.preventDefault()
                    void handleSaveRecipeGroup()
                  }
                },
              }),
              h(
                'datalist',
                { id: 'dtk-group-suggestions' },
                groupSet.filter(Boolean).map((g) => h('option', { key: g, value: g })),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dtk-button dtk-button--sm dtk-button--outline',
                  disabled: isRunning || groupSaving || groupDraft.trim() === (selectedRecipe.group || ''),
                  onClick: handleSaveRecipeGroup,
                },
                t('drawer.groupSave'),
              ),
            ),
            // Inputs section (grouped by stage when stages exist)
            h(
              'section',
              { className: 'dtk-section' },
              h(
                'div',
                { className: 'dtk-section-head' },
                h('h3', null, t('drawer.inputsTitle')),
                selectedRecipe.inputs && selectedRecipe.inputs.length > 0
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'dtk-button dtk-button--sm dtk-button--ghost',
                        disabled: isRunning,
                        onClick: () => {
                          setFormInputs(buildInitialInputs(selectedRecipe, {}))
                          setFormError(null)
                        },
                      },
                      h(Glyph, { name: 'refresh', size: 13 }),
                      t('drawer.resetDefaults'),
                    )
                  : null,
              ),
              (() => {
                const allInputs = selectedRecipe.inputs || []
                const stages = selectedRecipe.stages || []
                if (allInputs.length === 0) return h('span', { className: 'dtk-field-hint' }, t('drawer.noInputs'))
                if (stages.length === 0) {
                  return h('div', { className: 'dtk-form-grid' }, allInputs.map((inp) => renderInputField(inp)))
                }
                const globalInputs = allInputs.filter((i) => !i.stage)
                const sections = []
                if (globalInputs.length > 0) {
                  sections.push(
                    h(
                      'div',
                      { key: '__global__', className: 'dtk-stage-card' },
                      h('div', { className: 'dtk-stage-head' }, h('div', { className: 'dtk-stage-title' }, h('strong', null, t('drawer.globalInputs')))),
                      h('div', { className: 'dtk-form-grid' }, globalInputs.map((inp) => renderInputField(inp))),
                    ),
                  )
                }
                for (const stage of stages) {
                  const stageInputs = allInputs.filter((i) => i.stage === stage.id)
                  if (stageInputs.length === 0) continue
                  sections.push(
                    h(
                      'div',
                      { key: stage.id, className: 'dtk-stage-card' },
                      h(
                        'div',
                        { className: 'dtk-stage-head' },
                        h('div', { className: 'dtk-stage-title' }, h('strong', null, stage.name), stage.description ? h('span', null, stage.description) : null),
                      ),
                      h('div', { className: 'dtk-form-grid' }, stageInputs.map((inp) => renderInputField(inp))),
                    ),
                  )
                }
                return h('div', { className: 'dtk-stepper' }, sections)
              })(),
              renderVarPreview(),
            ),
            // Vertical Stepper (stage-grouped when stages exist)
            h(
              'section',
              { className: 'dtk-section' },
              h(
                'div',
                { className: 'dtk-section-head' },
                h('h3', null, t('drawer.stepsTitle')),
                !isRunning && (skippedStepIds.length > 0 || activeRun)
                  ? h(
                      'div',
                      { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } },
                      skippedStepIds.length > 0
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'dtk-button dtk-button--sm dtk-button--ghost',
                              onClick: handleClearSkips,
                            },
                            fmtMsg(t('drawer.clearSkips'), { n: skippedStepIds.length }),
                          )
                        : null,
                      activeRun
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'dtk-button dtk-button--sm dtk-button--ghost',
                              onClick: handleClearRunState,
                            },
                            t('drawer.clearRunState'),
                          )
                        : null,
                    )
                  : null,
              ),
              (() => {
                const toggleStepExpand = (stepId) => {
                  setExpandedStepIds((prev) => (prev.includes(stepId) ? prev.filter((x) => x !== stepId) : prev.concat([stepId])))
                }
                const summarizeStep = (step) => {
                  if (step.type === 'patch_file') return `${step.file}${step.pattern ? ` | /${step.pattern}/` : ` | ${step.start_marker}..${step.end_marker}`}`
                  if (step.type === 'exec') return `${step.command} ${(step.args || []).join(' ')}`.trim()
                  if (step.type === 'unzip') return `${step.src} -> ${step.dest}`
                  if (step.type === 'confirm') return step.message
                  if (step.type === 'file_op') return `${step.op}: ${step.src}${step.dest ? ` -> ${step.dest}` : ''}`
                  return ''
                }
                const renderStepCard = (step, idx) => {
                  const st = stepStatesById[step.id]
                  const willSkip = skippedStepIds.includes(step.id)
                  let status
                  let badgeText
                  let badgeClass
                  if (isRunning) {
                    status = st ? st.status : (willSkip ? 'skipped' : 'pending')
                    badgeText = t(`step.${status}`)
                    badgeClass = statusBadgeClass(status)
                  } else if (willSkip) {
                    status = 'skipped'
                    badgeText = st && st.status === 'skipped' ? t('step.skipped') : t('step.will_skip')
                    badgeClass = 'dtk-badge'
                  } else if (st && st.status === 'skipped') {
                    status = 'pending'
                    badgeText = t('step.pending')
                    badgeClass = 'dtk-badge'
                  } else if (st) {
                    status = st.status
                    badgeText = t(`step.${st.status}`)
                    badgeClass = statusBadgeClass(st.status)
                  } else {
                    status = 'pending'
                    badgeText = t('step.pending')
                    badgeClass = 'dtk-badge'
                  }
                  const isExpanded = expandedStepIds.includes(step.id)
                  const isConfirmHere = activeRun && activeRun.status === 'waiting_confirm' && activeRun.activeConfirm && activeRun.activeConfirm.stepId === step.id
                  const confirmFields = isConfirmHere && Array.isArray(activeRun.activeConfirm.inputs) ? activeRun.activeConfirm.inputs : []
                  return h(
                    'div',
                    { key: step.id, className: 'dtk-step-card', 'data-status': status },
                    h(
                      'div',
                      { className: 'dtk-step-row' },
                      h(
                        'div',
                        { className: 'dtk-step-left' },
                        h('span', { className: 'dtk-step-index' }, status === 'succeeded' ? h(Glyph, { name: 'check', size: 12 }) : String(idx + 1)),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dtk-step-title-btn',
                            'aria-expanded': isExpanded ? 'true' : 'false',
                            onClick: () => toggleStepExpand(step.id),
                          },
                          h('span', { className: 'dtk-step-title', title: step.name }, step.name),
                          h(Glyph, { name: isExpanded ? 'chevronDown' : 'chevronRight', size: 12 }),
                        ),
                      ),
                      h(
                        'div',
                        { className: 'dtk-step-right' },
                        h('span', { className: badgeClass }, badgeText),
                        !isRunning
                          ? h(
                              'label',
                              { className: 'dtk-skip-label' },
                              h('input', {
                                type: 'checkbox',
                                checked: willSkip,
                                onChange: () => toggleSkipStep(step.id),
                              }),
                              t('drawer.skipStep'),
                            )
                          : null,
                      ),
                    ),
                    h(
                      'div',
                      { className: 'dtk-step-subrow' },
                      h(
                        'div',
                        { className: 'dtk-step-meta' },
                        h('span', { className: 'dtk-badge' }, t(`stepType.${step.type}`)),
                        st && st.durationMs !== null && st.durationMs !== undefined
                          ? h('span', { className: 'dtk-field-hint' }, st.durationMs >= 1000 ? fmtMsg(t('history.sec'), { s: (st.durationMs / 1000).toFixed(1) }) : fmtMsg(t('history.duration'), { ms: st.durationMs }))
                          : null,
                      ),
                      !isRunning
                        ? h(
                            'div',
                            { className: 'dtk-step-actions' },
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'dtk-button dtk-button--sm dtk-button--ghost dtk-rerun-btn',
                                onClick: () => handleDryRun({ startFromStepId: step.id }),
                              },
                              t('drawer.previewFromHere'),
                            ),
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'dtk-button dtk-button--sm dtk-button--outline dtk-rerun-btn',
                                onClick: () => handleStartRun({ startFromStepId: step.id }),
                              },
                              t('drawer.runFromHere'),
                            ),
                          )
                        : null,
                    ),
                    isExpanded
                      ? h(
                          'div',
                          { className: 'dtk-step-detail' },
                          h('div', { className: 'dtk-field-hint' }, `${t('drawer.stepConfig')}:`),
                          h('div', { className: 'dtk-code-line' }, summarizeStep(step)),
                          st && st.outputs && Object.keys(st.outputs).length > 0
                            ? h(
                                React.Fragment,
                                null,
                                h('div', { className: 'dtk-field-hint' }, `${t('drawer.stepOutputs')}:`),
                                h('div', { className: 'dtk-code-line' }, JSON.stringify(st.outputs)),
                              )
                            : null,
                          st && st.logs && st.logs.length > 0
                            ? h(
                                React.Fragment,
                                null,
                                h('div', { className: 'dtk-field-hint' }, `${t('drawer.stepLogs')}:`),
                                h(
                                  'div',
                                  { className: 'dtk-step-detail-logs' },
                                  st.logs.slice(-60).map((line, li) => h('div', { key: li, className: `dtk-log-line--${line.stream}` }, line.text || ' ')),
                                ),
                              )
                            : null,
                        )
                      : null,
                    isConfirmHere
                      ? h(
                          'div',
                          { ref: confirmBoxRef, className: 'dtk-confirm-box' },
                          h('strong', null, t('drawer.confirmPrompt')),
                          h('span', null, activeRun.activeConfirm.message),
                          confirmFields.length > 0
                            ? h(
                                'div',
                                { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                                h('span', { className: 'dtk-field-hint', style: { fontWeight: 500 } }, t('drawer.confirmInputsTitle')),
                                confirmError ? h('div', { className: 'dtk-step-error', role: 'alert' }, confirmError) : null,
                                h('div', { className: 'dtk-confirm-form' }, confirmFields.map((inp) => renderInputField(inp, { isConfirm: true }))),
                              )
                            : (confirmError ? h('div', { className: 'dtk-step-error', role: 'alert' }, confirmError) : null),
                          h(
                            'div',
                            { className: 'dtk-confirm-actions' },
                            activeRun.activeConfirm.rawOpenPath
                              ? h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'dtk-button dtk-button--sm dtk-button--outline',
                                    onClick: () => handleOpenPath(activeRun.activeConfirm.rawOpenPath),
                                  },
                                  h(Glyph, { name: 'folderOpen', size: 14 }),
                                  t('drawer.confirmOpenPath'),
                                )
                              : null,
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'dtk-button dtk-button--sm dtk-button--primary',
                                disabled: confirmBusy,
                                onClick: () => handleConfirmDecision('continue'),
                              },
                              h(Glyph, { name: 'check', size: 14 }),
                              t('drawer.confirmContinue'),
                            ),
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'dtk-button dtk-button--sm dtk-button--danger',
                                disabled: confirmBusy,
                                onClick: () => handleConfirmDecision('abort'),
                              },
                              h(Glyph, { name: 'stop', size: 14 }),
                              t('drawer.confirmAbort'),
                            ),
                          ),
                        )
                      : null,
                    st && st.status === 'failed' && st.error
                      ? h('div', { className: 'dtk-step-error' }, st.error)
                      : null,
                  )
                }

                const stages = selectedRecipe.stages || []
                const allSteps = selectedRecipe.steps || []
                if (stages.length === 0) {
                  return h('div', { className: 'dtk-stepper' }, allSteps.map(renderStepCard))
                }
                const blocks = []
                for (const stage of stages) {
                  const stageSteps = allSteps
                    .map((s, idx) => ({ step: s, idx }))
                    .filter((item) => item.step.stage === stage.id)
                  if (stageSteps.length === 0) continue
                  blocks.push(
                    h(
                      'div',
                      { key: stage.id, className: 'dtk-stage-card' },
                      h(
                        'div',
                        { className: 'dtk-stage-head' },
                        h(
                          'div',
                          { className: 'dtk-stage-title' },
                          h('strong', null, stage.name),
                          stage.description ? h('span', null, stage.description) : null,
                        ),
                        !isRunning
                          ? h(
                              'div',
                              { className: 'dtk-stage-actions' },
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'dtk-button dtk-button--sm dtk-button--ghost',
                                  onClick: () => handleDryRun({ onlyStageId: stage.id }),
                                },
                                t('drawer.stagePreview'),
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'dtk-button dtk-button--sm dtk-button--outline',
                                  onClick: () => handleStartRun({ onlyStageId: stage.id }),
                                },
                                t('drawer.stageRunOnly'),
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'dtk-button dtk-button--sm dtk-button--outline',
                                  onClick: () => handleStartRun({ startFromStageId: stage.id }),
                                },
                                t('drawer.stageStartFrom'),
                              ),
                            )
                          : null,
                      ),
                      h('div', { className: 'dtk-stepper' }, stageSteps.map(({ step, idx }) => renderStepCard(step, idx))),
                    ),
                  )
                }
                const unstagedSteps = allSteps
                  .map((s, idx) => ({ step: s, idx }))
                  .filter((item) => !item.step.stage)
                if (unstagedSteps.length > 0) {
                  blocks.push(
                    h('div', { key: '__unstaged__', className: 'dtk-stepper' }, unstagedSteps.map(({ step, idx }) => renderStepCard(step, idx))),
                  )
                }
                return h('div', { className: 'dtk-stepper' }, blocks)
              })(),
            ),
            // Collapsible live log console with auto-scroll
            h(
              'section',
              { className: 'dtk-section' },
              h(
                'div',
                { className: 'dtk-section-head' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dtk-disclosure-btn',
                    'aria-expanded': logsOpen ? 'true' : 'false',
                    onClick: () => setLogsOpen((v) => !v),
                  },
                  h(Glyph, { name: logsOpen ? 'chevronDown' : 'chevronRight', size: 14 }),
                  t('drawer.logsTitle'),
                ),
                h(
                  'div',
                  { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
                  autoScrollPaused && logsOpen
                    ? h('span', { className: 'dtk-field-hint' }, t('drawer.logsAutoScrollPaused'))
                    : null,
                  allLogsText
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'dtk-button dtk-button--sm dtk-button--ghost',
                          onClick: async () => {
                            const ok = await copyToClipboard(allLogsText)
                            showToast(ok ? t('toast.copied') : t('common.unknownError'))
                          },
                        },
                        h(Glyph, { name: 'clip', size: 13 }),
                        t('drawer.copyLogs'),
                      )
                    : null,
                ),
              ),
              logsOpen
                ? h(
                    'div',
                    { className: 'dtk-console' },
                    h(
                      'div',
                      {
                        ref: logScrollRef,
                        className: 'dtk-console-body',
                        onScroll: (e) => {
                          const el = e.currentTarget
                          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 28
                          autoScrollRef.current = atBottom
                          setAutoScrollPaused(!atBottom)
                        },
                      },
                      activeRun && activeRun.steps.some((s) => s.logs && s.logs.length > 0)
                        ? activeRun.steps
                            .filter((s) => s.logs && s.logs.length > 0)
                            .map((s) =>
                              h(
                                'div',
                                { key: s.id },
                                h('div', { className: 'dtk-log-group-head' }, `${s.name} (${t(`step.${s.status}`)})`),
                                s.truncatedLines > 0
                                  ? h('div', { className: 'dtk-log-line--system' }, fmtMsg(t('drawer.logsTruncated'), { n: s.truncatedLines }))
                                  : null,
                                s.logs.map((line, i) =>
                                  h(
                                    'div',
                                    { key: i, className: `dtk-log-line--${line.stream}` },
                                    line.text || ' ',
                                  ),
                                ),
                              ),
                            )
                        : h('span', { className: 'dtk-log-line--system' }, t('drawer.noLogs')),
                    ),
                  )
                : null,
            ),
          )
        }

        const renderDryRunBody = () => {
          if (!dryRunResult) return null
          return h(
            React.Fragment,
            null,
            h(
              'div',
              { className: dryRunResult.ok ? 'dtk-banner' : 'dtk-banner dtk-banner--error', style: dryRunResult.ok ? { borderColor: 'var(--dsw-alias-state-success-primary)', background: 'var(--dsw-alias-state-success-tertiary)' } : undefined },
              h(
                'div',
                { className: 'dtk-banner-main' },
                h('span', { className: 'dtk-banner-icon', style: dryRunResult.ok ? { color: 'var(--dsw-alias-state-success-primary)' } : undefined }, h(Glyph, { name: dryRunResult.ok ? 'check' : 'warning', size: 16 })),
                h(
                  'div',
                  { className: 'dtk-banner-copy' },
                  h('strong', null, dryRunResult.ok ? t('dryRun.summaryOk') : fmtMsg(t('dryRun.summaryErr'), { n: dryRunResult.blockingErrors.length })),
                  dryRunResult.scope
                    ? h('span', null, fmtMsg(t('dryRun.scopeNote'), { active: dryRunResult.scope.activeCount, skipped: dryRunResult.scope.skippedCount }))
                    : null,
                ),
              ),
            ),
            Array.isArray(dryRunResult.outputs) && dryRunResult.outputs.length > 0
              ? renderOutputsCard(dryRunResult.outputs, t('dryRun.outputsTitle'), true)
              : null,
            (dryRunResult.steps || []).map((st, idx) =>
              h(
                'div',
                { key: st.id, className: 'dtk-step-card', 'data-status': st.skipped ? 'skipped' : (st.ok ? 'pending' : 'failed') },
                h(
                  'div',
                  { className: 'dtk-step-row' },
                  h(
                    'div',
                    { className: 'dtk-step-left' },
                    h('span', { className: 'dtk-step-index' }, String(idx + 1)),
                    h('span', { className: 'dtk-step-title' }, st.name),
                    h('span', { className: 'dtk-badge' }, t(`stepType.${st.type}`)),
                  ),
                  st.skipped
                    ? h('span', { className: 'dtk-badge' }, t('step.skipped'))
                    : (st.type === 'patch_file' && st.ok
                        ? h(
                            'div',
                            { className: 'dtk-step-right' },
                            st.fromVirtual ? h('span', { className: 'dtk-badge dtk-badge--business' }, t('dryRun.cumulative')) : null,
                            h('span', { className: 'dtk-badge' }, fmtMsg(t('dryRun.matches'), { actual: st.matchCount, expected: st.expectedMatches })),
                            h('span', { className: 'dtk-badge' }, `${st.encoding} · ${st.lineEnding}`),
                            h('span', { className: st.restoreAfter ? 'dtk-badge dtk-badge--success' : 'dtk-badge dtk-badge--warn' }, st.restoreAfter ? t('dryRun.restoreYes') : t('dryRun.restoreNo')),
                          )
                        : null),
                ),
                !st.ok ? h('div', { className: 'dtk-step-error' }, st.error) : null,
                !st.skipped && st.ok && st.type === 'patch_file'
                  ? h(
                      React.Fragment,
                      null,
                      h('div', { className: 'dtk-field-hint' }, st.filePath),
                      st.diff && st.diff.changed
                        ? h(
                            'div',
                            { className: 'dtk-diff-box' },
                            st.diff.hunks.map((hunk, hi) =>
                              h(
                                'div',
                                { key: hi },
                                h('div', { className: 'dtk-diff-hunk' }, `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`),
                                hunk.lines.map((line, li) =>
                                  h(
                                    'div',
                                    { key: li, className: `dtk-diff-line dtk-diff-line--${line.type}` },
                                    h('span', { className: 'dtk-diff-ln' }, line.oldLine !== null ? String(line.oldLine) : ''),
                                    h('span', { className: 'dtk-diff-ln' }, line.newLine !== null ? String(line.newLine) : ''),
                                    h('span', null, line.type === 'add' ? '+' : (line.type === 'remove' ? '-' : ' ')),
                                    h('span', null, line.text),
                                  ),
                                ),
                              ),
                            ),
                          )
                        : h('span', { className: 'dtk-field-hint' }, t('dryRun.noDiff')),
                    )
                  : null,
                !st.skipped && st.ok && st.type === 'exec'
                  ? h(
                      'div',
                      { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                      h('div', { className: 'dtk-code-line' }, `${st.command} ${(st.args || []).join(' ')}`.trim()),
                      h('span', { className: 'dtk-field-hint' }, `cwd: ${st.cwd} · encoding: ${st.encoding}`),
                      st.captureKeys && st.captureKeys.length > 0
                        ? h('span', { className: 'dtk-field-hint' }, `${t('dryRun.captureKeys')}: ${st.captureKeys.join(', ')}`)
                        : null,
                    )
                  : null,
                !st.skipped && st.ok && st.type === 'unzip'
                  ? h(
                      'div',
                      { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                      h('div', { className: 'dtk-code-line' }, `${st.src}  ->  ${st.dest}`),
                      st.matchedFile
                        ? h('span', { className: 'dtk-field-hint' }, `${t('dryRun.matchedZip')}: ${st.matchedFile}`)
                        : (st.matchWarning ? h('span', { className: 'dtk-field-hint', style: { color: 'var(--dsw-alias-state-warn-label)' } }, `${t('dryRun.noZipWarning')}: ${st.matchWarning}`) : null),
                      st.verifyExists && st.verifyExists.length > 0
                        ? h('span', { className: 'dtk-field-hint' }, `${t('dryRun.verifyList')}: ${st.verifyExists.join(', ')}`)
                        : null,
                    )
                  : null,
                !st.skipped && st.ok && st.type === 'confirm'
                  ? h(
                      'div',
                      { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                      h('div', { className: 'dtk-field-hint' }, st.message + (st.openPath ? `  [${st.openPath}]` : '')),
                      st.confirmInputs && st.confirmInputs.length > 0
                        ? h('span', { className: 'dtk-field-hint' }, `${t('dryRun.confirmInputsList')}: ${st.confirmInputs.map((ci) => `${ci.label}(${ci.key})`).join(', ')}`)
                        : null,
                    )
                  : null,
                !st.skipped && st.ok && st.type === 'file_op'
                  ? h(
                      'div',
                      { className: 'dtk-code-line' },
                      `${st.op}: ${st.src}${st.dest ? ` -> ${st.dest}` : ''}`,
                    )
                  : null,
              ),
            ),
          )
        }

        const renderHistoryBody = () => {
          if (historyLoading) {
            return h('span', { className: 'dtk-field-hint' }, t('status.loading'))
          }
          if (!historyList || historyList.length === 0) {
            return h('span', { className: 'dtk-field-hint' }, t('history.empty'))
          }
          return h(
            'div',
            { className: 'dtk-section' },
            historyList.map((entry) =>
              h(
                'div',
                { key: entry.runId, className: 'dtk-history-card' },
                h(
                  'div',
                  { className: 'dtk-history-top' },
                  h(
                    'div',
                    { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
                    h('span', { className: statusBadgeClass(entry.status) }, t(`run.${entry.status}`)),
                    h('strong', null, formatShortTime(entry.startedAt)),
                  ),
                  h('span', { className: 'dtk-field-hint' }, entry.durationMs >= 1000 ? fmtMsg(t('history.sec'), { s: (entry.durationMs / 1000).toFixed(1) }) : fmtMsg(t('history.duration'), { ms: entry.durationMs || 0 })),
                ),
                entry.inputs && Object.keys(entry.inputs).length > 0
                  ? h(
                      'div',
                      { className: 'dtk-field-hint' },
                      `${t('history.inputsLabel')}: ${Object.entries(entry.inputs).map(([k, v]) => `${k}=${v}`).join(', ')}`,
                    )
                  : null,
                entry.outputs && entry.outputs.length > 0
                  ? renderOutputsCard(entry.outputs, t('outputs.title'), false)
                  : null,
                entry.error ? h('div', { className: 'dtk-step-error' }, entry.error) : null,
              ),
            ),
          )
        }

        const renderSettingsBody = () =>
          h(
            React.Fragment,
            null,
            h(
              'form',
              { id: 'dtk-settings-form', className: 'dtk-section', onSubmit: handleSaveSettings },
              settingsError ? h('div', { className: 'dtk-step-error' }, settingsError) : null,
              h(
                'div',
                { className: 'dtk-field' },
                h('label', { htmlFor: 'dtk-set-datadir' }, t('settings.dataDir')),
                h(
                  'div',
                  { style: { display: 'flex', gap: '6px' } },
                  h('input', {
                    id: 'dtk-set-datadir',
                    type: 'text',
                    className: 'dtk-input',
                    value: settingsDraft.dataDir || '',
                    onChange: (e) => setSettingsDraft((prev) => Object.assign({}, prev, { dataDir: e.target.value })),
                  }),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dtk-button dtk-button--outline',
                      'aria-label': t('settings.browseAria'),
                      disabled: pickingDir,
                      onClick: handlePickDataDir,
                    },
                    h(Glyph, { name: 'folderOpen', size: 14 }),
                    h('span', null, t('settings.browse')),
                  ),
                ),
                h('span', { className: 'dtk-field-hint' }, t('settings.dataDirHint')),
              ),
              h(
                'div',
                { className: 'dtk-field' },
                h('label', { htmlFor: 'dtk-set-enc' }, t('settings.encoding')),
                h(
                  'select',
                  {
                    id: 'dtk-set-enc',
                    className: 'dtk-select',
                    value: settingsDraft.defaultEncoding || 'auto',
                    onChange: (e) => setSettingsDraft((prev) => Object.assign({}, prev, { defaultEncoding: e.target.value })),
                  },
                  h('option', { value: 'auto' }, t('settings.encodingAuto')),
                  h('option', { value: 'utf-8' }, t('settings.encodingUtf8')),
                  h('option', { value: 'gbk' }, t('settings.encodingGbk')),
                ),
              ),
              h(
                'div',
                { className: 'dtk-field' },
                h('label', { htmlFor: 'dtk-set-hist' }, t('settings.historyLimit')),
                h('input', {
                  id: 'dtk-set-hist',
                  type: 'number',
                  min: 1,
                  max: 100,
                  className: 'dtk-input',
                  value: String(settingsDraft.historyLimit ?? 30),
                  onChange: (e) => setSettingsDraft((prev) => Object.assign({}, prev, { historyLimit: e.target.value })),
                }),
              ),
              h(
                'div',
                null,
                h(
                  'button',
                  { type: 'submit', className: 'dtk-button dtk-button--primary', disabled: settingsSaving },
                  settingsSaving ? t('settings.saving') : t('settings.save'),
                ),
              ),
            ),
            h(
              'section',
              { className: 'dtk-section' },
              h(
                'div',
                { className: 'dtk-section-head' },
                h('h3', null, t('settings.backupsTitle')),
                residualBackups.length > 0
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'dtk-button dtk-button--sm dtk-button--danger',
                        disabled: restoringBackups,
                        onClick: handleRestoreAllBackups,
                      },
                      restoringBackups ? t('backup.restoring') : t('backup.restoreAll'),
                    )
                  : null,
              ),
              residualBackups.length === 0
                ? h('span', { className: 'dtk-field-hint' }, t('backup.empty'))
                : residualBackups.map((b) =>
                    h(
                      'div',
                      { key: b.id, className: 'dtk-backup-row' },
                      h(
                        'div',
                        { style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0, flex: '1 1 200px' } },
                        h('span', { className: 'dtk-backup-path' }, b.originalPath),
                        h('span', { className: 'dtk-field-hint' }, `${b.recipeName || b.recipeId} · ${formatShortTime(b.createdAt)} · ${b.encoding || ''}`),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dtk-button dtk-button--sm dtk-button--outline',
                          onClick: () => handleRestoreOneBackup(b.id),
                        },
                        t('backup.restoreOne'),
                      ),
                    ),
                  ),
            ),
            h(
              'section',
              { className: 'dtk-section' },
              h('div', { className: 'dtk-section-head' }, h('h3', null, t('settings.sampleTitle'))),
              h('span', { className: 'dtk-field-hint' }, t('settings.sampleDesc')),
              h(
                'div',
                null,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dtk-button dtk-button--sm dtk-button--outline',
                    disabled: sampleBusy || isSampleRunning,
                    onClick: handleCreateSample,
                  },
                  h(Glyph, { name: 'code', size: 14 }),
                  t('settings.sampleBtn'),
                ),
              ),
            ),
          )

        const drawerTitle = drawerView === 'settings'
          ? t('drawer.settingsTitle')
          : (drawerView === 'dryrun'
              ? `${selectedRecipe ? selectedRecipe.name : ''} · ${t('drawer.dryRunTitle')}`
              : (drawerView === 'history'
                  ? `${selectedRecipe ? selectedRecipe.name : ''} · ${t('history.title')}`
                  : (selectedRecipe ? selectedRecipe.name : t('app.title'))))

        return h(
          React.Fragment,
          null,
          h('style', null, CSS),
          h(
            'div',
            {
              ref: pageRef,
              className: 'dtk-page',
              'data-taskkit-root': '',
            },
            // Top Toolbar
            h(
              'header',
              { className: 'dtk-toolbar' },
              h(
                'div',
                { className: 'dtk-heading' },
                h(
                  'span',
                  { className: 'dtk-heading-mark', 'aria-hidden': true },
                  h(Glyph, { name: 'workflow', size: 18 }),
                ),
                h(
                  'div',
                  { className: 'dtk-heading-copy' },
                  h('h1', null, t('app.title')),
                  h('p', null, t('app.subtitle')),
                ),
              ),
              h(
                'div',
                { className: 'dtk-toolbar-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dtk-button dtk-button--outline',
                    'aria-label': t('toolbar.refreshAria'),
                    onClick: handleRefresh,
                  },
                  h(Glyph, { name: 'refresh', size: 15 }),
                  h('span', null, t('toolbar.refresh')),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dtk-button dtk-button--outline',
                    'aria-label': t('toolbar.openConfigAria'),
                    onClick: handleOpenConfigDir,
                  },
                  h(Glyph, { name: 'folderOpen', size: 15 }),
                  h('span', null, t('toolbar.openConfig')),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dtk-button dtk-button--primary',
                    'aria-label': t('toolbar.aiCreateAria'),
                    onClick: () => sendToDsh(buildAiCreatePrompt(paths.recipesDir || settings.dataDir)),
                  },
                  h(Glyph, { name: 'plus', size: 15 }),
                  h('span', null, t('toolbar.aiCreate')),
                ),
                h(
                  'button',
                  {
                    ref: triggerRef,
                    type: 'button',
                    className: 'dtk-icon-button',
                    'aria-label': t('toolbar.settingsAria'),
                    title: t('toolbar.settings'),
                    'aria-haspopup': 'dialog',
                    'aria-expanded': drawerOpen && drawerView === 'settings' ? 'true' : 'false',
                    'aria-controls': 'dtk-drawer',
                    onClick: openSettingsDrawer,
                  },
                  h(Glyph, { name: 'settings', size: 17 }),
                ),
              ),
            ),
            // Group filter pills + Search bar
            h(
              'div',
              { className: 'dtk-filter-bar' },
              h(
                'div',
                { className: 'dtk-pills', role: 'group', 'aria-label': t('filter.all') },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dtk-pill',
                    'aria-pressed': activeGroup === '__all__' ? 'true' : 'false',
                    onClick: () => setActiveGroup('__all__'),
                  },
                  `${t('filter.all')} (${recipes.length})`,
                ),
                groupSet.map((g) => {
                  const label = g || t('filter.ungrouped')
                  const count = recipes.filter((r) => (r.group || '') === g).length
                  return h(
                    'button',
                    {
                      key: g || '__ungrouped__',
                      type: 'button',
                      className: 'dtk-pill',
                      'aria-pressed': activeGroup === g ? 'true' : 'false',
                      onClick: () => setActiveGroup(g),
                    },
                    `${label} (${count})`,
                  )
                }),
              ),
              h(
                'div',
                { className: 'dtk-search-wrap' },
                h('span', { className: 'dtk-search-icon', 'aria-hidden': true }, h(Glyph, { name: 'search', size: 15 })),
                h('input', {
                  type: 'search',
                  className: 'dtk-input dtk-search-input',
                  placeholder: t('filter.searchPlaceholder'),
                  'aria-label': t('filter.searchAria'),
                  value: searchQuery,
                  onChange: (e) => setSearchQuery(e.target.value),
                }),
                searchQuery
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'dtk-search-clear',
                        title: t('filter.clearSearch'),
                        'aria-label': t('filter.clearSearch'),
                        onClick: () => setSearchQuery(''),
                      },
                      h(Glyph, { name: 'close', size: 13 }),
                    )
                  : null,
              ),
            ),
            // Main scrollable workspace
            h(
              'div',
              { className: 'dtk-scroll' },
              h(
                'main',
                { className: 'dtk-content' },
                // Residual backup warning banner
                residualBackups.length > 0
                  ? h(
                      'div',
                      { className: 'dtk-banner', role: 'alert' },
                      h(
                        'div',
                        { className: 'dtk-banner-main' },
                        h('span', { className: 'dtk-banner-icon' }, h(Glyph, { name: 'warning', size: 18 })),
                        h(
                          'div',
                          { className: 'dtk-banner-copy' },
                          h('strong', null, `${t('backup.bannerTitle')} (${residualBackups.length})`),
                          h('span', null, t('backup.bannerDesc')),
                        ),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dtk-button dtk-button--sm dtk-button--danger',
                          disabled: restoringBackups,
                          onClick: handleRestoreAllBackups,
                        },
                        restoringBackups ? t('backup.restoring') : t('backup.restoreAll'),
                      ),
                    )
                  : null,
                // Recipe parse error banner
                parseErrors.length > 0
                  ? h(
                      'div',
                      { className: 'dtk-banner dtk-banner--error' },
                      h(
                        'div',
                        { className: 'dtk-banner-main' },
                        h('span', { className: 'dtk-banner-icon' }, h(Glyph, { name: 'warning', size: 16 })),
                        h(
                          'div',
                          { className: 'dtk-banner-copy', style: { width: '100%' } },
                          h('strong', null, t('parseError.title')),
                          h(
                            'ul',
                            { className: 'dtk-parse-list' },
                            parseErrors.map((pe) =>
                              h(
                                'li',
                                { key: pe.filePath, className: 'dtk-parse-item' },
                                h('span', null, h('code', null, pe.fileName), ` — ${pe.message}`),
                                desktopAvailable
                                  ? h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'dtk-button dtk-button--sm dtk-button--outline',
                                        onClick: () => handleRevealPath(pe.filePath),
                                      },
                                      t('parseError.reveal'),
                                    )
                                  : null,
                              ),
                            ),
                          ),
                        ),
                      ),
                    )
                  : null,
                // Loading / offline / empty / cards
                loading
                  ? h('div', { className: 'dtk-card' }, h('div', { className: 'dtk-empty' }, h('p', null, t('status.loading'))))
                  : (loadError
                      ? h(
                          'div',
                          { className: 'dtk-card' },
                          h(
                            'div',
                            { className: 'dtk-empty' },
                            h('span', { className: 'dtk-empty-art' }, h(Glyph, { name: 'warning', size: 26 })),
                            h('h3', null, t('status.offline')),
                            h('p', null, loadError),
                            h(
                              'button',
                              { type: 'button', className: 'dtk-button dtk-button--outline', onClick: loadBootstrap },
                              h(Glyph, { name: 'refresh', size: 15 }),
                              t('status.retry'),
                            ),
                          ),
                        )
                      : (recipes.length === 0
                          ? h(
                              'section',
                              { className: 'dtk-card' },
                              h(
                                'div',
                                { className: 'dtk-empty' },
                                h('span', { className: 'dtk-empty-art', 'aria-hidden': true }, h(Glyph, { name: 'layers', size: 28 })),
                                h('h3', null, t('empty.title')),
                                h('p', null, t('empty.description')),
                                paths.recipesDir
                                  ? h('span', { className: 'dtk-empty-path' }, `${t('empty.pathLabel')}: ${paths.recipesDir}`)
                                  : null,
                                h(
                                  'div',
                                  { className: 'dtk-empty-actions' },
                                  h(
                                    'button',
                                    {
                                      type: 'button',
                                      className: 'dtk-button dtk-button--primary',
                                      onClick: () => sendToDsh(buildAiCreatePrompt(paths.recipesDir || settings.dataDir)),
                                    },
                                    h(Glyph, { name: 'plus', size: 15 }),
                                    t('empty.aiBtn'),
                                  ),
                                  h(
                                    'button',
                                    {
                                      type: 'button',
                                      className: 'dtk-button dtk-button--outline',
                                      disabled: sampleBusy || isSampleRunning,
                                      onClick: handleCreateSample,
                                    },
                                    h(Glyph, { name: 'code', size: 15 }),
                                    t('empty.sampleBtn'),
                                  ),
                                ),
                                h(
                                  'span',
                                  { className: 'dtk-empty-note' },
                                  h(Glyph, { name: 'check', size: 14 }),
                                  t('empty.note'),
                                ),
                              ),
                            )
                          : (filteredRecipes.length === 0
                              ? h(
                                  'section',
                                  { className: 'dtk-card' },
                                  h(
                                    'div',
                                    { className: 'dtk-empty' },
                                    h('span', { className: 'dtk-empty-art', 'aria-hidden': true }, h(Glyph, { name: 'search', size: 26 })),
                                    h('h3', null, t('empty.filteredTitle')),
                                    h('p', null, t('empty.filteredDesc')),
                                    h(
                                      'div',
                                      { className: 'dtk-empty-actions' },
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'dtk-button dtk-button--sm dtk-button--outline',
                                          onClick: () => {
                                            setSearchQuery('')
                                            setActiveGroup('__all__')
                                          },
                                        },
                                        t('empty.resetFilter'),
                                      ),
                                    ),
                                  ),
                                )
                              : groupedBuckets.map((bucket) => {
                                  const isCollapsed = collapsedGroups.includes(bucket.key)
                                  return h(
                                    'section',
                                    { key: bucket.key || '__ungrouped__', className: 'dtk-group-section' },
                                    h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'dtk-group-toggle',
                                        'aria-expanded': isCollapsed ? 'false' : 'true',
                                        'aria-label': isCollapsed ? t('group.expand') : t('group.collapse'),
                                        onClick: () => toggleGroupCollapsed(bucket.key),
                                      },
                                      h(Glyph, { name: isCollapsed ? 'chevronRight' : 'chevronDown', size: 14 }),
                                      `${bucket.label} (${bucket.items.length})`,
                                    ),
                                    isCollapsed
                                      ? null
                                      : h(
                                          'div',
                                          { className: 'dtk-grid' },
                                          bucket.items.map((recipe) => {
                                            const run = activeRunsByRecipe[recipe.id]
                                            const lastOk = lastSuccessByRecipe[recipe.id]
                                            const stepCount = (recipe.steps || []).length
                                            const isCardRunning = run && run.status === 'running'
                                            const isCardWaiting = run && run.status === 'waiting_confirm'
                                            return h(
                                              'article',
                                              { key: recipe.id, className: 'dtk-task-card' },
                                              h(
                                                'div',
                                                { className: 'dtk-task-top' },
                                                h(
                                                  'div',
                                                  { className: 'dtk-task-title-row' },
                                                  h('h2', { className: 'dtk-task-title' }, recipe.name),
                                                  recipe.group
                                                    ? h('span', { className: 'dtk-badge' }, recipe.group)
                                                    : null,
                                                ),
                                                recipe.description
                                                  ? h('p', { className: 'dtk-task-desc' }, recipe.description)
                                                  : null,
                                                recipe.tags && recipe.tags.length > 0
                                                  ? h(
                                                      'div',
                                                      { className: 'dtk-task-tags' },
                                                      recipe.tags.map((tag) => h('span', { key: tag, className: 'dtk-badge' }, tag)),
                                                    )
                                                  : null,
                                              ),
                                              h(
                                                'div',
                                                { className: 'dtk-task-footer' },
                                                h(
                                                  'div',
                                                  { className: 'dtk-task-meta' },
                                                  h(
                                                    'span',
                                                    null,
                                                    h(Glyph, { name: 'layers', size: 12 }),
                                                    stepCount === 1 ? t('card.stepOne') : fmtMsg(t('card.steps'), { n: stepCount }),
                                                  ),
                                                  h(
                                                    'span',
                                                    null,
                                                    h(Glyph, { name: 'clock', size: 12 }),
                                                    lastOk ? fmtMsg(t('card.lastSuccess'), { time: formatShortTime(lastOk) }) : t('card.neverRun'),
                                                  ),
                                                ),
                                                h(
                                                  'div',
                                                  { className: 'dtk-task-actions' },
                                                  (() => {
                                                    const lastOuts = lastOutputsByRecipe[recipe.id] || []
                                                    const preferredOut = lastOuts.find((o) => o && o.exists !== false)
                                                    if (preferredOut && preferredOut.path !== recipe.workdir) {
                                                      return h(
                                                        'button',
                                                        {
                                                          type: 'button',
                                                          className: 'dtk-icon-button',
                                                          title: t('card.openOutput'),
                                                          'aria-label': t('card.openOutput'),
                                                          onClick: () => (preferredOut.kind === 'dir' ? handleOpenPath(preferredOut.path) : handleRevealPath(preferredOut.path)),
                                                        },
                                                        h(Glyph, { name: 'check', size: 15 }),
                                                      )
                                                    }
                                                    return null
                                                  })(),
                                                  recipe.workdir
                                                    ? h(
                                                        'button',
                                                        {
                                                          type: 'button',
                                                          className: 'dtk-icon-button',
                                                          title: t('card.openDir'),
                                                          'aria-label': t('card.openDir'),
                                                          onClick: () => handleOpenPath(recipe.workdir),
                                                        },
                                                        h(Glyph, { name: 'folderOpen', size: 15 }),
                                                      )
                                                    : null,
                                                  h(
                                                    'button',
                                                    {
                                                      type: 'button',
                                                      className: isCardWaiting ? 'dtk-button dtk-button--sm dtk-button--outline' : 'dtk-button dtk-button--sm dtk-button--primary',
                                                      'aria-haspopup': 'dialog',
                                                      onClick: (e) => openRecipeDrawer(recipe, e),
                                                    },
                                                    h(Glyph, { name: isCardRunning ? 'terminal' : (isCardWaiting ? 'warning' : 'play'), size: 13 }),
                                                    isCardRunning ? t('card.running') : (isCardWaiting ? t('card.waiting') : t('card.run')),
                                                  ),
                                                ),
                                              ),
                                            )
                                          }),
                                        ),
                                  )
                                })))),
              ),
            ),
          ),
          // Document-level modal slide-out drawer and toast via host Portal
          h(
            Portal,
            null,
            h(
              'div',
              {
                className: 'dtk-overlay',
                'data-drawer-open': drawerOpen ? 'true' : 'false',
              },
              h('div', {
                className: 'dtk-scrim',
                'aria-hidden': true,
                onClick: closeDrawer,
              }),
              h(
                'aside',
                {
                  ref: drawerRef,
                  id: 'dtk-drawer',
                  className: 'dtk-drawer',
                  'data-drawer-size': drawerView === 'settings' ? 'compact' : (drawerView === 'dryrun' ? 'wide' : 'workbench'),
                  role: 'dialog',
                  'aria-modal': drawerOpen ? 'true' : undefined,
                  'aria-labelledby': 'dtk-drawer-title',
                  tabIndex: -1,
                },
                h(
                  'header',
                  { className: 'dtk-drawer-header' },
                  h(
                    'div',
                    { className: 'dtk-drawer-heading' },
                    h('span', { className: 'dtk-drawer-eyebrow' }, selectedRecipe && drawerView !== 'settings' ? (selectedRecipe.group || t('drawer.eyebrow')) : t('drawer.eyebrow')),
                    h('h2', { id: 'dtk-drawer-title' }, drawerTitle),
                  ),
                  h(
                    'div',
                    { className: 'dtk-drawer-head-actions' },
                    selectedRecipe && drawerView === 'workbench'
                      ? h(
                          React.Fragment,
                          null,
                          desktopAvailable && selectedRecipe.filePath
                            ? h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'dtk-icon-button',
                                  title: t('drawer.revealRecipe'),
                                  'aria-label': t('drawer.revealRecipe'),
                                  onClick: () => handleRevealPath(selectedRecipe.filePath),
                                },
                                h(Glyph, { name: 'folderOpen', size: 16 }),
                              )
                            : null,
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'dtk-button dtk-button--sm dtk-button--outline',
                              onClick: handleOpenHistory,
                            },
                            h(Glyph, { name: 'clock', size: 13 }),
                            t('drawer.history'),
                          ),
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'dtk-icon-button',
                              title: t('drawer.deleteRecipe'),
                              'aria-label': t('drawer.deleteRecipe'),
                              disabled: isRunning || deleteBusy,
                              onClick: () => setConfirmDeleteOpen((v) => !v),
                            },
                            h(Glyph, { name: 'trash', size: 16 }),
                          ),
                        )
                      : null,
                    (drawerView === 'history' || drawerView === 'dryrun')
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'dtk-button dtk-button--sm dtk-button--outline',
                            onClick: () => setDrawerView('workbench'),
                          },
                          t('drawer.backToRun'),
                        )
                      : null,
                    h(
                      'button',
                      {
                        ref: closeRef,
                        type: 'button',
                        className: 'dtk-icon-button',
                        'aria-label': t('drawer.close'),
                        title: t('drawer.close'),
                        onClick: closeDrawer,
                      },
                      h(Glyph, { name: 'close', size: 16 }),
                    ),
                  ),
                ),
                renderWorkbenchPinned(),
                h(
                  'div',
                  { ref: drawerBodyRef, className: 'dtk-drawer-body' },
                  drawerView === 'settings'
                    ? renderSettingsBody()
                    : (drawerView === 'dryrun'
                        ? renderDryRunBody()
                        : (drawerView === 'history'
                            ? renderHistoryBody()
                            : renderWorkbenchBody())),
                ),
                drawerView === 'workbench' && selectedRecipe
                  ? h(
                      'footer',
                      { className: 'dtk-drawer-footer' },
                      isRunning
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'dtk-button dtk-button--danger',
                              onClick: handleAbortRun,
                            },
                            h(Glyph, { name: 'stop', size: 14 }),
                            t('drawer.stopRestore'),
                          )
                        : h(
                            'div',
                            { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'dtk-button dtk-button--primary',
                                disabled: dryRunBusy || startBusy,
                                onClick: () => handleStartRun(null),
                              },
                              h(Glyph, { name: 'play', size: 14 }),
                              t('drawer.startRun'),
                            ),
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'dtk-button dtk-button--outline',
                                disabled: dryRunBusy || startBusy,
                                onClick: () => handleDryRun(null),
                              },
                              h(Glyph, { name: 'details', size: 14 }),
                              t('drawer.previewChanges'),
                            ),
                          ),
                      activeRun && activeRun.status
                        ? h('span', { className: statusBadgeClass(activeRun.status) }, t(`run.${activeRun.status}`))
                        : null,
                    )
                  : (drawerView === 'dryrun' && dryRunResult && selectedRecipe
                      ? h(
                          'footer',
                          { className: 'dtk-drawer-footer' },
                          h(
                            'div',
                            { style: { display: 'flex', gap: '8px' } },
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'dtk-button dtk-button--outline',
                                onClick: () => setDrawerView('workbench'),
                              },
                              t('dryRun.backBtn'),
                            ),
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'dtk-button dtk-button--primary',
                                disabled: !dryRunResult.ok || isRunning || startBusy,
                                onClick: () => handleStartRun(lastRunScope || {}),
                              },
                              h(Glyph, { name: 'play', size: 14 }),
                              t('dryRun.confirmRunBtn'),
                            ),
                          ),
                        )
                      : null),
              ),
            ),
            toastMsg ? h('div', { className: 'dtk-toast', role: 'status', 'aria-live': 'polite' }, toastMsg) : null,
          ),
        )
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NAMESPACE, 'en', MESSAGES.en),
          'dsh-taskkit: English dictionary',
        )
        ctx.effect(
          () => ctx.locale.register(NAMESPACE, 'zh', MESSAGES.zh),
          'dsh-taskkit: Chinese dictionary',
        )

        const t = ctx.locale.bind(NAMESPACE)
        const TaskkitPage = createTaskkitPage(ctx)

        // A global panel is the pair of (1) a sidebar.panellist icon whose id
        // names (2) the keyed main occupant.
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NAMESPACE,
        }, TaskkitPage))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 30,
          label: () => t('app.title'),
        }, TaskkitIcon))
      },
    }
  },
})
