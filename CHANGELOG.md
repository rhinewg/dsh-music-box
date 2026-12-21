# 变更日志

本文件记录项目的所有重要变更。版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)，格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。版本日期对应 npm 发布与 git 标签。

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
