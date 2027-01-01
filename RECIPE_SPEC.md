# dsh-taskkit 配方编写规范（RECIPE_SPEC）

每个本地工作流对应一个独立的 `.yaml` / `.yml` / `.json` 文件，必须存放在**外部独立配置目录**的 `recipes/` 子目录中：

- Windows 默认：`%USERPROFILE%\.dsh-taskkit\recipes\`
- macOS / Linux 默认：`~/.dsh-taskkit/recipes/`

> **安全红线**：严禁将真实任务配方、脚本路径、运行状态或备份放入插件源码目录或任何 `.git` 仓库内。

---

## 1. 顶层字段

| 字段 | 必填 | 类型 | 说明 |
| --- | :---: | --- | --- |
| `id` | 否 | `string` | 唯一标识；省略时取文件名去扩展名并自动规范化 |
| `name` | 是 | `string` | 卡片与抽屉展示的任务名称 |
| `description` | 否 | `string` | 简短描述 |
| `group` | 否 | `string` | 分组名（如 `月度任务`），用于顶部筛选胶囊 |
| `tags` | 否 | `string[]` | 标签数组，参与搜索匹配 |
| `workdir` | 否 | `string` | 关联目录绝对路径，供卡片右下角「打开目录」快捷按钮使用 |
| `output_dir` | 否 | `string` | 可选产出物目录（支持变量占位，无文件产出如纯入库任务可不填） |
| `outputs` | 否 | `array` | 可选产出物清单，支持字符串路径或 `{ label?, path, kind?: 'auto'\|'file'\|'dir', stage? }`（文件名段支持 `*`/`?` 通配符自动选取最新文件）；运行完成后在抽屉置顶、历史记录与卡片上提供一键「打开 / 定位 / 复制路径」 |
| `stages` | 否 | `array` | 可选阶段定义 `[{ id, name, description? }]`，用于分阶段展示参数、单阶段预览与执行 |
| `inputs` | 否 | `array` | 参数表单定义 |
| `steps` | 是 | `array` | 至少 1 个原子步骤，按顺序执行 |

---

## 2. 参数定义（`inputs`）

每个参数对象字段：

| 字段 | 说明 |
| --- | --- |
| `key` | 唯一变量名（仅限 `[A-Za-z0-9_.-]`） |
| `label` | 表单标签 |
| `type` | `date`、`month`、`text`、`select`、`boolean`、`path`（带系统目录选择按钮）、`secret` |
| `stage` | 可选，归属的阶段 `id`；只运行其他阶段时，本阶段的 `required` 校验不会阻塞 |
| `default` | 固定值或动态默认值（见下表）；在 `confirm.inputs` 中还可引用 `{{steps.<id>.<field>}}` |
| `remember` | 是否从 `state.json` 自动回填上次值；动态日期默认 `false`（防止上月旧日期误覆盖），界面下方会显示可点击的「上次运行」芯片 |
| `required` | `true` / `false`，默认 `false` |
| `secret` | `true` 时视为敏感参数（密码框遮蔽、日志自动脱敏为 `***`、绝不写入 `state.json` 和 `history/`） |
| `options` | `type: select` 时必填，支持字符串数组或 `{ label, value }` 对象数组 |
| `placeholder` / `description` | 占位提示与字段说明 |

### 动态默认值

| 关键字 | 解析结果 |
| --- | --- |
| `today` | 当天 `YYYY-MM-DD` |
| `yesterday` | 昨天 `YYYY-MM-DD` |
| `current_month` | 当月 `YYYY-MM` |
| `last_month` | 上月 `YYYY-MM` |
| `last_month_start` | 上月第一天 `YYYY-MM-01` |
| `last_month_end` | 上月最后一天 `YYYY-MM-DD`（自动处理闰年与跨年） |

---

## 3. 变量与日期格式化

在步骤的 `file`、`pattern`、`replace`、`command`、`args`、`cwd`、`env`、`src`、`dest`、`verify_exists`、`message`、`open_path` 中均可使用占位符：

- 基础替换：`{{key}}`
- 日期格式化：`{{target_date:YYYYMMDD}}`、`{{target_date:YYYY-MM-DD}}`、`{{target_date:YYYY/MM/DD}}`、`{{target_date:YYYYMM}}`（同时支持 `YY`、`M`、`D`）
- 步骤输出引用：`{{steps.<id>.<field>}}`（如 `{{steps.extract.matched_file}}`、`{{steps.run-echo.batch_id}}`，也可接 `:YYYYMMDD` 格式化）

若引用了未定义的变量或日期格式非法，引擎会立即报错中止，不会静默替换为空字符串。

---

## 4. 五种原子步骤（`steps`）

每个步骤公共字段：`id`（可选，默认 `step-N`）、`name`（可选）、`type`（必填）、`stage`（可选，归属阶段 `id`）。

### 4.1 `patch_file`（安全文本注入与自动还原）

支持两种匹配模式（二选一）：

- **正则模式**：`pattern` + `replace`（可选 `flags`，默认自动开启全局计数 `g`；支持 `$1`–`$99`、`$<name>`、`$&`、`$$` 捕获组引用，同时自动保护 PHP `$dt` 等变量名且不会解析 `{{var}}` 展开值中的 `$`；设为 `literal_replace: true` 可完全禁用捕获组替换）
- **起止标记块模式**：`start_marker` + `end_marker` + `replace`（可选 `keep_markers`，默认 `true`）

其他字段：

- `file`（必填）：目标文件绝对路径
- `encoding`（默认 `utf-8`）：支持 `utf-8`、`utf-8-bom`、`gbk`、`gb18030`、`utf-16le`、`latin1`、`auto`
- `expected_matches`（默认 `1`）：严格校验匹配次数，不符则**不改文件并立即中止**
- `restore_after`（默认 `true`）：修改前按原始字节备份至 `backups/`，并在整个流水线 `try/finally` 中自动还原（保留原编码、BOM 和 `CRLF`/`LF` 换行符）

```yaml
- id: patch-xml
  name: 注入报表日期到 XML
  type: patch_file
  file: 'D:\tools\report\config.xml'
  pattern: '(<reportDate>)[^<]+(</reportDate>)'
  replace: '$1{{target_date:YYYY-MM-DD}}$2'
  encoding: utf-8
  expected_matches: 1
  restore_after: true
```

### 4.2 `exec`（流式子进程执行）

- `command`（必填）：可执行文件路径或命令名
- `args`（可选）：参数数组（推荐直接传数组，避免 shell 转义风险）
- `shell`（可选）：`false`（默认）、`true` 或 `'powershell'`
- `cwd`（可选）：工作目录（默认取顶层 `workdir`）
- `env`（可选）：额外环境变量（宿主默认剥离含 `*KEY*`/`*SECRET*`/`*TOKEN*`/`*PASSWORD*` 的父环境；内置拦截 `NODE_OPTIONS`、`LD_PRELOAD`、`LD_LIBRARY_PATH`、`DYLD_INSERT_LIBRARIES`、`DYLD_LIBRARY_PATH`、`BASH_ENV`、`ENV`、`PROMPT_COMMAND`、`IFS`、`COMSPEC` 等可劫持进程加载的危险变量）
- `timeout`（可选）：超时时间（秒），或 `timeout_ms`（毫秒）
- `encoding`（可选）：`auto`、`utf-8`、`gbk`、`gb18030`（Windows 中文输出推荐 `auto` 或 `gbk`）
- `capture`（可选）：`{ varName: 'REGEX' }`，逐行匹配 stdout（取第 1 个捕获组或整段匹配）写入 `steps.<id>.<varName>` 供后续步骤或 `confirm.inputs` 使用

单步内存日志最多保留最近 `2000` 行，超出自动截断并提示行数。

```yaml
- id: run-import
  name: 执行入库脚本
  type: exec
  command: 'php'
  args: ['D:\tools\report\import.php', '{{target_date:YYYYMMDD}}']
  cwd: 'D:\tools\report'
  timeout: 120
  encoding: auto
  capture:
    batch_id: 'BATCH=([A-Za-z0-9_-]+)'
```

### 4.3 `unzip`（带 Zip Slip 防护的解压）

- `src`（必填）：压缩包路径，文件名段支持 `*`、`?` 通配符（**自动选取最新修改时间的文件**）
- `dest`（必填）：目标解压目录
- `verify_exists`（可选）：解压后校验必须存在的文件路径数组（相对 `dest` 或绝对路径，文件名同样支持通配符）
- `filename_encoding`（可选）：`auto`（默认）、`utf-8`、`gbk`
- `overwrite`（可选）：默认 `true`

步骤输出自动包含 `steps.<id>.matched_file`、`matched_name`、`dest`、`extracted_count`。

内置安全防护：拒绝 `../`、绝对路径、盘符、UNC 路径、NUL 字节、符号链接条目与超限炸弹；任意条目校验失败时不会写入任何文件。

```yaml
- id: extract-zip
  name: 解压最新数据包
  type: unzip
  src: 'D:\exports\report_*.zip'
  dest: 'D:\exports\extracted\{{target_date:YYYYMM}}'
  verify_exists:
    - 'summary.csv'
```

### 4.4 `confirm`（人工检查卡点与中场补参）

- `message`（必填）：暂停时展示的人工检查提示语
- `open_path`（可选）：展示「打开目录」快捷按钮的目标路径
- `inputs`（可选）：与顶层 `inputs` 同结构；暂停时直接在卡点卡片内展开参数表单（支持 `default: '{{steps.<id>.<field>}}'` 预填上一步捕获值，支持 `secret: true` 脱敏），必填校验未通过时会保持暂停并在卡点内提示错误

用户在抽屉卡片内可选择「继续执行」或「终止并还原」。

```yaml
- id: check-csv
  name: 人工核对 CSV 并填写入库参数
  type: confirm
  message: '请打开目录核对 {{target_date:YYYY-MM-DD}} 的 CSV，确认批次号后继续。'
  open_path: 'D:\exports\extracted\{{target_date:YYYYMM}}'
  inputs:
    - key: batch_id
      label: 批次号
      type: text
      default: '{{steps.run-import.batch_id}}'
      required: true
```

### 4.5 `file_op`（轻量文件操作）

- `op`（必填）：`copy`、`move`、`check_exists`
- `src`（必填，兼容别名 `path`）：源文件路径
- `dest`（`copy` / `move` 必填）：目标文件路径
- `overwrite`（可选）：默认 `true`

```yaml
- id: verify-out
  name: 校验产出文件存在
  type: file_op
  op: check_exists
  src: 'D:\exports\extracted\{{target_date:YYYYMM}}\summary.csv'
```

---

## 5. 正则与 YAML 编写建议

1. **Windows 路径与正则统一使用单引号 `'...'`**：在 YAML 单引号字符串中 `\` 不会被当作转义字符，只有单引号自身需要写成两个 `''`。
2. **优先锚定标签或变量名**：例如 `<date>\d{4}-\d{2}-\d{2}</date>` 配合 `expected_matches: 1`，避免宽松正则误改多处。
3. **运行前先点「预览改动 (Dry Run)」**：核对 Inline Diff、匹配次数、编码与 `CRLF`/`LF` 状态后再执行。
4. **旧系统 GBK 脚本/配置文件**：显式设置 `encoding: gbk`，引擎会在修改前完整备份原始字节并在结束后无损还原。
5. **安全限制说明**：`exec` 优先使用 `shell: false` + 参数数组与 `env` 传参（避免 shell 转义注入）；`patch_file` 与 `capture` 正则长度上限 `2000` 字符，且会自动拒绝含嵌套量词的 ReDoS 高风险正则（如 `(a+)+$`）。
