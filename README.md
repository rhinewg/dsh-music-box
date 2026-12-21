# 音乐盒 · DSH 本地音乐播放器

一个带左侧栏入口的 DeepSeek Harness 插件：导入并播放本地音乐（MP3 / FLAC / WAV / OGG / Opus / M4A），管理音乐库，创建和修改播放列表。主机端零第三方依赖，界面使用 DSH 主题令牌和双语字典。

插件包名：`dsh-music-box`（本地开发目录仍为 `D:\dshworkspace\dsh-music-player`，便于保留已有歌曲数据）。

- npm：[dsh-music-box](https://www.npmjs.com/package/dsh-music-box)
- GitHub：[rhinewg/dsh-music-box](https://github.com/rhinewg/dsh-music-box)
- 版本历史：[CHANGELOG.md](./CHANGELOG.md)
- Open Plugin Market 收录申请：[issue #1202](https://github.com/polang233/dsh-plugin-index/issues/1202)（审核中）
- dsh-market / awesome-dsh-plugin 收录 PR：[#24530](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24530)（审核中）

![音乐盒图标](./icon.svg)

## 功能

- **本地音乐库**：支持 MP3 / FLAC / WAV / OGG / Opus / M4A；文件选择、多选导入、拖拽导入、按内容魔数识别格式并自动读取标题/艺术家/专辑（ID3、Vorbis Comment、RIFF INFO、iTunes 原子）、重复文件去重、搜索、按最近添加/标题/艺术家/时长排序。
- **歌曲管理**：编辑标题、艺术家和专辑；从音乐库删除（同时清理所有歌单引用和磁盘音频文件）。
- **播放列表管理**：新建、重命名、修改描述、删除；添加/移除歌曲；上移/下移调整顺序；歌单内搜索；歌单播放全部。
- **播放控制**：播放/暂停、停止、上一首/下一首、拖动进度、音量、静音、随机播放、列表循环、单曲循环。底部播放器的图标使用高对比前景色，激活的随机/循环模式带底色。
- **持久化**：音乐库和歌单保存在用户数据目录中；播放偏好保存在浏览器本地存储；播放不依赖网络。
- **界面**：左侧栏图标入口；主面板包含音乐库、歌单、底部播放器；支持窄屏布局、键盘操作、中英文界面。

## 环境

- 当前验证版本：DSH `0.3.0-rc.4`（Desktop / Web GUI）
- 插件声明：`engines.dsh = "^0.3.0-rc.4"`、Node.js `>= 22`
- 无需安装任何 npm 依赖，不需要构建步骤

## 安装

### 从 npm 安装（推荐）

```powershell
dsh plugin --profile desktop add dsh-music-box@1.1.0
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
npm test        # 或 node tests/music-player.test.js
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
  locale/              插件管理器显示元数据（zh / en）
  docs/                插件详情与开发计划
  scripts/check.mjs    无依赖静态检查
  tests/               主机端集成测试与合成音频夹具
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
| `PATCH /tracks/:id` | 修改标题/艺术家/专辑/时长 |
| `DELETE /tracks/:id` | 删除歌曲及音频文件 |
| `POST /playlists` | 新建播放列表 |
| `PATCH /playlists/:id` | 重命名/修改描述 |
| `DELETE /playlists/:id` | 删除播放列表 |
| `POST /playlists/:id/tracks` | 追加歌曲（自动跳过已存在项） |
| `PUT /playlists/:id/tracks` | 完整替换歌曲顺序 |
| `DELETE /playlists/:id/tracks/:trackId` | 从歌单移除歌曲 |

写请求（POST/PATCH/PUT/DELETE）需要请求头 `x-dsh-music-box-token: <token>`。

## 已知限制

- 只接受 MP3 / FLAC / WAV / OGG / Opus / M4A（扩展名白名单 + 内容魔数双重校验）；WMA、APE、MIDI 等浏览器无法直接播放的格式不受支持。
- 播放能力取决于浏览器解码器：现代 Chrome / Edge / Firefox 支持全部所列格式；Safari 对 OGG / Opus 支持有限，M4A / AAC 依赖系统编解码器。无法播放的文件会提示“无法播放”，不影响音乐库其余歌曲。
- 元数据为尽力而为解析：各格式只提取常见的标题/艺术家/专辑文本字段，不解析内嵌封面与歌词；解析失败时回退为文件名，可在界面中手动修正。
- 音乐库是单机单用户存储，不提供云同步或多设备共享。
- 同一首歌的文件内容按 SHA-256 去重；即使文件名不同也只会保留一份。
- 播放状态（队列/进度）不跨页面刷新恢复，刷新后显示为尚未播放；音量、静音、随机、循环和上次选中的页面/歌单会恢复。
- 大文件上传目前显示的是文件级进度（第 N / 总数个），没有逐字节上传进度和取消按钮。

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
