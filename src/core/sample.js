/**
 * 100% sanitized two-stage sample recipe generator.
 * Only written into the user's EXTERNAL recipes/ directory on explicit user click.
 */
import path from 'node:path'

export const SAMPLE_RECIPE_FILENAME = 'sample-monthly-report.yaml'
export const SAMPLE_TARGET_FILENAME = 'sample-config.xml'

/**
 * Generate a harmless XML config file placed inside the external sample workspace
 * so users can immediately test Dry Run (cumulative multi-patch), capture groups,
 * staged execution, mid-run confirm inputs, and raw-byte backup/restore.
 * @returns {string}
 */
export function createSampleConfigXml() {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<reportConfig>',
    '  <environment>staging</environment>',
    '  <reportDate>2026-01-01</reportDate>',
    '  <compactTag>20260101</compactTag>',
    '  <outputFormat>csv</outputFormat>',
    '</reportConfig>',
    '',
  ].join('\r\n')
}

/**
 * Generate a generic, sanitized two-stage YAML recipe pointing exclusively inside sampleWorkspaceDir.
 * @param {string} sampleWorkspaceDir
 * @returns {string}
 */
export function createSampleRecipeYaml(sampleWorkspaceDir) {
  const esc = (s) => String(s).replace(/'/g, "''")
  const xmlPath = path.join(sampleWorkspaceDir, SAMPLE_TARGET_FILENAME)
  const exportsDir = path.join(sampleWorkspaceDir, 'exports')
  const csvTemplate = path.join(exportsDir, 'report-{{target_date:YYYYMMDD}}.csv')
  const receiptTemplate = path.join(exportsDir, 'import-{{target_date:YYYYMMDD}}.txt')
  const cmd = process.platform === 'win32'
    ? 'powershell.exe'
    : 'sh'
  const stage1Args = process.platform === 'win32'
    ? `['-NoLogo', '-NoProfile', '-Command', 'New-Item -ItemType Directory -Force -Path $env:SAMPLE_OUT_DIR | Out-Null; [xml]$x = Get-Content -LiteralPath $env:SAMPLE_XML -Encoding UTF8; $d = $x.reportConfig.reportDate; $t = $x.reportConfig.compactTag; $b = "B-$t"; @("report_date,compact_tag,env,batch_id", "$d,$t,$env:SAMPLE_ENV,$b") | Set-Content -LiteralPath $env:SAMPLE_CSV -Encoding UTF8; Write-Output "Read patched XML: reportDate=$d compactTag=$t"; Write-Output "Exported CSV: $env:SAMPLE_CSV"; Write-Output "BATCH=$b"']`
    : `['-c', 'mkdir -p "$SAMPLE_OUT_DIR"; d=$(sed -n "s/.*<reportDate>\\([^<]*\\)<\\/reportDate>.*/\\1/p" "$SAMPLE_XML"); t=$(sed -n "s/.*<compactTag>\\([^<]*\\)<\\/compactTag>.*/\\1/p" "$SAMPLE_XML"); b="B-$t"; printf "report_date,compact_tag,env,batch_id\\n%s,%s,%s,%s\\n" "$d" "$t" "$SAMPLE_ENV" "$b" > "$SAMPLE_CSV"; echo "Read patched XML: reportDate=$d compactTag=$t"; echo "Exported CSV: $SAMPLE_CSV"; echo "BATCH=$b"']`
  const stage2Args = process.platform === 'win32'
    ? `['-NoLogo', '-NoProfile', '-Command', 'New-Item -ItemType Directory -Force -Path $env:SAMPLE_OUT_DIR | Out-Null; @("report_date=$env:SAMPLE_DATE", "batch_id=$env:SAMPLE_BATCH", "operator_note=$env:SAMPLE_NOTE", "status=IMPORTED") | Set-Content -LiteralPath $env:SAMPLE_RECEIPT -Encoding UTF8; Write-Output "Stage2 confirmed batch=$env:SAMPLE_BATCH note=$env:SAMPLE_NOTE"; Write-Output "Receipt: $env:SAMPLE_RECEIPT"']`
    : `['-c', 'mkdir -p "$SAMPLE_OUT_DIR"; printf "report_date=%s\\nbatch_id=%s\\noperator_note=%s\\nstatus=IMPORTED\\n" "$SAMPLE_DATE" "$SAMPLE_BATCH" "$SAMPLE_NOTE" > "$SAMPLE_RECEIPT"; echo "Stage2 confirmed batch=$SAMPLE_BATCH note=$SAMPLE_NOTE"; echo "Receipt: $SAMPLE_RECEIPT"']`

  return `# 100% 脱敏两阶段示例任务配方（仅写入外部配置目录，不包含任何真实业务信息）
id: sample-monthly-report
name: 示例 · 两阶段月度报表
description: 演示动态日期不覆写、同文件叠加 Dry Run、$1 捕获组、读取临时改写后的 XML 生成真实导出文件、confirm 中场补参、分阶段执行与原始字节自动还原。
group: 示例分组
tags: [示例, 两阶段, 演示]
workdir: '${esc(sampleWorkspaceDir)}'
output_dir: '${esc(exportsDir)}'
outputs:
  - label: 导出报表 (CSV)
    path: '${esc(csvTemplate)}'
    kind: file
    stage: stage-prepare
  - label: 阶段 2 入库回执
    path: '${esc(receiptTemplate)}'
    kind: file
    stage: stage-verify

stages:
  - id: stage-prepare
    name: 阶段 1 · 准备与导出
    description: 临时注入报表日期到 XML，读取改写后的 XML 生成导出 CSV 并捕获批次号。
  - id: stage-verify
    name: 阶段 2 · 复核与确认入库
    description: 使用中场确认后的批次号写入入库回执并校验产出文件。

inputs:
  - key: target_date
    label: 目标日期
    type: date
    stage: stage-prepare
    default: last_month_end
    required: true
    description: 动态默认值每次重新计算（不被上月旧值覆盖），下方可一键填入上次运行值。
  - key: env
    label: 运行环境
    type: select
    stage: stage-prepare
    default: staging
    options:
      - label: 预演环境 (staging)
        value: staging
      - label: 生产只读 (readonly)
        value: readonly
  - key: demo_token
    label: 示例密钥 (仅演示脱敏)
    type: secret
    stage: stage-prepare
    secret: true
    placeholder: 不会保存到 state.json / history，日志自动替换为 ***

steps:
  - id: patch-date
    name: 临时注入报表日期到 XML
    type: patch_file
    stage: stage-prepare
    file: '${esc(xmlPath)}'
    pattern: '(<reportDate>)[^<]+(</reportDate>)'
    replace: '$1{{target_date:YYYY-MM-DD}}$2'
    encoding: utf-8
    expected_matches: 1
    restore_after: true

  - id: patch-compact
    name: 同文件叠加注入紧凑日期
    type: patch_file
    stage: stage-prepare
    file: '${esc(xmlPath)}'
    pattern: '(<compactTag>)[^<]+(</compactTag>)'
    replace: '$1{{target_date:YYYYMMDD}}$2'
    encoding: utf-8
    expected_matches: 1
    restore_after: true

  - id: run-echo
    name: 读取改写后的 XML 并导出 CSV
    type: exec
    stage: stage-prepare
    command: '${cmd}'
    args: ${stage1Args}
    cwd: '${esc(sampleWorkspaceDir)}'
    env:
      SAMPLE_XML: '${esc(xmlPath)}'
      SAMPLE_OUT_DIR: '${esc(exportsDir)}'
      SAMPLE_CSV: '${esc(csvTemplate)}'
      SAMPLE_ENV: '{{env}}'
    timeout: 30
    capture:
      batch_id: 'BATCH=([A-Za-z0-9_-]+)'

  - id: manual-check
    name: 人工检查与阶段 2 补参
    type: confirm
    stage: stage-verify
    message: '阶段 1 已根据临时修改后的 sample-config.xml 导出 report-{{target_date:YYYYMMDD}}.csv（任务全部结束后 sample-config.xml 会自动按原始字节还原）。下方已预填捕获的批次号，确认后点击「继续执行」。'
    open_path: '${esc(exportsDir)}'
    inputs:
      - key: batch_id
        label: 批次号 (来自阶段 1 捕获)
        type: text
        default: '{{steps.run-echo.batch_id}}'
        required: true
        placeholder: 例如 B-20261231
      - key: operator_note
        label: 复核备注
        type: text
        default: ok
        placeholder: 可选备注

  - id: run-stage2
    name: 执行阶段 2 写入入库回执
    type: exec
    stage: stage-verify
    command: '${cmd}'
    args: ${stage2Args}
    cwd: '${esc(sampleWorkspaceDir)}'
    env:
      SAMPLE_OUT_DIR: '${esc(exportsDir)}'
      SAMPLE_RECEIPT: '${esc(receiptTemplate)}'
      SAMPLE_DATE: '{{target_date:YYYY-MM-DD}}'
      SAMPLE_BATCH: '{{batch_id}}'
      SAMPLE_NOTE: '{{operator_note}}'
    timeout: 30

  - id: verify-output
    name: 校验入库回执已生成
    type: file_op
    stage: stage-verify
    op: check_exists
    src: '${esc(receiptTemplate)}'
`
}
