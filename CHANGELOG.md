# 变更日志

本文件记录项目的所有重要变更。版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)，格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。版本日期对应 npm 发布与 git 标签。

## [1.3.1] - 2026-12-22

### 新增

- **全局 toast 兜底**：音乐盒面板关闭时（例如用户在其它面板/窗口工作、由智能体驱动播放），toast 不再静默消失——改由 DSH 官方 `shell.overlay` 浮层插槽承载的全局 toast 层显示（视口右下角、与面板内 toast 相同的 DSW 主题令牌、约 3.8 秒自动消失/错误类 5.6 秒、最多叠 4 条；浮层按设计点击穿透、不阻挡下方界面，兼容 `prefers-reduced-motion`）。`MusicPage` 组件经 `useEffect` 向 runtime 通报挂载/卸载；面板打开时保持原有的面板内 toast 行为。

### 已知边界

- 全局 toast 只出现在执行播放命令的那个窗口（每个 DSH 窗口有独立的客户端 runtime）。
- 面板关闭时尚未消失的面板内 toast 会随面板一起消失（原有行为）。

## [1.3.0] - 2026-12-22

本版本让「一边听歌，一边工作」更顺手：播放命令更快生效、智能体知道客户端是否在线、命令执行有面板提示、上次播放被记住。

### 新增

- **自适应轮询**：客户端轮询间隔不再固定 4 秒——播放中或任一命令后 30 秒内约 1 秒、暂停会话 2.5 秒、空闲 5 秒；启动时首次轮询立即执行，客户端离线期间排队的命令在页面打开后马上领取。
- **客户端在线状态**：播放桥的每次请求（轮询/回执/状态上报）都兼作心跳；`PlaybackCommands` 新增 `recordPoll()`/`clientOnline()`/`getLiveness()`（20 秒在线窗口）。`music_box` 的播放命令结果与 `playback`/`state` 查询返回 `clientOnline`/`lastSeenAt`，不在线时附带智能体可直接转述的提示（「命令已入队，客户端上线即执行」）；`GET /playback/state` 响应新增 `client` 活性对象。
- **智能体命令执行提示**：桥执行智能体下发的命令时，面板弹出双语提示（播放/暂停/停止/切歌，含曲目名），「智能体为我做了事」可见。
- **记住上次播放**：上次播放的曲目与队列随偏好持久化（`resume` 字段）；刷新后恢复为暂停态（已删除的曲目自动过滤），点播放即续播。不自动续播（浏览器自动播放策略 + 尊重用户意愿）。
- 新增 3 组主机端测试：心跳与在线窗口判定、HTTP 活性端点行为、工具在线状态与离线提示；`npm test` 19/19 通过。

### 变更

- 修复播放桥竞态：客户端曲库尚未加载完成时收到命令，不再空执行并 ack 掉——命令留在队列中等下一轮领取。
- `music_box` 工具描述与播放命令结果文案同步在线状态语义（旧文案「命令超时作废」细化为「入队、约 2 分钟有效、上线即执行」）。

### 已知边界

- 在线判定依赖桥心跳（20 秒窗口）：关闭客户端页面后最多 20 秒内仍视为在线。
- 恢复的播放从曲目开头开始（进度位置不持久化）。
- 客户端改动（自适应轮询、执行提示、续播）需刷新一次 DSH 页面生效。

## [1.2.0] - 2026-12-21

本版本的主旨是 **一边听歌，一边工作**：智能体可以直接操作音乐盒——你在 DSH 里工作、与智能体对话时，随口一句“播放音乐”“下一首”就能控制曲库和播放，不必停下工作去切界面。

### 新增

- **智能体工具 `music_box`**：经 `ctx.tools` 注册，单个工具、以 `action` 参数区分 16 种操作。
  - 曲库管理（主机端 `MusicStore` 直接操作、立即生效）：`list` 列歌、`search` 搜索、`import` 从本地路径导入音频、`update` 改元数据、`remove` 删除、`playlists` / `create_playlist` / `add_to_playlist` / `remove_from_playlist` 歌单管理。
  - 播放控制（经命令队列下发）：`play`（可指定曲目或随机）、`pause`、`stop`、`next`、`previous`、`playback` 查询当前播放。
- **播放命令桥** `lib/playback-commands.js`：声音只存在于浏览器客户端，而智能体工具运行在主机端——工具把播放意图写入内存命令队列，客户端轮询领取（`GET /playback/commands`）、执行并回执（`POST /playback/ack`），同时回报播放状态（`POST /playback/state`）供 `playback` 操作读取“正在播放什么”。命令约 2 分钟过期、队列上限 20 条、状态不持久化。
- **本地导入** `import` 操作：复用上传管线（魔数识别 + 标签解析 + 去重提交），把源文件复制到临时目录后导入，不移动用户原文件。
- `tests/agent-tool.test.js` 新增 8 组测试（命令队列入队/上限/回执/TTL/状态上报、工具分发、本地导入与重复拒绝、改元数据与删除、歌单、HTTP 播放端点、CSRF 令牌校验）；`npm test` 现运行两个测试文件，16/16 通过。

### 变更

- `lib/http.js` 新增 `/playback/*` 端点（commands / ack / state），写端点仍需操作令牌。
- `client.js` 新增播放命令轮询（约每 4 秒一次，随客户端运行时挂载启动、dispose 清理），执行并回执命令、状态变化时才上报。
- `index.js` 经 `ctx.get('tools')` 优雅注册工具（无 tools 服务的 profile 中插件仍正常提供 HTTP API）。
- README、`docs/DETAIL.md`、locale 元数据同步智能体控制与“一边听歌一边工作”主旨。

### 已知边界

- 播放控制依赖音乐盒客户端在线且为最新：更新插件后需刷新一次 DSH 页面以加载新客户端（含轮询逻辑），否则播放命令不会被执行。
- 命令下发到出声有几秒延迟（轮询间隔约 4 秒）；客户端不在线时命令约 2 分钟后作废。
- 曲库类操作在主机端立即生效，不依赖客户端刷新；只要 DSH 页面开着，音乐面板未打开也可后台播放。

## [1.1.0] - 2026-12-21

### 新增

- 音频格式从仅 MP3 扩展到 **MP3 / FLAC / WAV / OGG (Vorbis) / Opus / M4A (AAC)**：
  - 新增 `lib/audio-formats.js`：零依赖的魔数识别（`fLaC`、`RIFF`+`WAVE`、`OggS`+`OpusHead`、ISO BMFF `ftyp`/`moov`/`mdat`、MP3 帧同步/ID3）与尽力而为的标签解析。
  - 标签解析覆盖：MP3（ID3v2/v1）、FLAC 与 OGG/Opus（Vorbis Comment / OpusTags）、WAV（LIST/INFO、bext；UTF-8 优先、latin1 回退）、M4A（`moov/udta/meta/ilst` 的 ©nam、©ART、©alb；`data` 子原子前导按 0/4/8 字节探测）。
  - 上传按扩展名白名单（`.mp3` `.flac` `.wav` `.ogg` `.oga` `.opus` `.m4a` `.m4b` `.mp4`）+ 内容魔数双重校验，内容识别结果优先于扩展名。
  - 文件按格式存储为 `tracks/<id>.<扩展名>`；音频流返回对应 `Content-Type`（audio/mpeg、audio/flac、audio/wav、audio/ogg、audio/mp4）。
- 曲目记录新增 `format` 字段；无该字段的旧记录自动按 MP3 兼容读取，已有歌曲与文件不受影响（升级即自动迁移）。
- 文件选择器与拖拽导入接受全部受支持扩展名（`audio/*` MIME 兜底）。
- 测试新增 3 组用例（六格式识别与标签解析、多格式上传/按格式流式播放/删除清理、旧状态兼容），夹具由测试代码内联合成；`npm test` 8/8 通过。

### 变更

- 客户端导入入口、拖拽提示、空状态与错误文案更新为通用音频措辞（中英文同步）；字典键 `importMp3` → `importAudio`、`toastImportNonMp3` → `toastImportUnsupported`。
- README、`docs/DETAIL.md`、locale 元数据同步多格式说明。

### 已知边界

- 播放能力取决于浏览器解码器：Chrome / Edge / Firefox 支持全部所列格式；Safari 对 OGG / Opus 支持有限，M4A / AAC 依赖系统编解码器。
- 标签解析为尽力而为：只提取常见的标题/艺术家/专辑字段，不解析内嵌封面与歌词；解析失败回退为文件名，可在界面手动修正。
- WMA、APE、MIDI、裸 AAC（ADTS）等浏览器无法直接播放的格式不受支持，导入时明确拒绝。

## [1.0.1] - 2026-12-19

标签 `v1.0.1`（commit `f3c7288`），已发布 npm。

### 新增

- 全部 `/api/dsh-music-box` 请求接入 DSH 宿主认证（`connection.admit`，兼容旧版 `connection.requestRejection`），缺失或抛错时失败关闭。
- 宿主认证拒绝（401/403/503）与认证门缺失时失败关闭的测试。
- `package.json` 补齐 `repository`、`homepage`、`bugs`、`author` 元数据；`scripts/check.mjs` 增加对应断言。

### 变更

- npm 发布版默认把用户数据存到 `$DSH_HOME/music-box`（未设置 `DSH_HOME` 时为 `~/.dsh/music-box`），不再写入 `node_modules` 包目录；已有 `data/` 的安装继续沿用，避免丢失歌曲。可用 `DSH_MUSIC_BOX_DATA_DIR` 或 `dataDir` 配置覆盖。
- 宿主热重载轮换操作令牌后，已打开的页面自动重新领取令牌并重试一次，无需手动刷新。

## [1.0.0] - 2026-12-19

首个发布版本（commit `b233cd9`），发布 npm 并创建公开 GitHub 仓库。

### 新增

- DSH 左侧栏入口（`sidebar.panellist` + `main` slot）与主面板：本地音乐库、播放列表、底部播放器。
- 本地 MP3 音乐库：文件选择/多选/拖拽导入、ID3 标题/艺术家/专辑读取、SHA-256 去重、搜索、排序（最近添加/标题/艺术家/时长）。
- 播放列表管理：新建/重命名/编辑描述/删除；添加/移除歌曲；上移/下移排序；歌单内搜索；播放全部。
- 播放控制：播放/暂停/停止、上一首/下一首、进度拖动、音量、静音、随机播放、列表循环、单曲循环；切换面板不中断播放。
- 持久化与安全：`state.json` 原子写入 + 修订号 + 单一 Promise 队列锁；同源/Origin/操作令牌校验；路径白名单；上传大小限制与内容校验。
- 中英文双语界面、DSH 主题令牌、窄屏布局；主机端零第三方运行时依赖。
