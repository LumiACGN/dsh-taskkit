# dsh-taskkit · 本地工作流

> Local deterministic workflow workbench plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`^0.4.0-rc.2`) — **zero runtime AI tokens, zero npm dependencies, external data isolation**.

[![CI](https://github.com/LumiACGN/dsh-taskkit/actions/workflows/ci.yml/badge.svg)](https://github.com/LumiACGN/dsh-taskkit/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/dsh-taskkit.svg)](https://www.npmjs.com/package/dsh-taskkit)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-%5E0.4.0--rc.2-informational.svg)](https://github.com/deepseek-ai/deepseek-harness)
[![Node](https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-brightgreen.svg)](https://nodejs.org/)
[![dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](package.json)

---

## 项目简介与适用场景

`dsh-taskkit`（中文名：**本地工作流** / 英文名：**Local workflows**）将散落在本地电脑各处、按月或按需手动执行的脚本链统一收敛到一个轻量的声明式工作台中。

典型场景：
- **月度/周期性批处理**：改 XML 日期 → 运行本地 `.exe` → 解压最新 ZIP → 人工核对 CSV → 改 PHP 日期 → 运行脚本入库
- **多阶段参数注入**：阶段 1 导出并自动捕获批次号 → 人工确认卡点中场补参 → 阶段 2 使用确认后的参数继续执行
- **安全可回滚执行**：临时改写旧系统配置文件（含 `GBK` / `UTF-8 BOM` / `CRLF`），无论成功、失败还是中止都按原始字节自动还原

---

## 核心特性

- **执行期 100% 本地确定性运行**：日常执行不调用大模型、不消耗 Token，稳定快速。
- **配置与源码彻底物理隔离**：配方、参数记忆、历史记录与备份全部存储在外部独立目录（默认 `~/.dsh-taskkit/`），硬校验禁止设为插件源码目录或任何 `.git` 仓库内。
- **五种原子步骤**：
  - `patch_file`：正则替换（支持 `$1`–`$99` / `$<name>` / `$&` / `$$` 捕获组并保护 PHP `$var`）或起止标记块替换；支持 `utf-8`、`utf-8-bom`、`gbk`、`gb18030`、`utf-16le`、`latin1`、`auto`；严格校验 `expected_matches` 并通过 `try/finally` 按原始字节自动还原（含异常崩溃残留备份自愈）。
  - `exec`：基于 `ctx.subprocess` 流式执行、GBK/UTF-8 换行安全解码、`capture` 正则提取输出变量、单步 2000 行内存截断、中止时清理整个子进程树。
  - `unzip`：通配符自动选最新 ZIP、UTF-8/GBK 文件名兼容、`verify_exists` 产出校验，内置 **Zip Slip / 符号链接 / 解压炸弹防护**。
  - `confirm`：人工检查卡点，提供「打开目录」、`confirm.inputs` 中场补参、「继续执行」与「终止并还原」；勾选跳过时自动应用 `confirm.inputs` 默认值。
  - `file_op`：轻量 `copy`、`move`、`check_exists`。
- **分阶段控制与 Dry Run 预览**：支持顶层 `stages` 编排、「仅跑本阶段 / 预览本阶段 / 从此阶段起」、同文件多步 Dry Run 叠加行级 Inline Diff、单步跳过即时反馈、可选 `output_dir` / `outputs` 置顶一键打开/定位/复制路径。
- **原生 dsh AI 联动**：仅在需要时通过「AI 录单」和失败后的「发给 dsh 排查」联动对话区（自动脱敏敏感参数与日志），不可用时自动降级为一键复制。
- **零依赖、主题原生、中英双语**：纯手写 ESM / 静态浏览器模块，严格复用 `--dsw-*` / `--dsh-*` 主题变量与原生图标精灵，完整适配浅色、深色及第三方自定义主题，支持 `zh` / `en` 双语。

---

## 安装指南

### 方式一：DSH 插件管理器 / npm（推荐）

在 DSH 的 **插件 / Plugins** 页面搜索或通过 npm 包名安装 `dsh-taskkit`，启用后点击左侧导航栏的 **本地工作流 / Local workflows** 即可使用。

### 方式二：DSH CLI

```powershell
dsh plugin --profile <profile> add dsh-taskkit
dsh --profile <profile> --dump-config
```

### 方式三：从源码安装（开发/预览）

```powershell
git clone https://github.com/LumiACGN/dsh-taskkit.git
cd dsh-taskkit
npm test
npm run check
```

然后在 DSH 插件管理器中选择 **添加插件 / Add plugin** 并选中克隆目录，或执行 `npm run build` 生成 `dist/dsh-taskkit-<version>.tgz` 后安装。

---

## 快速上手

1. 打开左侧栏 **本地工作流 / Local workflows**。
2. 首次使用点击空状态页的 **生成示例任务**（仅写入外部 `~/.dsh-taskkit/recipes/`，不触碰仓库目录）或点击 **AI 录单** 在对话区生成自定义配方。
3. 打开任务抽屉，核对动态默认值，先点击 **预览改动 (Dry Run)** 查看行级 Diff 与展开命令。
4. 点击 **开始运行**；运行结束后可直接在顶部置顶卡片一键打开/定位产出物，或展开实时日志台排查。

### 最小配方示例

```yaml
id: monthly-export
name: 月度报表导出
group: 月度任务
inputs:
  - key: target_date
    label: 目标日期
    type: date
    default: last_month_end
    required: true
steps:
  - id: patch-xml
    name: 临时注入日期
    type: patch_file
    file: 'C:\data\config.xml'
    pattern: '(<reportDate>)[^<]+(</reportDate>)'
    replace: '$1{{target_date:YYYY-MM-DD}}$2'
    expected_matches: 1
    restore_after: true
  - id: run-export
    name: 执行导出脚本
    type: exec
    command: 'node'
    args: ['C:\data\export.js', '{{target_date:YYYYMMDD}}']
```

完整配方语法、变量格式化、5 种步骤参数与正则编写建议见 [RECIPE_SPEC.md](RECIPE_SPEC.md)。

---

## 数据隔离与安全机制

所有用户数据默认保存在外部独立目录：

```text
~/.dsh-taskkit/          # Windows: %USERPROFILE%\.dsh-taskkit\
├── settings.json        # 插件设置（自定义 dataDir、默认终端编码、历史保留条数）
├── recipes/             # 任务配方文件（.yaml / .yml / .json，支持热监听）
├── state.json           # 记住的非敏感参数值与分组折叠偏好
├── history/             # 单任务历史记录（默认最多保留最近 30 条，自动裁剪）
├── backups/             # patch_file 原始字节备份与崩溃恢复元数据
└── sample-workspace/    # 仅在用户主动点击「生成示例任务」时创建的脱敏演示目录
```

| 安全维度 | 防护措施 |
| --- | --- |
| **仓库隔离** | 硬校验拒绝将 `dataDir` 设为插件源码目录或任何 `.git` 仓库目录内（含符号链接场景） |
| **敏感参数保护** | `secret: true`（含顶层 `inputs` 与 `confirm.inputs`）密码框遮蔽、日志/Diff/AI Prompt 自动替换为 `***`，严禁写入 `state.json` 与 `history/` |
| **文件修改安全** | `patch_file` 备份成功后才写入，保留编码/BOM/`CRLF`/`LF`，`try/finally` 自动还原；异常退出残留备份在下次打开时置顶告警并支持一键还原 |
| **解压与路径安全** | `unzip` 拦截 `../`、盘符/UNC、NUL 字节、ZIP 内 symlink 条目、目标目录内预存符号链接/联接及体积/条目数上限 |
| **解析与进程安全** | YAML/JSON 拦截 `__proto__` / `constructor` / `prototype`；拦截 `NODE_OPTIONS` / `LD_PRELOAD` / `COMSPEC` 等危险环境变量；拦截超长与嵌套量词 ReDoS 正则 |

---

## 架构与项目结构

严格遵循 DSH `0.4.0-rc.2` Host / Client 分离边界：

- **Host 端**：`index.js` + `src/core/*` + `src/host/*`，注入 `connection`、`fs`、`subprocess`（可选 `desktopFiles`），通过 owner-authenticated 路由 `POST /api/dsh-taskkit/rpc` 与 `GET /api/dsh-taskkit/events` 与前端通信。
- **Client 端**：`client.js` 静态模块，仅 `require('react')`，保持 `main` + `sidebar.panellist` 注册、Portal 抽屉、`inert` 背景锁定与完整键盘焦点陷阱。

| 路径 | 说明 |
| --- | --- |
| [package.json](package.json) | npm 清单、DSH bundle/Client 声明（零运行时依赖、严格 `files` 白名单） |
| [cordis.patch.yml](cordis.patch.yml) | DSH profile 插件插入配置 |
| [index.js](index.js) | Host 入口 |
| [client.js](client.js) | 静态 Client UI（中英双语、原生主题变量与图标精灵） |
| `src/core/` | 零依赖核心引擎：YAML、编解码、模板变量、Inline Diff、配方校验、安全解压、隔离守卫、脱敏示例 |
| `src/host/` | Host 服务：外部存储、二进制补丁与崩溃自愈、执行器与 Dry Run、RPC/NDJSON 路由与文件监听 |
| `test/` | `node:test` 单元与集成测试套件（含安全回归测试） |
| [RECIPE_SPEC.md](RECIPE_SPEC.md) | 配方编写规范 |
| [scripts/check.mjs](scripts/check.mjs) | 71 项静态完整性、主题与无障碍策略校验 |
| [scripts/build.mjs](scripts/build.mjs) | 校验并打包 tarball 到 `dist/` |

---

## 开发、测试与自动发布

要求 Node `^24.22.3 || >=26.13.1`（零依赖，无需 `npm install`）：

```bash
npm test            # 运行全部单元与集成测试
npm run check       # 运行 71 项静态完整性与主题/无障碍检查
npm run build       # 校验并打包到 dist/
npm pack --dry-run  # 预览 npm 发布文件清单
```

### GitHub Actions 自动 CI 与 npm 发布

仓库已内置两条工作流：

- **CI（[.github/workflows/ci.yml](.github/workflows/ci.yml)）**：在 `push` / `PR` 到 `main` 时，在 `ubuntu-latest` 与 `windows-latest` 上自动执行 `npm test`、`npm run check` 与 `npm pack --dry-run`。
- **自动发布（[.github/workflows/publish.yml](.github/workflows/publish.yml)）**：推送形如 `v0.1.1` 的版本标签时，自动校验标签与 `package.json` 版本一致、运行测试与静态检查、带 provenance 发布到 npm，并自动创建 GitHub Release。

首次启用自动发布只需在以下两种方式中任选其一：

1. **Trusted Publishing（OIDC，推荐，无需保存长期 Token）**：在 `npmjs.com` → 包 `dsh-taskkit` → **Settings → Trusted Publisher** 中添加 GitHub 仓库 `LumiACGN/dsh-taskkit`、工作流文件名 `publish.yml`。
2. **`NPM_TOKEN` Secret（备选）**：在 npmjs.com 创建 Granular Access Token（具备发布权限），添加到 GitHub 仓库 **Settings → Secrets and variables → Actions → `NPM_TOKEN`**。

日常发版命令：

```bash
npm version patch
git push origin main --follow-tags
```

也可在 GitHub Actions 页面手动触发 `Publish to npm & GitHub Release`（支持勾选 `dry_run` 仅做演练）。

---

## 许可证

[MIT](LICENSE)
