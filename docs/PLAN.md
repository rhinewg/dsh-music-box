# DSH 本地音乐插件 — 实施与验收计划

日期：2026-12-19  
目标：在当前工作区独立目录完成一个可安装到 DSH `0.3.0-rc.4` 的插件：左侧栏入口、本地 MP3 播放、音乐库管理、播放列表管理与修改。

## 需求映射

| 需求 | 实现 | 验收证据 |
|---|---|---|
| DSH 插件 + 左侧栏入口 | `package.json` bundle/client 声明；`client.js` 注册 `sidebar.panellist` 与 keyed `main` | DSH 实时 slot occupant；界面可见侧栏图标与主面板 |
| 播放本地 MP3 | `/tracks/:id/audio` Range 流；HTMLAudioElement；底部播放器 | HTTP Range 测试 + 实时音频播放验证 |
| 音乐库管理 | 多选/拖拽导入、ID3 读取、去重、搜索/排序、编辑、删除 | 主机集成测试 + 界面流程验证 |
| 播放列表管理/修改 | 新建、编辑、删除、添加/移除歌曲、上移/下移重排、歌单内搜索 | HTTP 生命周期测试 + 界面流程验证 |
| 工作区独立目录 | `D:\dshworkspace\dsh-music-player` | 文件树/清单 |
| 持久化与安全 | `data/state.json` 原子写、锁、修订号；同源/Origin/令牌校验；路径白名单 | 自动测试 + 实时重启/重载验证 |

## 技术方案

- **Host**：`index.js` 导出 `inject = ['webServer']` 与 `apply(ctx, config)`，用 `ctx.webServer.register({kind:'prefix', path:'/api/dsh-music-box', ...})` 注册路由；所有资源在 `ctx.effect` 中注册。
- **存储**：`MusicStore` 内全部写操作经单一 Promise 队列；提交前写临时文件再重命名；状态含递增 `revision`，客户端拒绝回退到旧修订。
- **音频**：上传流经 Transform 限流并计算 SHA-256，落盘临时文件→校验 MP3→读取 ID3→提交到 `tracks/<id>.mp3`；不采用用户文件名作为路径。播放接口支持 `bytes=start-end`、后缀范围和 416。
- **Client**：单文件 `window.__ModuleLoader__.load` 工厂，React 由模块表提供，不依赖 Harness Client 组件包。使用 `sidebar.panellist`（id `dsh-music-box`，order 35）和 `main`（key `dsh-music-box`）。UI 只使用 `--dsw-alias-*` 主题令牌与自有类名。播放器音频对象由插件 apply 生命周期持有，切换主面板不会重建。
- **配置**：`dataDir` 默认 `<package>/data`；`maxUploadBytes` 默认 256 MB，限制 1 MB–2 GB。

## 安全与边界

- 仅允许 loopback Host 或 `webServer.getOrigin()` 的 Host；`Origin` 若存在必须与 Host 同源。
- 所有非 GET/HEAD 请求须携带 `/state` 发放的随机 `x-dsh-music-box-token`；接口返回 `Cache-Control: no-store`。
- 路径 ID 严格匹配 `[A-Za-z0-9_-]{1,80}`；音频只从 `tracks/<id>.mp3` 读取。
- 上传内容大小受限；MPEG 帧/ID3 头检查拒绝伪装成 `.mp3` 的普通文件。
- 用户输入文本清理控制字符并限长；路径穿越、重复歌曲、错误 JSON、未知参数均返回明确错误。
- 不引入第三方依赖与联网上报；不修改 profile 文件（安装由 `plugin_manager.install_bundle` 负责）。

## 验证计划

1. `node tests/music-player.test.js`：真实本地 HTTP 服务器生命周期测试。
2. `npm run check`：manifest、导出、图标、字典键、客户端语法与主题令牌静态检查。
3. 用 `plugin_manager install_bundle` 安装到当前 profile，检查 `cordis_inspect` 的 slot 注册与插件列表。
4. 通过当前实时页面验证侧栏入口出现、页面可打开、上传测试音、播放/暂停/进度、歌单创建/重命名/排序/添加移除、歌曲编辑/删除；测试后清理测试数据。
5. 进行一次子代理 UI/UX 评审，修复确认的问题后复测。

## 明确不做

- 在线音乐搜索或第三方流媒体接入。
- 非 MP3 转码、内嵌封面/歌词提取、云同步、多用户账户系统。
- 独立服务器或 iframe 页面；必须使用 DSH 的 slot 与主题。

## 验证记录（2026-12-19）

| 项 | 结果 | 证据 |
|---|---|---|
| 静态检查 | 通过 | `npm test` → `Static checks passed: DSH ^0.3.0-rc.4, 144 locale keys, 779 byte icon.` |
| 主机集成测试 | 4/4 通过 | `npm test`：MP3 标签、HTTP 生命周期、上传限制与损坏恢复、并发写入分别 ok，`pass 4 / fail 0` |
| 插件安装 | 已应用 | `plugin_manager install_bundle` → `application: applied`、`warnings: []` |
| 实时 slot 注册（更名后） | 通过 | `cordis_inspect`：`sidebar.panellist` occupant `dsh-music-box` order 35 active；`main` occupant key `dsh-music-box` active |
| 实时页面使用证据 | 观察通过（用户数据） | `data/state.json`：10 首 MP3、10 首 durationSec 非空、`revision: 20`；10 个音频文件；随后重载插件后仍为 10 个文件、revision 20、updatedAt 不再因加载而改变 |
| 独立实时交互 / 视觉验证 | 未完成（环境不可达） | `cua.getApp` 对 Chrome 与 DeepSeek Harness 多次超时（15–120 s），未取得可操作窗口、截图或点击证据。未验证：实际出声、点击播放/暂停/进度/循环、歌单与弹窗交互、拖拽上传、移动端视觉和明暗主题对比。 |

自动化测试不修改 `data/`；测试均在系统临时目录创建独立存储并在结束后清理。实时库中的 10 首用户 MP3 未被本插件开发流程改动。

## 评审与修复

UX 评审（只读子代理）未发现 P0；P1 全部处理：随机播放下重复关闭仍会继续、上一首随机乱跳（改为随机遍历 + 历史回退）；搜索时重排错位（按可见邻居交换）；快速连续重排丢失（同步忙碌锁 + 按钮禁用）；批量成员重试卡死（删除成员改为幂等）；窄屏丢失静音和导入按钮名称；危险按钮悬停对比度。P2 中已处理弹窗焦点陷阱、从歌曲直接新建歌单时自动加入当前歌曲、英文错误本地化、删除当前歌曲保留队列并续播；逐字节上传进度/取消和明暗主题实测仍待后续处理。

## 用户反馈修复（2026-12-19 10:00 左右）

- 问题：底部播放按钮黑色方块内看不见图标，上一首/下一首灰暗；界面出现两个“导入 MP3”按钮。
- 根因：`.dmp-root button { color: inherit; }` 权重高于单类 `.dmp-play-big` / `.dmp-icon-btn`，把图标前景色覆盖成继承色；中心播放按钮因此出现与背景同色的前景。
- 修复：删除该全局颜色覆盖；给播放器图标显式使用主文本色，禁用态不透明度由 0.35 提高到 0.48；激活的随机/循环按钮加品牌色淡底；中心播放按钮提升为 `.dmp-root .dmp-play-big` 并放大到 38px、图标 20px；新增独立“停止”按钮（方形图标）与 `rt.stop()`。
- 去除重复入口：删除音乐库标题区与空状态内的导入按钮，只保留页头右上角的“导入 MP3”；空状态文案改为引导点击右上角按钮或拖拽文件。
- 验证：`node --check client.js` 通过；重跑 `npm test` 通过（144 个双语字典键、4/4 主机测试）；`plugin_manager.set_plugin(enabled:true)` 返回 `application: applied` 触发重载。桌面控制仍超时，修复后的实际渲染/点击未由本会话截图确认。

## 更名发布准备（2026-12-19）

- 用户选定发布包名 `dsh-music-box`。
- 已统一修改：`package.json` 的 `name`；`cordis.patch.yml` 的行 id 与包名；`client.js` 的模块 loader id、`API` 前缀、locale 命名空间、`PANEL_ID`、effect 标签和偏好键（读取时兼容旧键 `dsh-music-player:prefs:v1`）；`lib/http.js` 的 `/api/dsh-music-box` 路由、令牌头 `x-dsh-music-box-token` 和 health 名称；Host 日志/effect 名称；测试与检查脚本；README 与计划文档。
- 工作区目录继续保持 `D:\dshworkspace\dsh-music-player`，以免移动用户的 `data/`；发布包名与目录名不要求一致。
- 安装切换：`plugin_manager.remove_bundle('dsh-music-player')` → `install_bundle('D:\dshworkspace\dsh-music-player')`，返回 `application: applied`、`warnings: []`，新包 `dsh-music-box@1.0.0`。
- 验证：`npm test` 通过（`dsh-music-box@1.0.0`、144 个双语键、4/4 主机测试）；`npm pack --dry-run` 生成 `dsh-music-box@1.0.0` 的 14 个文件且不含 `data/`；实时 slot 仅显示 `dsh-music-box` 为 active；实时库仍为 `tracks=10 / audioFiles=10 / revision=20`，`updatedAt` 未因重装而变化。
- 清理说明：profile 的 `node_modules/dsh-music-player` 是旧安装遗留的符号链接，删除时被系统拒绝（访问被拒）；它已不在 profile 的依赖列表或插件表中，不会加载。下次有权限时可手动移除该孤立链接。
- 1.0.0 随后已发布到 npm 并创建/推送到公开 GitHub 仓库；1.0.1 收尾见下节。

## 发布收尾与市场提交（2026-12-19）

- 补齐 `package.json`：`version: 1.0.1`、`author`、`repository`、`homepage`、`bugs`；`scripts/check.mjs` 增加这些字段的断言。
- 宿主认证：`lib/http.js` 的 `createMusicHandler` 增加 fail-closed 的 `admission` 门（未提供时返回 503）。`index.js` 通过 `ctx.inject(['connection', 'connection.authentication'])` 获取宿主认证：优先 `connection.admit`（绝对 URL、Host/Origin、socket、浏览器登录校验），兼容旧版 `connection.requestRejection`；同时保留同源 Origin 校验与每次宿主重启生成的随机操作令牌。新增 401/403/503 拒绝与认证缺失失败关闭的测试。
- 数据目录：`resolveDataDir` 对 npm 安装版默认使用 `$DSH_HOME/music-box`（未设置时为 `~/.dsh/music-box`），可用 `DSH_MUSIC_BOX_DATA_DIR` 或配置 `dataDir` 覆盖；存在 `<插件目录>/data/state.json` 的本地/旧安装继续使用原目录，避免丢失已有歌曲。
- HMR 令牌轮换：`client.js` 的请求遇到 `403 forbidden_token` 时重新读取 `/state` 获取新令牌并重试一次。
- 测试：`npm test` → 静态检查通过（145 双语键、图标、主题令牌、客户端语法），5/5 主机测试通过（含宿主认证拒绝和失败关闭）。`npm pack --dry-run`：14 个文件、`dsh-music-box@1.0.1`。
- 发布：`npm publish --registry=https://registry.npmjs.org/ --access public` 成功；npm 显示 `1.0.1` 为 `latest`，repository 元数据已包含；干净目录 `npm install dsh-music-box@1.0.1` 成功，`index.js`/`client.js` 语法检查通过。
- GitHub：commit `f3c7288e7b03b094ab50b8d2de48e4e121334e50`（`Harden host admission and prepare 1.0.1 release`）已推送 `main`，标签 `v1.0.1` 已推送。
- 实时验证（DSH `0.3.0-rc.4` Desktop）：宿主重载后页面可读取 10 首歌曲；点击播放进入“正在播放”，进度推进到 0:05，点击停止回到 0:00；新建临时歌单“验收临时歌单”，添加 2 首歌曲、上移排序、删除歌单；操作后音乐库仍为 10 首、0 个歌单（用户数据保持）。首次发现 HMR 后旧令牌导致创建歌单 403，随后在客户端增加自动刷新令牌重试并经 HMR 重新验证通过。
- 市场提交：向 Open Plugin Market（`polang233/dsh-plugin-index`）创建收录申请 [#1202](https://github.com/polang233/dsh-plugin-index/issues/1202)（open，等待维护者审核）。
- dsh-market 目录提交：创建 fork `rhinewg/awesome-dsh-plugin`，在分支 `add-dsh-music-box` 仅新增 `data/plugins/rhinewg__dsh-music-box.yml`（category `ui`，中英文描述）；本地 `npm ci` 后运行 `node scripts/generate-readme.mjs` 校验通过，并回退生成的两个 README，只保留一个条目文件；已创建 PR [#24530](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24530)（open，CI 检查中）。
- 仍未逐项实时验证：实际扬声器出声、拖动进度/音量、上一首/下一首、随机/循环按钮、拖拽导入、歌曲编辑/删除弹窗、明暗主题与窄屏视觉；市场审核结果等待维护者。

## 多格式音频支持（1.1.0，2026-12-21）

- 目标：把插件从“仅 MP3”扩展到常用音频格式 MP3 / FLAC / WAV / OGG / Opus / M4A，保持主机端零第三方依赖。
- 新增 `lib/audio-formats.js`：
  - 格式表 `AUDIO_FORMATS`（扩展名、MIME、标签）；存储扩展名即格式 id（`.mp3` / `.flac` / `.wav` / `.ogg` / `.opus` / `.m4a`）。
  - 魔数识别：`fLaC`、`RIFF`+`WAVE`、`OggS`（首包 `OpusHead` 区分 Opus）、ISO BMFF `ftyp`/`moov`/`mdat`、MP3 帧同步/ID3（复用 `mp3.js`）；扩展名白名单 + 内容嗅探双重校验，内容识别结果优先于扩展名。
  - 尽力而为标签解析：FLAC 元数据块 Vorbis Comment；OGG/Opus 页结构遍历 + `\x03vorbis`（7 字节）/`OpusTags`（8 字节）标记；WAV 按块步进（不加载音频数据）解析 LIST/INFO 与 bext，文本优先 UTF-8、回退 latin1；M4A 按 size 步进顶层 box 跳过 mdat，读取 moov/udta/meta/ilst 的 ©nam、©ART、©alb，`data` 子原子前导按 0/4/8 字节探测。所有解析失败均回退空标签（文件名兜底，可在界面修正）。
- `lib/music-store.js`：曲目记录新增 `format` 字段；`init()` 对无 `format` 的旧记录按 MP3 兼容读取；上传按格式落盘 `tracks/<id>.<ext>`；删除按记录格式清理对应文件；`audioFile()` 返回 `format`。旧数据无需迁移、文件不改动。
- `lib/http.js`：上传校验改为扩展名白名单（`.mp3` `.flac` `.wav` `.ogg` `.oga` `.opus` `.m4a` `.m4b` `.mp4`）+ 内容嗅探；音频流 `Content-Type` 按格式映射（audio/mpeg、audio/flac、audio/wav、audio/ogg、audio/mp4）。
- `client.js`：文件选择 `accept` 扩展全部受支持格式；拖拽/选择过滤改为扩展名白名单（`audio/*` MIME 兜底）；`importMp3`→`importAudio`、`toastImportNonMp3`→`toastImportUnsupported` 键改名，中英文案全部更新为通用音频措辞并列出支持格式。
- 测试：新增合成夹具构造器（FLAC 元数据块、WAV LIST/INFO、OGG 页、Opus 页、M4A box 树）与 3 组测试——格式识别与标签解析、多格式上传/按格式流式播放/误导扩展名/删除清理、旧状态兼容；`npm test` 8/8 通过（含原 5 组）。过程中修复两个真实缺陷：Ogg Vorbis Comment 标记按 7 字节（而非 8 字节）跳读；WAV INFO 文本 UTF-8 优先解码。
- 版本 `1.1.0`；README / DETAIL / locale meta 同步更新。
- 发布收尾：新增 `CHANGELOG.md` 版本说明（并入 npm `files`）；`npm publish` 成功，npm latest 为 `dsh-music-box@1.1.0`；git 标签 `v1.1.0` 并推送 GitHub。
