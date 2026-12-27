# 中软 fork 补丁台账（kimi-code）

- 基线：`5ee2c92e37516b7cb4dbc3315d1e6de9959caee2`（tag `@moonshot-ai/kimi-code@2.11.0`，2026-12-23；`kimi-code-desktop@1.8.0` 是同一提交）。升级记录见 `research/2026-12-24-V57-专项能力升级/01-KCD-2.11.0升级记录.md`。
  以前的基线：`817e5b32b`（2.10.2，2026-12-24 退役）、`472192c34`（2.2.0，2026-12-18 退役，记录见 `research/2026-12-18-V56-底座升级与产品重构/01-KCD升级与兼容性分析.md`）；旧补丁文件在 git 历史里。
- 补丁文件：`third_party/patches/kimi-code-2.11.0/NNNN-ZP-x.patch`，每条一个文件，按编号顺序 `git apply` 即可；文件第一行是标题。
- 源码目录 `third_party/kimi-code/` 不入仓（嵌套仓库）。HEAD 停在上游提交，改动只暂存不提交；`BUILD.json.patch_digest_sha256` 是这些改动的摘要
  （`scripts/upstream-sync.mjs` 的 `patchDigest`：`git diff --full-index --binary HEAD` 加未跟踪的源文件），`packages/kap-host/test/upstream-sync.test.ts` 核对制品与源码目录一致。
- 重建源码目录：
  ```
  git clone --filter=blob:none --no-checkout https://github.com/MoonshotAI/kimi-code.git third_party/kimi-code
  git -C third_party/kimi-code checkout --detach 5ee2c92e37516b7cb4dbc3315d1e6de9959caee2
  node scripts/upstream-sync.mjs apply --dir third_party/kimi-code
  (cd third_party/kimi-code && npx pnpm@10.33.0 install --frozen-lockfile)      # 只有重建制品才需要
  node scripts/build-kap-embed.mjs
  ```
- 改一条补丁：在源码目录另开的干净副本里按序把每条补丁提交成一个提交（标题用补丁文件第一行），改对应的提交，再
  `node scripts/upstream-sync.mjs export --dir <副本> --out third_party/patches/kimi-code-<版本>` 重新导出，最后按上面重建源码目录和制品。
- 门禁：`npm run test:engine`。其中 `static-surface.test.ts` 锁定进程、网络、HTTP 客户端与本机文件入口的精确清单；`embed-drift.test.ts` 锁定启动种子、事件字段、工具入参、内置工具与实验开关清单。
- 上游自带的 vitest 不作门禁：宿主策略缺省全部拒绝、默认放行移除、抓取工具不注册等有意改变了上游行为，补丁也不改上游测试。类型检查（agent-core-v2、core、kap-server 的 src）须 0 错误。

## 已应用

“到 2.11.0”一列说明这次怎么处置：沿用 = 内容没变，上游搬了文件的跟着换位置；改写 = 上游换了做法，补丁换了位置或方式，不变量没有放松；加封 = 原样保留，另封住 2.11.0 新出现的入口。
文件路径缺省在 `agent-core-v2/src/` 下，别的包写全。

| # | 级别 | 到 2.11.0 | 文件（packages/ 下） | 内容 | 原因 |
|---|------|---------|------|------|------|
| ZP-4 | P0 | 改写 | `agent-core-v2/src/agent/permissionPolicy/hostPolicy.ts`（新增）、`permissionPolicyService.ts`、`app/composition/modules/permission.ts` | 宿主策略排在策略链首位，每个 Agent 作用域都有（含子 Agent）；缺省实现全部拒绝，由宿主种子替换；提供者抛错、返回空、给不出结论（`pass`）或非法结果都按拒绝处理；要确认的结果一律标成“不许代审”（`reviewable: never`） | 上游策略写死在 Agent 作用域的服务里，种子够不到。2.11.0 换了策略上下文类型，并新增一个可以代人批准的审核器（`auto_review`），所以确认结果要写明不许代审 |
| ZP-4b | P0 | 改写 | `core/src/tool/tool-executor.ts`、`agent/permissionGate/permissionGateService.ts` | 工具执行链：解析 → 校验 → 准备 → **宿主裁决** → 工具自带的启动确认 → 执行前钩子 → 执行。权限关口里先由策略链给结论，没有结论就拒绝；工具自己登记的授权规则（计划审批、写计划文件、开目标、用户手打的命令）排在后面，只能加一道否决，不能放行；代审入口（`registerReviewer`）登记了也不起作用 | 2.11.0（#6390）去掉了 `skipPermitting`，但启动确认仍排在裁决之前；又把授权规则搬进权限关口，跑在策略链**之前**，规则返回“最终批准”就跳过策略链。照搬的话，写计划文件、退出计划、开目标都不经宿主裁决 |
| ZP-14 | P0 | 沿用 | `agent/permissionPolicy/permissionPolicyService.ts` | 默认工具放行、工作区内写入放行、只读命令放行（新）三条策略不进策略链 | 纵深：即使宿主策略被绕过，上游也不自动放行 |
| ZP-18 | P0 | 沿用 | `agent/profile/context.ts`、`profileService.ts`、`agent/agentsMdReminder`、`agent/changeNotifier`、`agent/environmentBinding`、`project/projectInstructions`、`features/worktree/agent/workdirMoveService.ts`、`features/sessionInit`、`features/skill/catalog/userFileSkillSource.ts`、`features/skill/project/rootFileSkillSource.ts`、`app/bootstrap/bootstrap.ts` | AGENTS.md 只读宿主给出的 `trustedInstructionsDir`；工作区、上级目录、用户主目录的都不读、不监听、不提醒；项目级与用户级技能目录在宿主托管时不加载 | 案卷里的文件不能变成持久指令。2.10.1 起读取点由 2 处增到 7 处，2.11.0 没有再增加 |
| ZP-1 | P0 | 沿用 | `project/projectAgentProfileLoader/internal/agentRoots.ts` | 项目级 Agent 定义恒为空 | 案卷目录 `.kimi-code/agents` 会被加载并带进工具与委派声明 |
| ZP-2 | P0 | 沿用 | `features/mcp/app/mcpConfig/configLoader.ts` | 项目根与工作区的 `mcp.json` 不读 | 同上；上游把加载器搬到应用层，改在加载器里去掉这两个来源 |
| ZP-3 | P1 | 沿用 | `features/plugin/app/marketplace.ts` | 插件市场地址指向黑洞；没有受信任的市场 | 不从上游市场装插件 |
| ZP-11 | P0 | 加封 | `features/web/app/{webService,web}.ts`、`webSearch/webSearchService.ts`、`providers/moonshot-fetch-url.ts`、`features/web/webFeature.ts`、`index.ts`、`kap-server/src/routes/urlMetadata.ts` | 抓取只走配置的出站闸门：没有本机直连抓取，也不借 Kimi 账号走托管检索与抓取；没配闸门就不注册 FetchURL；闸门的拒绝原因原样交给模型。取网页标题的读取器（`fetchUrlMetadata`）和它带的 HTML 解析库不进制品 | 闸门是唯一出口；模型看得到拒绝原因才能改写。2.11.0 新增“贴网址自动取标题”，在本机直接连出去 |
| ZP-24 | P0 | 沿用 | `project/projectTrust/{configSection,projectTrustService,projectTrustStore}.ts`，删除 `trustEnv.ts` | 撤销 #4059：没有 `KIMI_CODE_TRUST_WORKSPACE`；配置项 `requireTrust=false` 也不生效，信任门恒开 | 环境变量或配置不能让案卷目录变成受信任的工作区 |
| ZP-16 | P0 | 加封 | `_base/execEnv/environmentProbe.ts`、`shellPathBridge.ts`、`_base/utils/processLiveness.ts`、`features/plugin/app/git-resolver.ts`（新）、`features/tower/protocol/git.ts`、`kap-server/src/lib/fileLaunch.ts` | 绕过进程服务直接起子进程的代码全部封住（含 2.11.0 新增的插件 git 解析器）；Windows 上为判断会话占用而开的命名管道监听一并去掉 | 命令只走执行域；`node:child_process` 在制品里只剩默认进程服务和它用的 cross-spawn，两者由种子替换 |
| ZP-20 | P0 | 沿用 | `os/backends/node-local/tools/rgLocator.ts`、`fdLocator.ts`（新） | 检索只用宿主登记的入口；不在 PATH 查找，不从 CDN 下载 ripgrep 与 fd | 下载是绕过闸门的直连出网；PATH 上的程序可能被替换 |
| ZP-21 | P0 | 沿用 | `mcpCore/oauth/callback-server.ts` | MCP OAuth 回调监听恒失败 | 宿主不监听任何端口；MCP 只用宿主下发的令牌 |
| ZP-22 | P0 | 沿用 | `kap-server/src/lib/promptMedia.ts` | 按本机路径附加文件一律拒绝 | 上游直接读任意绝对路径，绕过事项文件 |
| ZP-23 | P0 | 沿用 | `core/src/llm/transport/headers-timeout.ts` | 恒用全局 `fetch`，不按环境变量自建调度器 | 模型请求只走宿主出口（按会话换任务令牌、按事项核对） |
| ZP-9 | P1 | 沿用 | `persistence/interface/queryMatch.ts`（新增）、`persistence/backends/sqlite/sqliteQueryStore.ts` | 查询过滤、取值与分组游标函数从 SQLite 实现里独立出来，宿主的内存查询库复用 | 让宿主能换掉查询库而语义一致 |
| ZP-25 | P0 | 沿用 | `app/managedPolicy/managedPolicyService.ts` | 不读 `/Library/Application Support/Kimi/Code` 等本机组织策略目录 | 该目录能下发插件、MCP 与配置，机器上别的软件或管理员放进去就会进引擎 |
| ZP-26 | P0 | 沿用 | `app/capability/capabilityService.ts` | 不提供 kimi-cu、kimi-webbridge 两项下载安装型能力 | 会下载并起外部程序 |
| ZP-27 | P0 | 改写 | `app/kimiCodeClientConfig/kimiCodeClientConfigService.ts` | 可向 Kimi 云端取系统提示、模型配置与搜索配置的宿主名单清空，不登记后台刷新 | 系统提示与运行配置只能来自签名方法包和宿主；也是一条直连出网。2.11.0 把原来的系统提示服务并进新的“客户端配置”服务，多取两份配置 |
| ZP-28 | P1 | 沿用 | `app/composition/modules/storage.ts`、`app/sessionPresence/sessionPresenceService.ts` | 会话占用标记只在本进程内存登记，不写锁文件与存活标记 | 上游为多进程共用一个会话目录写明文标记（含主机名、进程号），并起命令探测进程；我们一个事项只有一个引擎 |
| ZP-29 | P0 | 沿用 | `app/composition/modules/storage.ts`、`index.ts`、`kap-server/src/start.ts` | 不登记缺省的 SQLite 查询库，也不导出；宿主必须注入 | 上游把查询库换成 SQLite 文件，会在盘上留下会话标题与提问的明文；制品里因此没有 `node:sqlite` 的使用 |
| ZP-30 | P0 | 沿用 | `features/task/agent/persist.ts`、`taskOutput.ts`、`core/src/tool/output-store.ts` | 后台任务输出经引擎存储服务写入，不再让命令直接写日志文件 | 上游 2.10.1（#6178）起让命令的输出直接进明文文件，绕过加密存储 |
| ZP-19 | P0 | 加封 | `kap-server/src/embed.ts`、`hostEvents.ts`（新增）、`package.json`、`lib/environmentError.ts`、`lib/requestClientKind.ts`、`agent-core-v2/src/app/composition/defaultFeatures.ts` | 无端口嵌入：进程内启动加 Fastify `inject()`，内存令牌；只登记会话、提示、待处理项、文件历史四组路由（17 条）；Agent 事件由 `hostEvents.ts` 按原名转给宿主；不装自动代审、临时追问、输入预测、Tower、会话标题、调试、会话导出、反馈、项目初始化；请求头只有客户端名与版本，不带设备号、主机名 | 不对外、不监听；用不到的能力不进制品。2.11.0 新增自动代审（`AutoReviewFeature`），不装；回复样式的选项改名为 `replyRendering`，跟着改 |
| ZP-31 | P0 | 沿用 | `agent/loop/loopService.ts`、`features/toolSelect/toolSelectService.ts`、`toolSelectOps.ts` | 重新打开会话时按当前登记的工具重立清单，不沿用会话日志里第一次请求时的那份；MCP 服务没连上时保留旧清单；工具服务断开又连上之后，由嵌入入口的 `ensureToolServer` 在开工前重立一次（`loop.ts`、`toolSelect.ts` 各加一个方法） | 上游 2.9 起把工具清单固定在会话里（为了提示词缓存）。客户端升级增减法律工具、改入参后，律师追问旧事项看到的仍是旧清单和旧入参。配套：`engine-config.ts` 把等待 MCP 到齐的时间从 2 秒放宽到 30 秒。V56 第七轮界面评审（D-598）：掉线期间新开的会话，清单里只有一个“登录”工具，重连以后也不更新，同一事项往后每件任务都用不了法律工具 |
| ZP-32 | P2 | 沿用 | `agent-core-v2/src/app/agentProfileCatalog/system.md` | 系统提示第二句由“帮用户做软件工程”改为“帮律师与企业法务办法律事务”，并写明思考、进展与答复用律师的语言 | 思考过程要给律师看；上游这句写死在模板里，没有配置项。只改一行，跟随上游时冲突面最小 |

## just-bash 3.6.0 自维护补丁（W 执行域，第 04 篇 §4.1“流式回调：对上游提需求，或自维护补丁”）

- 不修改 `node_modules`：`packages/exec-wasm/src/jb-loader.ts` 在 W worker 内读取 `dist/bundle/index.js`，**先核对锁定摘要**
  （`index.js` sha256 `d769656d…cf137`；输出累加器块 `chunk-J2OBOJ64.js` sha256 `b62747dc…7d6c`），每个锚点必须恰好出现一次，
  在内存中替换后以 `data:` URL 装载（块文件以绝对 file: URL 引用，与原包同一模块实例）。摘要或锚点不符 → 执行域失败关闭。
- 升级闸门：升级 just-bash 前逐条核对锚点与语义，更新五处摘要（index.js、累加器块、python3 块、python3 worker、解释器错误类块），并核对 worker 包装的文件系统上限（`OverlayFs` 的读入、复制与内存层检查，`InMemoryFs.assertCanAllocate`/`setEntry`）的错误文本与方法名不变；
  `packages/exec-wasm/test/w-core.test.ts` 的流式输出用例与 `w-s3-regressions.test.ts` 的大文件用例锁定行为；执行域启动自检含一次真实
  worker 往返（echo + python3），任何补丁装载失败即“执行域不可用”。

| # | 位置（打包产物） | 内容 | 原因 |
|---|---|---|---|
| KJ-1 | 解释器构造函数（`var Nr=class{…constructor(t,n){this.ctx={…}}`） | 上下文显式拷贝的字段里加 `onOutput` | 解释器只拷贝列明的字段 |
| KJ-2 | `Bash.execInScope` 构建解释器上下文处 | 只有顶层执行（深度 0）拿到 `exec` 选项里的 `onOutput`；`bash -c`、xargs 等嵌套执行拿不到 | 嵌套执行的输出属于外层语句，不能重复流出 |
| KJ-3 | `executeScript` 入口 | 最外层脚本把自己的输出累加器标记为根并挂上回调；同一解释器内的嵌套脚本（命令替换、子 shell、source、eval）不标记 | 命令替换捕获的输出不得流出 |
| KJ-（运行时） | 输出累加器类原型的 `append` | 成功入账后对根累加器回调（输出超限抛错时不回调） | 顶层语句及其错误输出都经同一入口入账 |
| KJ-4 | python3 命令块 `chunks/python3-SDFCGIU4.js`（sha256 `aaaff389…5fb32`）与其 CPython worker `chunks/worker.js`（sha256 `275994d6…50247`） | 两侧的共享缓冲常量 `DATA_BUFFER` 由 8 MiB 放大到 64 MiB（`TOTAL` 同步）；python3 块的 worker 路径改为修补后 worker 的 `data:` URL，块内相对导入改为绝对 file: URL；worker 内 `import.meta.url` 换成原文件 URL（CPython 入口与标准库的相对解析、路径审批不变） | 审查 S3-14：python3 与宿主虚拟文件系统之间经一块固定 8 MiB 的共享缓冲交换数据（打开时整读、关闭时整写），超过 8 MiB 的文件读入报“文件不存在”、写出报 I/O 错误（`print` 之后析构时失败、退出码仍为 0）或挂起到超时 |
| KJ-4（续，复核 S3-18/S3-20） | 同一 worker | 错误码表 `EFBIG: 27` 改为 `22`（Emscripten 的 27 是 EINTR，CPython 把“文件过大”当作被中断的写入无限重试——超过缓冲的写出挂起的根因）；超过缓冲的读入报 EFBIG（原为“文件不存在”）；EFBIG 的各抛出点先 stat 保留路径 `/.kwl-limit/<类别>`，由 worker 拦截记录为执行域上限 | 上限须有结构化信号；挂起须改为明确报错 |
| KJ-（运行时，复核 S3-18） | 解释器错误类块 `chunks/chunk-EFORKKSH.js`（sha256 `cb672598…c0be2`）导出的 `ExecutionLimitError`、`ExecutionAbortedError` | 装载后在两者的原型链上插入记录器类（`super()` 按原型动态解析，不改打包产物）：构造上限错误即记录；非宿主发起的中止错误记为 deadline，**只作诊断**——时限由 worker 自身计时判定（第二轮复核 S3-27：命令自身返回 124、`timeout N cmd` 不算执行域时限） | 各命令自己捕获上限错误并返回 126，stderr 文本不可靠（漏判与误判都已复现） |
| KJ-（运行时，第二轮复核 S3-26、抽查 S3-30） | `OverlayFs`（工作区与只读挂载）与 `InMemoryFs`（内存文件系统）实例 | 在 worker 内的实例上包装其类的全部方法，抛出 `ENOSPC: … byte limit exceeded`（内存层、内存文件系统字节上限）或 `EFBIG: file too large…`（单文件读入、复制、写时复制上限）前记录为执行域上限（撞限即整体不写回、退出码 126）；`readFileBuffer`、`assertMemoryCapacity`、`assertCanAllocate`、`setEntry` 缺失即拒绝运行 | 这些上限抛普通 `Error`，不经上限错误类；命令捕获后只报“文件不存在”或 I/O 错误，python3 还会在析构时吞掉（退出码 0），已有文件被 0 字节版本覆盖（均已复现） |

粒度如实：顶层语句结束即流出；单个命令（例如一次 `python3`）内部的输出在该命令结束时一次给出。

KJ-4 之后的数据规模口径：单个文件经 `python3` 或 `awk` 读入的上限约 64 MiB（同时由 `maxStringLength` 约束）；hardened 档的其他规模上限
（输入总量、行数、数组元素、CSV 行与单元格、数据库）在 `worker.ts` 中按同一量级放宽，时长、内存与提交上限不变。

## 免补丁（种子、配置与宿主实现）

| 事项 | 机制 | 位置 |
|---|---|---|
| 远程控制、桌面中继 | 嵌入入口不登记相关路由，不装远程执行功能 | `embed.ts`；`packages/kap-host` |
| 2.11.0 新路由 | 额度重置卡、供应商登记、资源配置、网址标题：都在嵌入入口不登记的文件里 | `embed.ts` |
| 终端 | 2.10.1 已取消终端服务；路由也不登记 | — |
| 地域探测 | `KIMI_CODE_REGION_MARKER=off` | `packages/kap-host/src/engine-config.ts` |
| 环境变量 | 引擎只收宿主给出的固定一组；执行域只收自己的白名单 | `engine-config.ts`、`exec-router.ts`、`packages/exec-wasm/src/{host,domain}.ts` |
| 实验开关 | 9 个开关逐个锁定（配置与环境变量两处），上游增减即报警。2.11.0 去掉 `wait_for`，新增 `auto_review`（AI 代人批准工具调用），锁关 | `engine-config.ts` 的 `EXPERIMENTAL_LOCK` |
| 云端指令 | `cloud_instructions = false`（ZP-27 之外再关一道） | `engine-config.ts` |
| 后台命令时限 | 2.11.0 起上游后台命令缺省没有时限；配置 `bash_task_timeout_s = 600` 保住原来的 10 分钟，关掉时限或要求超过 1 小时的由宿主策略拒绝。任务取消或到时限时宿主直接杀掉执行域里的全部命令，不等上游的收尾 | `engine-config.ts`、`policy.ts`、`runtime.ts` 的 `finish()` |
| 工具开关 | 每个内置工具在 `tool-table.ts` 有一行；表外的一律拒绝。Agent、AgentSwarm、TowerExec、select_tools 锁关；不派子任务：不是主助手的请求宿主策略也一律拒绝 | `packages/kap-host/src/tool-table.ts`、`policy.ts` |
| 受限 bash 说明 | 经可信指令通道（ZP-18）以内存文件提供 | `matter-engine.ts` |
| 进程与文件系统 | `IHostProcessService` → 执行域路由；`IHostFileSystem` → 事项文件 broker（材料只读、工作区可写、可信区只读） | `packages/kap-host/src/seeds.ts` |
| 落盘加密 | 会话、状态、文件历史、后台任务输出经 `SealedFileStorageService`；查询库只在内存；引擎文件日志关闭 | `sealed-storage.ts`、`memory-query-store.ts` |
| 出网 | 宿主全局调度器只认 `gate.kwl`、`tools.kwl`，按会话换任务令牌；`NODE_USE_ENV_PROXY=1` 加黑洞代理 | `host-egress.ts` |
| MCP 返回的远程图片 | 2.10.1 起引擎会下载工具结果里的图片地址；它用全局 `fetch`，宿主出口只认两个主机名，其余在连接前拒绝 | `host-egress.ts` |
| 项目级权限规则 | `.kimi-code/local.toml` 里的规则只在受信任的工作区生效（信任门恒开，ZP-24），且排在宿主裁决之后 | — |
| 遥测 | `telemetry = false`，遥测服务种子为空实现 | 宿主生成的配置、`seeds.ts` |

## 原厂界面组件（KU 系列）

输入框直接用原厂组件，制品在 `packages/kimi-ui/vendor/`，与引擎取自同一个上游提交。对原厂源码的 KU 改动写在 `scripts/build-kimi-ui.mjs`，
编号、原因和文件见 `packages/kimi-ui/vendor/BUILD.json` 的 `patches`，这里不重抄。它们只在构建时改内存里的文本，不进上面的补丁系列，也不影响引擎制品的摘要。
核对：`node scripts/build-kimi-ui.mjs --check`（改动点、`host.ts` 的同名接口、文案键；只看文本）。

## 已移除

| # | 时间 | 说明 |
|---|---|---|
| ZP-5、6 | 2026-10-19（2.2.0） | SDK 宿主退役后不再需要 |
| ZP-9a | 2026-12-18（2.10.1） | 上游取消了 `server/events` 事件日志；旧文件在打开事项时删除 |
| ZP-12 | 2026-12-18（2.10.1） | 终端服务的拒绝实现：上游整个取消了终端 |
| ZP-17 | 2026-12-18（2.10.1） | 并入 ZP-16 |
| #4066 回移 | 2026-12-18（2.10.1） | 新基线已包含 |

## 已知事项

- CI 的 `engine-drift` 工作流按上面的步骤从 GitHub 重建源码目录后跑报警用例；每周一另跑一次 `upstream-sync.mjs report`，有新稳定版就变红提醒。
- Skill 工具的正文经工具结果截断，上限 5 万字；方法正文超过会被截掉后半。现有 37 个方法最长约 3.2 万字，`packages/kernel/test/b56-skill-params.test.ts` 核对。
