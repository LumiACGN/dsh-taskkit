# DSH 宿主能力与插件开发备忘

> 面向 `dsh-taskkit`（中文名「本地工作流」）的后续开发。  
> 审计日期：2027-01-01。以下内容以**本机正在运行的 DSH**为准，不引用其他版本或未经核实的社区 API。

## 0. 审计基准与阅读方式

| 项目 | 本次实测值 |
| --- | --- |
| 运行中的 DSH 版本 | `0.4.0-rc.2`（`cordis_inspect` → Host `Runtime.getVersion`） |
| 运行 profile | `desktop` |
| 安装包 | `@deepseek-ai/dsh@0.4.0-rc.2`，位于 Desktop 的 `app.asar` 内 |
| 本插件声明 | `engines.dsh: "^0.4.0-rc.2"`、`engines.node: "^24.22.3 \|\| >=26.13.1"` |
| 运行时观察 | Host `Service/Event/Config/Runtime`；Client `Service/Event/Theme/Slots/Builtin` |
| 重点源码 | `dsh-fs`、`dsh-fs-local`、`dsh-subprocess-local`、`dsh-api-workspace-files`、`dsh-client-ui-layout`、`dsh-client-ui-sidebar`、`dsh-client-ui-theme`、`dsh-client-ui-primitives`、`dsh-client-ui-slots`、`dsh-cordis-*-runner` |

**“完整清单”的范围：**附录 A 列出了本次运行时可见的全部 **146 个 Host 服务**；正文对本地文件、子进程、桌面打开、对话预填、主题、主页面插槽等后续开发直接需要的接口给出完整签名、行为和示例。其余服务保留目录级说明；需要某个服务的精确方法签名时，重新调用 `cordis_inspect` 的 `Service.listService({ service: "键名" })`，不要从本文猜测。

**稳定性提醒：**这些是 `0.4.0-rc.2` 的实际接口，不是跨版本冻结的公开协议。升级 DSH 后先按第 6 节复核，再改插件；`engines.dsh` 当前只声明与这一代 0.4 兼容。

---

## 1. 当前插件装载模型

### 1.1 一个可用于持久安装的 Bundle

本插件是标准的 DSH bundle：npm 包 + `dsh.bundle.patch` + 可选的 `dsh.client` 浏览器产物。`package.json` 的关键部分：

```json
{
  "name": "dsh-taskkit",
  "version": "0.1.0",
  "type": "module",
  "engines": { "dsh": "^0.4.0-rc.2" },
  "exports": {
    ".": "./index.js",
    "./client": "./client.js",
    "./locale/*.json": "./locale/*.json",
    "./icon": "./icon.svg",
    "./package.json": "./package.json"
  },
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": {
      "platform": "web",
      "immediately": true,
      "inject": [
        "@deepseek-ai/dsh-client-locale",
        "@deepseek-ai/dsh-client-ui-layout",
        "@deepseek-ai/dsh-client-ui-sidebar"
      ]
    }
  }
}
```

`cordis.patch.yml` 只做一次插入：

```yaml
- insert:
    - id: dsh-taskkit
      name: dsh-taskkit
```

- `id` 是 Loader 行 ID，`name` 是 npm 包名；必须与已安装包一致。
- `engines.dsh` 存在时，它单独决定版本兼容；当前版本校验的就是运行时报出的精确版本。写 `^0.4.0` 不接受 `0.4.0-rc.2`，所以必须从 `^0.4.0-rc.2` 起。
- 包不声明任何运行时依赖、不运行安装脚本、不需要打包 React。Display 资源由 `exports` 中的 `./locale/*.json` 和 `./icon` 提供，`files` 必须一并发布。
- `locale/en.json`、`locale/zh.json` 的 `meta.title`/`meta.description` 是 Plugin Manager 的展示信息。当前没有 `meta.detail`，详情页按规范回退到包 `README.md`；只有要展示单张特性图时才需要 `meta.detail`。
- 图标为原创 `36×36` 自包含 SVG，字节数低于 256 KiB，不含脚本、样式表、外链或事件处理器。

### 1.2 Host 半

当前 Host 入口 `index.js` 是有意留空的函数式插件：

```js
export function apply() {}
```

后续可选择三种 Host 导出形态之一，但不能混用：

1. `export function apply(ctx, config)`，可另导出 `inject`、`Config`；
2. 默认导出 Service 类；
3. 普通对象插件（当前 skill 推荐函数式）。

资源在 `apply` 中通过 `ctx.effect()` / `ctx.on()` / 各类注册方法创建。它们属于当前插件的 Cordis fiber，卸载时自动撤销。不要在模块顶层创建定时器、监听器或子进程。

需要可选 Host 能力时，使用依赖注入或 `ctx.get()`：

```js
export const inject = ['fs']            // 硬依赖：缺失时插件等待

export function apply(ctx) {
  const subprocess = ctx.get('subprocess') // 可选：先判 undefined
  ctx.effect(() => {
    const timer = setInterval(() => { /* ... */ }, 1000)
    return () => clearInterval(timer)
  }, 'taskkit: example interval')
}
```

### 1.3 静态 Client 半（本骨架采用）

`client.js` 是浏览器模块产物，由 `window.__ModuleLoader__.load()` 注册，工厂 ID 必须等于包名：

```js
window.__ModuleLoader__.load({
  id: 'dsh-taskkit',
  factory(require) {
    const React = require('react')
    // 纯 JavaScript；需要 JSX 时自行在发布前编译成这个形态。
    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        // 在 apply 里注册 locale 字典、slots 等
      },
    }
  },
})
```

- 浏览器模块表的基线运行时是 `react`。除此之外的 Harness Client 包不应被 `require`；最新 `dsh-doc` 明确要求第三方页面不要加载 `@deepseek-ai/dsh-client-ui-primitives` 等包作为模块。当前骨架只请求 `react`。
- `dsh.client.external` 只用于确实需要共享的非基线运行时。本骨架没有使用；也不要把 Harness Client 包塞进 `external`。
- `platform: "web"`、`immediately: true` 与模板一致；`dsh.client.inject` 里的包名只用于激活顺序，并不是 npm 依赖。这里等 locale、layout、sidebar 就绪后再挂载。
- **静态 Client 半没有 `ctx.fs`、`ctx.subprocess`、`ctx.desktopFiles`。** 这些是 Host 服务。静态模块也没有动态 runner 的 `host.call()` 内置函数；两者不要混淆，见 1.5。

### 1.4 独立主页面：`main` + `sidebar.panellist`

当前版本不必退而求其次用侧边栏装饰或浮动窗。**「自动化任务」正是通过一对根作用域插槽注册成独立主页面的：**

```js
ctx.slots.inject('main', () => ctx.slots.register({
  name: 'main',
  key: 'taskkit',
  locale: 'dsh-taskkit',
}, TaskkitPage))

ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
  name: 'sidebar.panellist',
  id: 'taskkit',                         // 必须与 main 的 key 相同
  order: 30,                            // 插件 0、自动化任务 10、源码管理示例 20
  label: () => t('app.title'),          // thunk 随当前 locale 读取文案
}, TaskkitIcon))
```

实测的插槽约定：

| 插槽 | 类别 / 作用域 | 注册要求 | 运行时原意 |
| --- | --- | --- | --- |
| `main` | `keyed` / `root` | `key`；已占用时可覆盖，但生产插件应使用自己的唯一键 | “Central panel selected by sidebar entry id”；`conversation` 保留给对话 |
| `sidebar.panellist` | `list` / `root` | `id`、可选 `order`/`label` | 每个列表项就是左侧导航按钮；`id` 同时是 `main` 的键 |

- `TaskkitIcon` 的 owner props 是 `{ size, active }`。侧边栏会以 `16` 或 `18` 请求图标；图标 SVG 应是按钮的直接子元素，不要额外包 `span`/`div`，否则会改变基线对齐。
- `label` 可以是字符串或 thunk。用 `ctx.locale.bind(ns)` 得到的 thunk 可随语言切换，不需要重新注册。
- 组件本身只负责主内容；侧边栏按钮、可访问名称、固定/取消固定、折叠为 rail、移动端抽屉和选中状态都由宿主负责。
- 主页面是 root-scoped，不自动携带 Session；不需要 Session 的业务不要放到对话专属插槽。
- 编程导航：`ctx.layout.selectPanel('taskkit')`；`selectPanel(null)` 回到 Conversation；未注册的 key 会抛错且保持当前选择不变。
- 插槽缺失时 `ctx.slots.inject()` 会等待声明；声明折叠时回调效果被清理，重新声明时再执行。注册本身由当前插件 fiber 管理，所以本骨架直接调用它，无需再手动包一层。

### 1.5 Host ↔ Client 的边界（后续实现本地操作前必读）

本骨架两个半区都“可加载”，但页面目前不调用任何本地能力。后续让按钮真正执行文件/命令操作时，必须补一座**受支持的桥**：

- Host 半运行在 DSH Host 进程，才能使用 `ctx.fs`、`ctx.subprocess`、`ctx.desktopFiles`、`ctx.tools`、`ctx.commands` 等。
- Client 半运行在页面，能使用 `ctx.slots`、`ctx.locale`、`ctx.theme`、`ctx.layout`、`ctx.uiWorkspace`，以及已生成的 `ctx.remote.*` 命名空间（如 `remote:desktopFiles`）。
- 当前仓库中的 `client.js` 是**静态安装包产物**，不是运行时动态 Cordis 包。`host.call`、`harness.handle`、`styles.insert` 属于 `dsh-cordis-host-runner` / `dsh-cordis-client-runner` 的动态定义模型：定义只在进程内存在、重启消失，浏览器半运行在受限闭包里。不要把该模型的 API 当作本静态 `client.js` 可直接使用的符号。
- 后续可选的桥接方向：**(a)** 复用已经生成的 Remote namespace；**(b)** 为插件自己的 Host 服务声明 Remote 契约并走生成链路；**(c)** 注册授权明确的 Web 路由。涉及任一方向都应先重新检查当前版本的 Typert/Remote 或 Web 路由规范。不要用 `fetch` 调用一个未做认证的临时端口，也不要把 Host 对象序列化进页面。
- 目前 Client 可直接调用的通用文件 Remote 是只读的 `workspaceFiles`；没有供第三方页面直接执行任意命令的通用 Remote。因此“本地工作流”的写文件/执行命令能力应设计为 Host 服务，再由 UI 和 Agent 工具共享同一实现。

---

## 2. 重点 Host 能力

### 2.1 `ctx.fs`：本地文件与目录

**归属：**Host；抽象能力为 `@deepseek-ai/dsh-fs`，当前本地实现来自 `dsh-fs-local`（文件策略可叠加 `dsh-fs-sandbox` / observation policy）。  
**访问：**`export const inject = ['fs']` 后使用 `ctx.fs`，或 `ctx.get('fs')` 做可选调用。

它提供的是“当前执行世界的文件系统”，不保证永远是裸本机磁盘。官方后端可映射本地路径，也可做工作区边界或远端执行；因此不要绕过它去猜路径。

#### 方法清单

| 方法 | 作用 |
| --- | --- |
| `resolve(path, { cwd?, signal? })` | 把路径解析成稳定的 `FsTarget`；同一个文件的不同写法共享 `targetKey`；相对路径按 `cwd` 或 provider 默认值解析 |
| `processPath(target)` | 返回可交给同一执行世界子进程的原生绝对路径 |
| `processPathFromHostPath(hostPath)` | 把 Host 绝对路径映射到当前 provider 的执行世界；无法映射返回 `undefined` |
| `fileUrl(target)` / `contains(parent, child)` | 规范 `file:` URI / 规范包含关系 |
| `stat(target, signal?)` | 返回 `{ version, type, size? }`；不存在返回 `undefined` |
| `lstat(path, { cwd? }, signal?)` | 不跟随最后一级符号链接的路径元数据；不存在返回 `undefined` |
| `readText(target, signal?)` | 读取完整 UTF-8 文本；二进制/非文本抛出稳定错误 |
| `streamText(target, signal?)` | 返回解码后的 `AsyncIterable<string>`，适合大文件 |
| `readBytes(target, signal, maxBytes)` | 完整读取原始字节；超过上限抛 `FS_TOO_LARGE`，不会静默截断 |
| `readByteRange(target, { offset, length }, signal?)` | 读取有界字节窗口 |
| `listDir(target, signal?)` | 列出直接子项：`{ name, type, target, version?, size? }`，稳定排序，不读内容 |
| `writeText(target, content, expected?, signal?, sandboxPolicy?)` | 原子写入或替换 UTF-8 文本；可带版本/创建守卫 |
| `writeBytes(target, data, expected?, signal?, sandboxPolicy?)` | 原子写入精确字节，不做换行转换 |
| `editText(target, { oldString, newString, replaceAll }, expected?, signal?, sandboxPolicy?)` | 原子字面量替换 |
| `patchText(target, hunks, expected?, signal?, sandboxPolicy?)` | 原子应用解析过的补丁 hunk |
| `deleteFile(target, expected?, signal?, sandboxPolicy?)` | 删除普通文件；目录不由此方法删除 |
| `moveFile(source, destination, options?, signal?, sandboxPolicy?)` | 发布到目标后删除源；结果明确报告 `sourceDeleted`，不是事务 |
| `watch(target, changed, signal)` | 监听单文件或目录直接子项失效；Promise 就绪后返回异步 `close()` |

`FsWriteIntent` 为 `{ kind: 'createIfAbsent' }` 或 `{ kind: 'replaceIfVersion', version }`；`FsEditOutcome` 含 `version/before/after`；`FsMoveOutcome` 可能发布成功但 `sourceDeleted: false`。`version`、`targetKey` 是不透明值，不要解析。

#### 读、列目录、守卫写入

```js
async function readAndWriteNote(ctx, notePath, nextText) {
  const fs = ctx.fs
  const target = await fs.resolve(notePath)
  const previous = await fs.stat(target)

  if (previous !== undefined && previous.type !== 'file') {
    throw new Error('目标不是普通文件')
  }

  const text = previous === undefined ? '' : await fs.readText(target)
  const outcome = await fs.writeText(
    target,
    nextText,
    previous === undefined
      ? { kind: 'createIfAbsent' }        // 防止覆盖并发创建
      : { kind: 'replaceIfVersion', version: previous.version },
  )
  return { previous: text, version: outcome.version }
}

async function listFolder(ctx, folder) {
  const fs = ctx.fs
  const dir = await fs.resolve(folder)
  const info = await fs.stat(dir)
  if (info?.type !== 'directory') throw new Error('不是目录')
  return fs.listDir(dir)
}
```

- 不带 `expected` 是**无条件覆盖**，不是“默认安全”。需要并发保护时显式传版本守卫。
- 文件变更失败使用稳定 `FsError` 代码，例如 `FS_NOT_FOUND`、`FS_NOT_TEXT`、`FS_STALE_VERSION`、`FS_EDIT_NOT_FOUND`、`FS_AMBIGUOUS_EDIT`、`FS_TOO_LARGE`、`FS_PERMISSION_DENIED`、`FS_NOT_REGULAR_FILE`、`FS_SAME_TARGET`、`FS_IO_ERROR`；按 `code` 分支，不解析消息。
- `ctx.fs` **没有 mkdir、复制、递归遍历、递归删除或编辑器式保存**。创建目录、复制树、调用归档工具等，要么在 Host 内明确只针对本机使用 `node:fs/promises`（会绕过 DSH 抽象与远端执行世界），要么作为显式子进程完成。插件自有缓存目录可以使用 Node fs；用户工作区文件优先走 `ctx.fs`。
- `stat`/`writeText` 等默认没有 I/O deadline；需要超时时传入自己的 `AbortSignal`（支持的超时受底层限制）。
- `writeText` 通常保留已有文件权限；`listDir` 只列一级；`moveFile` 的目标发布与源删除是两个已报告的效果。

#### 二进制读取与写回

```js
async function copyBytes(ctx, fromPath, toPath) {
  const fs = ctx.fs
  const source = await fs.resolve(fromPath)
  const destination = await fs.resolve(toPath)
  const bytes = await fs.readBytes(source, undefined, 4 * 1024 * 1024)
  return fs.writeBytes(destination, bytes)
}
```

目标父目录必须存在；`readBytes` 的第三个参数是硬上限，不能靠它做无界内存文件拷贝。

#### 监听文件

```js
async function watchNote(ctx, notePath, onChange) {
  const fs = ctx.fs
  const target = await fs.resolve(notePath)
  const controller = new AbortController()
  const close = await fs.watch(target, (error) => {
    if (error) ctx.logger.warn(error) // ctx.logger 在真实 Host Context 上可用
    else onChange()
  }, controller.signal)

  ctx.effect(() => () => {
    controller.abort() // 初始化阶段取消
    void close()       // 已就绪：返回关闭 Promise；宿主卸载不等待它时自行跟踪完成
  }, 'taskkit: note watcher')
}
```

`watch` 的回调只报告失效，不携带差异内容；收到通知后重新 `stat`/`readText`。当前本地 provider 只监听目标或目录的直接子项，不递归，也不轮询。

#### 与 Session 绑定的读取

Host 的 `ctx.workspaceFiles` 提供面向 Client 的只读文件视图：`scopeOf(sessionId, signal)`、`read`、`readBytes`、`stat`、`list`、`search`、`changes`。它按 Session 的授权根做目录限制，写入不在此服务中。Host 侧若要读取当前会话目录，可使用 `ctx.workingDirectory.get(session)`（返回已提交目录）或 `agent.session.header.cwd` 一类 Session 状态；本次未展开其调用示例。

### 2.2 `ctx.subprocess`：外部命令、流式输出与终止

**归属：**Host；抽象能力 `@deepseek-ai/dsh-subprocess`，本地实现 `dsh-subprocess-local`。  
**访问：**`export const inject = ['subprocess']` 或 `ctx.get('subprocess')`。

它管理真实子进程，包含取消、进程树清理、stdout/stderr 读取与可选的真实 PTY。不要改用裸 `node:child_process`：那不受此 provider 的生命周期管理，插件卸载/DSH 退出时可能遗留进程。普通调用不会隐式经过 shell；直接传 argv 数组。

#### 方法

| 方法 | 说明 |
| --- | --- |
| `resolveExecutable(command, env?, signal?)` | 校验绝对路径，或在剥离凭据后的 PATH/PATHEXT 中解析裸命令名；含路径分隔符的相对路径被拒绝 |
| `terminalEnvironment(signal?)` | 返回 `{ platform: 'posix' \| 'windows', defaultShell? }` |
| `spawn(spec)` | 同步启动并返回普通进程句柄；参数、cwd、环境或 grace 在启动前校验 |
| `spawnTerminal(spec)` | 异步分配真实 PTY 并启动一个受管进程会话；用于交互式 shell/全屏 TUI |

**`SubprocessSpawnSpec` 是完整显式参数，没有默认值：**

```ts
interface SubprocessSpawnSpec {
  argv: readonly string[]
  cwd: string
  stdio: {
    stdin: 'ignore' | 'pipe' | { readonly data: string }
    stdout: 'pipe' | 'inherit' | { maxBytes: number; spill?: { maxBytes: number } }
    stderr: 'pipe' | 'inherit' | { maxBytes: number; spill?: { maxBytes: number } }
    control?: 'pipe'
  }
  graceMs: number
  signal?: AbortSignal
  env?: NodeJS.ProcessEnv
}
```

- 普通进程输出两种模式：**`pipe`** 返回原生 Node `Readable`，适合实时消费；**collect** `{ maxBytes, spill? }` 在 `handle.collected.stdout/stderr` 暴露按字节偏移、不消费的读取器，适合轮询/有界保留。
- 子进程环境默认来自**剥离凭据**的父环境（名称命中 `*KEY*`、`*PASSWORD*`、`*SECRET*`、`*TOKEN*` 的变量会被清除）；`env` 显式值覆盖基础环境，`undefined` 可删除继承项。不要为了省事把完整 `process.env` 又显式传回去。
- `cwd` 应是绝对路径；若文件与子进程属于同一抽象 provider，用 `fs.processPath(await fs.resolve(dir))` 转换。当前本地实现可直接接受本机绝对路径。
- `graceMs` 必须是正的有限毫秒数。本地 provider 在 Windows 对普通进程使用隐藏窗口的 Job 管理者；Linux 支持时使用 user-systemd scope；其他环境退化为进程组/`taskkill`，并记录可见的较弱保证警告。

**普通句柄：**

```ts
interface SubprocessHandle {
  stdin: Writable | undefined
  stdout: Readable | undefined
  stderr: Readable | undefined
  control: Duplex | undefined
  collected: {
    stdout?: { readFrom(fromByte: number): SubprocessOutputRead }
    stderr?: { readFrom(fromByte: number): SubprocessOutputRead }
  }
  done: Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>
  terminate(): void
  waitForExit(signal?: AbortSignal): Promise<boolean>
}
// SubprocessOutputRead = { text, nextOffset, lossy, spillPath? }
```

#### 示例：实时流式输出（stdout + stderr 同时读）

```js
async function runStreaming(ctx, emit) {
  const subprocess = ctx.get('subprocess')
  const files = ctx.get('fs')
  if (!subprocess || !files) throw new Error('subprocess / fs 服务不可用')

  const cwd = files.processPath(await files.resolve('<path-to-dsh-taskkit>'))
  const program = process.platform === 'win32' ? 'powershell.exe' : 'sh'
  const executable = await subprocess.resolveExecutable(program)

  const argv = process.platform === 'win32'
    ? [executable, '-NoLogo', '-NoProfile', '-Command',
        '1..3 | ForEach-Object { "tick $_"; Start-Sleep -Seconds 1 }']
    : [executable, '-c', 'for i in 1 2 3; do echo "tick $i"; sleep 1; done']

  const controller = new AbortController()
  const handle = subprocess.spawn({
    argv,
    cwd,
    stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
    graceMs: 3000,
    signal: controller.signal, // abort 会启动同一个受管终止流程
  })

  const pump = async (stream, channel) => {
    if (!stream) return
    stream.setEncoding('utf8')
    try {
      for await (const chunk of stream) emit(channel, chunk) // 每个 chunk 立刻交付 UI
    } catch (error) {
      if (!controller.signal.aborted) throw error
    }
  }

  const reading = Promise.allSettled([
    pump(handle.stdout, 'stdout'),
    pump(handle.stderr, 'stderr'),
  ])

  try {
    const outcome = await handle.done          // 直接命令的结果
    const results = await reading              // 两路管道都读尽
    for (const result of results) {
      if (result.status === 'rejected' && !controller.signal.aborted) throw result.reason
    }
    await handle.waitForExit()                 // 受管进程范围真正清空
    return outcome
  } catch (error) {
    controller.abort(error)
    await handle.waitForExit().catch(() => {})
    await reading
    throw error
  }
}
```

要点：

- `stdout` 与 `stderr` 都为 `pipe` 时**必须同时持续消费**，否则子进程可能因管道背压阻塞。
- `done` 只证明直接命令及其 stdio 屏障的结果；要确认整个受管进程树/范围已退出，须再等 `waitForExit()`。`done` 在启动或 provider 故障时可能 reject。
- `waitForExit()` 也可能因无法证明范围为空而 reject；清理流程仍会尝试终止。

#### 终止

```js
// 方式一：通过创建时的 controller，把取消传给 provider
controller.abort(new Error('用户取消了工作流'))

// 方式二：直接请求受管终止
handle.terminate()

// terminate() 是同步请求，不是等待完成；
await handle.waitForExit() // 需要确认清理时 await；无法证明清空时会 reject
```

不要在卸载清理器里只调用 `terminate()` 就认为完成；若清理器可异步，等待 `waitForExit()`。provider 本身被卸载时也会终止并等待所有仍存活的受管普通进程和终端。`signal` 已中止时 `spawn` 会同步抛 `AbortError`。`terminate()` 与 `done` 竞争时记得处理 `done` 的 rejection，避免未处理 Promise。

#### collect 模式（有界保留）

```js
const handle = subprocess.spawn({
  argv: [executable, '--version'],
  cwd,
  stdio: {
    stdin: 'ignore',
    stdout: { maxBytes: 64 * 1024, spill: { maxBytes: 16 * 1024 * 1024 } },
    stderr: { maxBytes: 16 * 1024 },
  },
  graceMs: 3000,
})

const outcome = await handle.done
let offset = 0
const reader = handle.collected.stdout
if (reader) {
  const read = reader.readFrom(offset)
  offset = read.nextOffset
  // read.text 是本次新增窗口；read.lossy 表示请求起点已被有界内存淘汰；
  // 若有 spillPath，完整输出可从该受限权限文件恢复（文件不会自动删除）。
  console.log(read.text, read.lossy, read.spillPath)
}
```

collect 内存只保留最后 `maxBytes`，不是“前 N 字节”；它面向长任务末尾诊断。实时打字机效果应使用 `pipe`。

#### 真实终端 / 交互式程序

`spawnTerminal(spec)` 接收 `argv`、`cwd`、可选 `env`、`rows`、`cols`、`terminalType`、`shellActivity?`、`graceMs`、`signal?`，返回 `SubprocessTerminalHandle`：

```ts
interface SubprocessTerminalHandle {
  readonly pid: number
  readonly output: Readable
  readonly done: Promise<SubprocessOutcome>
  write(data: string): Promise<void>
  resize(cols: number, rows: number): Promise<void>
  inspectForeground(): Promise<{ processGroupId: number; inputWaiting: boolean } | undefined>
  inspectActivity(): Promise<{ state: 'idle' | 'busy' | 'unknown'; revision: number }>
  signalForeground(signal: 'SIGINT' | 'SIGTERM' | 'SIGKILL' | 'SIGTSTP' | 'SIGHUP'): Promise<number>
  terminate(): Promise<void>
}
```

```js
const envInfo = await subprocess.terminalEnvironment()
const shell = envInfo.defaultShell ?? (envInfo.platform === 'windows' ? 'cmd.exe' : '/bin/sh')
const term = await subprocess.spawnTerminal({
  argv: [shell], cwd, rows: 24, cols: 80,
  terminalType: 'xterm-256color', graceMs: 3000,
})
term.output.on('data', chunk => emit('terminal', chunk.toString('utf8')))
await term.write(envInfo.platform === 'windows' ? 'echo hello\r\n' : 'echo hello\r')
await term.terminate() // 真正等待终端会话清理完成
```

PTY 输出是终端字节流（含 `\r`、ANSI 序列），不是按命令分隔的字符串；不要在聊天卡片里直接当纯文本渲染。若只需要交互式 Session 终端，请使用 `ctx.terminals`（以 `Agent` 为 owner）；通用插件后台命令用 `ctx.subprocess`。

### 2.3 `ctx.desktopFiles`：在系统文件管理器中打开/定位

**归属：**Host；实现位于 `@deepseek-ai/dsh-api-workspace-files`（`src/desktop-files.ts`）。  
**访问：**`ctx.get('desktopFiles')` 或声明依赖。

| 方法 | 签名 / 返回 | 说明 |
| --- | --- | --- |
| `canOpen()` | `boolean` | 当前部署能否把 Host 路径交给原生桌面打开器 |
| `hostDesktop()` | `{ name, available, fileManager: 'finder' \| 'explorer' \| 'directory' \| null }` | 服务它的桌面信息；`available` 同时要求有文件管理器且 `canOpen()` |
| `open(request, signal)` | `Promise<{ opened: true }>` | 先通过当前 `ctx.fs` 校验路径在 Host 上的真实映射，再交给原生打开器 |
| `applications({ path }, signal)` | `Promise<NativeFileApplication[]>` | 查询该文件当前关联应用：`{ id, name, default, icon }`；不可用返回空数组 |

`DesktopFileOpenRequest`：

```ts
interface DesktopFileOpenRequest {
  readonly path: string              // Host 文件系统语法的路径；UI 入口须先用 Session 工作目录解析相对路径
  readonly action?: 'reveal'         // 省略：用默认关联应用/文件管理器打开；'reveal'：在文件管理器中定位
  readonly application?: string      // 可选：显式指定已注册应用
}
```

**打开一个目录：**

```js
async function openDirectory(ctx, directoryPath) {
  const files = ctx.get('fs')
  const desktop = ctx.get('desktopFiles')
  if (!files || !desktop) throw new Error('fs / desktopFiles 不可用')
  const host = desktop.hostDesktop()
  if (!desktop.canOpen() || !host.available) throw new Error('此部署不能打开原生桌面路径')

  const target = await files.resolve(directoryPath)
  const info = await files.stat(target)
  if (info?.type !== 'directory') throw new Error('路径不存在或不是目录')

  // 验证它属于 Host 可见的真实文件；远端/未映射路径会得到 undefined。
  const hostPath = files.processPathFromHostPath(files.processPath(target))
  if (hostPath === undefined) throw new Error('目录不在 Host 本机文件系统上')

  const signal = AbortSignal.timeout(10_000) // 超时/取消会中止原生打开命令
  return desktop.open({ path: hostPath }, signal) // 期望 { opened: true }
}
```

- **打开目录**用 `open({ path: directory })`；**定位某个文件**用 `open({ path: file, action: 'reveal' })`。当前 Windows 的 `fileManager` 报告为 `'explorer'`。
- 返回 `{ opened: true }` 只表示**原生打开器接受了请求**，不证明窗口实际出现在前台，更不代表文件已成功加载。
- 路径校验使用当前组合的 `ctx.fs.processPathFromHostPath()` 与规范化结果，远端路径、无 Host 映射或伪造路径会先被拒绝；不能拿它打开 URL。异常是 `RemoteError`（取消 `gateway/cancelled`、无效/未映射路径 `gateway/bad-request`、打开器失败 `gateway/internal`）。
- **从 Client 调用：**已有生成的 `ctx.remote.desktopFiles` namespace。它要求 Client 侧注入/等待 `remote:desktopFiles`，返回 `RemoteResult` 而不是直接值：

```js
// 在拥有 remote:desktopFiles 的 Client 插件中；path 必须是已解析的 Host 绝对路径
const result = await ctx.remote.desktopFiles.open({ path: '<workspace-dir>', action: undefined })
if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
```

当前生成客户端对省略最后一个 `signal` 的调用已由 Remote 层处理；如需协作取消，显式传 `AbortSignal`。若路径来自当前对话，先在 UI 侧按 Session 工作目录解析成绝对路径再发送；不要直接把相对路径交给 Host。

### 2.4 与主对话区交互：预填输入框 / 新会话

**归属：**Client 服务 `ctx.uiWorkspace`（`@deepseek-ai/dsh-client-ui-workspace`，以当前运行时为准）。  
**这不是 Host API。** 不要操作 `contenteditable`、合成键盘事件或强按发送按钮。内置「自动化任务」页面也使用同一条路径：

```js
// 官方 ui-schedule 的真实用法
ctx.uiWorkspace.startSession(undefined, {
  prompt: '帮我创建一个每天备份文档的本地工作流',
  whenDraftExists: 'append',
})
```

`startSession(workspaceId?, options?)` 返回 `void`。它打开该 Workspace 下可复用的空白会话（没有则创建），并把 `options.prompt` 放进**未发送的草稿**。缺省 `workspaceId` 时使用当前或最近的 Workspace。草稿不存在就新建；已存在就按选项处理：

`StartSessionOptions extends DraftInitializationOptions`：

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `prompt` | `string` | 要预填的初始文本；本插件用它把工作流意图交给主对话，**不会自动发送** |
| `clearPreviousDraft` | `boolean` | 是否清理先前的草稿（完整类型定义中的可选字段） |
| `whenDraftExists` | `'replace' \| 'append' \| 'keep'` | 草稿已存在时替换 / 在已有文本后追加 / 保留；官方日程页面采用 `append` |
| `agentPreset` | `string` | 空白会话使用的 Agent 预设 |

相关导航方法：

| 方法 | 作用 |
| --- | --- |
| `startSession(workspaceId?, options?)` | 通过 Workspace 的空白会话打开新会话；失败由 Workspace 通知显示，原选择保持不变 |
| `connectWorkspace(workspaceId, { agentPreset? }?)` | 解析或创建该 Workspace 的空白会话，返回 `SessionId`；不改变当前选择 |
| `openSession(sessionId)` | 选中已知 Session 并显示 Conversation，一次 UI 导航完成 |
| `openWorkspace(workspaceId, beforeOpen?, { agentPreset? }?)` | 连接 Workspace 并打开会话；过期导航可能只创建不打开 |
| `forkSession(sessionId, onCreated?, options?)` | 分叉会话但不改变当前选择 |
| `archiveSession` / `unarchiveSession` | 归档/恢复，归档会清除当前选择（如归档的是当前会话） |
| `pickDirectory()` / `listDirectory()` / `createDirectory()` | Host 原生目录选择、目录列表、创建子目录 |

- 当前 `startSession` 路径由用户手势触发最自然；它会打开新页并改变导航，所以不要在渲染期间或自动定时器里无条件调用。
- 如果当前用户正在编辑一个非空且不想被打扰的草稿，`whenDraftExists: 'append'` 仍会修改它；产品或交互层应根据场景选择 `keep`/`append`/`replace`，或仅在用户明确点击“在会话中创建”时调用。
- 需要真正发送消息时，草稿路径不负责发送；应通过会话提交 API 或正常的用户操作，并把运行中/排队/ steer 的状态反馈给用户。不要为了“自动化”绕过用户确认。
- 回到现有对话：`ctx.layout.selectPanel(null)`。

### 2.5 主题：读取、切换、监听

**归属：**Client 服务 `ctx.theme`（`@deepseek-ai/dsh-client-ui-theme`），不是 Host 服务。

#### 数据模型

```ts
interface ThemeSnapshot {
  preference: 'light' | 'dark' | 'system' // ThemePreference 类型；setTheme(已注册自定义 id) 后进程内 preference 可为该 id
  fontSizes: Record<string, number>
  fontFamilies: Record<string, string>
  active: ThemeDefinition                // 已解析：active.colorScheme 为 'light' | 'dark'
  themes: readonly ThemeDefinition[]     // 当前注册的主题
  revision: number                       // 单调递增变化计数
}

interface ThemeDefinition {
  id: string
  colorScheme: 'light' | 'dark'
  tokens: Record<string, string>         // 该主题注册的 alias-token 覆盖；不等于完整调色板
  icons?: Readonly<Record<string, string>> // 可替换的产品图标 SVG id
}
```

当前内置主题 id 至少有 `light`、`dark`，另可注册自定义主题。`preference` 可能是 `system`，此时 `active` 是 OS 配色解析后的主题。**需要明暗分支时用 `snapshot.active.colorScheme`，不要用 `preference === 'dark'` 或 `active.id === 'dark'`。** 主题页自己的 CSS 变量已由宿主 ThemePresenter 更新，普通页面无需监听就能换色。

#### 方法

| 方法 | 说明 |
| --- | --- |
| `getTheme()` | 读取当前不可变快照；未变化时返回同一引用 |
| `setTheme(id)` | 切换主题偏好：已注册主题 id 或 `'system'`；未知 id 抛错。这是**用户偏好写入口** |
| `setFontSize(role, px)` | 修改一个字体角色的整数像素字号；越界/小数抛错 |
| `register(definition)` | 注册主题；重复 id 抛错；返回清理函数。只适合主题型插件 |
| `overrideTokens(source, tokens)` | 在活动主题上方叠加一层 token 覆盖；每个 token 必须提供 `{ light, dark }`，返回该层清理函数。再次同 source 调用会整体替换该层 |

#### 读取、切换、监听

```js
function bindTaskkitTheme(ctx) {
  const theme = ctx.get('theme')
  if (!theme) return () => {}

  const current = theme.getTheme()
  console.log(current.preference, current.active.id, current.active.colorScheme)

  // 'theme/change' 是 emit 事件，收到解析后的新快照。
  // ctx.on 注册的监听器随插件卸载自动移除；返回值也可手动提前释放。
  const dispose = ctx.on('theme/change', (snapshot) => {
    console.log('theme changed:', snapshot.active.colorScheme, snapshot.revision)
  })

  // 仅在明确的用户操作中调用，不要作为加载副作用静默改用户主题：
  function chooseTheme(id) {
    const known = id === 'system' || theme.getTheme().themes.some(item => item.id === id)
    if (!known) throw new Error(`未知主题：${id}`)
    theme.setTheme(id)
  }

  return { chooseTheme, dispose }
}
```

后续 React 组件可直接读取宿主注入的标准 prop：

```js
// 组件的模块 inject 需要包含 'theme'，组件 props 中才会提供 useTheme。
function TaskkitStatus({ useTheme, t }) {
  const scheme = useTheme(snapshot => snapshot.active.colorScheme)
  return h('span', null, scheme === 'dark' ? t('theme.dark') : t('theme.light'))
}
```

本骨架只用主题 CSS 变量，没有注入 `theme`，也没有改写用户主题偏好。若只是自己页面的一处局部令牌覆盖，用 `ctx.effect(() => ctx.theme.overrideTokens('dsh-taskkit', { ... }))` 并在卸载时移除；不要硬编码颜色到普通组件样式。`overrideTokens` 的值是主题贡献，确实需要同时提供 light/dark 两种值。

### 2.6 其他与后续功能相关的 Host 入口

- **Agent 工具：**`ctx.tools.register(definition)`，`ctx.tools.guard()/restrict()`；工具调用应和页面操作共享同一个 Host 服务方法。
- **斜杠命令：**`ctx.commands.register(definition)`，`before/after` 见服务目录。
- **身份/会话：**`ctx.agents`、`ctx.sessions`、`ctx.sessionProjections`、`ctx.workingDirectory`；读当前 Agent 用 `ctx.agents.get(sessionId)` 或 `ctx.agents.currentInitiator()`（依调用上下文而定）。
- **后台任务：**`ctx.jobs` / `ctx.jobController` 管理长时间操作；普通外部命令优先用 `ctx.subprocess`，长生命周期 Session 终端用 `ctx.terminals`。
- **HTTP/页面注入：**`ctx.webServer.register(route)`、`ctx.webServer.tapIndex()`；必须遵守认证/授权和页面路由规范，不要临时起第二套应用服务器。
- **配置：**本骨架无 `Config`；将来可调参数应放到插件 `Config` / 设置作用域，不手写 profile 文件。
- **持久化：**不要往 Session 日志追加自定义事件类型；用 `ctx.storage` / 现有投影或插件自有数据目录。当前 `appendPluginRecord` 只保留给 DSH 实验包，不是第三方通用接口。

---

## 3. Client 侧可用面

本次运行时 `Client Service.listService()` 返回的核心服务：

| 服务 | 用途 / 关键方法 |
| --- | --- |
| `ctx.slots` | 插槽贡献与 Factory：`inject(key, cb)`、`register(options, component)`、`registerFactory` |
| `ctx.locale` | 多语言：`getLocale/getSnapshot/subscribe`、`register`、`bind`、`addLanguage`、`setLocale` |
| `ctx.layout` | 主面板导航：`selectPanel`、`beginNavigation`、`toggleSidebar`、`openRightbar`、`closeRightbar` |
| `ctx.theme` | 主题快照、切换、注册、令牌覆盖；见 2.5 |
| `ctx.uiWorkspace` | 新会话/草稿预填、打开会话与 Workspace、目录选择；见 2.4 |
| `ctx.sessions` | 会话列表/保留/分叉/搜索；`retain`、`using`、`fork`、`scope(id)` 等 |
| `ctx.workspaces` | Workspace CRUD：`create`、`rename`、`delete`、归档/取消归档、会话排序 |
| `std:timer` | 可释放的 `timeout`、`interval`、`throttle`、`debounce` 等 helper |

此外，宿主会按组合注入生成的 Remote 命名空间（如 `remote:desktopFiles`、`remote:workspaceFiles`、`remote:workspace`、`remote:commands` 等）。它们不是全都出现在基础目录里；用 `ctx.inject` 或插件 `inject` 等对应服务就绪。

**Client 事件（本次全量）：**

| 事件 | 模式 | 说明 |
| --- | --- | --- |
| `theme/change(snapshot)` | emit | 主题偏好、注册表、token 覆盖层或 `system` 下的 OS 配色变化 |
| `locale/change(snapshot)` | emit | 活动语言切换 |
| `connection/reset()` | emit | 新连接代建立；适合重置需要重读的 UI 状态 |
| `slots/changed(key)` | emit | 插槽声明或普通注册集合变化 |

**语言注册示例（本骨架实际采用的未类型化形式）：**

```js
ctx.effect(() => ctx.locale.register('dsh-taskkit', 'en', enDictionary), 'taskkit: en')
ctx.effect(() => ctx.locale.register('dsh-taskkit', 'zh', zhDictionary), 'taskkit: zh')
const t = ctx.locale.bind('dsh-taskkit')
```

可见文案都经 `t()`；`label`/`title`/`aria-label` 用当前语言。不要自己监听 `document.lang` 再重新注册。

**动态 Cordis Client 包（不同的扩展模型）：**`dsh-cordis-client-runner` 在页面内把一段纯 JS async 函数体作为浏览器半执行，提供的固定符号为 `React`、`console`、`styles`、`host`；Host 半用 `harness.handle(method, fn)` 注册处理器，Client 用 `host.call(method, args)` 调用。`fetch`、`setTimeout`、`require` 被故意替换为教学陷阱；定时器要声明 `std:timer`，样式用 `styles.insert(css)`。该模型由模型/审批流程在内存中定义，**刷新/重启不会恢复**，不是本开源包 `client.js` 的打包格式。本骨架遵循的是持久安装的静态模块规范。

---

## 4. 原生主题、组件与图标复用

### 4.1 推荐复用的 CSS 变量

`Theme.listTokens()` 本次列出 **205 个**主题 token（123 个 `--dsw-alias-*`、25 个 `--dsw-specific-*`、56 个 `--dsw-static-*`、1 个菜单专用）。普通插件页面只消费语义层 `--dsw-alias-*`；`--dsw-static-*` 是材质/主题定义的原始调色板，不应当作普通控件颜色；`--dsw-specific-*` 主要给宿主自己的专用表面（侧栏、气泡、文档预览）使用。

**页面与表面：**

| 变量 | 推荐场景 |
| --- | --- |
| `--dsw-alias-bg-base` | 页面底色，本骨架根容器和抽屉内事实面板使用 |
| `--dsw-alias-bg-layer-1` / `-layer-2` / `-layer-3` | 递进的抬升表面；弹层/抽屉用 `layer-2`，输入控件可用 `layer-1` |
| `--dsw-alias-bg-overlay` | 弹出层背景 |
| `--dsw-alias-card-fill` / `--dsw-alias-card-fill-hover` | 原生卡片填充与可点击悬停填充 |
| `--dsw-alias-card-tile-fill` | 卡片内的图标容器、空地装饰底 |
| `--dsw-alias-bg-skeleton` | 骨架屏占位 |

**文字：**

| 变量 | 推荐场景 |
| --- | --- |
| `--dsw-alias-label-primary` | 主文本、标题 |
| `--dsw-alias-label-secondary` | 正文辅助、次级图标 |
| `--dsw-alias-label-tertiary` | 说明、元数据、占位符 |
| `--dsw-alias-label-caption` | 注释/caption |
| `--dsw-alias-label-primary-foreground` | 主按钮上的前景色 |
| `--dsw-alias-label-on-color` | 彩色底上的文字 |
| `--dsw-alias-label-dimmed` | 弱化文字 |
| `--dsw-alias-link` | 可交互链接文本 |

**边框、焦点与交互：**

| 变量 | 推荐场景 |
| --- | --- |
| `--dsw-alias-border-l1` / `-l2` / `-l3` / `-l4` | 由弱到强的分隔线与轮廓；卡片用 `l1`，输入/按钮轮廓常用 `l3`/`l4` |
| `--dsw-alias-border-selected` | 选中态轮廓 |
| `--dsw-focus-ring-color` / `--dsw-focus-ring-width` | 键盘焦点环；回退色可使用 `--dsw-alias-state-business-primary` |
| `--dsh-hairline-width` | DPR 感知的发丝线宽度；原生 outline 按钮/输入框用其做 inset 描边 |
| `--dsw-alias-interactive-bg-hover` / `-active` | Ghost/工具栏按钮悬停与按压 |
| `--dsw-alias-interactive-bg-hover-accent` / `-hover-danger` | 强调/危险悬停 |
| `--dsw-alias-button-primary-fill` / `--hover` / `--dimmed` | 主按钮 |
| `--dsw-alias-button-tool-bar-fill` / `--hover` | 工具栏按钮 |
| `--dsw-alias-button-ghost-active-fill` / `-active-border` / `-active-hover` | Ghost 激活态 |
| `--dsw-alias-appearance-selected-fill` / `-border` | 外观/选择器选中态 |

**品牌、状态与兼容信息：**

| 变量 | 用途 |
| --- | --- |
| `--dsw-alias-brand-primary` / `--dsw-alias-brand-text` | 品牌强调/品牌色文字 |
| `--dsw-alias-state-business-primary` | 业务强调、焦点默认回退 |
| `--dsw-alias-state-success-primary` / `-secondary` / `-tertiary` | 成功/完成态 |
| `--dsw-alias-state-warn-primary` / `-label` / `-tertiary` | 警告 |
| `--dsw-alias-state-error-primary` / `-secondary` | 错误/危险 |
| `--dsw-alias-state-idle-primary` | 空闲/未激活 |
| `--dsw-alias-state-done-primary` | 完成标记 |

**遮罩、滚动条、浮层：**

| 变量 | 用途 |
| --- | --- |
| `--dsw-alias-bg-mask-1` / `-mask-2` / `-mask-3` | 不同强度的遮罩；本骨架抽屉遮罩用 `mask-1` |
| `--dsw-alias-scrollbar-bg-l1` / `-l2`、`--hover-l1` / `--hover-l2` | 滚动条槽/滑块；宿主还提供 `scrollbar.css` 的 `--dsh-scrollbar-*` 局部覆盖 |
| `--dsw-alias-tooltip-bg` / `--label` / `-key-bg` | Tooltip；需 Portal 到 body 时用 |
| `--dsw-menu-surface-fill` | 菜单表面 |
| `--dsw-alias-toast-bg` / `--label` / `-action` | Toast 通知 |
| `--dsw-elevation-prominent` | 模态/抽屉等高浮层的分层阴影（原生 `Modal` 使用）；不要手写重阴影 |

**几何、排版、动效（不来自 Theme token 目录，来自 `base.css` 等基础样式）：**

```css
--dsw-radius-xs: 4px;   --dsw-radius-sm: 8px;   --dsw-radius-md: 12px;
--dsw-radius-lg: 16px;  --dsw-radius-xl: 20px;  --dsw-radius-panel: 28px;
--dsw-font-family: ...;  --ds-font-family-code: ...;
--ds-transition-duration: .2s; --ds-transition-duration-fast: .1s;
--ds-transition-duration-slow: .3s; --ds-ease-in-out: cubic-bezier(.4,0,.2,1);
--dsw-focus-ring-width: 2px;
```

框架变量：`--dsh-frame-top-clearance`（桌面标题栏安全区；macOS/Windows 页面顶部内边距参考原生页面条件）、`--dsh-frame-overlay-top`、`--dsh-frame-chrome-top`、`--dsh-content-font-size`、`--dsh-code-font-size`、`--dsh-terminal-font-size`。只有页面确实触达窗口 chrome 时才处理这些；普通内容不要重复叠加。

**颜色规则：**普通 UI 中不使用十六进制/rgb 字面量。本骨架 `client.js` 的 CSS 字体/底色/描边/阴影全部来自 `var(--dsw-*)` 或 `var(--dsh-*)`，其 `npm run check` 会拒绝硬编码 hex/rgb；只有 `icon.svg` 的艺术图形使用自有固定颜色。不要直接读取 `snapshot.active.tokens` 当完整调色板；它只含覆盖层。

### 4.2 基础组件：可参考的导出，不是可加载的第三方模块

原生 `@deepseek-ai/dsh-client-ui-primitives` 提供以下组件，第三方静态页面**不要 `require` 该包**；请在自己的 `.dtk-*` 命名空间内复制其必要标记、变量和交互行为：

| 导出 | 设计要点 / 本骨架如何对应 |
| --- | --- |
| `Button` | `variant: primary \| ghost \| outline \| toolbar`；`md` 高 36、圆角 `--dsw-radius-md`，`sm` 高 28、圆角 `sm`；outline 用 inset 发丝线，disabled opacity .4。本骨架只用真实可点击的 outline 按钮与图标按钮，复制了 token/尺寸/悬停规律 |
| `Input` | 高 32、`border-l4`、`--dsw-radius-md`、`icon` 16；本骨架没有搜索框，避免加入无功能的输入控件 |
| `Switch` / `Checkbox` / `SegmentedControl` / `SegmentedTabs` | 原生可访问状态和选中指示；后续表单再按需复刻 |
| `Pill` / `Tag` | `Pill` 可交互胶囊；`Tag` 只读标签。本骨架的“空壳预览”是只读 badge，采用 24px 高、圆角 999px、`label-secondary` |
| `Menu` / `MenuItemButton` | 键盘遍历、Escape、焦点返回、菜单分组；不要自己用绝对定位 div 假装菜单 |
| `Modal` | fixed 全屏层、`bg-mask-1`、`layer-2`、`--dsw-radius-panel`、`--dsw-elevation-prominent`、焦点陷阱、Escape、关闭后恢复焦点；本骨架右侧抽屉复用同一原则：通过标准 prop `useDocumentPortal()` 返回的 `Portal` 挂到文档层，固定全视口遮罩、`z-index: 1000`、背景 `inert`，但不冒充居中 Modal |
| `Tooltip` | hover/focus 显示、延迟、portal 选项；侧栏标签由宿主自带，不需要重复包裹 |
| `Toast` | 应用级瞬态反馈，使用 toast token；删除/运行结果等后续操作应给反馈 |
| `DisclosureRow` / `FailureNotice` | 设置与错误态的宿主惯用模式；后续详情区可参考 |
| `StateDot` | 完成/警告/错误/空闲状态点与加载环；状态色必须语义化 |

这些组件多数内部用 CSS Modules，构建后的类名是哈希化的；因此没有可依赖的全局 `.dsh-button` 类。`data-slot-factory`、`data-slot-factory-children`、`data-dsh-icon-sprite` 等 DOM 标记用于框架/测试，并不是给你跨插件覆盖样式的接口。不要读取其他插件 DOM、样式表或内部组件来估算布局。

### 4.3 原生图标体系：稳定的是 sprite symbol id

`ui-theme` 在 `document.body` 安装隐藏的 `<svg data-dsh-icon-sprite>`，内含所有 `<symbol id="dsw-icon-<glyph>-<weight>">`。每个 `Icon*` 组件本质上只是：

```jsx
<svg width="16" height="16" data-icon="dsw-icon-clock-outline-regular" aria-hidden="true">
  <use href="#dsw-icon-clock-outline-regular" />
</svg>
```

当前图标有 `regular`（1px 笔画）和 `medium`（1.3px）两套；通过 `currentColor` 继承颜色，主题可在 `ThemeDefinition.icons` 里按 symbol id 替换 artwork。因此引用错误/拼错的 symbol 会静默什么都不显示。

**本骨架实际引用：**

- `dsw-icon-checklist-outline-regular` → 左侧主导航入口；
- `dsw-icon-layers-outline-regular` → 卡片/抽屉空态；
- `dsw-icon-inspect-outline-regular` → 打开详情抽屉；
- `dsw-icon-close-outline-regular` → 关闭抽屉；
- `dsw-icon-check-circle-outline-regular` → 空态提示。

**其他已核实的常用 symbol（省略末尾 `-regular` 即对应 medium 版本）：**

`clock-outline`、`search-outline`、`plus-outline`、`ellipsis-outline`、`chevron-left-outline`、`chevron-right-outline`、`chevron-down-outline`、`chevron-up-outline`、`settings-outline`、`info-outline`、`play-outline`、`stop-fill`、`trash-outline`、`refresh-outline`、`download-outline`、`upload-outline`、`folder-open-outline`、`panel-left-outline`、`paperclip-outline`、`warning-outline`、`user-outline`、`code-outline`、`terminal-outline`。

不要从 `@deepseek-ai/dsh-client-ui-primitives` 导入 `Icon*` 组件到第三方静态 `client.js`；直接输出上述 `<svg><use/></svg>` 即可复用同一主题 sprite，而且不会在宿主升级时因内部模块导入失败而整块空白。侧栏 `sidebar.panellist` 的图标返回一个直接的 SVG，尺寸取 owner 的 `size`。

---

## 5. 本地构建、加载与调试

### 5.1 本项目的真实命令

本插件是“源码即产物”的手写浏览器模块，没有 TypeScript/JSX 编译、没有打包器、没有运行时依赖：

```powershell
Set-Location <path-to-dsh-taskkit>

npm run check          # 71 项：manifest / patch / Host 导入 / 浏览器注册 / 字典 / 主题策略 / icon / Portal 与抽屉语义标记
npm run build          # 先校验，再生成 dist\dsh-taskkit-0.1.0.tgz
npm pack --dry-run     # 只查看将要发布的文件（会先自动执行 prepack 检查）
```

`npm run build` 的结果是 `dist/dsh-taskkit-0.1.0.tgz`；它不生成或改写 `client.js` / `index.js`。`npm pack` 会运行 `prepack` 检查，构建脚本用 `--ignore-scripts` 防止递归。没有依赖所以不要求先 `npm install`；需要 npm 本身可用。

检查的边界：它能证明语法、清单、资源、注册调用和若干静态策略正确，**不能证明浏览器已渲染**。最终必须按 5.3 在实际 DSH 中加载/检查。

### 5.2 安装到 DSH profile

**当前打包的 Desktop（本机默认方式）**：把绝对目录 `<path-to-dsh-taskkit>` 通过应用里的 **Plugins / 插件 → Add plugin / 添加插件** 选为本地目录。Desktop 安装包没有把 `dsh` CLI 放到 PATH，所以不要假设在 PowerShell 里直接敲 `dsh` 能用。

**若你有可用的 DSH CLI：**

```powershell
# 从本地目录安装为 linked package（profile 名替换成你自己的测试 profile）
dsh plugin --profile <profile> add <path-to-dsh-taskkit>

# 不启动，先检查组合结果里出现 "# == dsh-taskkit" 层
dsh --profile <profile> --dump-config

# 启动/打开该 profile
dsh --profile <profile>

# 移除插件及依赖行
dsh plugin --profile <profile> remove dsh-taskkit

# 也可以安装已打包的 tarball
dsh plugin --profile <profile> add .\dist\dsh-taskkit-0.1.0.tgz
```

从源码 checkout 开发 DSH 自身时，CLI 命令要写成 `pnpm dsh ...`；`pnpm run dev:web` 是 **DSH checkout 的 Client bundle watcher**，不是本插件仓库的脚本。只有 DSH 源码 checkout 同时运行该 watcher，客户端 HMR 才可能把变更自动推到已打开页面；这个打包版 Desktop 不保证自动热更新。修改后：

1. 在 Plugin Manager 找到 `dsh-taskkit` /「本地工作流」；本地 linked 目录被修改时，下一次 profile recomposition 会重读（通过管理工具可用 `set_plugin` 对已启用行再次 `enabled: true` 触发）。
2. 如果页面没有更新，刷新现有 DSH 页面，仍无变化再重启 Desktop。官方管理器文档提醒 packaged/已发布安装需要 rebuild/restart；不要仅凭浏览器没有变化就判断代码未加载。
3. 安装后查看 Plugin Manager 展示标题/描述/图标；中文环境应显示「本地工作流」，英文显示 “Local workflows”，两种语言都不应回退到包名或默认图标。

### 5.3 在真实运行中核对

**运行时检查工具（`cordis_inspect`，在 DSH 会话中可用）：**

```json
// 版本
{ "platform": "host", "provider": "Runtime", "method": "getVersion" }

// 当前 profile 中是否存在插件条目、Config 状态与 packageDir
{ "platform": "host", "provider": "Config", "method": "listConfigs",
  "input": { "name": "dsh-taskkit", "limit": 25 } }

// 独立主页面是否已有人占据 key=taskkit
{ "platform": "client", "provider": "Slots", "method": "listSubTree",
  "input": { "root": "main" } }

// 左侧图标列表是否有 id=taskkit 的 occupant，且 label 已本地化
{ "platform": "client", "provider": "Slots", "method": "listSubTree",
  "input": { "root": "sidebar.panellist" } }
```

安装成功不等于界面已验证：`Config` 行、`main` occupant、`sidebar.panellist` occupant 都要 active；然后实际打开侧栏「本地工作流」，在浅色与深色主题下检查工具栏、空卡片、抽屉滑入/遮罩、Escape/Tab 焦点、窄屏布局。页面崩溃常见迹象是 Console 的 `slot entry crashed in 'main'`/`'sidebar.panellist'`。

**预期状态说明：**本骨架未导出 `Config`，因此 `Config.listConfigs` 中 `dsh-taskkit` 的 projection 状态可以是 `absent`；这表示没有配置 schema，不是插件未加载。确认加载应看管理模式返回的 `application: "applied"`（或等价诊断）以及 Client 两个插槽中出现 active 的 `taskkit` occupant。插件安装到 linked 本地目录时，修改 `client.js` 可能在当前开发组合中自动重载并让主页面回到 Conversation；重新点击侧栏入口即可验收新版本，是否自动重载取决于当前 watcher/HMR 状态。

**本骨架的手工验收清单：**

- [ ] 侧栏出现「本地工作流」（English 下为 “Local workflows”），带原生 checklist 轮廓图标；
- [ ] 进入页面后没有选中或创建 Session，对话区保持不变；
- [ ] 顶部工具栏、空卡片与右侧抽屉可见且无横向溢出；
- [ ] 切换系统/应用主题，所有表面随 CSS 变量更新，不出现硬编码亮色/暗色残留；
- [ ] 点「详情」/工具按钮打开抽屉：焦点落到关闭按钮，背景可点击区域被遮罩挡住；
- [ ] 抽屉打开时 Tab/Shift+Tab 不会逃到背景；Escape、关闭按钮与遮罩都能关闭并把焦点还给打开按钮；
- [ ] `prefers-reduced-motion` 下动画关闭；窄视口下标题/按钮布局不破；
- [ ] Console 没有 slot crash；插件卸载后页面与侧栏入口一起消失，残留 style 标签被移除。

### 5.4 常见问题定位

| 现象 | 先检查 |
| --- | --- |
| 安装后提示不兼容 | `engines.dsh` 是否仍匹配运行版本；不要随便加版本豁免 |
| 侧栏没有入口 | Client 是否 `platform: "web"`、`immediately: true`；`dsh.client.inject` 包是否存在；`locale`/`slots` 是否已就绪 |
| 点入口空白/控制台 slot crash | React hooks/JSX 写错；`TaskkitPage` 是否抛异常；标签页是否仍显示默认标题 |
| 图标空白 | symbol id 是否拼对；是否直接返回了带 `data-icon` 的 `<svg><use href="#..."/></svg>`；不要把图标包在额外元素里给 `sidebar.panellist` |
| 样式亮暗不对 | 是否只用了 `--dsw-alias-*`；是否把 `preference === 'dark'` 当解析后的配色；是否硬编码 rgb/hex |
| 修改 `client.js` 后无变化 | 是否需要重新 composition/刷新页面/重启；是否安装的是旧 tarball 而不是 linked 目录；确认没有第二个同名包覆盖 |
| `host.call is not defined` | 把动态 Cordis Client 的内置函数误用于静态 bundle；静态包要显式设计 Host/Client 桥（见 1.5） |
| 本地链接包不刷新 | 重新启用/重新组合，检查 Client watcher 是否存在，再刷新或重启；在未确认前不要断言 HMR |

---

## 6. 升级时的复核顺序

1. `cordis_inspect` → Host `Runtime.getVersion`，确认新版本；更新 `engines.dsh` 前先读对应版本的 `dsh-doc` 与 installed docs 的升级指南。
2. 重新检查 `Slots.listSubTree('root')` / `main` / `sidebar.panellist`：入口键、owner props、 occupant 是否变化。
3. 重新检查 `Theme.listTokens()` 与 `ui-theme/src/styles/base.css`：变量改名只应退化外观，不应让页面崩溃；不要直接依赖内部样式类。
4. 逐项调用 `Service.listService({ service: 'fs' | 'subprocess' | 'desktopFiles' })`，对比签名、错误码、生命周期；核对自己插槽的 Client bundle 与 Host 半依赖。
5. 重新运行 `npm run check`、`npm run build` 与真实页面验收；升级前保留旧版本 tarball 以便回滚。

---

## 附录 A：当前 Host 服务全量目录（146）

以下来自本次运行时的 `Host Service.listService()`。方法数为该服务在生成目录里的条目数；“作用”保留运行时原文。`ctx.<key>` 是服务键；带冒号的键（如 `forge:actions`）按运行时目录原样列出，不代表一定可直接写成属性名。精确签名请查询对应服务。

| 服务键（`ctx.<key>`） | 方法数 | 作用 |
| --- | ---: | --- |
| `actionCards` | 5 | Kind registry, skill switch, Session projection, user actions and status notices. |
| `agentDefaultModel` | 2 | Owns the default model selection independently of any Host or transport. |
| `agentLoop` | 1 | Concrete agent driver service that registers its creation factory on `ctx.agents`. |
| `agentPresets` | 17 | Registry of YAML-declared presets and the revisions live Agents retain. |
| `agents` | 13 | Agent service (`ctx.agents`): tracks live agents and carries the initiating Agent through one process-local asynchronous driver chain. |
| `agentTeams` | 6 | Agent Teams service backed by the exact live Lead Session log. |
| `appCastOverlays` | 1 | Hosts independent overlay sources in registration order. |
| `approval` | 3 | Approval service that applies session policy before answerers and logs every ask/outcome pair to the requesting session. |
| `attachments` | 14 | Immutable binary attachment service. |
| `authorization` | 5 | `ctx.authorization`: a registry of credential-obtaining flows, one attempt at a time per key. |
| `auxiliaryModel` | 3 | Profile preferences and active declarations for auxiliary tasks. |
| `browserUse` | 1 | Owns one optional provider registration in the shared browser-use service. |
| `claudeCodeMods` | 3 | The bridge service: loaded mods, their hooks, and the harness listeners that raise their events. |
| `cliAccounts` | 1 | Holds what CLI app plugins register: for each plugin, the CLI path the model reads in runtime context, the account operations that run one at a time, and the account the Plugins page shows. |
| `clientModules` | 8 | The web plugin table service: incremental `dsh.client` scan + wire composition + bundle and package-asset route + index injection rows. |
| `commands` | 5 | Human-command registry. |
| `compaction` | 3 | Abstract compaction service. |
| `computerUse` | 1 | Owns one optional provider registration in the shared computer-use service. |
| `configEditor` | 6 | Persist complete raw configs and profile rows, and apply them through the normal Loader path. |
| `connection` | 8 | Host `ctx.connection` members consumed by transport-independent adapters. |
| `connection:authentication` | 2 | Credential verifier registry whose registrations belong to the calling plugin. |
| `connectorAccounts` | 4 | Holds the registered accounts and serves them to the Plugins page. |
| `connectors` | 6 | Streams and changes the MCP server rows of the profile's composition for the Connectors tab, imports servers from other tools' configuration files as new rows, and shows the account of each OAuth server row that is on. |
| `cotTranslation` | 2 | Optional reasoning translation delegates Session-bound storage to the translator. |
| `credentials` | 9 | Abstract credential service over two key spaces that answer two questions. |
| `credentialsController` | 3 | Host service backing the generated `ctx.remote.credentials` namespace. |
| `cuaAccess` | 15 | Browser controls for provider-owned native permission and application decisions. |
| `cuaCompanionLauncher` | 1 | Starts the bundled capture companion as a child of the application holding the Screen Recording grant. |
| `cuaPrograms` | 4 | Host control over the dedicated `cua_run_code` environments; registered as `ctx.cuaPrograms`. |
| `deepseekAccount` | 18 | Account login, credentials, and client-safe Remote operations. |
| `deepseekAuth` | 4 | `ctx.deepseekAuth`: the two DeepSeek credential kinds behind one request-authorization operation. |
| `deepseekChatImport` | 1 | Serves the owner-only upload and account import routes and the limits the browser reads first. |
| `deepseekLlmApiExtensions` | 4 | Registry of independently owned top-level fields and request headers for official DeepSeek requests. |
| `desktopFiles` | 4 | Verified open, reveal, and file-association queries on the Host desktop. |
| `deviceHub` | 20 | Registers provider-attested devices and reports the presence of their authenticated streams. |
| `directoryPicker` | 1 | Abstract directory-picking service. |
| `directoryPickerController` | 3 | Host service backing the generated `ctx.remote.directoryPicker` namespace. |
| `execHostOption` | 4 | Serves remote workspaces. |
| `execHostPolicy` | 5 | Reads and records the hosts a Session's tool calls may run on and the one they run on, and reports whether its model can reach more than one of them. |
| `execHosts` | 8 | Owner of execution host registrations and of each execution host's daemon connections: one for runs, and one for copies that need the daemon. |
| `fileReferences` | 2 | Host capability for cancellable file-reference discovery. |
| `fileUploads` | 7 | Host service owning upload storage and receipts keyed by each receiving Agent's exact Session. |
| `forge` | 13 | Registry of forge providers, with the mapping between URLs and change requests and the probes of a host. |
| `forge:actions` | 8 | Changes to a change request itself: its state, merge, automatic merge, head branch, failed checks, and requested reviewers. |
| `forge:code` | 6 | Reads of a change request's code: its diff, its commits, the changes between two commits, and the text of its files. |
| `forge:discussion` | 3 | Description, activity, and conversation comments of a change request, provided as `forge:discussion`; a plugin that lists `forge` and `forge:discussion` in `inject` reads it as `ctx.forge.discussion`. |
| `forge:review` | 5 | Review threads, submitted reviews, and viewed marks of a change request, provided as `forge:review`; a plugin that lists `forge` and `forge:review` in `inject` reads it as `ctx.forge.review`. |
| `forge:status` | 6 | Status polling of watched change requests, provided as `forge:status`; a plugin that lists `forge` and `forge:status` in `inject` reads it as `ctx.forge.status`. |
| `forge:viewer` | 3 | Lists of the signed-in user's change requests across repositories, provided as `forge:viewer`; a plugin that lists `forge` and `forge:viewer` in `inject` reads it as `ctx.forge.viewer`. |
| `forgePanel` | 60 | Serves the forge panel. |
| `forgeSession` | 6 | Session-scoped change request bindings. |
| `fs` | 19 | Abstract filesystem provider. |
| `goals` | 10 | Goal service (`ctx.goals`) backed exclusively by the owning session log. |
| `headlessStartup` | 6 | What the runner row reads from HEADLESS_STARTUP_SERVICE. |
| `hmr` | 6 | Hot reload service with Cordis-compatible module configuration and events. |
| `im` | 23 | Single-process IM host; module wiring only — behaviour lives in the per-concern modules. |
| `imConnector` | 13 | Run-time IM bots. |
| `imConnectorController` | 7 | Serves the IM bots page from `ctx.imConnector`. |
| `inspector` | 3 | Shared Host/Client service façade over the realm's source publisher. |
| `jobController` | 3 | Host service backing the generated `ctx.remote.job` namespace. |
| `jobs` | 11 | Abstract background job registry. |
| `liveshareShares` | 16 | Owner-only Remote surface over the share-management operations. |
| `llm` | 17 | The abstract `llm` service: an adapter registry plus a streaming model-call API, interceptable via the `llm/stream` waterfall. |
| `lsp` | 2 | The LSP capability seam (`ctx.lsp`). |
| `mcpAccounts` | 1 | Shows each connector's MCP server account in the connector account registry. |
| `mcpClientHost` | 4 | Validates, mounts, probes, and authorizes MCP servers for the plugin that manages them. |
| `mcpManager` | 10 | The manager service. |
| `mcpResources` | 1 | Scoped resource access plus three tools shared by configured MCP servers. |
| `messageFeedback` | 3 | Canonical message-feedback service. |
| `modelController` | 2 | Global model selection API over the LLM registry and the configured Agent default. |
| `officeKit` | 10 | A provider lifetime owns all converters, Poppler processes, queued calls, and temporary files. |
| `otel` | 4 | Shared transport provider. |
| `permissionPresets` | 7 | Owns the deployment's configured permission presets, the fixed Auto integration hook, and their write path. |
| `piAiProviders` | 1 | Service through which provider rows add their routes to the pi-ai adapter. |
| `planMode` | 2 | `ctx.planMode`: owns logged plan state, applies and narrates selected state at step start, the `plan:policy` section, the `/plan` command, and the exit tool it adds per Agent. |
| `pluginManager` | 15 | Manage profile files and apply their declared reload lifecycle. |
| `pluginMarket` | 5 | Fetches, validates, and caches configured market indexes; annotates entries with the profile's installation facts. |
| `pluginRecommendations` | 1 | Catalog lookups for card text and the enabling and connector installation behind the `enable_official_plugin` card. |
| `pluginRegistryProbe` | 1 | Compares public registry responses on the Host; the Client owns the initial selection. |
| `productAnalytics` | 3 | Authenticated event intake; disabled instances do not inspect identity or accept new events. |
| `productTelemetry` | 1 | Host analytics sender. |
| `profileContext` | 6 | Current profile facts; scheduling and mutation belong to their callers. |
| `ptcRuntime` | 6 | Registers one `ctx.ptcRuntime` implementation. |
| `readAloud` | 5 | Read-aloud calls never activate, read from, or submit to an Agent, and append no Session event. |
| `remoteAccess` | 6 | Registry of access policies, the Gateway's access decisions, list filtering, and the per-Peer access snapshot. |
| `remoteConfig` | 2 | Background retrieval backed by a versioned storage domain. |
| `remoteConnection` | 6 | Owner-authorized browser login through QR codes, private links, or pairing requests. |
| `sandbox` | 2 | Abstract process-sandbox service. |
| `sandboxPolicy` | 7 | The sandbox-policy service (`ctx.sandboxPolicy`). |
| `schedule` | 14 | Shared management service; reads and management writes never activate a Session, and only delivery creates or resumes one. |
| `sessionAutoResume` | 2 | Host service behind the `sessionAutoResume` Remote namespace. |
| `sessionController` | 22 | Host service backing the generated `ctx.remote.session` namespace. |
| `sessionData` | 8 | Service (`ctx.sessionData`) that creates and opens SessionData. |
| `sessionFeedback` | 1 | Host Remote through which a product surface records a Session-level remark. |
| `sessionLogDeepSeek` | 1 | Incremental Session-log contributor with caller-owned upload exclusions. |
| `sessionPersistence` | 10 | Durable append-only session storage addressed through per-session handles. |
| `sessionProjectionCache` | 3 | The persisted projection cache service. |
| `sessionProjections` | 7 | `ctx.sessionProjections`: the projection unit table and its drive. |
| `sessionQuery` | 16 | Unified live-preferred session query service. |
| `sessionReferenceResolver` | 3 | Exact-read consumer that prepares immutable cross-session message context. |
| `sessions` | 8 | The session store service (`ctx.sessions`): constructs Sessions from Session data, enters, announces, flushes, and looks up live sessions, and holds the registered message projections. |
| `sessionSearch` | 4 | Abstract standalone session full-text search service (`ctx.sessionSearch`). |
| `sessionSkillCatalog` | 1 | Host service backing `ctx.remote.skills` without activating a cold Agent. |
| `sessionStatus` | 2 | Shared owner reading records; no reading operation changes model history. |
| `sessionTelemetry` | 4 | Loadable form of the backend contract: one implementation per context — the cordis `Service` registration under the `telemetry` key throws on a duplicate, cordis' standard behavior. |
| `sessionTitle` | 4 | Log-backed title fold plus asynchronous fallback generation. |
| `settings` | 6 | Project Config schemas into forms and own optional instance-level UI policy. |
| `settingsController` | 5 | Host service backing the generated `ctx.remote.settings` namespace. |
| `sharedTexture` | 1 | Abstract Host shared-texture service registered as `ctx.sharedTexture`. |
| `shell` | 2 | Abstract bash execution service. |
| `shellEnv` | 3 | Registry (`ctx.shellEnv`) for trusted, per-execution `DSH_*` variables. |
| `sidechat` | 2 | Register the `sideConversations` projection and `sidechat:policy` prompt section, and record each side conversation on its source upon its first post-fork turn, user message, logged command, compaction, or admitted user prompt so unused side tabs stay out of the source's Session panel until used. |
| `skills` | 5 | Layered registry of skill providers, the host+per-scope shape the tools registry established. |
| `speechController` | 6 | Speech calls never activate or submit to an Agent. |
| `speechToText` | 9 | Registry shared by all transcription consumers in one Host composition. |
| `spillStore` | 1 | Abstract spill storage service. |
| `ssh` | 4 | One non-reconnecting SSH session; loss invalidates all active operations. |
| `std:timer` | 6 | Disposable timer helpers mixed into Cordis contexts. |
| `storage` | 3 | The storage hub service. |
| `storageDomain` | 3 | The mounted domain facility. |
| `subagentModelSelection` | 2 | Host settings owner whose current value authorizes explicit child routes and names the default child route in every Session. |
| `subagents` | 18 | Named provider registry with managed activations, durable discovery, and local child messaging. |
| `subprocess` | 4 | Abstract subprocess service. |
| `systemPrompt` | 9 | Registry service for the prompt inputs assembled before each model step. |
| `terminalController` | 13 | Typed Remote control of transient Session-owned terminal processes. |
| `terminals` | 9 | In-process registry for replaceable PTY backends and exact-Agent sessions. |
| `textToSpeech` | 6 | Registry shared by all synthesis consumers in one Host composition. |
| `tokenMeter` | 3 | Replay owner for one service-wide estimator and isolated per-session folds. |
| `toolResultPruner` | 4 | Deterministic head/middle/tail pruning for current tool-result surface nodes. |
| `tools` | 11 | `ctx.tools`: routes scoped tool contributions to the root registry each scope selects, answers lookups and dispatch from that root, and applies scoped restrictions and guards. |
| `translator` | 3 | One Host service with explicit routing, cancellation and quiescent unload. |
| `typert` | 7 | Registry of generated schemas, package reflection, invocations, and Remote dependency providers. |
| `typertGateway` | 6 | Resolve strict generated definitions or conservative SRC markers against current Cordis Services and Typert providers. |
| `upstreamSkills` | 1 | Holds what CLI app plugins register: for each plugin, the entry skill and the download of the upstream files it indexes. |
| `userQuestions` | 6 | `ctx.userQuestions`: validation plus the scoped answerer waterfall. |
| `web` | 7 | The web access service. |
| `webApp` | 1 | The Web GUI this process serves, provided by the `web-runtime` row. |
| `webhookRuntime` | 2 | Fire-and-forget rule runtime. |
| `webServer` | 9 | The browser HTTP carrier service. |
| `workingDirectory` | 6 | One owner for each Session's directory and its model-visible changes. |
| `workspaceChanges` | 2 | Serves the summaries and file comparisons the recorder keeps for live Sessions. |
| `workspaceController` | 14 | Host service backing the generated `ctx.remote.workspace` namespace. |
| `workspaceFiles` | 7 | Host Remote file reads and workspace directory observations over local or remote execution hosts. |
| `workspaceRegistry` | 16 | Durable workspace registry. |
| `worktrees` | 16 | Creates retained Git worktrees under the mounted filesystem and sandbox providers, moves Sessions into and out of them, records each creation and entry in the Session log, and reclaims a clean, unreferenced checkout when the Session that created it is archived. |
| `worktreeUi` | 10 | Serves the worktree surfaces. |

---

## 附录 B：本次读取的关键安装包 / 文档

| 包或文档 | 用到的内容 |
| --- | --- |
| `@deepseek-ai/dsh@0.4.0-rc.2/package.json` | 版本与 Node 引擎范围 |
| `dsh-fs/README.md`、`src/index.ts` | `FileSystem` 方法、`FsTarget`/版本/写入守卫/错误码 |
| `dsh-fs-local/README.md` | 本机后端原子写、路径解析、监听、权限与限制 |
| `dsh-subprocess-local/README.md`、`src/index.ts`、`src/spawn.ts` | 普通/终端句柄、pipe/collect、环境剥离、终止/静默等待、平台范围 |
| `dsh-api-workspace-files/src/desktop-files.ts`、`README.md` | `desktopFiles` 全部方法、Host 路径校验、Client Remote 调用方式 |
| `dsh-client-ui-layout/README.md`、`src/client` | `main` 全局面板与 `ctx.layout.selectPanel` |
| `dsh-client-ui-sidebar/README.md`、`src/client/SidebarRoot.tsx`、`PanelIcon.tsx` | `sidebar.panellist` / id 对应主 key / 图标 owner props / 原生图标用法 |
| `dsh-client-ui-schedule/src/client/index.ts`、`TaskManagerIcon.tsx` | 官方「自动化任务」的 `main` + `sidebar.panellist` 注册和 `startSession({prompt})` 用法 |
| `dsh-client-ui-theme/src/client/index.ts`、`icon-sprite.ts`、`src/styles/*` | Theme 服务契约、CSS 变量、图标 sprite、几何/焦点/动效基础变量 |
| `dsh-client-ui-primitives/src/client/Button.module.css`、`Input.module.css`、`Modal.module.css`、`icons/*` | 原生组件尺寸、面料、焦点/遮罩、图标 symbol 命名 |
| `dsh-client-ui-slots/README.md`、运行时 `Slots.listSubTree` | 五种插槽、注册/回收、运行时插槽说明与 owner props |
| `dsh-cordis-host-runner/README.zh.md`、`dsh-cordis-client-runner/README.zh.md`、`src/client/evaluator.ts` | 动态 Cordis 包与静态 bundle 的区别、`harness.handle`/`host.call`、动态内置符号 |
| `dsh-plugin-manager/README.md`、installed `docs/user/develop/basic/publish.zh.md` | local link 安装、组合检查、HMR/重载与安装边界 |
| `dsh-agent-preset/skills/dsh-doc/references/*` | 当前版本的插件清单、展示资源、UI 和验证规范 |
