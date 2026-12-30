# 音乐盒 · DSH 本地音乐播放器

**一边听歌，一边工作。**

一个长在 DeepSeek Harness 里的本地音乐播放器：导入并播放本地音乐（MP3 / FLAC / WAV / OGG / Opus / M4A），或粘贴 http(s) 音频直链直接流放网络流，管理音乐库与播放列表。从 1.2.0 起，智能体可以直接操作音乐盒——你在 DSH 里工作、与智能体对话时，随口一句“播放音乐”“下一首”“现在放的是什么”就能控制曲库和播放，不必停下手中的工作去切界面。主机端零第三方依赖，界面使用 DSH 主题令牌和双语字典。

插件包名：`dsh-music-box`（本地开发目录仍为 `D:\dshworkspace\dsh-music-player`，便于保留已有歌曲数据）。

- npm：[dsh-music-box](https://www.npmjs.com/package/dsh-music-box)
- GitHub：[rhinewg/dsh-music-box](https://github.com/rhinewg/dsh-music-box)
- 版本历史：[CHANGELOG.md](./CHANGELOG.md)
- Open Plugin Market 收录：[dsh-music-box](https://dshopen.org/zh/plugins/dsh-music-box/)（已收录，自动跟踪 npm 最新版本；描述更新申请 [issue #1234](https://github.com/polang233/dsh-plugin-index/issues/1234)）
- awesome-dsh-plugin 收录：[#24530](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24530) 已合并；描述更新 [#25424](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/25424)（审核中）

![音乐盒图标](./icon.svg)

## 运行效果

**全部歌曲**——音乐库列表：搜索、排序、行内「加入歌单 / 编辑 / 删除」与底部播放器条：

![全部歌曲列表](./docs/screenshot.png)

**播放列表**——歌单视图：播放全部、添加歌曲、M3U 导入 / 导出、歌单编辑与删除：

![播放列表视图](./docs/screenshot-playlist.png)

## 功能

- **本地音乐库**：支持 MP3 / FLAC / WAV / OGG / Opus / M4A——其中 FLAC / WAV 为无损格式、支持 hi-res 高解析度，M4A 容器亦可封装 ALAC（苹果无损）；文件选择、多选导入、拖拽导入、按内容魔数识别格式并自动读取标题/艺术家/专辑/曲目号/年份/流派（ID3、Vorbis Comment、RIFF INFO、OpusTags、iTunes 原子）、重复文件去重、搜索、按最近添加/标题/艺术家/时长排序。
- **歌曲管理**：编辑标题、艺术家、专辑、曲目号、年份和流派；从音乐库删除（同时清理所有歌单引用和磁盘音频文件）。
- **播放列表管理**：新建、重命名、修改描述、删除；添加/移除歌曲；上移/下移调整顺序；歌单内搜索；歌单播放全部；M3U 播放列表导入（按文件名匹配已入库歌曲，http(s) 条目自动创建远程曲目）与导出。
- **播放控制**：播放/暂停、停止、上一首/下一首、拖动进度、音量、静音、随机播放、列表循环、单曲循环。底部播放器的图标使用高对比前景色，激活的随机/循环模式带底色，并显示内嵌专辑封面缩略图；系统媒体键、锁屏与耳机线控可直接操作播放（Media Session，暂停后续播原地恢复）。
- **歌词**：导入时自动拾取歌词——内嵌标签（FLAC / OGG / Opus 的 LYRICS、M4A 的 ©lyr）或同名侧车 `.lrc`（UI 导入可同时选中音频与 `.lrc` 自动配对）。同步歌词（带时间戳）在面板内提供大字视图（高亮当前行、自动滚动居中、点击行跳转、手动滚动暂停跟随）；底部播放条显示当前歌词行；离屏时有一个可开关的极简悬浮胶囊（自动淡出、不遮内容）；智能体可用 `lyrics` 动作查询当前行 / 全文。无歌词时各处优雅留空。
- **网络流直放**：粘贴 http(s) 音频直链（自己的 NAS、Web 服务器、播客单集等）即可添加为远程曲目并直接流放；M3U 导入自动识别 http(s) 条目并创建远程曲目，与本地匹配曲目合并入新歌单。远程曲目不占磁盘、带「网络」角标，播放体验与本地曲目一致（seek 依赖服务端 Range 支持）。
- **智能体控制（一边听歌一边工作）**：注册 `music_box` 智能体工具，在 DSH 对话里直接管理曲库（列歌/搜索/导入/编辑/删除/歌单）和控制播放（播放/暂停/停止/切歌/查询当前播放）——音乐融入工作流，无需离开当前界面。播放命令会返回客户端在线状态（不在线时智能体会提示你打开音乐面板）；智能体执行命令时会提示（面板关闭时以全局 toast 兜底）；记住上次播放，刷新后一键续播。
- **持久化**：音乐库和歌单保存在用户数据目录中；播放偏好与上次播放（曲目 + 队列）保存在浏览器本地存储；刷新后恢复上次曲目（暂停态），点播放即续播；播放不依赖网络。
- **界面**：左侧栏图标入口；主面板包含音乐库、歌单、底部播放器；歌曲与歌单行显示内嵌专辑封面缩略图（无封面时透出图标兜底）；支持窄屏布局、键盘操作、中英文界面。

## 环境

- 当前验证版本：DSH `0.4.0-rc.1`（Desktop / Web GUI）
- 插件声明：`engines.dsh = ">=0.3.0-rc.4 <0.5.0-0"`、Node.js `>= 22`
- 无需安装任何 npm 依赖，不需要构建步骤

## 安装

### 从 npm 安装（推荐）

```powershell
dsh plugin --profile desktop add dsh-music-box@1.6.2
```

也可以在 DSH 的 **Plugins → Add plugin** 中选择 `dsh-music-box`。刚发布不满 24 小时的版本建议写明版本号。

### 从本地目录安装（开发）

在 **Plugins → Add plugin** 中指定本目录 `D:\dshworkspace\dsh-music-player`。本地目录安装会链接本目录，已有 `data/` 时继续使用它。

## 使用

1. 点击左侧栏的音乐盒图标。
2. 在 **全部音乐** 中点击 **导入音频** 或直接拖入一组音频文件（`.mp3` / `.flac` / `.wav` / `.ogg` / `.oga` / `.opus` / `.m4a` / `.m4b` / `.mp4`），等待导入条完成。
3. 点击歌曲行内的播放按钮、序号或标题开始播放；使用底部播放器控制进度、音量和循环模式。
4. 点击歌曲行的歌单图标，勾选多个播放列表即可批量维护归属。
5. 在左侧 **播放列表** 点击 `+` 新建歌单；进入歌单后可添加歌曲、上移/下移歌曲、编辑歌单信息或删除歌单。
6. 点击铅笔可修改歌曲标题、艺术家和专辑；点击垃圾桶可从音乐库删除歌曲（有二次确认）。

## 智能体控制（一边听歌一边工作）

音乐盒向智能体注册了一个 `music_box` 工具。在 DSH 对话里，智能体可以直接管理曲库、控制播放——你不用离开工作界面，音乐融入工作流：

| 类别 | 操作 | 示例说法 |
|---|---|---|
| 曲库（立即生效） | 列歌、搜索、从本地路径导入、改元数据、删除、歌单管理 | “列出我的歌”“搜索周杰伦”“把 D:\music\某歌.mp3 加入音乐盒”“删除《某歌》”“新建歌单‘通勤’” |
| 播放（命令下发） | 播放（指定曲目/随机）、暂停、停止、上一首、下一首、查询当前播放 | “播放音乐”“随机放一首”“暂停”“下一首”“现在放的是什么？” |

播放控制的原理：声音只存在于浏览器客户端，而智能体工具运行在主机端。工具把播放意图写入命令队列，音乐盒客户端轮询领取并执行、回执，同时回报播放状态。因此：

- 请保持 DSH 页面为最新版本（**更新插件后刷新一次页面**），客户端才带命令轮询逻辑。
- 客户端在线时命令通常数秒内执行（自适应轮询：播放中约 1 秒、客户端启动时立即领取）；客户端不在线时命令入队（约 2 分钟有效）、上线即执行，工具会把在线状态告诉智能体，由它提醒你。
- 只要 DSH 页面开着，即使音乐面板没打开也能后台播放。
- 曲库类操作（列歌/搜索/导入/歌单）在主机端立即生效，不依赖客户端刷新。

## 数据与隐私

- **npm 安装版默认数据目录**：`$DSH_HOME/music-box`；未设置 `DSH_HOME` 时为 `~/.dsh/music-box`
- **本地开发目录**：如果 `<插件目录>/data/state.json` 已存在，则继续使用 `<插件目录>/data`（兼容 1.0.0 与本地链接安装）
- 可用环境变量 `DSH_MUSIC_BOX_DATA_DIR` 覆盖默认用户数据目录
  - `state.json`：音乐库与播放列表的元数据
  - `tracks/<id>.<扩展名>`：导入的音频副本（扩展名与识别出的格式一致：`.mp3` / `.flac` / `.wav` / `.ogg` / `.opus` / `.m4a`）
  - `tmp/`：上传中的临时文件
- 可选配置（写入安装该插件的 `cordis.patch.yml` 行 `config`）：

```yaml
- insert:
    - id: dsh-music-box
      name: dsh-music-box
      config:
        dataDir: D:/some/private/music-data   # 可绝对路径，或相对插件目录
        maxUploadBytes: 268435456             # 默认 256 MB，范围 1 MB–2 GB
```

- 导入的音频文件只发送到本机 DSH 主机接口，**不会上传到互联网**。
- 所有主机接口先通过 DSH 的 `connection.admit`（旧版为 `connection.requestRejection`）宿主认证；认证服务不可用或抛错时直接拒绝（失败关闭）。音乐库写操作还必须携带 `/state` 返回的随机操作令牌，并校验 `Origin` 为同源，形成额外的 CSRF 防护。
- 音频通过带 `Range` 支持的同源流式接口播放，可拖动进度。删除歌曲后其音频副本会从磁盘移除；删除歌单不会删除音乐库文件。

## 开发与测试

```powershell
cd D:\dshworkspace\dsh-music-player
npm test        # 运行主机端测试（music-player + agent-tool）与客户端纯逻辑测试（client-logic）
npm run check   # 清单、图标、字典键和客户端静态检查
```

`tests/fixtures/*.mp3` 是开发时用 ffmpeg 合成的短测试音，不含第三方音乐；其余格式的测试夹具由测试代码内联合成。测试覆盖：六种格式的魔数识别与标签解析（ID3、Vorbis Comment、RIFF INFO、OpusTags、iTunes 原子）、多格式上传与按格式流式播放、扩展名与内容双重校验、旧数据（无 `format` 字段）按 MP3 兼容读取、鉴权/跨站拒绝、上传去重、大小限制、歌曲编辑、歌单 CRUD 与排序、Range/HEAD 流式响应、删除清理、持久化重开和损坏状态恢复。

## 目录结构

```text
dsh-music-player/       （npm 包名：dsh-music-box）
  index.js             Host 插件入口（apply / inject）
  client.js            浏览器端模块（slot、播放器、界面、样式）
  lib/
    http.js            同源 HTTP API、令牌校验、上传和 Range 流
    music-store.js     原子状态写入、歌曲/歌单业务、锁与校验
    audio-formats.js   六种音频格式的魔数识别与尽力而为的标签解析
    mp3.js             MP3 探测与 ID3v2/v1 轻量读取
    music-tools.js     music_box 智能体工具：action 分发、本地导入、结果渲染
    lyrics.js          LRC 解析共享模块（主机端；客户端镜像见 client.js，parity 测试保同步）
    playback-commands.js  播放命令队列（主机端写意图 → 客户端轮询执行）
  locale/              插件管理器显示元数据（zh / en）
  docs/                插件详情与开发计划
  scripts/check.mjs    无依赖静态检查
  tests/               主机端集成测试（music-player + agent-tool）与合成音频夹具
  icon.svg             插件图标
  data/                运行时生成：音乐库和音频文件
```

## HTTP 接口摘要

所有路径以 `/api/dsh-music-box` 开头。

| 方法与路径 | 用途 |
|---|---|
| `GET /health` | 健康检查 |
| `GET /state` | 返回 `{state, token, limits}` |
| `POST /tracks?filename=name.mp3` | 上传音频文件（请求体为原始文件字节；扩展名需在使用格式内，内容按魔数识别） |
| `GET|HEAD /tracks/:id/audio` | 流式播放，支持 `Range` |
| `GET|HEAD /tracks/:id/cover` | 内嵌封面（旧记录首次请求时自动提取并缓存） |
| `GET /tracks/:id/lyrics` | 读取歌词文本（无歌词返回空串） |
| `PUT /tracks/:id/lyrics` | 写入歌词（请求体 `{lyrics}`；空串清除） |
| `PATCH /tracks/:id` | 修改标题/艺术家/专辑/时长 |
| `DELETE /tracks/:id` | 删除歌曲及音频文件 |
| `POST /playlists` | 新建播放列表 |
| `PATCH /playlists/:id` | 重命名/修改描述 |
| `DELETE /playlists/:id` | 删除播放列表 |
| `POST /playlists/:id/tracks` | 追加歌曲（自动跳过已存在项） |
| `PUT /playlists/:id/tracks` | 完整替换歌曲顺序 |
| `DELETE /playlists/:id/tracks/:trackId` | 从歌单移除歌曲 |
| `GET /playback/commands` | 智能体播放桥：客户端轮询领取待执行命令（兼作客户端在线心跳） |
| `POST /playback/ack` | 智能体播放桥：客户端回执已执行命令 |
| `GET /playback/state` | 智能体播放桥：读取客户端回报的播放状态与客户端活性（`client`） |
| `POST /playback/state` | 智能体播放桥：客户端回报播放状态 |

写请求（POST/PATCH/PUT/DELETE）需要请求头 `x-dsh-music-box-token: <token>`。

## 已知限制

- 只接受 MP3 / FLAC / WAV / OGG / Opus / M4A（扩展名白名单 + 内容魔数双重校验）；WMA、APE、MIDI 等浏览器无法直接播放的格式不受支持。
- 播放能力取决于浏览器解码器：现代 Chrome / Edge / Firefox 支持全部所列格式；Safari 对 OGG / Opus 支持有限，M4A / AAC / ALAC 依赖浏览器或系统编解码器——ALAC（苹果无损）与 AAC 同为 MP4 容器编码，播放支持因浏览器/系统而异。无法播放的文件会提示“无法播放”，不影响音乐库其余歌曲。
- 元数据为尽力而为解析：各格式提取常见的标题/艺术家/专辑文本字段与内嵌封面（MP3 / FLAC / OGG / Opus / M4A；WAV 无标准封面字段）；歌词取自内嵌标签（FLAC / OGG / Opus 的 LYRICS、M4A 的 ©lyr）或同名侧车 `.lrc`——MP3 上传若既无内嵌歌词又无侧车则暂无歌词。解析失败时回退为文件名，可在界面中手动修正。
- 音乐库是单机单用户存储，不提供云同步或多设备共享。
- 同一首歌的文件内容按 SHA-256 去重；即使文件名不同也只会保留一份。
- 播放进度位置不跨页面刷新恢复：刷新后会恢复上次曲目与队列（暂停态，已删除的曲目自动过滤），点播放从头继续；音量、静音、随机、循环和上次选中的页面/歌单会恢复。
- 大文件上传目前显示的是文件级进度（第 N / 总数个），没有逐字节上传进度和取消按钮。

## 1.6.2 变更

- **网络流直放**：新增远程曲目模型（`url` 字段），支持 http(s) 音频直链添加与直接流放；面板头部新增「添加网络流」入口（粘贴 URL → 添加 → 带「网络」角标入库）；M3U 导入自动识别 http(s) 条目并创建远程曲目，与本地匹配曲目合并入新歌单。远程曲目不占磁盘、无封面/歌词（后续可「下载到库」）。详见 [CHANGELOG.md](./CHANGELOG.md)。
- **修复**：删除歌曲 / 编辑保存 / 时长同步的 runtime 作用域 ReferenceError（`rt.request` 误用）与新建歌单跳转的 `app.set` TypeError；check.mjs 新增静态守卫防同类问题复发。

## 1.6.1 变更

- **DSH 0.4.x 兼容**：`engines.dsh` 由 `^0.3.0-rc.4` 放宽为 `>=0.3.0-rc.4 <0.5.0-0`（原 caret 将 0.x 钉在 0.3.x，导致 0.4.0-rc.1 及以上被拒）；无代码改动。详见 [CHANGELOG.md](./CHANGELOG.md)。

## 1.6.0 变更

- **歌词**：导入自动拾取内嵌标签（FLAC / OGG / Opus 的 LYRICS、M4A 的 ©lyr）与同名侧车 `.lrc`（UI 导入可同时选中音频与 `.lrc` 自动配对）；面板内大字同步视图（高亮当前行、自动滚动、点击跳转、手动滚动暂停跟随）、播放条当前歌词行、离屏极简悬浮胶囊（默认开、自动淡出、可开关）、智能体 `lyrics` 动作。新增 `GET|PUT /tracks/:id/lyrics` 与 `lib/lyrics.js` 共享解析模块。详见 [CHANGELOG.md](./CHANGELOG.md)。
- **虚拟滚动**：音乐库 / 歌单列表改为固定步长窗口化渲染（仅渲染可视窗口 ± overscan），上千首的库滚动更流畅。
- **客户端纯逻辑测试**：factory 暴露 `__testables` 钩子，新增 client-logic 测试在 Node 中直测线上同一份代码（含双端 LRC parity、中英字典对齐）；`npm test` 现含三个测试文件。

## 1.5.0 变更

- **曲目号 / 年份 / 流派元数据**：导入时自动解析（MP3 TRCK / TDRC·TYER·TDATE / TCON·TCO，FLAC·OGG·Opus TRACKNUMBER / DATE / GENRE，M4A trkn + ©day / ©gen，WAV IGNR / ICRD）；歌曲编辑对话框可修改，`music_box` 智能体工具支持读写。年份自动取前导 4 位、流派自动去参考编号前缀。
- **M3U 播放列表导入 / 导出**：歌单视图可导入 .m3u / .m3u8（按文件名匹配已入库歌曲、自动新建歌单）与导出当前歌单为标准 #EXTM3U 文件。纯客户端实现，不新增主机端端点。
- **歌曲列表封面缩略图**：音乐库与歌单行显示内嵌专辑封面（懒加载、无封面透出图标兜底），补上 1.4.0 的已知边界。
- 重新设计「加入播放列表」图标（原图标加号与音符笔画重叠、小尺寸模糊）；README 与插件详情页新增运行截图。详见 [CHANGELOG.md](./CHANGELOG.md)。

## 1.4.0 变更

- **系统媒体键（Media Session）**：系统媒体键、锁屏界面与耳机线控可直接操作播放（播放/暂停/停止/切歌/拖动进度/±10 秒快进快退），暂停后续播原地恢复；锁屏进度条可拖动。所有调用防御性包裹，浏览器支持不全也不影响主流程。
- **内嵌专辑封面**：自动解析 MP3（APIC/PIC）、FLAC（PICTURE）、OGG/Opus（METADATA_BLOCK_PICTURE）、M4A（©cov）的内嵌封面（WAV 无标准封面字段；上限 4 MB），存入 `data/covers/` 并经 `GET /tracks/:id/cover` 提供；播放器条显示封面缩略图、系统媒体控制/锁屏同步 artwork；**旧曲库自动迁移**——老歌首次播放时懒提取，无需手动操作。详见 [CHANGELOG.md](./CHANGELOG.md)。

## 1.3.1 变更

- **全局 toast 兜底**：音乐盒面板关闭时（例如在其它面板由智能体驱动播放），toast 不再静默消失——改由 DSH 官方 `shell.overlay` 浮层插槽承载的全局 toast 层显示：视口右下角、与面板内 toast 同主题色、约 3.8 秒自动消失、最多叠 4 条；浮层按设计点击穿透、不阻挡你当前的操作。面板打开时行为不变（面板内 toast）。详见 [CHANGELOG.md](./CHANGELOG.md)。

## 1.3.0 变更

- **播放桥自适应轮询**：轮询间隔不再固定约 4 秒——播放中或任一命令后 30 秒内约 1 秒、暂停会话 2.5 秒、空闲 5 秒；启动时首次轮询立即执行，客户端离线期间排队的命令在页面打开后马上领取。并修复「曲库未加载完成时命令被空执行消费」的竞态。
- **客户端在线状态感知**：播放桥的每次请求都兼作心跳（20 秒在线窗口）；`music_box` 播放命令结果与 `playback`/`state` 查询新增 `clientOnline`/`lastSeenAt`——客户端不在线时工具明确告知智能体「命令已入队、上线即执行」，智能体可以提醒你而不是干等。
- **智能体命令执行提示**：桥执行智能体下发的命令时，面板弹出双语提示（「智能体为你播放《X》」等），「一边听歌一边工作」的反馈闭环可见。
- **记住上次播放**：上次播放的曲目与队列随偏好持久化；刷新后恢复为暂停态、点播放即续播（不自动续播，尊重浏览器自动播放策略与你的意愿）。
- 新增 3 组主机端测试（心跳与在线窗口、HTTP 活性端点、工具在线状态与离线提示），`npm test` 19/19 通过。详见 [CHANGELOG.md](./CHANGELOG.md)。

## 1.2.0 变更

- **新增智能体工具 `music_box`**（主旨“一边听歌一边工作”）：在 DSH 对话里由智能体直接管理曲库与控制播放。单个工具、16 个 `action`：曲库（`list`/`search`/`import`/`update`/`remove`/`playlists`/`create_playlist`/`add_to_playlist`/`remove_from_playlist`，主机端立即生效）+ 播放（`play`/`pause`/`stop`/`next`/`previous`/`playback`，经命令队列下发）。
- **新增播放命令桥** `lib/playback-commands.js` + HTTP `/playback/*` 端点 + 客户端轮询：工具写播放意图 → 客户端轮询执行并回执 → 回报播放状态。命令约 2 分钟过期、队列上限 20、状态不持久化。
- **新增本地导入** `import`：复用上传管线（魔数识别 + 标签解析 + 去重），复制源文件后导入，不移动用户原文件。
- 客户端新增播放命令轮询（运行时挂载时启动、dispose 清理）；`npm test` 现运行两个测试文件，16/16 通过（新增 8 组）。详见 [CHANGELOG.md](./CHANGELOG.md)。

## 1.1.0 变更

- 音频格式从仅 MP3 扩展到 MP3 / FLAC / WAV / OGG / Opus / M4A：上传按扩展名白名单 + 内容魔数双重校验，按识别出的格式存储（`tracks/<id>.<扩展名>`）并以正确的 `Content-Type` 流式播放。
- 新增 `lib/audio-formats.js`：零依赖的格式识别与尽力而为的标签解析——MP3（ID3v2/v1）、FLAC 与 OGG/Opus（Vorbis Comment / OpusTags）、WAV（LIST/INFO、bext）、M4A（moov/udta/meta/ilst 的 ©nam、©ART、©alb）。
- 曲目记录新增 `format` 字段；没有该字段的旧记录自动按 MP3 兼容读取，已有歌曲与文件不受影响。
- 客户端导入入口、拖拽提示、空状态与错误文案更新为通用音频措辞（中英文同步）；文件选择器接受全部受支持扩展名。
- 验证：`npm test` 8/8 通过（新增 3 组多格式测试）；运行中的插件重载后，既有 13 首歌曲全部无缝迁移（记录自动补全 `format` 字段），音频文件与歌单未改动。

## 1.0.1 变更

- 全部 `/api/dsh-music-box` 请求接入 DSH 宿主认证（`connection.admit` / `connection.requestRejection`），缺失或抛错时失败关闭。
- npm 发布版默认把用户数据存到 `$DSH_HOME/music-box`，不再写入 `node_modules` 包目录；已有 `data/` 的安装继续沿用，避免丢失歌曲。
- 补齐 `repository`、`homepage`、`bugs`、`author` 元数据，便于 npm 页面与插件市场收录。
- 宿主热重载轮换操作令牌后，已打开的页面会自动重新领取令牌并重试一次，无需手动刷新。

## 验证状态

- **1.1.0 重载验证（2026-12-21）**：`plugin_manager.set_plugin(include:dsh-music-box, enabled:true)` 返回 `application: applied`、无警告；库中 13 首歌曲（用户在 1.0.x 验证后自行新增了 3 首）全部被新代码自动补全 `format: "mp3"` 字段（revision 43），13 个音频文件与歌单完好，用户数据无改动。
- `npm test`：静态检查通过（145 个双语字典键、779 字节 SVG 图标、客户端语法与主题令牌扫描）；8 组主机端测试全部通过，覆盖六格式识别与标签解析、多格式上传与按格式流式播放、扩展名/内容双重校验、旧数据兼容、上传/去重、格式拒绝、宿主认证拒绝（401/403/503）、缺失认证门时失败关闭、跨站拒绝、大小限制、ID3、歌曲编辑与删除、歌单增删改排序、Range/HEAD 流式响应、持久化、损坏状态恢复、并发操作与幂等删除。
- 已通过 `plugin_manager.install_bundle` 安装到当前 Desktop profile，返回 `application: applied`、`warnings: []`；`cordis_inspect` 实时确认 `sidebar.panellist`（order 35）和 `main`（key `dsh-music-box`）都有 active occupant。
- 在实时运行期间观察到：数据目录中有 10 首通过真实页面导入的 MP3，且 10 首的时长均被自动回写（`revision: 20`）。这证明实时页面的挂载、音乐库读取、上传提交、导入后时长探测与 `PATCH` 链路已运行；这些是用户数据，本插件开发过程没有修改或删除它们。
- **已完成的实时交互验证**：通过 DSH Desktop 窗口实际打开音乐盒；10 首歌曲和 30.0 MB 占用正确显示；点击播放后进入“正在播放/暂停图标”，进度推进到 0:05；点击停止后回到 0:00 并显示播放图标。通过界面新建临时歌单“验收临时歌单”，添加 2 首歌曲，上移调整顺序，随后删除该歌单；音乐库仍为 10 首歌曲，无用户数据被删除。
- **仍未逐项实测**：实际扬声器是否出声（仅确认播放状态与计时推进）、拖动进度条/音量滑杆、上一首与下一首、随机与循环按钮、拖拽导入、编辑歌曲与删除歌曲的确认弹窗、明暗主题与窄屏视觉。这些路径有主机端/静态验证，但未全部由实时界面逐项点击。
- UI/UX 子代理只读评审发现的 P1 项已修复：随机播放/上一首与循环语义、搜索过滤下歌单重排、快速重排串行保护、批量歌单成员重试的幂等性、窄屏静音入口、窄屏导入按钮可访问名称、危险按钮悬停对比度；同时修复了弹窗焦点陷阱、从歌曲创建新歌单时保留待加入歌曲、英文界面的后端错误本地化，以及删除当前歌曲时保留队列并续播下一首。

## 卸载

在 **Plugins** 中移除 **音乐盒** 即可停用插件。`data/` 目录属于用户数据，不会自动删除；如不再需要请手动备份后清理。

## License

MIT。图标与界面图形为本项目原创。
