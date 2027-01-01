# dsh-taskkit · 本地工作流

面向 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH `^0.4.0-rc.2`）的**开源、轻量、低内存、本地确定性流水线工作台**。  
中文名：**本地工作流**；英文名：**Local workflows**。

> 将散落在电脑各处、按月或按需手动运行的本地脚本链（如：改 XML 日期 → 跑 EXE → 解压 ZIP → 人工检查 CSV → 改 PHP 日期 → 跑 PHP 入库）统一收敛到一个干净、主题原生、可安全回滚的工作台中。

## 核心特性

- **执行期 100% 本地确定性运行**：平时点击运行不调用大模型、不耗 Token，快速稳定。
- **配置与源码彻底物理隔离**：所有任务配方、参数记忆、历史记录与原始备份均保存在外部独立目录（默认 `~/.dsh-taskkit/`，Windows 为 `%USERPROFILE%\.dsh-taskkit\`），系统硬校验阻止设为插件源码目录或任何 `.git` 仓库内。
- **文件修改安全与崩溃自愈**：`patch_file` 默认 `restore_after: true`，通过 `ctx.fs` 二进制读写按原始字节备份（严格保留编码、BOM 和 `CRLF`/`LF` 换行符），支持 `expected_matches` 严格校验与 `try/finally` 自动还原；若上次异常退出留下残留备份，顶部自动弹出警告横幅并提供一键还原。
- **五种原子步骤**：
  - `patch_file`：正则替换（安全支持 `$1`–`$99` / `$<name>` / `$&` / `$$` 捕获组并保护 PHP `$var`）或起止标记块替换，支持 `utf-8`、`utf-8-bom`、`gbk`、`gb18030`、`utf-16le`、`latin1`、`auto`。
  - `exec`：基于 `ctx.subprocess` 流式执行、GBK/UTF-8 换行安全解码、`capture` 正则提取输出变量、单步 2000 行内存截断、中止时清理整个子进程树。
  - `unzip`：通配符自动选最新 ZIP、UTF-8/GBK 文件名兼容、`verify_exists` 校验，内置 **Zip Slip 防护**与符号链接/炸弹拦截。
  - `confirm`：人工检查卡点，支持「打开目录」、`confirm.inputs` 中场补参/改参、「继续执行」与「终止并还原」。
  - `file_op`：轻量 `copy`、`move`、`check_exists`。
- **分阶段工作流与交互打磨**：支持顶层 `stages` + 步骤/参数 `stage` 归属、「仅跑本阶段 / 预览本阶段 / 从此阶段起」、`{{steps.<id>.*}}` 跨步传递变量、可选 `output_dir` / `outputs` 产出物一键打开/定位/复制路径（支持变量与通配符选最新文件）、动态日期默认不覆写（附「上次运行」芯片）、同文件多步 Dry Run 叠加预览、日志自动跟滚、步骤详情展开、抽屉内快捷修改分组、`path` 参数原生选目录、以及持续内联表单校验错误。
- **运行控制与预览**：Dry Run 行级 Inline Diff 预览、单步复选框临时跳过、悬停「从此步预览 / 从此步重跑」、敏感参数（`secret: true`）遮蔽脱敏与不落盘保护。
- **与 dsh AI 原生联动**：顶部「AI 录单」和失败时「发给 dsh 排查」直接调用 `ctx.uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'append' })`（不可用时自动降级为一键复制）。
- **零运行时依赖、主题原生、双语支持**：无第三方 npm 依赖，纯 JS 手写模块；严格复用 `--dsw-*` / `--dsh-*` 主题变量与原生图标精灵，完整支持浅色/深色/第三方主题及中英双语（`zh` / `en`）。

## 数据目录结构（外部隔离）

```text
~/.dsh-taskkit/          # Windows: %USERPROFILE%\.dsh-taskkit\
├── settings.json        # 插件设置指针（自定义 dataDir、默认终端编码、历史保留条数）
├── recipes/             # 任务配方文件（.yaml / .yml / .json，支持热刷新）
├── state.json           # 记住的非敏感参数值与分组折叠偏好
├── history/             # 每个任务最多保留最近 N 条历史（默认 30 条，自动裁剪）
├── backups/             # patch_file 原始字节备份与崩溃恢复元数据
└── sample-workspace/    # 仅在用户主动点击「生成示例任务」时创建的脱敏演示目录
```

配方语法详见 [RECIPE_SPEC.md](RECIPE_SPEC.md)。

## 架构与宿主边界

严格遵守 DSH `0.4.0-rc.2` 的 Host / Client 分离规范（见 [DSH_HOST_NOTES.md](DSH_HOST_NOTES.md)）：

- **Host 端（`index.js` + `src/core/*` + `src/host/*`）**：注入 `connection`、`fs`、`subprocess`（可选 `desktopFiles`），负责全部本地引擎逻辑、外部目录隔离校验、`ctx.fs.watch` 热监听与生命周期清理。通过 `ctx.connection.fetch.register` 注册两个 owner-authenticated 路由：
  - `POST /api/dsh-taskkit/rpc`：JSON 一元 RPC 调用。
  - `GET /api/dsh-taskkit/events`：NDJSON 实时日志与状态推送流。
- **Client 端（`client.js`）**：静态浏览器模块，仅 `require('react')`，保留 `main` + `sidebar.panellist` 注册、Portal 模态抽屉、`inert` 背景锁定与完整键盘焦点陷阱（`Tab` / `Shift+Tab` / `Esc` / 焦点返回）。

## 项目结构

| 路径 | 作用 |
| --- | --- |
| [package.json](package.json) | npm 包清单、DSH bundle/Client 声明（零运行时依赖） |
| [cordis.patch.yml](cordis.patch.yml) | 向 profile 插入 `dsh-taskkit` |
| [index.js](index.js) | Host 入口 |
| [client.js](client.js) | 静态 Client UI（中英双语、原生主题变量与图标精灵） |
| `src/core/` | 零依赖核心引擎：YAML 解析、GBK/UTF-8/BOM 编解码、变量与日期格式化、Inline Diff、配方校验、Zip Slip 安全解压、外部路径隔离、脱敏示例生成 |
| `src/host/` | Host 服务：外部存储、二进制补丁与崩溃自愈、流水线执行器与 Dry Run、RPC/NDJSON 路由与文件监听 |
| `test/` | 基于 `node:test` 的单元测试套件 |
| [RECIPE_SPEC.md](RECIPE_SPEC.md) | 配方编写规范与 5 种步骤示例 |
| [DSH_HOST_NOTES.md](DSH_HOST_NOTES.md) | DSH `0.4.0-rc.2` 宿主 API、主题与图标参考 |
| [scripts/check.mjs](scripts/check.mjs) | 零依赖静态包完整性校验（保留全部 71 项检查） |
| [scripts/build.mjs](scripts/build.mjs) | 校验并打包 tarball 到 `dist/` |

## 安装到 DSH

### 应用内安装（推荐 Desktop 用户）

1. 打开 DSH 的 **插件 / Plugins** 页面。
2. 选择 **添加插件 / Add plugin**，选择本地目录 `<path-to-dsh-taskkit>`（或 `npm run build` 生成的 `dist\dsh-taskkit-0.1.0.tgz`），或从 npm 安装 `dsh-taskkit`。
3. 启用 **本地工作流 / Local workflows**，点击左侧导航栏同名入口即可使用。

### CLI 安装

```powershell
dsh plugin --profile <profile> add <path-to-dsh-taskkit>
dsh --profile <profile> --dump-config
```

## 开发、测试与打包

要求 Node `^24.22.3 || >=26.13.1`（无需 `npm install`，零运行时依赖）：

```powershell
Set-Location <path-to-dsh-taskkit>

npm test            # 运行全部单元测试（变量/日期、YAML/配方、补丁备份与GBK、Zip Slip、隔离防泄露、执行器/RPC）
npm run check       # 运行 71 项静态完整性与主题/无障碍规范检查
npm run build       # 先执行 check，再打包 dist\dsh-taskkit-0.1.0.tgz
npm pack --dry-run  # 预览发布清单，确认无用户数据或临时文件泄露
```

## 实机验收清单

- [ ] 左侧栏出现「本地工作流 / Local workflows」入口与原生图标，打开页面不创建新会话。
- [ ] 浅色、深色及第三方主题下所有背景、文字、边框、Diff 高亮与状态标签清晰可读。
- [ ] 空状态下点击「生成示例任务」，确认文件写入 `%USERPROFILE%\.dsh-taskkit\recipes\` 而非插件目录。
- [ ] 打开示例任务抽屉，验证 `Tab` / `Shift+Tab` / `Esc` / 焦点返回触发按钮、`inert` 背景锁定。
- [ ] 运行 Dry Run 预览，核对 Inline Diff、动态日期展开与脱敏字段显示。
- [ ] 正式运行示例任务，在 `confirm` 卡点打开目录验证 XML 已被修改，继续后验证已按原始字节（含 CRLF）还原。
- [ ] 模拟失败步骤，点击「发给 dsh 排查」，验证草稿预填（或剪贴板降级）且敏感值已脱敏为 `***`。
- [ ] 在设置中尝试将配置目录改为插件目录或任意 Git 仓库目录，确认被安全拦截并提示原因。

## 许可证

[MIT](LICENSE)
