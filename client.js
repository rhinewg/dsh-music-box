window.__ModuleLoader__.load({
  id: "dsh-music-box",
  factory(require) {
    const React = require("react");
    const ReactDOM = require("react-dom");
    const h = React.createElement;
    const { useState, useEffect, useRef, useMemo, useId, useSyncExternalStore } = React;

    const API = "/api/dsh-music-box";
    const NS = "dsh-music-box";
    const PANEL_ID = "dsh-music-box";
    const PREF_KEY = "dsh-music-box:prefs:v1";
    const LEGACY_PREF_KEY = "dsh-music-player:prefs:v1";
    const DEFAULT_MAX_UPLOAD = 256 * 1024 * 1024;
    const SUPPORTED_IMPORT_EXTENSIONS = [".mp3", ".flac", ".wav", ".ogg", ".oga", ".opus", ".m4a", ".m4b", ".mp4"];
    const REPEAT_MODES = ["off", "all", "one"];
    const ERROR_DETAIL_KEYS = {
      invalid_input: "serverErrorInvalidInput",
      invalid_json: "serverErrorInvalidInput",
      bad_request: "serverErrorInvalidInput",
      not_found: "serverErrorNotFound",
      invalid_file: "serverErrorInvalidFile",
      file_too_large: "serverErrorFileTooLarge",
      unsupported_media: "serverErrorUnsupportedMedia",
      empty_file: "serverErrorUnsupportedMedia",
      payload_too_large: "serverErrorTooLarge",
      forbidden_host: "serverErrorForbidden",
      forbidden_origin: "serverErrorForbidden",
      forbidden_token: "serverErrorForbidden",
      authentication_required: "serverErrorAuth",
      forbidden: "serverErrorForbidden",
      admission_unavailable: "serverErrorAuth",
      range_not_satisfiable: "serverErrorGeneric",
      internal_error: "serverErrorGeneric",
    };

    /**
     * Parse M3U / M3U8 text into entries (pure, no I/O). Tolerates the
     * #EXTM3U header, #EXTINF metadata, # comments, blank lines and CRLF.
     * Returns [{ duration, title, path }]; duration is seconds (> 0) or null
     * when unknown, title is the #EXTINF title ("" when absent), path is the
     * raw reference line (file path, relative path or URL).
     */
    function parseM3u(text) {
      const entries = [];
      const lines = String(text == null ? "" : text).split(/\r?\n/);
      let pending = null;
      for (const raw of lines) {
        const line = raw.trim();
        if (!line) continue;
        if (line.startsWith("#EXTM3U")) continue;
        if (line.toUpperCase().startsWith("#EXTINF")) {
          const colon = line.indexOf(":");
          const afterColon = colon === -1 ? "" : line.slice(colon + 1);
          const comma = afterColon.indexOf(",");
          const meta = comma === -1 ? afterColon : afterColon.slice(0, comma);
          const title = comma === -1 ? "" : afterColon.slice(comma + 1).trim();
          const match = meta.trim().match(/^(-?\d+(?:\.\d+)?)/);
          const seconds = match ? Number(match[1]) : NaN;
          pending = { duration: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : null, title };
          continue;
        }
        if (line.startsWith("#")) continue;
        entries.push({ duration: pending ? pending.duration : null, title: pending ? pending.title : "", path: line });
        pending = null;
      }
      return entries;
    }

    /** Case-insensitive basename key for a path/URL reference (matching aid). */
    function referenceKey(path) {
      let ref = String(path == null ? "" : path).trim();
      ref = ref.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*\//i, "");
      ref = ref.split(/[?#]/)[0];
      const parts = ref.split(/[\\/]/);
      return (parts[parts.length - 1] || "").trim().toLocaleLowerCase();
    }

    /**
     * Match parsed M3U entries against library tracks by basename. Returns
     * { matchedIds, matched, unmatched }: matchedIds keeps entry order and is
     * deduplicated (first track wins per key); unmatched lists title-or-path
     * for entries with no library match.
     */
    function matchEntries(entries, tracks) {
      const byKey = new Map();
      for (const track of tracks || []) {
        const key = referenceKey(track.originalName || track.title || "");
        if (key && !byKey.has(key)) byKey.set(key, track.id);
      }
      const matchedIds = [];
      const seen = new Set();
      const unmatched = [];
      for (const entry of entries || []) {
        const id = byKey.get(referenceKey(entry.path));
        if (id && !seen.has(id)) {
          seen.add(id);
          matchedIds.push(id);
        } else if (!id) {
          unmatched.push(entry.title || entry.path);
        }
      }
      return { matchedIds, matched: matchedIds.length, unmatched };
    }

  /** Returns true when a parsed M3U entry path is an http(s) URL. */
    function isRemoteEntry(path) {
      return /^https?:\/\//i.test(String(path == null ? "" : path).trim());
    }

    const ZH = {
      brand: "音乐盒",
      brandSubtitle: "本地音频 · 播放列表",
      navTitle: "音乐盒",
      importAudio: "导入音频",
      remoteBadge: "网络",
      addRemoteStream: "添加网络流",
      addRemoteStreamHint: "粘贴音频直链 https://…",
      importM3u: "导入 M3U",
      lyricWidget: "歌词小部件",
      lyricView: "同步歌词",
      lyricClose: "关闭歌词",
      lyricEmpty: "这首歌还没有歌词（内嵌或侧车 .lrc）。",
      lyricNothingPlaying: "当前没有正在播放的歌曲。",
      lyricResume: "回到当前行",
      exportM3u: "导出 M3U",
      toastM3uImported: "已从 M3U 导入 {total} 首（{local} 首本地 + {remote} 首网络流）",
      toastM3uNoMatch: "M3U 中的歌曲都还不在音乐库里，未创建歌单",
      toastM3uEmpty: "M3U 文件中没有可解析的曲目",
      toastM3uExported: "已导出歌单：{name}",
      m3uDefaultName: "导入的播放列表",
      importing: "正在导入 {current} / {total}：{name}",
      loading: "正在读取音乐库…",
      loadErrorTitle: "音乐库暂时无法打开",
      loadErrorHint: "请确认 DSH 正在运行，然后重试。",
      retry: "重试",
      library: "全部音乐",
      playlists: "播放列表",
      newPlaylist: "新建播放列表",
      noPlaylists: "还没有播放列表",
      allTracks: "全部歌曲",
      librarySubtitle: "把喜欢的音乐收进这里，离线也能播放。",
      searchLibrary: "搜索歌曲、艺术家或专辑",
      searchPlaylist: "在歌单中搜索",
      sortRecent: "最近添加",
      sortTitle: "按标题排序",
      sortArtist: "按艺术家排序",
      sortDuration: "按时长排序",
      sortLabel: "排序方式",
      clearSearch: "清除搜索",
      emptyLibraryTitle: "把第一首音乐放进来",
      emptyLibraryBody: "点击右上角的「导入音频」，或直接把文件拖到这里。支持 MP3 / FLAC / WAV / OGG / Opus / M4A，歌曲只保存在这台电脑上。",
      dropHint: "支持多选，单个文件上限 {size}",
      dropOverlay: "松开鼠标即可导入音频",
      noResultsTitle: "没有找到匹配的歌曲",
      noResultsBody: "换个关键词试试，或清除搜索条件。",
      tableTrack: "歌曲",
      tableAlbum: "专辑",
      tableDuration: "时长",
      unknownArtist: "未知艺术家",
      addToPlaylist: "添加到播放列表",
      editTrack: "编辑歌曲信息",
      deleteTrack: "从音乐库删除",
      playAll: "播放全部",
      addSongs: "添加歌曲",
      editPlaylist: "编辑歌单信息",
      deletePlaylist: "删除播放列表",
      playlistEmptyTitle: "这个播放列表还是空的",
      playlistEmptyBody: "从音乐库挑选歌曲，排成你喜欢的顺序。",
      noPlaylistSelectedTitle: "还没有播放列表",
      noPlaylistSelectedBody: "新建一个播放列表，把不同心情的歌收在一起。",
      createFirstPlaylist: "新建第一个播放列表",
      createdHint: "创建后可以添加歌曲、重命名和调整顺序。",
      playlistNoDesc: "还没有描述，记录一下这个歌单的心情吧。",
      delete: "删除",
      cancel: "取消",
      save: "保存",
      saving: "正在保存…",
      create: "创建",
      creating: "正在创建…",
      close: "关闭",
      nameLabel: "歌单名称",
      namePlaceholder: "例如：通勤路上",
      descLabel: "描述（可选）",
      descPlaceholder: "这个歌单适合什么时候听？",
      titleLabel: "歌曲标题",
      artistLabel: "艺术家",
      albumLabel: "专辑",
      trackNumberLabel: "曲目号",
      yearLabel: "年份",
      genreLabel: "流派",
      titlePlaceholder: "输入歌曲标题",
      artistPlaceholder: "未知艺术家",
      albumPlaceholder: "未知专辑",
      titleRequired: "请输入歌曲标题",
      nameRequired: "请输入歌单名称",
      addToPlaylistTitle: "添加到播放列表",
      addToPlaylistHint: "可同时勾选多个歌单：",
      noPlaylistsInDialog: "还没有播放列表。先新建一个，再把这首歌放进去。",
      newPlaylistFirst: "新建播放列表",
      pickSongsTitle: "把歌曲添加到「{name}」",
      pickSongsSearch: "搜索音乐库",
      allAlreadyAdded: "音乐库里的歌都已经在这个播放列表里了。",
      selectAll: "全选",
      clearSelection: "取消全选",
      selectedCount: "已选 {count} 首",
      addSelected: "添加 {count} 首",
      addSelectedNone: "添加歌曲",
      noLibrarySongs: "音乐库里还没有歌曲，先去导入音乐吧。",
      selectTrack: "选择「{name}」",
      confirmDeleteTrackTitle: "从音乐库删除这首歌？",
      confirmDeleteTrackBody: "「{name}」的音频文件会一并删除，并从所有播放列表中移除。此操作无法撤销。",
      confirmDeletePlaylistTitle: "删除播放列表？",
      confirmDeletePlaylistBody: "「{name}」会被删除，但不会删除音乐库里的歌曲。",
      deleteTrackConfirm: "删除歌曲",
      deletePlaylistConfirm: "删除歌单",
      toastTrackSaved: "歌曲信息已更新",
      toastPlaylistCreated: "已创建播放列表「{name}」",
      toastPlaylistUpdated: "播放列表信息已更新",
      toastPlaylistDeleted: "播放列表已删除",
      toastTrackDeleted: "已从音乐库删除「{name}」",
      toastPlaylistsUpdated: "歌曲所在的播放列表已更新",
      toastSongsAdded: "已添加 {count} 首歌曲",
      toastRemovedFromPlaylist: "已从歌单移除「{name}」",
      toastReordered: "播放顺序已更新",
      toastImportDone: "已导入 {count} 首歌曲",
      toastImportDoneDup: "已导入 {count} 首，另有 {duplicates} 首已存在",
      toastImportFailed: "{count} 个文件导入失败：{detail}",
      toastImportUnsupported: "已忽略 {count} 个不支持的文件",
      toastFileTooLarge: "「{name}」超过 {size} 的单个文件上限",
      toastPlaybackError: "这首歌无法播放，文件可能已损坏或丢失。",
      toastEmptyPlay: "音乐库还是空的，先导入一首音乐吧。",
      toastAgentPlay: "智能体为你播放《{name}》",
      toastAgentPause: "智能体已暂停播放",
      toastAgentStop: "智能体已停止播放",
      toastAgentNext: "智能体已切到下一首",
      toastAgentPrevious: "智能体已切到上一首",
      toastGenericError: "操作没有完成，请重试。",
      serverErrorInvalidInput: "请检查填写的内容后重试。",
      serverErrorNotFound: "这项内容已不存在，请刷新后重试。",
      serverErrorInvalidFile: "只能导入 MP3 / FLAC / WAV / OGG / Opus / M4A 音频文件。",
      serverErrorFileTooLarge: "文件过大，请检查单个文件上限。",
      serverErrorUnsupportedMedia: "这个文件不是受支持的音频格式。",
      serverErrorTooLarge: "请求内容过大，请缩小后重试。",
      serverErrorForbidden: "本地安全校验未通过，请刷新 DSH 后重试。",
      serverErrorAuth: "需要先登录 DSH 或等待登录检查就绪后重试。",
      serverErrorGeneric: "音乐库暂时无法完成这个操作，请稍后重试。",
      errorPrefix: "操作失败：{message}",
      nowPlaying: "正在播放",
      playerRegion: "音乐播放器",
      notPlaying: "尚未播放",
      notPlayingHint: "从音乐库选择一首歌开始播放",
      play: "播放",
      pause: "暂停",
      stop: "停止",
      previous: "上一首",
      next: "下一首",
      shuffle: "随机播放",
      repeatOff: "列表循环：关闭",
      repeatAll: "列表循环：全部循环",
      repeatOne: "列表循环：单曲循环",
      mute: "静音",
      unmute: "取消静音",
      volume: "音量",
      progress: "播放进度",
      moveUp: "上移",
      moveDown: "下移",
      removeFromPlaylist: "从歌单移除",
      storedLocally: "本地保存 · {size}",
      storageLabel: "音乐库占用空间",
      player: "播放器",
      loadingTrack: "正在加载音频…",
      coverAlt: "歌单封面",
      playlistCover: "歌单",
      checked: "已选中",
      unchecked: "未选中",
      countOne: "{count} 首",
      countMany: "{count} 首",
      trackLabel: "第 {index} 首",
      dialogClose: "关闭对话框",
    };

    const EN = {
      brand: "Music box",
      brandSubtitle: "Local Audio · Playlists",
      navTitle: "Music box",
      importAudio: "Import audio",
      remoteBadge: "Web",
      addRemoteStream: "Add stream URL",
      addRemoteStreamHint: "Paste a direct audio URL https://…",
      importM3u: "Import M3U",
      lyricWidget: "Lyrics widget",
      lyricView: "Synced lyrics",
      lyricClose: "Close lyrics",
      lyricEmpty: "No lyrics for this track yet (embedded or sidecar .lrc).",
      lyricNothingPlaying: "Nothing is playing right now.",
      lyricResume: "Back to current line",
      exportM3u: "Export M3U",
      toastM3uImported: "Imported {total} tracks from M3U ({local} local + {remote} remote streams)",
      toastM3uNoMatch: "None of the M3U tracks are in your library yet — no playlist created",
      toastM3uEmpty: "No playable entries found in the M3U file",
      toastM3uExported: "Exported playlist: {name}",
      m3uDefaultName: "Imported playlist",
      importing: "Importing {current} of {total}: {name}",
      loading: "Loading your library…",
      loadErrorTitle: "Couldn’t open the music library",
      loadErrorHint: "Make sure DSH is running, then try again.",
      retry: "Retry",
      library: "All music",
      playlists: "Playlists",
      newPlaylist: "New playlist",
      noPlaylists: "No playlists yet",
      allTracks: "All tracks",
      librarySubtitle: "Keep your music here. It plays offline.",
      searchLibrary: "Search tracks, artists, or albums",
      searchPlaylist: "Search this playlist",
      sortRecent: "Recently added",
      sortTitle: "Title",
      sortArtist: "Artist",
      sortDuration: "Duration",
      sortLabel: "Sort by",
      clearSearch: "Clear search",
      emptyLibraryTitle: "Add your first track",
      emptyLibraryBody: "Use Import audio in the top-right corner, or drop files right here. MP3, FLAC, WAV, OGG, Opus and M4A are supported. Songs stay on this computer.",
      dropHint: "Multiple files supported, up to {size} each",
      dropOverlay: "Drop to import audio",
      noResultsTitle: "No matching tracks",
      noResultsBody: "Try another keyword, or clear the search.",
      tableTrack: "Track",
      tableAlbum: "Album",
      tableDuration: "Length",
      unknownArtist: "Unknown artist",
      addToPlaylist: "Add to playlist",
      editTrack: "Edit track info",
      deleteTrack: "Remove from library",
      playAll: "Play all",
      addSongs: "Add songs",
      editPlaylist: "Edit playlist",
      deletePlaylist: "Delete playlist",
      playlistEmptyTitle: "This playlist is empty",
      playlistEmptyBody: "Pick songs from your library and put them in your own order.",
      noPlaylistSelectedTitle: "No playlists yet",
      noPlaylistSelectedBody: "Create a playlist and gather songs for every mood.",
      createFirstPlaylist: "Create your first playlist",
      createdHint: "Once created, you can add songs, rename it, and reorder tracks.",
      playlistNoDesc: "No description yet. Add a note about this playlist’s mood.",
      delete: "Delete",
      cancel: "Cancel",
      save: "Save",
      saving: "Saving…",
      create: "Create",
      creating: "Creating…",
      close: "Close",
      nameLabel: "Playlist name",
      namePlaceholder: "e.g. Morning commute",
      descLabel: "Description (optional)",
      descPlaceholder: "When is this playlist for?",
      titleLabel: "Title",
      artistLabel: "Artist",
      albumLabel: "Album",
      trackNumberLabel: "Track number",
      yearLabel: "Year",
      genreLabel: "Genre",
      titlePlaceholder: "Enter a track title",
      artistPlaceholder: "Unknown artist",
      albumPlaceholder: "Unknown album",
      titleRequired: "Enter a track title",
      nameRequired: "Enter a playlist name",
      addToPlaylistTitle: "Add to playlists",
      addToPlaylistHint: "Select one or more playlists:",
      noPlaylistsInDialog: "You have no playlists yet. Create one, then add this song.",
      newPlaylistFirst: "New playlist",
      pickSongsTitle: "Add songs to “{name}”",
      pickSongsSearch: "Search library",
      allAlreadyAdded: "Every song in your library is already in this playlist.",
      selectAll: "Select all",
      clearSelection: "Clear selection",
      selectedCount: "{count} selected",
      addSelected: "Add {count}",
      addSelectedNone: "Add songs",
      noLibrarySongs: "Your library is empty. Import some audio first.",
      selectTrack: "Select “{name}”",
      confirmDeleteTrackTitle: "Remove this song from your library?",
      confirmDeleteTrackBody: "The audio file for “{name}” will be deleted and removed from every playlist. This cannot be undone.",
      confirmDeletePlaylistTitle: "Delete this playlist?",
      confirmDeletePlaylistBody: "“{name}” will be deleted. Songs in your library are not affected.",
      deleteTrackConfirm: "Remove song",
      deletePlaylistConfirm: "Delete playlist",
      toastTrackSaved: "Track info updated",
      toastPlaylistCreated: "Created playlist “{name}”",
      toastPlaylistUpdated: "Playlist info updated",
      toastPlaylistDeleted: "Playlist deleted",
      toastTrackDeleted: "Removed “{name}” from your library",
      toastPlaylistsUpdated: "Updated the song’s playlists",
      toastSongsAdded: "Added {count} songs",
      toastRemovedFromPlaylist: "Removed “{name}” from the playlist",
      toastReordered: "Play order updated",
      toastImportDone: "Imported {count} songs",
      toastImportDoneDup: "Imported {count}; {duplicates} already in your library",
      toastImportFailed: "{count} files failed to import: {detail}",
      toastImportUnsupported: "Ignored {count} unsupported files",
      toastFileTooLarge: "“{name}” is larger than the {size} per-file limit",
      toastPlaybackError: "This track could not be played. The file may be damaged or missing.",
      toastEmptyPlay: "Your library is empty. Import a track first.",
      toastAgentPlay: "Agent is playing \"{name}\" for you",
      toastAgentPause: "Agent paused playback",
      toastAgentStop: "Agent stopped playback",
      toastAgentNext: "Agent moved to the next track",
      toastAgentPrevious: "Agent went back to the previous track",
      toastGenericError: "That didn’t work. Please try again.",
      serverErrorInvalidInput: "Check the entered text and try again.",
      serverErrorNotFound: "That item no longer exists. Refresh and try again.",
      serverErrorInvalidFile: "Only MP3 / FLAC / WAV / OGG / Opus / M4A audio files can be imported.",
      serverErrorFileTooLarge: "This file is too large. Check the per-file upload limit.",
      serverErrorUnsupportedMedia: "This file is not a supported audio format.",
      serverErrorTooLarge: "The request is too large. Try a smaller input.",
      serverErrorForbidden: "The local security check blocked this change. Refresh DSH and try again.",
      serverErrorAuth: "Sign in to DSH or wait for its login check to become ready, then try again.",
      serverErrorGeneric: "The music library could not complete this operation.",
      errorPrefix: "Something went wrong: {message}",
      nowPlaying: "Now playing",
      playerRegion: "Music player",
      notPlaying: "Nothing playing",
      notPlayingHint: "Pick a song from your library to start",
      play: "Play",
      pause: "Pause",
      stop: "Stop",
      previous: "Previous",
      next: "Next",
      shuffle: "Shuffle",
      repeatOff: "Repeat: off",
      repeatAll: "Repeat: all",
      repeatOne: "Repeat: one",
      mute: "Mute",
      unmute: "Unmute",
      volume: "Volume",
      progress: "Playback progress",
      moveUp: "Move up",
      moveDown: "Move down",
      removeFromPlaylist: "Remove from playlist",
      storedLocally: "Stored locally · {size}",
      storageLabel: "Library storage",
      player: "Player",
      loadingTrack: "Loading audio…",
      coverAlt: "Playlist cover",
      playlistCover: "Playlist",
      checked: "Selected",
      unchecked: "Not selected",
      countOne: "{count} track",
      countMany: "{count} tracks",
      trackLabel: "Track {index}",
      dialogClose: "Close dialog",
    };

    const STYLES = `
      .dmp-root {
        height: 100%;
        min-height: 0;
        display: flex;
        flex-direction: column;
        position: relative;
        overflow: hidden;
        container-type: inline-size;
        background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        font-size: 13px;
        line-height: 1.45;
        -webkit-font-smoothing: antialiased;
      }
      .dmp-root *, .dmp-root *::before, .dmp-root *::after { box-sizing: border-box; }
      .dmp-root button, .dmp-root input, .dmp-root select, .dmp-root textarea { font: inherit; }
      .dmp-root button:focus-visible, .dmp-root input:focus-visible, .dmp-root select:focus-visible, .dmp-root textarea:focus-visible,
      .dmp-modal button:focus-visible, .dmp-modal input:focus-visible, .dmp-modal select:focus-visible, .dmp-modal textarea:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary);
        outline-offset: 2px;
      }
      .dmp-icon-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 30px;
        height: 30px;
        flex: none;
        padding: 0;
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: var(--dsw-alias-label-secondary);
        cursor: pointer;
        transition: background .15s ease, color .15s ease;
      }
      .dmp-icon-btn:hover:not(:disabled) {
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-primary);
      }
      .dmp-icon-btn:disabled { opacity: .35; cursor: default; }
      .dmp-icon-btn.is-active { color: var(--dsw-alias-brand-primary); }
      .dmp-icon-btn.is-danger:hover:not(:disabled) { color: var(--dsw-alias-state-error-primary); }
      .dmp-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        height: 34px;
        padding: 0 14px;
        border: 1px solid var(--dsw-alias-border-l2);
        border-radius: 9px;
        background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-primary);
        font-weight: 550;
        white-space: nowrap;
        cursor: pointer;
        transition: background .15s ease, border-color .15s ease, opacity .15s ease;
      }
      .dmp-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l2); }
      .dmp-btn:disabled { opacity: .45; cursor: not-allowed; }
      .dmp-btn.dmp-primary {
        border-color: var(--dsw-alias-brand-primary);
        background: var(--dsw-alias-brand-primary);
        color: var(--dsw-alias-bg-base);
      }
      .dmp-btn.dmp-primary:hover:not(:disabled) {
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 88%, var(--dsw-alias-label-primary));
        border-color: var(--dsw-alias-brand-primary);
      }
      .dmp-btn.dmp-danger {
        border-color: var(--dsw-alias-state-error-primary);
        background: var(--dsw-alias-state-error-primary);
        color: var(--dsw-alias-bg-base);
      }
      .dmp-btn.dmp-danger:hover:not(:disabled) {
        border-color: var(--dsw-alias-state-error-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 88%, var(--dsw-alias-label-primary));
        color: var(--dsw-alias-bg-base);
      }
      .dmp-btn.dmp-soft-danger { color: var(--dsw-alias-state-error-primary); }
      .dmp-btn.dmp-soft-danger:hover:not(:disabled) {
        border-color: var(--dsw-alias-state-error-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, var(--dsw-alias-bg-layer-1));
      }
      .dmp-btn.dmp-ghost { background: transparent; border-color: transparent; }
      .dmp-btn.dmp-ghost:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
      .dmp-btn.dmp-small { height: 30px; padding: 0 11px; font-size: 12px; border-radius: 8px; }
      .dmp-header {
        min-height: 66px;
        flex: none;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        padding: 0 24px;
        border-bottom: 1px solid var(--dsw-alias-border-l1);
        background: var(--dsw-alias-bg-base);
      }
      .dmp-brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
      .dmp-brand-mark {
        width: 38px;
        height: 38px;
        flex: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 11px;
        color: var(--dsw-alias-bg-base);
        background: linear-gradient(145deg, var(--dsw-alias-brand-primary), color-mix(in srgb, var(--dsw-alias-brand-primary) 62%, var(--dsw-alias-state-success-primary)));
      }
      .dmp-brand-text { min-width: 0; }
      .dmp-brand-title { font-size: 17px; font-weight: 680; letter-spacing: .01em; line-height: 1.2; }
      .dmp-brand-sub { margin-top: 3px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
      .dmp-header-actions { display: flex; align-items: center; gap: 10px; flex: none; }
      .dmp-body { flex: 1; min-height: 0; display: grid; grid-template-columns: 220px minmax(0, 1fr); }
      .dmp-nav {
        min-height: 0;
        display: flex;
        flex-direction: column;
        gap: 18px;
        padding: 18px 12px 14px;
        border-right: 1px solid var(--dsw-alias-border-l1);
        background: var(--dsw-alias-bg-layer-1);
        overflow: hidden;
      }
      .dmp-nav-main { display: flex; flex-direction: column; gap: 3px; }
      .dmp-nav-section { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 6px; }
      .dmp-nav-heading {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 0 8px 0 10px;
        color: var(--dsw-alias-label-secondary);
        font-size: 11.5px;
        font-weight: 650;
        letter-spacing: .04em;
        text-transform: uppercase;
      }
      .dmp-nav-list { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 3px; padding-right: 2px; scrollbar-width: thin; }
      .dmp-nav-empty { margin: 0; padding: 8px 10px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
      .dmp-nav-item {
        width: 100%;
        display: flex;
        align-items: center;
        gap: 9px;
        padding: 9px 10px;
        border: 0;
        border-radius: 9px;
        background: transparent;
        color: var(--dsw-alias-label-secondary);
        text-align: left;
        cursor: pointer;
        transition: background .15s ease, color .15s ease;
      }
      .dmp-nav-item:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
      .dmp-nav-item.is-active {
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-primary);
        font-weight: 620;
      }
      .dmp-nav-item.is-active > .dmp-icon { color: var(--dsw-alias-brand-primary); }
      .dmp-nav-item-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dmp-nav-item-count { flex: none; font-size: 11px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
      .dmp-nav-dot {
        width: 8px; height: 8px; flex: none; border-radius: 50%;
        background: linear-gradient(145deg, var(--dsw-alias-brand-primary), var(--dsw-alias-state-success-primary));
      }
      .dmp-nav-foot {
        display: flex; align-items: center; gap: 8px;
        margin-top: auto; padding: 10px 10px 2px;
        border-top: 1px solid var(--dsw-alias-border-l1);
        color: var(--dsw-alias-label-secondary);
        font-size: 11.5px;
      }
      .dmp-content { min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--dsw-alias-bg-base); }
      .dmp-scroll { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; scrollbar-width: thin; scrollbar-color: var(--dsw-alias-border-l2) transparent; }
      .dmp-content-head {
        display: flex; align-items: flex-end; justify-content: space-between;
        gap: 16px; flex-wrap: wrap;
        padding: 22px 26px 16px;
      }
      .dmp-heading { min-width: 0; }
      .dmp-h1 { margin: 0; font-size: 23px; line-height: 1.25; font-weight: 680; letter-spacing: -.01em; }
      .dmp-subtitle { margin: 6px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12.5px; }
      .dmp-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 0 26px 14px; }
      .dmp-search { position: relative; flex: 1 1 220px; max-width: 380px; min-width: 170px; }
      .dmp-search > .dmp-icon { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); color: var(--dsw-alias-label-secondary); pointer-events: none; }
      .dmp-input {
        width: 100%;
        height: 36px;
        padding: 0 12px;
        border: 1px solid var(--dsw-alias-border-l2);
        border-radius: 9px;
        background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary);
      }
      .dmp-input::placeholder { color: var(--dsw-alias-label-secondary); opacity: .78; }
      .dmp-input:focus { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent); outline: none; }
      .dmp-search .dmp-input { padding-left: 35px; padding-right: 34px; }
      .dmp-search-clear { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); width: 28px; height: 28px; }
      .dmp-select {
        height: 36px;
        padding: 0 30px 0 11px;
        border: 1px solid var(--dsw-alias-border-l2);
        border-radius: 9px;
        background-color: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary);
        cursor: pointer;
      }
      .dmp-toolbar-spacer { flex: 1; }
      .dmp-track-badge { flex: none; margin-left: 6px; padding: 1px 6px; border-radius: 999px; background: rgba(128, 128, 128, 0.18); font-size: 10px; line-height: 1.4; vertical-align: middle; }
      .dmp-remote-input { width: 200px; }
      .dmp-summary { color: var(--dsw-alias-label-secondary); font-size: 12px; white-space: nowrap; }
      .dmp-list-pad { padding: 0 26px 24px; }
      .dmp-list-header, .dmp-library-row {
        display: grid;
        grid-template-columns: 36px minmax(0, 2fr) minmax(0, 1.1fr) 64px 108px;
        align-items: center;
        column-gap: 10px;
      }
      .dmp-list-header {
        position: sticky; top: 0; z-index: 2;
        height: 34px;
        padding: 0 10px;
        border-bottom: 1px solid var(--dsw-alias-border-l1);
        background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-secondary);
        font-size: 11px;
        font-weight: 620;
        letter-spacing: .04em;
      }
      .dmp-track-list { display: flex; flex-direction: column; gap: 2px; padding-top: 6px; }
      .dmp-lyric-view { display: flex; flex-direction: column; height: 100%; min-height: 0; padding: 10px 12px; }
      .dmp-lyric-view-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding-bottom: 8px; }
      .dmp-lyric-view-title { font-size: 15px; font-weight: 600; }
      .dmp-lyric-view-artist { font-size: 12px; opacity: .65; }
      .dmp-lyric-view-head-actions { display: flex; align-items: center; gap: 6px; }
      .dmp-lyric-pane { flex: 1; min-height: 0; overflow-y: auto; }
      .dmp-lyric-lines { display: flex; flex-direction: column; gap: 10px; padding: 40px 6px 45vh; }
      .dmp-lyric-line {
        display: block; width: 100%; text-align: left; border: 0; background: none; cursor: pointer;
        font: inherit; font-size: 15px; line-height: 1.6; color: inherit;
        padding: 2px 6px; border-radius: 6px; opacity: .55; transition: opacity .15s;
      }
      .dmp-lyric-line:hover { opacity: .9; }
      .dmp-lyric-line.is-current { opacity: 1; font-size: 19px; font-weight: 600; }
      .dmp-lyric-plain { font-size: 14px; line-height: 1.8; white-space: pre-wrap; padding: 6px; }
      .dmp-now-lyric { margin-top: 2px; font-size: 12px; opacity: .7; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .dmp-library-row {
        min-height: 58px;
        padding: 5px 10px;
        border-radius: 10px;
        transition: background .12s ease;
      }
      .dmp-library-row:hover { background: var(--dsw-alias-bg-layer-1); }
      .dmp-library-row.is-current { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, var(--dsw-alias-bg-base)); }
      .dmp-index-btn {
        width: 32px; height: 32px; padding: 0; border: 0; border-radius: 8px;
        display: inline-flex; align-items: center; justify-content: center;
        background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer;
        font-variant-numeric: tabular-nums; font-size: 12px;
      }
      .dmp-index-btn:hover { color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); }
      .dmp-index-play { display: none; }
      .dmp-library-row:hover .dmp-index-play { display: inline-flex; }
      .dmp-library-row:hover .dmp-index-num { display: none; }
      .dmp-track-main { min-width: 0; display: flex; align-items: center; gap: 10px; }
      .dmp-track-art {
        position: relative;
        width: 38px; height: 38px; flex: none; border-radius: 8px;
        display: inline-flex; align-items: center; justify-content: center;
        color: var(--dsw-alias-label-secondary);
        background: var(--dsw-alias-bg-layer-2);
        border: 1px solid var(--dsw-alias-border-l1);
      }
      .dmp-library-row.is-current .dmp-track-art {
        color: var(--dsw-alias-brand-primary);
        border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, var(--dsw-alias-border-l1));
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, var(--dsw-alias-bg-layer-1));
      }
      .dmp-track-art-img {
        position: absolute; inset: 0; width: 100%; height: 100%;
        object-fit: cover; border-radius: inherit;
      }
      .dmp-track-text { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .dmp-track-title-btn {
        display: block; max-width: 100%; padding: 0; border: 0; background: transparent;
        color: var(--dsw-alias-label-primary); font-weight: 590; text-align: left; cursor: pointer;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .dmp-track-title-btn:hover { color: var(--dsw-alias-brand-primary); }
      .dmp-track-artist { color: var(--dsw-alias-label-secondary); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .dmp-col-album { color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .dmp-col-duration { color: var(--dsw-alias-label-secondary); font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .dmp-row-actions { display: flex; justify-content: flex-end; align-items: center; gap: 2px; }
      .dmp-row-actions .dmp-icon-btn { width: 30px; height: 30px; }
      .dmp-eq { display: inline-flex; align-items: flex-end; justify-content: center; gap: 2px; width: 16px; height: 14px; }
      .dmp-eq > span { display: block; width: 3px; border-radius: 2px; background: var(--dsw-alias-brand-primary); transform-origin: bottom; height: 100%; transform: scaleY(.45); }
      .dmp-eq > span:nth-child(2) { transform: scaleY(.8); }
      .dmp-eq > span:nth-child(3) { transform: scaleY(.6); }
      .dmp-eq.is-playing > span { animation: dmp-eq-bounce .8s ease-in-out infinite; }
      .dmp-eq.is-playing > span:nth-child(2) { animation-delay: -.25s; }
      .dmp-eq.is-playing > span:nth-child(3) { animation-delay: -.5s; }
      @keyframes dmp-eq-bounce { 0%, 100% { transform: scaleY(.35); } 50% { transform: scaleY(1); } }
      .dmp-empty {
        margin: 22px 26px; padding: 38px 24px 40px;
        border: 1px dashed var(--dsw-alias-border-l2);
        border-radius: 16px;
        background: var(--dsw-alias-bg-layer-1);
        text-align: center;
      }
      .dmp-empty-icon {
        width: 64px; height: 64px; margin: 0 auto 16px;
        display: flex; align-items: center; justify-content: center;
        border-radius: 18px;
        color: var(--dsw-alias-brand-primary);
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, var(--dsw-alias-bg-layer-2));
      }
      .dmp-empty-title { margin: 0; font-size: 17px; font-weight: 660; }
      .dmp-empty-body { max-width: 420px; margin: 7px auto 18px; color: var(--dsw-alias-label-secondary); line-height: 1.65; font-size: 12.5px; }
      .dmp-empty-hint { margin: 10px 0 0; color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
      .dmp-empty-actions { display: flex; justify-content: center; flex-wrap: wrap; gap: 8px; }
      .dmp-center-state { flex: 1; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 12px; padding: 36px; text-align: center; color: var(--dsw-alias-label-secondary); }
      .dmp-spinner {
        width: 24px; height: 24px; border-radius: 50%;
        border: 2.5px solid var(--dsw-alias-border-l2);
        border-top-color: var(--dsw-alias-brand-primary);
        animation: dmp-spin .8s linear infinite;
      }
      @keyframes dmp-spin { to { transform: rotate(360deg); } }
      .dmp-playlist-cover {
        position: relative; overflow: hidden;
        width: 112px; height: 112px; flex: none;
        display: flex; align-items: center; justify-content: center;
        border-radius: 20px;
        color: var(--dsw-alias-bg-base);
        background: linear-gradient(140deg, var(--dsw-alias-brand-primary), color-mix(in srgb, var(--dsw-alias-brand-primary) 52%, var(--dsw-alias-state-success-primary)));
      }
      .dmp-playlist-cover::before, .dmp-playlist-cover::after {
        content: ""; position: absolute; border-radius: 50%;
        border: 1px solid color-mix(in srgb, var(--dsw-alias-bg-base) 25%, transparent);
      }
      .dmp-playlist-cover::before { width: 122px; height: 122px; left: -50px; top: -54px; }
      .dmp-playlist-cover::after { width: 74px; height: 74px; right: -26px; bottom: -30px; background: color-mix(in srgb, var(--dsw-alias-bg-base) 10%, transparent); }
      .dmp-playlist-cover > .dmp-icon { position: relative; z-index: 1; }
      .dmp-playlist-hero { display: flex; gap: 20px; align-items: flex-end; flex-wrap: wrap; padding: 24px 26px 16px; }
      .dmp-playlist-hero-info { min-width: 0; flex: 1; }
      .dmp-playlist-hero-title { margin: 0; font-size: 24px; line-height: 1.25; font-weight: 690; overflow-wrap: anywhere; }
      .dmp-playlist-desc { margin: 7px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12.5px; max-width: 560px; overflow-wrap: anywhere; }
      .dmp-playlist-meta { margin-top: 9px; color: var(--dsw-alias-label-secondary); font-size: 11.5px; letter-spacing: .01em; }
      .dmp-playlist-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
      .dmp-playlist-row {
        display: grid;
        grid-template-columns: 44px 28px minmax(0, 2fr) minmax(0, 1.1fr) 58px 36px;
        align-items: center; column-gap: 9px;
        min-height: 54px; padding: 4px 10px 4px 6px;
        border-radius: 10px;
      }
      .dmp-playlist-row:hover { background: var(--dsw-alias-bg-layer-1); }
      .dmp-playlist-row.is-current { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, var(--dsw-alias-bg-base)); }
      .dmp-reorder { display: flex; gap: 2px; }
      .dmp-reorder .dmp-icon-btn { width: 21px; height: 26px; border-radius: 6px; }
      .dmp-playlist-row .dmp-track-artist { font-size: 11.5px; }
      .dmp-player {
        flex: none; display: grid;
        grid-template-columns: minmax(170px, 1fr) minmax(270px, 1.65fr) minmax(110px, .7fr);
        align-items: center; gap: 18px;
        min-height: 86px; padding: 11px 22px;
        border-top: 1px solid var(--dsw-alias-border-l1);
        background: var(--dsw-alias-bg-layer-1);
      }
      .dmp-now { display: flex; align-items: center; gap: 11px; min-width: 0; }
      .dmp-now-cover {
        position: relative;
        width: 46px; height: 46px; flex: none; border-radius: 11px;
        display: inline-flex; align-items: center; justify-content: center;
        color: var(--dsw-alias-label-secondary);
        background: var(--dsw-alias-bg-layer-2);
        border: 1px solid var(--dsw-alias-border-l1);
      }
      .dmp-now-cover.has-track { color: var(--dsw-alias-bg-base); border-color: transparent; background: linear-gradient(140deg, var(--dsw-alias-brand-primary), color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, var(--dsw-alias-state-success-primary))); }
      .dmp-now-cover-img {
        position: absolute; inset: 0; width: 100%; height: 100%;
        object-fit: cover; border-radius: inherit;
      }
      .dmp-now-text { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
      .dmp-now-kicker { color: var(--dsw-alias-label-secondary); font-size: 10.5px; letter-spacing: .04em; text-transform: uppercase; }
      .dmp-now-title { font-weight: 620; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .dmp-now-artist { color: var(--dsw-alias-label-secondary); font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .dmp-controls { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
      .dmp-transport { display: flex; align-items: center; justify-content: center; gap: 6px; }
      .dmp-player .dmp-icon-btn { color: var(--dsw-alias-label-primary); }
      .dmp-player .dmp-icon-btn:disabled { opacity: .48; }
      .dmp-player .dmp-icon-btn.is-active {
        color: var(--dsw-alias-brand-primary);
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 13%, transparent);
      }
      .dmp-root .dmp-play-big {
        width: 38px; height: 38px; flex: none; padding: 0; border: 0; border-radius: 999px;
        display: inline-flex; align-items: center; justify-content: center;
        background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); cursor: pointer;
        transition: transform .12s ease, opacity .12s ease;
      }
      .dmp-play-big:hover:not(:disabled) { transform: scale(1.05); }
      .dmp-play-big:active:not(:disabled) { transform: scale(.97); }
      .dmp-play-big:disabled { opacity: .4; cursor: not-allowed; }
      .dmp-progress { display: flex; align-items: center; gap: 9px; min-width: 0; }
      .dmp-time { flex: none; width: 38px; color: var(--dsw-alias-label-secondary); font-size: 10.5px; font-variant-numeric: tabular-nums; text-align: center; }
      .dmp-range {
        -webkit-appearance: none; appearance: none;
        min-width: 0; flex: 1; height: 14px; margin: 0; padding: 0;
        background: transparent; cursor: pointer;
      }
      .dmp-range::-webkit-slider-runnable-track {
        height: 4px; border-radius: 999px;
        background: linear-gradient(to right, var(--dsw-alias-brand-primary) 0 var(--dmp-fill, 0%), var(--dsw-alias-border-l2) var(--dmp-fill, 0%) 100%);
      }
      .dmp-range::-moz-range-track { height: 4px; border-radius: 999px; background: var(--dsw-alias-border-l2); }
      .dmp-range::-moz-range-progress { height: 4px; border-radius: 999px; background: var(--dsw-alias-brand-primary); }
      .dmp-range::-webkit-slider-thumb {
        -webkit-appearance: none; appearance: none;
        width: 11px; height: 11px; margin-top: -3.5px; border-radius: 50%;
        border: 2px solid var(--dsw-alias-bg-layer-1); background: var(--dsw-alias-brand-primary);
      }
      .dmp-range::-moz-range-thumb { width: 9px; height: 9px; border-radius: 50%; border: 2px solid var(--dsw-alias-bg-layer-1); background: var(--dsw-alias-brand-primary); }
      .dmp-range:disabled { opacity: .45; cursor: default; }
      .dmp-volume { display: flex; align-items: center; justify-content: flex-end; gap: 8px; min-width: 0; }
      .dmp-volume .dmp-range { max-width: 96px; }
      .dmp-upload-bar {
        flex: none; display: flex; align-items: center; gap: 9px;
        padding: 8px 26px; border-bottom: 1px solid var(--dsw-alias-border-l1);
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, var(--dsw-alias-bg-base));
        color: var(--dsw-alias-label-secondary); font-size: 12px;
      }
      .dmp-upload-bar .dmp-spinner { width: 15px; height: 15px; border-width: 2px; }
      .dmp-upload-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dmp-drag-overlay {
        position: absolute; inset: 8px; z-index: 40; pointer-events: none;
        display: flex; align-items: center; justify-content: center;
        border: 2px dashed var(--dsw-alias-brand-primary); border-radius: 18px;
        background: color-mix(in srgb, var(--dsw-alias-bg-base) 86%, transparent);
        backdrop-filter: blur(3px);
      }
      .dmp-drag-card { display: flex; align-items: center; gap: 10px; color: var(--dsw-alias-brand-primary); font-weight: 650; font-size: 15px; }
      .dmp-toasts {
        position: absolute; right: 18px; bottom: 102px; z-index: 60;
        display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
        max-width: min(420px, calc(100% - 36px)); pointer-events: none;
      }
      .dmp-toast {
        pointer-events: auto; display: flex; align-items: flex-start; gap: 9px;
        max-width: 100%; padding: 10px 10px 10px 12px;
        border: 1px solid var(--dsw-alias-border-l2); border-left-width: 3px;
        border-radius: 10px;
        background: var(--dsw-alias-bg-overlay);
        box-shadow: 0 8px 24px color-mix(in srgb, var(--dsw-alias-label-secondary) 16%, transparent);
        color: var(--dsw-alias-label-primary); font-size: 12.5px;
      }
      .dmp-toast.is-success { border-left-color: var(--dsw-alias-state-success-primary); }
      .dmp-toast.is-error { border-left-color: var(--dsw-alias-state-error-primary); }
      .dmp-toast.is-warn { border-left-color: var(--dsw-alias-state-warn-primary); }
      .dmp-toast.is-info { border-left-color: var(--dsw-alias-brand-primary); }
      .dmp-toast-text { padding-top: 2px; overflow-wrap: anywhere; }
      .dmp-toast-close { width: 24px; height: 24px; flex: none; margin: -2px -2px 0 2px; }
      .dmp-modal-backdrop {
        position: fixed; inset: 0; z-index: 10000;
        display: flex; align-items: center; justify-content: center;
        padding: 24px;
        background: color-mix(in srgb, var(--dsw-alias-bg-base) 72%, transparent);
        backdrop-filter: blur(3px);
        color: var(--dsw-alias-label-primary);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        font-size: 13px; line-height: 1.45;
      }
      .dmp-modal-backdrop *, .dmp-modal-backdrop *::before, .dmp-modal-backdrop *::after { box-sizing: border-box; }
      .dmp-modal-backdrop button, .dmp-modal-backdrop input, .dmp-modal-backdrop textarea, .dmp-modal-backdrop select { font: inherit; }
      .dmp-modal {
        width: min(100%, var(--dmp-modal-width, 480px));
        max-height: min(86vh, 760px);
        display: flex; flex-direction: column;
        overflow: hidden;
        border: 1px solid var(--dsw-alias-border-l2); border-radius: 16px;
        background: var(--dsw-alias-bg-overlay);
        box-shadow: 0 24px 70px color-mix(in srgb, var(--dsw-alias-label-secondary) 22%, transparent);
        color: var(--dsw-alias-label-primary);
      }
      .dmp-modal-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 17px 16px 12px 20px; }
      .dmp-modal-title { margin: 0; font-size: 16px; font-weight: 660; overflow-wrap: anywhere; }
      .dmp-modal-content { min-height: 0; display: flex; flex-direction: column; }
      .dmp-modal-form { min-height: 0; display: flex; flex-direction: column; }
      .dmp-modal-body { min-height: 0; overflow-y: auto; padding: 2px 20px 10px; }
      .dmp-modal-footer { flex: none; display: flex; justify-content: flex-end; align-items: center; gap: 8px; padding: 13px 20px 17px; }
      .dmp-field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 13px; }
      .dmp-field-label { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
      .dmp-textarea { min-height: 74px; height: auto; padding: 9px 12px; resize: vertical; }
      .dmp-form-error { margin: 2px 0 8px; color: var(--dsw-alias-state-error-primary); font-size: 12px; overflow-wrap: anywhere; }
      .dmp-modal-hint { margin: 0 0 11px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.6; }
      .dmp-confirm-text { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.7; overflow-wrap: anywhere; }
      .dmp-check-list { display: flex; flex-direction: column; gap: 4px; max-height: 300px; overflow-y: auto; margin: 0 -6px 4px; padding: 0 6px; }
      .dmp-check-row {
        display: flex; align-items: center; gap: 10px;
        min-height: 42px; padding: 6px 8px; border-radius: 9px;
        cursor: pointer;
      }
      .dmp-check-row:hover { background: var(--dsw-alias-bg-layer-1); }
      .dmp-check-row input[type="checkbox"] { width: 16px; height: 16px; flex: none; margin: 0; accent-color: var(--dsw-alias-brand-primary); cursor: pointer; }
      .dmp-check-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 1px; }
      .dmp-check-title { font-weight: 560; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .dmp-check-sub { color: var(--dsw-alias-label-secondary); font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .dmp-check-count { flex: none; color: var(--dsw-alias-label-secondary); font-size: 11px; }
      .dmp-modal-tools { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
      .dmp-modal-tools .dmp-search { max-width: none; flex: 1; }
      .dmp-link-btn { padding: 0; border: 0; background: transparent; color: var(--dsw-alias-brand-primary); cursor: pointer; font-size: 12px; white-space: nowrap; }
      .dmp-link-btn:hover { text-decoration: underline; }
      .dmp-link-btn:disabled { color: var(--dsw-alias-label-secondary); opacity: .5; cursor: default; text-decoration: none; }
      .dmp-empty-inline { padding: 15px 4px 12px; color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 1.7; text-align: center; }
      .dmp-hidden-input { display: none; }

      @container (max-width: 760px) {
        .dmp-body { grid-template-columns: 1fr; grid-template-rows: auto minmax(0, 1fr); }
        .dmp-nav { flex-direction: row; align-items: center; gap: 8px; padding: 8px 10px; border-right: 0; border-bottom: 1px solid var(--dsw-alias-border-l1); overflow: visible; }
        .dmp-nav-main { flex-direction: row; flex: none; }
        .dmp-nav-section { flex-direction: row; align-items: center; flex: 1; min-width: 0; gap: 4px; }
        .dmp-nav-heading { padding: 0; flex: none; }
        .dmp-nav-heading > span { display: none; }
        .dmp-nav-list { flex-direction: row; align-items: center; overflow-x: auto; overflow-y: hidden; padding: 0; }
        .dmp-nav-empty { display: none; }
        .dmp-nav-item { width: auto; flex: none; padding: 7px 10px; white-space: nowrap; }
        .dmp-nav-item-count { display: none; }
        .dmp-nav-foot { display: none; }
        .dmp-player { grid-template-columns: minmax(0, 1fr) minmax(230px, 1.6fr) 36px; gap: 10px; padding: 10px 16px; }
        .dmp-volume { display: flex; gap: 0; }
        .dmp-volume .dmp-range { display: none; }
        .dmp-toasts { bottom: 96px; }
      }
      @container (max-width: 680px) {
        .dmp-list-header, .dmp-library-row { grid-template-columns: 36px minmax(0, 1fr) 54px 98px; }
        .dmp-library-row .dmp-col-album, .dmp-list-header .dmp-col-album { display: none; }
        .dmp-playlist-row { grid-template-columns: 44px 28px minmax(0, 1fr) 50px 36px; }
        .dmp-playlist-row .dmp-col-album { display: none; }
        .dmp-content-head, .dmp-playlist-hero { padding-left: 18px; padding-right: 18px; }
        .dmp-toolbar { padding-left: 18px; padding-right: 18px; }
        .dmp-list-pad { padding-left: 18px; padding-right: 18px; }
        .dmp-empty { margin-left: 18px; margin-right: 18px; }
        .dmp-upload-bar { padding-left: 18px; padding-right: 18px; }
      }
      @container (max-width: 560px) {
        .dmp-header { padding: 0 14px; min-height: 58px; gap: 8px; }
        .dmp-brand-mark { width: 34px; height: 34px; border-radius: 10px; }
        .dmp-brand-title { font-size: 15px; }
        .dmp-brand-sub { display: none; }
        .dmp-header-actions .dmp-import-label { display: none; }
        .dmp-header-actions .dmp-btn { width: 36px; padding: 0; }
        .dmp-playlist-cover { width: 78px; height: 78px; border-radius: 15px; }
        .dmp-playlist-hero { align-items: center; gap: 14px; padding-top: 18px; }
        .dmp-playlist-hero-title { font-size: 20px; }
        .dmp-player { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "now volume" "controls controls"; gap: 8px 10px; padding: 9px 14px 12px; min-height: 0; }
        .dmp-now { grid-area: now; }
        .dmp-volume { grid-area: volume; }
        .dmp-controls { grid-area: controls; }
        .dmp-now-cover { width: 38px; height: 38px; border-radius: 9px; }
        .dmp-now { gap: 9px; }
        .dmp-controls { gap: 4px; }
        .dmp-toasts { bottom: 142px; }
        .dmp-row-actions .dmp-icon-btn { width: 28px; }
        .dmp-content-head { padding-top: 17px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .dmp-eq.is-playing > span, .dmp-spinner { animation: none; }
        .dmp-root *, .dmp-modal-backdrop * { transition-duration: .01ms !important; }
      }
    `;

    function cx(...parts) {
      return parts.filter(Boolean).join(" ");
    }

    function createStore(initial) {
      let snapshot = initial;
      const listeners = new Set();
      return {
        get() { return snapshot; },
        set(patch) {
          snapshot = typeof patch === "function" ? patch(snapshot) : { ...snapshot, ...patch };
          for (const listener of [...listeners]) listener();
        },
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
    }

    function useStore(store) {
      return useSyncExternalStore(store.subscribe, store.get, store.get);
    }

    // Factory-scope store for global toasts (rendered by GlobalToasts in the
    // shell.overlay slot). Lives outside createRuntime so the overlay entry
    // can subscribe without depending on the current runtime instance.
    const globalToastStore = createStore([]);

    function formatTime(seconds) {
      if (seconds === null || seconds === undefined || seconds === "" || typeof seconds === "boolean") return "--:--";
      const n = Number(seconds);
      if (!Number.isFinite(n) || n < 0) return "--:--";
      const total = Math.floor(n);
      const minutes = Math.floor(total / 60);
      const remainder = total % 60;
      return `${minutes}:${String(remainder).padStart(2, "0")}`;
    }

    function formatBytes(bytes) {
      const n = Number(bytes) || 0;
      if (n < 1024) return `${n} B`;
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
      if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
      return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
    }

    function normalizeState(raw) {
      if (!raw || typeof raw !== "object") return { version: 1, revision: 0, tracks: [], playlists: [] };
      return {
        ...raw,
        revision: Number.isSafeInteger(raw.revision) ? raw.revision : 0,
        tracks: Array.isArray(raw.tracks) ? raw.tracks : [],
        playlists: Array.isArray(raw.playlists) ? raw.playlists : [],
      };
    }

    function clampNumber(value, min, max, fallback) {
      const n = Number(value);
      if (!Number.isFinite(n)) return fallback;
      return Math.min(max, Math.max(min, n));
    }

    // The remembered "last played" track + queue; restored paused after reload.
    function normalizeResume(raw) {
      if (!raw || typeof raw !== "object") return null;
      const trackId = typeof raw.trackId === "string" && raw.trackId ? raw.trackId : null;
      if (!trackId) return null;
      const queue = Array.isArray(raw.queue) ? raw.queue.filter((id) => typeof id === "string" && id) : [];
      return { trackId, queue };
    }

    function readPrefs() {
      let stored = {};
      try {
        const text = window.localStorage.getItem(PREF_KEY) ?? window.localStorage.getItem(LEGACY_PREF_KEY);
        if (text) stored = JSON.parse(text) || {};
      } catch {
        stored = {};
      }
      return {
        volume: clampNumber(stored.volume, 0, 1, 0.8),
        muted: stored.muted === true,
        shuffle: stored.shuffle === true,
        repeat: REPEAT_MODES.includes(stored.repeat) ? stored.repeat : "off",
        view: stored.view === "playlist" ? "playlist" : "library",
        playlistId: typeof stored.playlistId === "string" ? stored.playlistId : null,
        resume: normalizeResume(stored.resume),
        lyricWidget: stored.lyricWidget !== false,
      };
    }

    function icon(name, size = 18) {
      const props = {
        className: "dmp-icon",
        width: size,
        height: size,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.8,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        "aria-hidden": true,
        focusable: "false",
      };
      const p = (d, extra = {}) => h("path", { key: d, d, ...extra });
      const c = (cxv, cyv, r, extra = {}) => h("circle", { key: `${cxv}-${cyv}-${r}-${JSON.stringify(extra)}`, cx: cxv, cy: cyv, r, ...extra });
      switch (name) {
        case "brand":
          return h("svg", props,
            p("M9 17.5V6.2l9.5-1.9v11.2"),
            h("ellipse", { cx: 6.5, cy: 17.8, rx: 3, ry: 2.4, fill: "currentColor", stroke: "none" }),
            h("ellipse", { cx: 16, cy: 15.8, rx: 3, ry: 2.4, fill: "currentColor", stroke: "none" }),
            p("M9 9.4l9.5-1.9"));
        case "library":
          return h("svg", props, p("M9 18V5l10-2v13"), c(6, 18, 3), c(16, 16, 3));
        case "playlist":
          return h("svg", props, p("M4 6h10"), p("M4 11h7"), p("M4 16h6"), p("M17 17V6l4-.8v9.5"), c(15.5, 17.2, 1.8), c(19.5, 14.8, 1.8));
        case "playlist-plus":
          return h("svg", props, p("M4 6h10"), p("M4 11h7"), p("M4 16h6"), p("M18 14v6"), p("M15 17h6"));
        case "lyric":
          return h("svg", props, p("M4 6h16"), p("M4 11h11"), p("M4 16h7"), c(19, 16, 2.4));
        case "expand":
          return h("svg", props, p("M4 9V4h5"), p("M20 9V4h-5"), p("M4 15v5h5"), p("M20 15v5h-5"));
        case "plus":
          return h("svg", props, p("M12 5v14"), p("M5 12h14"));
        case "play":
          return h("svg", props, p("M8 5.5v13l10.5-6.5z", { fill: "currentColor", stroke: "none" }));
        case "pause":
          return h("svg", props,
            h("rect", { x: 7, y: 5, width: 3.4, height: 14, rx: 1.1, fill: "currentColor", stroke: "none" }),
            h("rect", { x: 13.6, y: 5, width: 3.4, height: 14, rx: 1.1, fill: "currentColor", stroke: "none" }));
        case "stop":
          return h("svg", props,
            h("rect", { x: 6.5, y: 6.5, width: 11, height: 11, rx: 2, fill: "currentColor", stroke: "none" }));
        case "previous":
          return h("svg", props, p("M19 5.5v13L8.5 12z", { fill: "currentColor", stroke: "none" }), p("M5.2 5.5v13", { strokeWidth: 2 }));
        case "next":
          return h("svg", props, p("M5 5.5v13L15.5 12z", { fill: "currentColor", stroke: "none" }), p("M18.8 5.5v13", { strokeWidth: 2 }));
        case "shuffle":
          return h("svg", props, p("M3 7h3.2c4.7 0 6 10 10.6 10H21"), p("M3 17h3.2c1.6 0 2.8-1.1 3.8-2.7"), p("M13.8 8.9C14.8 7.7 15.8 7 17 7h4"), p("m18 4 3 3-3 3"), p("m18 14 3 3-3 3"));
        case "repeat":
        case "repeat-one":
          return h("svg", props,
            p("m17 2 4 4-4 4"), p("M3 11V9a3 3 0 0 1 3-3h15"), p("m7 22-4-4 4-4"), p("M21 13v2a3 3 0 0 1-3 3H3"),
            ...(name === "repeat-one" ? [p("M11.2 10.3 12.6 9.3v5.2", { strokeWidth: 2 })] : []));
        case "volume":
          return h("svg", props, p("M11 5 6.5 8.7H3v6.6h3.5L11 19z"), p("M15.2 8.6a4.9 4.9 0 0 1 0 6.8"), p("M18 6a8.6 8.6 0 0 1 0 12"));
        case "volume-x":
          return h("svg", props, p("M11 5 6.5 8.7H3v6.6h3.5L11 19z"), p("m16 9 5 6"), p("m21 9-5 6"));
        case "search":
          return h("svg", props, c(11, 11, 6.2), p("m16 16 4.7 4.7"));
        case "upload":
          return h("svg", props, p("M12 16V4"), p("m7 9 5-5 5 5"), p("M5 20h14"));
        case "download":
          return h("svg", props, p("M12 4v12"), p("m7 11 5 5 5-5"), p("M5 20h14"));
        case "trash":
          return h("svg", props, p("M4 7h16"), p("M9 7V4.5h6V7"), p("m6.3 7 1 12.5h9.4l1-12.5"), p("M10 11v5.2"), p("M14 11v5.2"));
        case "edit":
          return h("svg", props, p("M4 20h4L18.6 9.4a2.1 2.1 0 0 0-3-3L5 17v3z"), p("m13.8 7.2 3 3"));
        case "x":
          return h("svg", props, p("m6 6 12 12"), p("M18 6 6 18"));
        case "chevron-up":
          return h("svg", props, p("m6 14 6-6 6 6"));
        case "chevron-down":
          return h("svg", props, p("m6 10 6 6 6-6"));
        case "chevron-left":
          return h("svg", props, p("m14 6-6 6 6 6"));
        case "chevron-right":
          return h("svg", props, p("m10 6 6 6-6 6"));
        case "check":
          return h("svg", props, p("m5 12.5 4.4 4.4L19 6.8"));
        case "alert":
          return h("svg", props, c(12, 12, 9), p("M12 7.5v5.3"), p("M12 16.4h.01", { strokeWidth: 2.4 }));
        default:
          return h("svg", props, c(12, 12, 8));
      }
    }

    let runtime = null;

    function detectLanguage(localeSvc) {
      try {
        const snapshot = localeSvc?.getSnapshot?.() ?? localeSvc?.getLocale?.() ?? {};
        const id = String(snapshot.active ?? snapshot.id ?? snapshot.locale ?? "zh").toLowerCase();
        return id.startsWith("en") ? "en" : "zh";
      } catch {
        return "zh";
      }
    }

    function trackUrl(trackId) {
      return `${API}/tracks/${encodeURIComponent(trackId)}/audio`;
    }

    function coverUrl(trackId) {
      return `${API}/tracks/${encodeURIComponent(trackId)}/cover`;
    }

    function createRuntime(localeSvc, boundTranslate) {
      const prefs = readPrefs();
      const app = createStore({
        phase: "loading",
        data: null,
        token: null,
        limits: { maxUploadBytes: DEFAULT_MAX_UPLOAD },
        error: null,
        locale: detectLanguage(localeSvc),
        upload: null,
        toasts: [],
        lyricWidget: prefs.lyricWidget === true,
        lyricView: false,
      });
      const player = createStore({
        trackId: null,
        queue: [],
        queueIndex: -1,
        isPlaying: false,
        currentTime: 0,
        duration: 0,
        volume: prefs.volume,
        muted: prefs.muted,
        shuffle: prefs.shuffle,
        repeat: prefs.repeat,
        loading: false,
      });

      let audio = null;
      let audioCleanup = null;
      let disposed = false;
      let started = false;
      let loadedOnce = false;
      let probeGeneration = 0;
      let toastId = 0;
      let pendingPlay = null;
      const timers = new Set();
      const durationSyncing = new Set();
      let shuffleHistory = [];
      let shuffleVisited = new Set();

      function resetShuffleTracking(trackId) {
        shuffleHistory = trackId ? [trackId] : [];
        shuffleVisited = new Set(trackId ? [trackId] : []);
      }

      function pruneShuffleTracking(available) {
        shuffleHistory = shuffleHistory.filter((id) => available.has(id));
        shuffleVisited = new Set([...shuffleVisited].filter((id) => available.has(id)));
        const current = player.get().trackId;
        if (current && available.has(current)) {
          if (!shuffleHistory.includes(current)) shuffleHistory.push(current);
          if (!shuffleVisited.has(current)) shuffleVisited.add(current);
        }
      }

      function t(key, vars) {
        let text = "";
        try {
          if (boundTranslate) {
            const translated = boundTranslate(key);
            if (typeof translated === "string" && translated && translated !== key) text = translated;
          }
        } catch {
          text = "";
        }
        if (!text) {
          const lang = app.get().locale;
          text = (lang === "en" ? EN : ZH)[key] ?? ZH[key] ?? key;
        }
        if (vars) {
          text = text.replace(/\{(\w+)\}/g, (_match, name) => (vars[name] === undefined || vars[name] === null ? "" : String(vars[name])));
        }
        return text;
      }

      function countLabel(count) {
        return t(count === 1 ? "countOne" : "countMany", { count });
      }

      function writePrefsBlob() {
        try {
          window.localStorage.setItem(PREF_KEY, JSON.stringify({
            volume: prefs.volume,
            muted: prefs.muted,
            shuffle: prefs.shuffle,
            repeat: prefs.repeat,
            view: prefs.view,
            playlistId: prefs.playlistId,
            resume: prefs.resume ?? null,
            lyricWidget: prefs.lyricWidget === true,
          }));
        } catch {
          // Preferences are a convenience; a blocked localStorage must not break playback.
        }
      }

      function persistPrefs(patch) {
        if (patch) Object.assign(prefs, patch);
        writePrefsBlob();
      }

      // Remember the last loaded track + queue so a reload can offer one-click
      // resume (restored paused; pressing play continues from there).
      function persistResume() {
        if (disposed) return;
        const p = player.get();
        if (!p.trackId) return;
        prefs.resume = { trackId: p.trackId, queue: Array.isArray(p.queue) ? p.queue : [] };
        writePrefsBlob();
      }

      // Restore the remembered track (paused, stale ids filtered) after the first
      // library load. Audio is not preloaded: pressing play goes through the
      // normal loadAndPlay path.
      let resumeRestored = false;
      function restoreResume() {
        if (resumeRestored || disposed) return;
        resumeRestored = true;
        const resume = prefs.resume;
        const data = app.get().data;
        if (!resume || !data || data.tracks.length === 0) return;
        const available = new Set(data.tracks.map((track) => track.id));
        if (!available.has(resume.trackId)) return;
        const queue = (Array.isArray(resume.queue) ? resume.queue : []).filter((id) => available.has(id));
        if (!queue.includes(resume.trackId)) queue.unshift(resume.trackId);
        const track = data.tracks.find((item) => item.id === resume.trackId);
        resetShuffleTracking(resume.trackId);
        player.set({
          trackId: resume.trackId,
          queue,
          queueIndex: queue.indexOf(resume.trackId),
          currentTime: 0,
          duration: track && track.durationSec > 0 ? track.durationSec : 0,
          isPlaying: false,
          loading: false,
        });
      }

      // ---- Global toast routing -------------------------------------------
      // Toasts normally render inside the panel (above the player bar). When
      // the panel is closed — e.g. the user works in another panel while the
      // agent drives playback — they route to globalToastStore instead, which
      // the GlobalToasts component renders in the shell.overlay slot (DSH owns
      // the layering; the overlay layer is click-through by design).
      let panelOpen = false;

      function setPanelOpen(open) {
        panelOpen = !!open;
      }

      function globalToast(text, type = "info") {
        if (disposed || !text) return;
        const id = ++toastId;
        globalToastStore.set((state) => [...state.slice(-3), { id, text, type }]);
        const timer = window.setTimeout(() => {
          timers.delete(timer);
          globalToastStore.set((state) => state.filter((item) => item.id !== id));
        }, type === "error" ? 5600 : 3800);
        timers.add(timer);
      }

      function toast(text, type = "info") {
        if (disposed || !text) return;
        if (!panelOpen) {
          globalToast(text, type);
          return;
        }
        const id = ++toastId;
        app.set((state) => ({ ...state, toasts: [...state.toasts.slice(-3), { id, text, type }] }));
        const timer = window.setTimeout(() => {
          timers.delete(timer);
          dismissToast(id);
        }, type === "error" ? 5600 : 3800);
        timers.add(timer);
      }

      function dismissToast(id) {
        app.set((state) => ({ ...state, toasts: state.toasts.filter((item) => item.id !== id) }));
      }

      function errorDetail(error) {
        const code = error && typeof error === "object" ? error.code : "";
        const key = code && ERROR_DETAIL_KEYS[code];
        if (key) {
          if (app.get().locale === "zh" && typeof error.message === "string" && /[\u4e00-\u9fff]/.test(error.message)) {
            return error.message;
          }
          return t(key);
        }
        return error && typeof error.message === "string" && error.message ? error.message : t("toastGenericError");
      }

      function friendlyError(error) {
        return t("errorPrefix", { message: errorDetail(error) });
      }

      async function request(pathname, options = {}) {
        return requestOnce(pathname, options, false);
      }

      async function requestOnce(pathname, { method = "GET", body, auth = true } = {}, retried) {
        const headers = { Accept: "application/json" };
        const usedToken = auth ? app.get().token : null;
        if (usedToken) headers["x-dsh-music-box-token"] = usedToken;
        let payload;
        if (body !== undefined) {
          if (typeof Blob !== "undefined" && body instanceof Blob) {
            payload = body;
          } else {
            headers["Content-Type"] = "application/json";
            payload = JSON.stringify(body);
          }
        }
        let response;
        try {
          response = await fetch(API + pathname, { method, headers, body: payload, cache: "no-store" });
        } catch {
          throw new Error(t("toastGenericError"));
        }
        let data = null;
        try {
          data = await response.json();
        } catch {
          data = null;
        }
        if (!response.ok || !data || data.ok !== true) {
          // Host HMR/reload rotates the CSRF token while an already open page
          // keeps its old one. Refresh `/state` once and retry this mutation.
          if (!retried && auth && response.status === 403 && data?.error?.code === "forbidden_token") {
            await loadState();
            const freshToken = app.get().token;
            if (!disposed && freshToken && freshToken !== usedToken) {
              return requestOnce(pathname, { method, body, auth }, true);
            }
          }
          const error = new Error(data?.error?.message || `HTTP ${response.status}`);
          error.status = response.status;
          error.code = data?.error?.code;
          throw error;
        }
        return data;
      }

      // Lyrics are fetched by several components (player bar, lyric view,
      // ambient widget); cache the in-flight promise per track so switching
      // views doesn't refetch, and drop the entry when lyrics are rewritten.
      const lyricsCache = new Map();
      function fetchLyrics(trackId) {
        if (!trackId) return Promise.resolve("");
        let pending = lyricsCache.get(trackId);
        if (!pending) {
          pending = request(`/tracks/${encodeURIComponent(trackId)}/lyrics`)
            .then((json) => (json && typeof json.lyrics === "string" ? json.lyrics : ""))
            .catch(() => "");
          lyricsCache.set(trackId, pending);
        }
        return pending;
      }
      function invalidateLyrics(trackId) {
        lyricsCache.delete(trackId);
      }

      function findTrack(trackId) {
        const data = app.get().data;
        return data ? data.tracks.find((track) => track.id === trackId) ?? null : null;
      }

      // Remote (URL-streamed) tracks play their url directly; local tracks use
      // the Range audio endpoint.
      function playbackUrl(trackId) {
        const track = findTrack(trackId);
        return track && track.url ? track.url : trackUrl(trackId);
      }

      function applyState(rawState) {
        const state = normalizeState(rawState);
        const current = app.get().data;
        // Mutations are serialized on the Host, but their HTTP responses can
        // still arrive out of order. Never rewind to an older revision.
        if (current && state.revision < current.revision) return false;
        app.set({ data: state, phase: "ready", error: null });
        reconcilePlayer();
        return true;
      }

      async function loadState() {
        if (app.get().data) app.set({ phase: "ready", error: null });
        else app.set({ phase: "loading", error: null });
        try {
          const data = await request("/state", { auth: false });
          if (disposed) return;
          app.set({
            token: data.token,
            limits: data.limits && Number.isFinite(Number(data.limits.maxUploadBytes))
              ? { maxUploadBytes: Number(data.limits.maxUploadBytes) }
              : { maxUploadBytes: DEFAULT_MAX_UPLOAD },
          });
          applyState(data.state);
          if (!loadedOnce) {
            loadedOnce = true;
            probeMissingDurations();
            restoreResume();
          }
        } catch (error) {
          if (disposed) return;
          app.set({ phase: app.get().data ? "ready" : "error", error: errorDetail(error) });
        }
      }

      function ensureAudio() {
        if (audio) return audio;
        const element = new Audio();
        element.preload = "metadata";
        element.volume = clampNumber(player.get().volume, 0, 1, 0.8);
        element.muted = player.get().muted === true;
        const matches = () => !disposed && element.dataset.trackId && element.dataset.trackId === player.get().trackId;
        const onPlay = () => {
          if (!matches()) return;
          player.set({ isPlaying: true, loading: false });
        };
        const onPause = () => {
          if (!matches()) return;
          player.set({ isPlaying: false });
        };
        const onWaiting = () => {
          if (matches()) player.set({ loading: true });
        };
        const onPlaying = () => {
          if (matches()) player.set({ isPlaying: true, loading: false });
        };
        const onCanPlay = () => {
          if (matches()) player.set({ loading: false });
        };
        const onLoadedMetadata = () => {
          if (!matches()) return;
          const duration = Number(element.duration);
          if (Number.isFinite(duration) && duration > 0) {
            player.set({ duration, loading: false });
            syncDuration(element.dataset.trackId, duration);
          } else {
            player.set({ loading: false });
          }
        };
        const onTimeUpdate = () => {
          if (!matches()) return;
          const duration = Number.isFinite(element.duration) && element.duration > 0 ? element.duration : player.get().duration;
          player.set({ currentTime: element.currentTime, ...(duration > 0 ? { duration } : {}) });
        };
        const onEnded = () => {
          if (!matches()) return;
          handleEnded();
        };
        const onError = () => {
          if (!matches() || !element.error) return;
          if (element.error.code === 1) return; // MEDIA_ERR_ABORTED: switching sources
          player.set({ isPlaying: false, loading: false });
          toast(t("toastPlaybackError"), "error");
        };
        const onDurationChange = () => {
          if (!matches()) return;
          const duration = Number(element.duration);
          if (Number.isFinite(duration) && duration > 0) {
            player.set({ duration });
            syncDuration(element.dataset.trackId, duration);
          }
        };
        const entries = [
          ["play", onPlay], ["pause", onPause], ["waiting", onWaiting], ["playing", onPlaying],
          ["canplay", onCanPlay], ["loadedmetadata", onLoadedMetadata], ["durationchange", onDurationChange],
          ["timeupdate", onTimeUpdate], ["ended", onEnded], ["error", onError],
        ];
        for (const [name, listener] of entries) element.addEventListener(name, listener);
        audioCleanup = () => {
          for (const [name, listener] of entries) element.removeEventListener(name, listener);
        };
        audio = element;
        return element;
      }

      function stopAudio() {
        pendingPlay = null;
        if (!audio) return;
        try {
          audio.pause();
          audio.removeAttribute("src");
          delete audio.dataset.trackId;
          audio.load();
        } catch {
          // Ignore teardown errors from an unsupported media implementation.
        }
      }

      function reconcilePlayer() {
        const data = app.get().data;
        const p = player.get();
        const available = new Set(data ? data.tracks.map((track) => track.id) : []);
        const queue = p.queue.filter((id) => available.has(id));
        pruneShuffleTracking(available);
        if (p.trackId && available.has(p.trackId)) {
          if (!queue.includes(p.trackId)) queue.unshift(p.trackId);
          const index = queue.indexOf(p.trackId);
          const track = data.tracks.find((item) => item.id === p.trackId);
          const patch = {};
          if (queue.length !== p.queue.length || index !== p.queueIndex) {
            patch.queue = queue;
            patch.queueIndex = index;
          }
          if (track && track.durationSec > 0 && (!p.duration || Math.abs(p.duration - track.durationSec) > 0.7)
              && (!audio || audio.dataset.trackId !== p.trackId)) {
            patch.duration = track.durationSec;
          }
          if (Object.keys(patch).length) player.set(patch);
        } else if (p.trackId && queue.length > 0) {
          // The current song was removed while other queued songs remain.
          // Continue with the next available song (in queue order) if playing.
          const oldIndex = Math.max(0, p.queue.indexOf(p.trackId));
          const oldNextIds = p.queue.slice(oldIndex + 1);
          const fallbackId = oldNextIds.find((id) => available.has(id)) ?? queue[0];
          const fallback = data.tracks.find((track) => track.id === fallbackId);
          const wasPlaying = p.isPlaying;
          resetShuffleTracking(fallbackId);
          player.set({
            trackId: fallbackId,
            queue: queue.includes(fallbackId) ? queue : [fallbackId, ...queue],
            queueIndex: queue.indexOf(fallbackId),
            currentTime: 0,
            duration: fallback && fallback.durationSec > 0 ? fallback.durationSec : 0,
            isPlaying: false,
            loading: false,
          });
          if (wasPlaying) loadAndPlay(fallbackId);
        } else if (p.trackId || p.queue.length || p.isPlaying) {
          stopAudio();
          player.set({
            trackId: null, queue: [], queueIndex: -1, isPlaying: false,
            currentTime: 0, duration: 0, loading: false,
          });
          resetShuffleTracking(null);
        }
      }

      function playFromAudio() {
        const element = ensureAudio();
        let promise;
        try {
          promise = element.play();
        } catch (error) {
          player.set({ isPlaying: false, loading: false });
          toast(t("toastPlaybackError"), "error");
          return;
        }
        if (promise && typeof promise.then === "function") {
          pendingPlay = promise;
          promise.then(() => {
            if (pendingPlay === promise) pendingPlay = null;
          }).catch((error) => {
            if (pendingPlay === promise) pendingPlay = null;
            if (disposed || (error && error.name === "AbortError")) return;
            player.set({ isPlaying: false, loading: false });
            toast(t("toastPlaybackError"), "error");
          });
        }
      }

      function loadAndPlay(trackId) {
        const track = findTrack(trackId);
        if (!track) return;
        const element = ensureAudio();
        const sameSource = element.dataset.trackId === trackId && !!element.getAttribute("src");
        player.set({
          trackId,
          currentTime: 0,
          duration: track.durationSec > 0 ? track.durationSec : (sameSource && Number.isFinite(element.duration) ? element.duration : 0),
          loading: true,
          isPlaying: false,
        });
        if (!sameSource) {
          element.dataset.trackId = trackId;
          element.src = playbackUrl(trackId);
          element.load();
        } else {
          try { element.currentTime = 0; } catch { /* noop */ }
        }
        playFromAudio();
        persistResume();
      }

      function playTrack(trackId, queueIds) {
        const data = app.get().data;
        if (!data) return;
        const available = new Set(data.tracks.map((track) => track.id));
        if (!available.has(trackId)) return;
        let queue = Array.isArray(queueIds) ? queueIds.filter((id) => available.has(id)) : data.tracks.map((track) => track.id);
        if (!queue.includes(trackId)) queue = [trackId, ...queue];
        if (queue.length === 0) queue = [trackId];
        resetShuffleTracking(trackId);
        player.set({ queue, queueIndex: queue.indexOf(trackId) });
        loadAndPlay(trackId);
      }

      function togglePlay() {
        const p = player.get();
        const data = app.get().data;
        if (!data) return;
        if (!p.trackId) {
          if (data.tracks.length === 0) {
            toast(t("toastEmptyPlay"), "info");
            return;
          }
          playTrack(data.tracks[0].id, data.tracks.map((track) => track.id));
          return;
        }
        if (!findTrack(p.trackId)) {
          reconcilePlayer();
          return;
        }
        const element = ensureAudio();
        if (element.dataset.trackId !== p.trackId || !element.getAttribute("src")) {
          loadAndPlay(p.trackId);
          return;
        }
        if (element.paused) {
          if (element.ended) {
            try { element.currentTime = 0; } catch { /* noop */ }
          }
          playFromAudio();
        } else {
          element.pause();
        }
      }

      function stop() {
        const p = player.get();
        if (!p.trackId) return;
        if (audio && audio.dataset.trackId === p.trackId) {
          try {
            audio.pause();
            audio.currentTime = 0;
          } catch { /* noop */ }
        }
        player.set({ isPlaying: false, currentTime: 0, loading: false });
      }

      function stepQueue(direction, { auto = false } = {}) {
        const p = player.get();
        const data = app.get().data;
        if (!data) return;
        const available = new Set(data.tracks.map((track) => track.id));
        const queue = p.queue.filter((id) => available.has(id));
        if (queue.length === 0) {
          player.set({ queue: [], queueIndex: -1, isPlaying: false });
          return;
        }
        const current = queue.indexOf(p.trackId);
        if (current < 0) {
          resetShuffleTracking(queue[0]);
          player.set({ queue, queueIndex: 0 });
          loadAndPlay(queue[0]);
          return;
        }
        const stopAtEnd = () => {
          if (auto) {
            player.set({ isPlaying: false, currentTime: p.duration || 0 });
            return;
          }
          const element = audio;
          if (element) {
            try { element.pause(); element.currentTime = 0; } catch { /* noop */ }
          }
          player.set({ isPlaying: false, currentTime: 0 });
        };
        let next = -1;
        if (p.shuffle) {
          if (queue.length === 1) {
            if (direction > 0) {
              if (p.repeat === "all") next = 0;
              else {
                stopAtEnd();
                return;
              }
            } else {
              if (audio) {
                try { audio.currentTime = 0; } catch { /* noop */ }
              }
              player.set({ currentTime: 0 });
              return;
            }
          } else if (direction > 0) {
            // Shuffle plays every queued song once before repeating or
            // stopping, so "repeat: off" stays meaningful in shuffle mode.
            shuffleVisited.add(p.trackId);
            let candidates = queue.filter((id) => !shuffleVisited.has(id));
            if (candidates.length === 0) {
              if (p.repeat === "all") {
                shuffleVisited = new Set([p.trackId]);
                candidates = queue.filter((id) => id !== p.trackId);
              } else {
                stopAtEnd();
                return;
              }
            }
            const nextId = candidates[Math.floor(Math.random() * candidates.length)];
            next = queue.indexOf(nextId);
            shuffleHistory.push(nextId);
            shuffleVisited.add(nextId);
          } else {
            // Previous walks the real shuffle history instead of inventing a
            // new random song.
            if (shuffleHistory.length > 1 && shuffleHistory[shuffleHistory.length - 1] === p.trackId) {
              const removed = shuffleHistory.pop();
              if (removed !== undefined) shuffleVisited.delete(removed);
              const previousId = shuffleHistory[shuffleHistory.length - 1];
              next = previousId ? queue.indexOf(previousId) : -1;
            }
            if (next < 0) {
              if (audio) {
                try { audio.currentTime = 0; } catch { /* noop */ }
              }
              player.set({ currentTime: 0 });
              return;
            }
          }
        } else {
          next = current + direction;
          if (next >= queue.length) {
            if (p.repeat === "all") {
              next = 0;
            } else {
              stopAtEnd();
              return;
            }
          }
          if (next < 0) {
            if (p.repeat === "all") {
              next = queue.length - 1;
            } else {
              if (audio) {
                try { audio.currentTime = 0; } catch { /* noop */ }
              }
              player.set({ currentTime: 0 });
              return;
            }
          }
        }
        player.set({ queue, queueIndex: next });
        loadAndPlay(queue[next]);
      }

      function handleEnded() {
        const p = player.get();
        if (p.repeat === "one") {
          const element = ensureAudio();
          try { element.currentTime = 0; } catch { /* noop */ }
          player.set({ currentTime: 0 });
          playFromAudio();
          return;
        }
        stepQueue(1, { auto: true });
      }

      function next() {
        stepQueue(1);
      }

      function previous() {
        const p = player.get();
        if (audio && p.trackId && audio.dataset.trackId === p.trackId && audio.currentTime > 3) {
          seek(0);
          return;
        }
        stepQueue(-1);
      }

      function seek(seconds) {
        const p = player.get();
        if (!p.trackId) return;
        const element = ensureAudio();
        if (element.dataset.trackId !== p.trackId || !element.getAttribute("src")) return;
        const duration = Number.isFinite(element.duration) && element.duration > 0 ? element.duration : p.duration;
        const value = clampNumber(seconds, 0, duration > 0 ? duration : 86400, 0);
        try { element.currentTime = value; } catch { /* noop */ }
        player.set({ currentTime: value });
      }

      // ---- Media Session (system media keys) -------------------------------
      // Mirrors player state into navigator.mediaSession so OS media keys,
      // lock-screen controls and headset buttons drive playback. Handlers map
      // onto the same runtime actions the UI uses; every call is guarded
      // because support varies across browsers (some throw on unknown actions
      // or on setPositionState edge cases). The 'play' action deliberately
      // goes through togglePlay (resume in place), never playTrack (restart).
      const MEDIA_ACTIONS = ["play", "pause", "stop", "nexttrack", "previoustrack", "seekto", "seekbackward", "seekforward"];
      let mediaSessionActive = false;
      let mediaUnsubscribe = null;
      let lastMediaKey = "";

      function syncMediaSession() {
        if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
        try {
          const p = player.get();
          const data = app.get().data;
          const track = p.trackId && data ? data.tracks.find((item) => item.id === p.trackId) : null;
          const key = `${p.trackId ?? ""}|${p.isPlaying ? 1 : 0}|${track ? `${track.title}|${track.artist}` : ""}`;
          if (key !== lastMediaKey) {
            lastMediaKey = key;
            if (track) {
              navigator.mediaSession.metadata = typeof MediaMetadata === "function"
                ? new MediaMetadata({
                    title: track.title || track.originalName || "",
                    artist: track.artist || "",
                    album: track.album || "",
                    ...(track.coverMime ? { artwork: [{ src: coverUrl(track.id), type: track.coverMime }] } : {}),
                  })
                : null;
            } else {
              navigator.mediaSession.metadata = null;
            }
            navigator.mediaSession.playbackState = track ? (p.isPlaying ? "playing" : "paused") : "none";
          }
          if (track && p.duration > 0 && typeof navigator.mediaSession.setPositionState === "function") {
            navigator.mediaSession.setPositionState({
              duration: p.duration,
              position: Math.min(Math.max(0, p.currentTime || 0), p.duration),
              playbackRate: 1,
            });
          }
        } catch {
          // Media Session is best-effort; never break playback over it.
        }
      }

      function setupMediaSession() {
        if (mediaSessionActive || typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
        mediaSessionActive = true;
        const setHandler = (action, handler) => {
          try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* action unsupported */ }
        };
        setHandler("play", () => { if (!player.get().isPlaying) togglePlay(); });
        setHandler("pause", () => { if (player.get().isPlaying) togglePlay(); });
        setHandler("stop", () => stop());
        setHandler("nexttrack", () => next());
        setHandler("previoustrack", () => previous());
        setHandler("seekto", (details) => {
          if (details && typeof details.seekTime === "number" && Number.isFinite(details.seekTime)) seek(details.seekTime);
        });
        setHandler("seekbackward", () => seek(Math.max(0, (player.get().currentTime || 0) - 10)));
        setHandler("seekforward", () => {
          const p = player.get();
          if (p.duration > 0) seek(Math.min(p.duration, (p.currentTime || 0) + 10));
        });
        mediaUnsubscribe = player.subscribe(syncMediaSession);
        syncMediaSession();
      }

      function teardownMediaSession() {
        if (!mediaSessionActive) return;
        mediaSessionActive = false;
        if (mediaUnsubscribe) { mediaUnsubscribe(); mediaUnsubscribe = null; }
        if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
        try {
          for (const action of MEDIA_ACTIONS) navigator.mediaSession.setActionHandler(action, null);
          navigator.mediaSession.metadata = null;
          navigator.mediaSession.playbackState = "none";
        } catch { /* best-effort */ }
      }

      function setVolume(value) {
        const volume = clampNumber(value, 0, 1, 0.8);
        const element = audio;
        if (element) {
          element.volume = volume;
          if (volume > 0 && element.muted) element.muted = false;
        }
        player.set(volume > 0 ? { volume, muted: false } : { volume });
        persistPrefs({ volume, ...(volume > 0 ? { muted: false } : {}) });
      }

      function toggleMute() {
        const muted = !player.get().muted;
        if (audio) audio.muted = muted;
        player.set({ muted });
        persistPrefs({ muted });
      }

      function cycleRepeat() {
        const current = player.get().repeat;
        const nextMode = REPEAT_MODES[(REPEAT_MODES.indexOf(current) + 1) % REPEAT_MODES.length];
        player.set({ repeat: nextMode });
        persistPrefs({ repeat: nextMode });
      }

      function toggleShuffle() {
        const shuffle = !player.get().shuffle;
        player.set({ shuffle });
        persistPrefs({ shuffle });
        if (shuffle) resetShuffleTracking(player.get().trackId);
        else {
          shuffleHistory = [];
          shuffleVisited = new Set();
        }
      }

      function rememberUi(patch) {
        persistPrefs(patch);
      }

      function probeTrackDuration(trackId) {
        return new Promise((resolve) => {
          let settled = false;
          let timer = 0;
          let probe;
          const finish = (seconds) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            try {
              if (probe) {
                probe.onloadedmetadata = null;
                probe.onerror = null;
                probe.removeAttribute("src");
                probe.load();
              }
            } catch { /* noop */ }
            resolve(seconds);
          };
          try {
            probe = new Audio();
            probe.preload = "metadata";
            probe.onloadedmetadata = () => {
              const seconds = Number(probe.duration);
              finish(Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
            };
            probe.onerror = () => finish(0);
            timer = window.setTimeout(() => finish(0), 12000);
            probe.src = playbackUrl(trackId);
            probe.load();
          } catch {
            finish(0);
          }
        });
      }

      async function syncDuration(trackId, seconds) {
        if (!Number.isFinite(seconds) || seconds <= 0) return;
        const track = findTrack(trackId);
        if (!track) return;
        if (track.durationSec != null && Math.abs(track.durationSec - seconds) < 0.7) return;
        if (durationSyncing.has(trackId) || disposed) return;
        durationSyncing.add(trackId);
        try {
          const data = await rt.request(`/tracks/${encodeURIComponent(trackId)}`, {
            method: "PATCH",
            body: { durationSec: Math.round(seconds * 1000) / 1000 },
          });
          if (!disposed) applyState(data.state);
        } catch {
          // Duration is an enhancement; metadata retrieval or playback failure
          // must not surface as a failed edit.
        } finally {
          durationSyncing.delete(trackId);
        }
      }

      function probeMissingDurations() {
        const data = app.get().data;
        if (!data) return;
        const generation = ++probeGeneration;
        const ids = data.tracks.filter((track) => track.durationSec == null).map((track) => track.id);
        if (ids.length === 0) return;
        let cursor = 0;
        const worker = async () => {
          while (!disposed && generation === probeGeneration && cursor < ids.length) {
            const id = ids[cursor++];
            const seconds = await probeTrackDuration(id);
            if (!disposed && generation === probeGeneration && seconds > 0) await syncDuration(id, seconds);
          }
        };
        for (let i = 0; i < Math.min(3, ids.length); i += 1) void worker();
      }

      function queueDurationProbe(trackId) {
        void probeTrackDuration(trackId).then((seconds) => {
          if (!disposed && seconds > 0) return syncDuration(trackId, seconds);
          return undefined;
        });
      }

      async function uploadFiles(fileList) {
        if (disposed || app.get().upload) return;
        const files = Array.from(fileList || []);
        if (files.length === 0) return;
        const maxBytes = app.get().limits?.maxUploadBytes ?? DEFAULT_MAX_UPLOAD;
        const valid = [];
        const lyricsByName = new Map();
        let ignored = 0;
        const failures = [];
        for (const file of files) {
          const lowerName = (file.name || "").toLowerCase();
          if (lowerName.endsWith(".lrc")) {
            const base = (file.name || "").replace(/\.[^.]+$/, "").toLowerCase();
            if (base) lyricsByName.set(base, file);
            continue;
          }
          const knownExtension = SUPPORTED_IMPORT_EXTENSIONS.some((extension) => lowerName.endsWith(extension));
          const audioMime = typeof file.type === "string" && file.type.startsWith("audio/");
          if (!knownExtension && !audioMime) {
            ignored += 1;
            continue;
          }
          if (file.size > maxBytes) {
            failures.push(t("toastFileTooLarge", { name: file.name, size: formatBytes(maxBytes) }));
            continue;
          }
          valid.push(file);
        }
        if (ignored > 0) toast(t("toastImportUnsupported", { count: ignored }), "warn");
        let imported = 0;
        let duplicates = 0;
        for (let i = 0; i < valid.length; i += 1) {
          if (disposed) break;
          const file = valid[i];
          app.set({ upload: { current: i + 1, total: valid.length, name: file.name } });
          try {
            const data = await request(`/tracks?filename=${encodeURIComponent(file.name)}`, { method: "POST", body: file });
            if (data.track) {
              applyState(data.state);
              if (data.duplicate) duplicates += 1;
              else {
                imported += 1;
                queueDurationProbe(data.track.id);
              }
              // Pair a same-basename .lrc picked alongside the audio and store it.
              const base = (file.name || "").replace(/\.[^.]+$/, "").toLowerCase();
              const lrcFile = lyricsByName.get(base);
              if (lrcFile) {
                try {
                  const lrcText = await lrcFile.text();
                  if (lrcText.trim()) {
                    await request(`/tracks/${encodeURIComponent(data.track.id)}/lyrics`, { method: "PUT", body: { lyrics: lrcText } });
                    invalidateLyrics(data.track.id);
                  }
                } catch { /* lyrics are optional; a failure must not fail the import */ }
              }
            }
          } catch (error) {
            failures.push(`${file.name}: ${errorDetail(error)}`);
          }
        }
        if (disposed) return;
        app.set({ upload: null });
        if (imported > 0 || duplicates > 0) {
          toast(duplicates > 0
            ? t("toastImportDoneDup", { count: imported, duplicates })
            : t("toastImportDone", { count: imported }), imported > 0 ? "success" : "info");
        }
        if (failures.length > 0) {
          const first = failures[0];
          const detail = first.includes(": ") ? first.slice(first.indexOf(": ") + 2) : first;
          toast(t("toastImportFailed", { count: failures.length, detail }), "error");
        }
      }

      async function updateTrack(id, patch) {
        const data = await rt.request(`/tracks/${encodeURIComponent(id)}`, { method: "PATCH", body: patch });
        applyState(data.state);
        return data.track;
      }

      async function deleteTrack(id) {
        const data = await rt.request(`/tracks/${encodeURIComponent(id)}`, { method: "DELETE" });
        applyState(data.state);
      }

      async function createPlaylist(input) {
        const data = await request("/playlists", { method: "POST", body: input });
        applyState(data.state);
        return data.playlist;
      }

      async function updatePlaylist(id, input) {
        const data = await request(`/playlists/${encodeURIComponent(id)}`, { method: "PATCH", body: input });
        applyState(data.state);
        return data.playlist;
      }

      async function deletePlaylist(id) {
        const data = await request(`/playlists/${encodeURIComponent(id)}`, { method: "DELETE" });
        applyState(data.state);
      }

      async function addTracksToPlaylist(id, trackIds) {
        const data = await request(`/playlists/${encodeURIComponent(id)}/tracks`, { method: "POST", body: { trackIds } });
        applyState(data.state);
        return data.added;
      }

      async function setPlaylistTracks(id, trackIds) {
        const data = await request(`/playlists/${encodeURIComponent(id)}/tracks`, { method: "PUT", body: { trackIds } });
        applyState(data.state);
      }

      async function removeTrackFromPlaylist(id, trackId) {
        const data = await request(`/playlists/${encodeURIComponent(id)}/tracks/${encodeURIComponent(trackId)}`, { method: "DELETE" });
        applyState(data.state);
      }

      function syncLocale() {
        if (disposed) return;
        const locale = detectLanguage(localeSvc);
        if (locale !== app.get().locale) app.set({ locale });
      }

      // ---- Agent playback bridge ----------------------------------------
      // The agent's music_box tool (Host side) enqueues playback commands, but
      // audio only exists here in the browser. This bridge polls for pending
      // commands, executes them against the player, acks them, and reports the
      // playback state back so the tool can answer "what is playing".
      let playbackBridgeTimer = null;
      let bridgeActive = false;
      let lastReportedState = null;
      let lastCommandAt = 0;

      function shuffledTrackIds(tracks) {
        const ids = tracks.map((track) => track.id);
        for (let i = ids.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          [ids[i], ids[j]] = [ids[j], ids[i]];
        }
        return ids;
      }

      function executePlaybackCommand(cmd) {
        if (!cmd || typeof cmd !== "object") return;
        const data = app.get().data;
        if (!data) return;
        const p = player.get();
        const wasPlaying = p.isPlaying === true;
        const hadTrack = !!p.trackId;
        const hadQueue = Array.isArray(p.queue) && p.queue.length > 0;
        switch (cmd.kind) {
          case "play": {
            const target = typeof cmd.trackId === "string" && data.tracks.some((track) => track.id === cmd.trackId)
              ? cmd.trackId
              : null;
            if (cmd.shuffle === true && data.tracks.length > 0) {
              const ids = shuffledTrackIds(data.tracks);
              playTrack(target ?? ids[0], ids);
            } else if (target) {
              playTrack(target, data.tracks.map((track) => track.id));
            } else if (p.trackId && !p.isPlaying) {
              togglePlay(); // resume the paused track
            } else if (!p.trackId && data.tracks.length > 0) {
              playTrack(data.tracks[0].id, data.tracks.map((track) => track.id));
            }
            break;
          }
          case "pause":
            if (p.isPlaying) togglePlay();
            break;
          case "stop":
            stop();
            break;
          case "next":
            next();
            break;
          case "previous":
            previous();
            break;
          default:
            break;
        }
        // Surface that the agent's command took effect: every queued command
        // comes from the music_box agent tool (UI actions never go through the
        // queue), so a toast closes the "listen to music while working" loop.
        if (cmd.kind === "play" && player.get().trackId) {
          const track = data.tracks.find((item) => item.id === player.get().trackId);
          if (track) toast(t("toastAgentPlay", { name: track.title }), "info");
        } else if (cmd.kind === "pause" && wasPlaying) {
          toast(t("toastAgentPause"), "info");
        } else if (cmd.kind === "stop" && hadTrack) {
          toast(t("toastAgentStop"), "info");
        } else if (cmd.kind === "next" && (hadQueue || hadTrack)) {
          toast(t("toastAgentNext"), "info");
        } else if (cmd.kind === "previous" && (hadQueue || hadTrack)) {
          toast(t("toastAgentPrevious"), "info");
        }
      }

      function reportPlaybackState() {
        const data = app.get().data;
        if (!data) return;
        const p = player.get();
        const track = p.trackId ? data.tracks.find((item) => item.id === p.trackId) : null;
        const snapshot = {
          trackId: p.trackId || null,
          trackTitle: track ? track.title : "",
          isPlaying: p.isPlaying === true,
          currentTime: Number.isFinite(p.currentTime) ? p.currentTime : 0,
        };
        // Only push when something meaningful changed, to keep traffic low.
        if (lastReportedState
          && lastReportedState.trackId === snapshot.trackId
          && lastReportedState.isPlaying === snapshot.isPlaying) return;
        lastReportedState = snapshot;
        request("/playback/state", { method: "POST", body: snapshot }).catch(() => {});
      }

      async function pollPlaybackCommands() {
        if (disposed) return;
        let data;
        try {
          data = await request("/playback/commands");
        } catch {
          return; // host unreachable this tick; the next poll retries
        }
        if (disposed || !data || !Array.isArray(data.commands)) return;
        if (data.commands.length > 0) lastCommandAt = Date.now();
        for (const cmd of data.commands) {
          if (disposed) return;
          if (!app.get().data) break; // library still loading; leave commands queued for the next poll
          try {
            executePlaybackCommand(cmd);
          } catch { /* still ack below so the command is not retried forever */ }
          try {
            await request("/playback/ack", { method: "POST", body: { commandId: cmd.id } });
          } catch { /* the command expires via TTL if the ack is lost */ }
        }
        reportPlaybackState();
      }

      // Adaptive polling cadence: instant while playing or right after any
      // command (burst), responsive in a paused session, light when idle. The
      // first poll on start runs immediately, so commands queued while the
      // client was away fire as soon as it loads.
      const POLL_FAST_MS = 1000;
      const POLL_BURST_MS = 30000;
      const POLL_SESSION_MS = 2500;
      const POLL_IDLE_MS = 5000;

      function pollDelayMs() {
        const p = player.get();
        if (p.isPlaying) return POLL_FAST_MS;
        if (Date.now() - lastCommandAt < POLL_BURST_MS) return POLL_FAST_MS;
        if (p.trackId) return POLL_SESSION_MS;
        return POLL_IDLE_MS;
      }

      function schedulePlaybackPoll() {
        if (disposed || !bridgeActive) return;
        if (playbackBridgeTimer) window.clearTimeout(playbackBridgeTimer);
        playbackBridgeTimer = window.setTimeout(() => {
          playbackBridgeTimer = null;
          void (async () => {
            await pollPlaybackCommands();
            schedulePlaybackPoll();
          })();
        }, pollDelayMs());
      }

      function startPlaybackBridge() {
        if (disposed || bridgeActive) return;
        bridgeActive = true;
        void (async () => {
          await pollPlaybackCommands();
          schedulePlaybackPoll();
        })();
      }

      function stopPlaybackBridge() {
        bridgeActive = false;
        if (playbackBridgeTimer) {
          window.clearTimeout(playbackBridgeTimer);
          playbackBridgeTimer = null;
        }
      }

      function start() {
        if (started || disposed) return;
        started = true;
        void loadState();
        startPlaybackBridge();
        setupMediaSession();
      }

      function dispose() {
        if (disposed) return;
        disposed = true;
        stopPlaybackBridge();
        teardownMediaSession();
        probeGeneration += 1;
        pendingPlay = null;
        for (const timer of timers) window.clearTimeout(timer);
        timers.clear();
        globalToastStore.set((state) => []);
        if (audioCleanup) audioCleanup();
        audioCleanup = null;
        stopAudio();
        audio = null;
      }

      return {
        app, player, t, countLabel, toast, dismissToast, friendlyError,
        start, dispose, setPanelOpen, loadState, request, fetchLyrics, invalidateLyrics, uploadFiles, updateTrack, deleteTrack,
        createPlaylist, updatePlaylist, deletePlaylist, addTracksToPlaylist,
        setPlaylistTracks, removeTrackFromPlaylist,
        playTrack, togglePlay, stop, next, previous, seek, setVolume, toggleMute,
        cycleRepeat, toggleShuffle, syncLocale, ensureAudio, prefs, rememberUi,
      };
    }

    const GLOBAL_TOAST_STYLES = `
      .dmpg-toasts { position: fixed; right: 18px; bottom: 24px; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; max-width: min(420px, calc(100vw - 36px)); pointer-events: none; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
      .dmpg-toast { display: flex; align-items: flex-start; max-width: 100%; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l2); border-left-width: 3px; border-radius: 10px; background: var(--dsw-alias-bg-overlay); box-shadow: 0 8px 24px color-mix(in srgb, var(--dsw-alias-label-secondary) 16%, transparent); color: var(--dsw-alias-label-primary); font-size: 12.5px; line-height: 1.45; animation: dmpg-rise .18s ease; }
      .dmpg-toast.is-success { border-left-color: var(--dsw-alias-state-success-primary); }
      .dmpg-toast.is-error { border-left-color: var(--dsw-alias-state-error-primary); }
      .dmpg-toast.is-warn { border-left-color: var(--dsw-alias-state-warn-primary); }
      .dmpg-toast.is-info { border-left-color: var(--dsw-alias-brand-primary); }
      .dmpg-toast-text { padding-top: 2px; overflow-wrap: anywhere; }
      @keyframes dmpg-rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
      @media (prefers-reduced-motion: reduce) { .dmpg-toast { animation: none; } }
    `;

    // Occupant of the shell.overlay slot: renders global toasts (routed here
    // while the music panel is closed) as a click-through stack in the corner.
    // DSH owns the overlay layering, so the entry never blocks the app beneath.
    function GlobalToasts() {
      const toasts = useStore(globalToastStore);
      if (toasts.length === 0) return null;
      return h("div", { className: "dmpg-toasts", "aria-live": "polite" },
        h("style", null, GLOBAL_TOAST_STYLES),
        ...toasts.map((toast) => h("div", {
          key: toast.id,
          className: `dmpg-toast is-${toast.type}`,
        }, h("span", { className: "dmpg-toast-text" }, toast.text))));
    }

    function EmptyState({ iconName, title, body, hint, children }) {
      return h("div", { className: "dmp-empty" },
        h("div", { className: "dmp-empty-icon" }, icon(iconName, 30)),
        h("h2", { className: "dmp-empty-title" }, title),
        h("p", { className: "dmp-empty-body" }, body),
        children ? h("div", { className: "dmp-empty-actions" }, children) : null,
        hint ? h("p", { className: "dmp-empty-hint" }, hint) : null);
    }

    function FormField({ label, children }) {
      return h("label", { className: "dmp-field" },
        h("span", { className: "dmp-field-label" }, label),
        children);
    }

    function Modal({ title, onClose, busy = false, width = 480, children }) {
      const titleId = useId();
      const panelRef = useRef(null);
      const closeRef = useRef(onClose);
      const busyRef = useRef(busy);
      closeRef.current = onClose;
      busyRef.current = busy;

      useEffect(() => {
        const previous = document.activeElement;
        const panel = panelRef.current;
        const frame = window.requestAnimationFrame(() => {
          if (!panel) return;
          const preferred = panel.querySelector("[data-autofocus]")
            || panel.querySelector("input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])");
          (preferred || panel).focus({ preventScroll: true });
        });
        const onKeyDown = (event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            if (!busyRef.current) closeRef.current();
            return;
          }
          if (event.key !== "Tab" || !panel) return;
          const focusable = Array.from(panel.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
          )).filter((node) => node.getClientRects().length > 0);
          if (focusable.length === 0) {
            event.preventDefault();
            panel.focus();
            return;
          }
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          const active = document.activeElement;
          if (event.shiftKey) {
            if (active === first || !panel.contains(active)) {
              event.preventDefault();
              last.focus();
            }
          } else if (!panel.contains(active) || active === last) {
            event.preventDefault();
            first.focus();
          }
        };
        document.addEventListener("keydown", onKeyDown, true);
        return () => {
          window.cancelAnimationFrame(frame);
          document.removeEventListener("keydown", onKeyDown, true);
          try {
            if (previous && typeof previous.focus === "function") previous.focus({ preventScroll: true });
          } catch { /* previous element may have unmounted */ }
        };
      }, []);

      const content = h("div", {
        className: "dmp-modal-backdrop",
        onMouseDown: (event) => {
          if (event.target === event.currentTarget && !busyRef.current) closeRef.current();
        },
      },
      h("div", {
        className: "dmp-modal",
        ref: panelRef,
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": titleId,
        tabIndex: -1,
        style: { "--dmp-modal-width": `${width}px` },
      },
      h("div", { className: "dmp-modal-head" },
        h("h2", { className: "dmp-modal-title", id: titleId }, title),
        h("button", {
          type: "button",
          className: "dmp-icon-btn",
          onClick: () => { if (!busy) onClose(); },
          disabled: busy,
          "aria-label": runtime.t("dialogClose"),
        }, icon("x", 18))),
      h("div", { className: "dmp-modal-content" }, children)));
      return ReactDOM && typeof ReactDOM.createPortal === "function"
        ? ReactDOM.createPortal(content, document.body)
        : content;
    }

    function TrackEditorDialog({ track, onClose, onSave }) {
      const rt = runtime;
      const [title, setTitle] = useState(track.title || "");
      const [artist, setArtist] = useState(track.artist || "");
      const [album, setAlbum] = useState(track.album || "");
      const [trackNumber, setTrackNumber] = useState(track.trackNumber || "");
      const [year, setYear] = useState(track.year || "");
      const [genre, setGenre] = useState(track.genre || "");
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState("");

      async function submit(event) {
        event.preventDefault();
        if (busy) return;
        const nextTitle = title.trim();
        if (!nextTitle) {
          setError(rt.t("titleRequired"));
          return;
        }
        setBusy(true);
        setError("");
        try {
          await onSave(track.id, {
            title: nextTitle,
            artist: artist.trim(),
            album: album.trim(),
            trackNumber: trackNumber.trim(),
            year: year.trim(),
            genre: genre.trim(),
          });
        } catch (saveError) {
          setError(rt.friendlyError(saveError));
          setBusy(false);
        }
      }

      return h(Modal, { title: rt.t("editTrack"), onClose, busy },
        h("form", { className: "dmp-modal-form", onSubmit: submit },
          h("div", { className: "dmp-modal-body" },
            h(FormField, { label: rt.t("titleLabel") },
              h("input", {
                className: "dmp-input", value: title, maxLength: 200, required: true,
                "data-autofocus": "true", placeholder: rt.t("titlePlaceholder"),
                onChange: (event) => setTitle(event.target.value),
              })),
            h(FormField, { label: rt.t("artistLabel") },
              h("input", {
                className: "dmp-input", value: artist, maxLength: 200,
                placeholder: rt.t("artistPlaceholder"),
                onChange: (event) => setArtist(event.target.value),
              })),
            h(FormField, { label: rt.t("albumLabel") },
              h("input", {
                className: "dmp-input", value: album, maxLength: 200,
                placeholder: rt.t("albumPlaceholder"),
                onChange: (event) => setAlbum(event.target.value),
              })),
            h(FormField, { label: rt.t("trackNumberLabel") },
              h("input", {
                className: "dmp-input", value: trackNumber, maxLength: 20,
                onChange: (event) => setTrackNumber(event.target.value),
              })),
            h(FormField, { label: rt.t("yearLabel") },
              h("input", {
                className: "dmp-input", value: year, maxLength: 20, inputMode: "numeric",
                onChange: (event) => setYear(event.target.value),
              })),
            h(FormField, { label: rt.t("genreLabel") },
              h("input", {
                className: "dmp-input", value: genre, maxLength: 100,
                onChange: (event) => setGenre(event.target.value),
              })),
            error ? h("p", { className: "dmp-form-error", role: "alert" }, error) : null),
          h("div", { className: "dmp-modal-footer" },
            h("button", { type: "button", className: "dmp-btn", onClick: onClose, disabled: busy }, rt.t("cancel")),
            h("button", { type: "submit", className: "dmp-btn dmp-primary", disabled: busy },
              busy ? rt.t("saving") : rt.t("save")))));
    }

    function PlaylistEditorDialog({ playlist, onClose, onCreate, onUpdate }) {
      const rt = runtime;
      const isEdit = !!playlist;
      const [name, setName] = useState(playlist?.name || "");
      const [description, setDescription] = useState(playlist?.description || "");
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState("");

      async function submit(event) {
        event.preventDefault();
        if (busy) return;
        const nextName = name.trim();
        if (!nextName) {
          setError(rt.t("nameRequired"));
          return;
        }
        setBusy(true);
        setError("");
        try {
          const input = { name: nextName, description: description.trim() };
          if (isEdit) await onUpdate(playlist.id, input);
          else await onCreate(input);
        } catch (saveError) {
          setError(rt.friendlyError(saveError));
          setBusy(false);
        }
      }

      return h(Modal, { title: isEdit ? rt.t("editPlaylist") : rt.t("newPlaylist"), onClose, busy },
        h("form", { className: "dmp-modal-form", onSubmit: submit },
          h("div", { className: "dmp-modal-body" },
            !isEdit ? h("p", { className: "dmp-modal-hint" }, rt.t("createdHint")) : null,
            h(FormField, { label: rt.t("nameLabel") },
              h("input", {
                className: "dmp-input", value: name, maxLength: 80, required: true,
                "data-autofocus": "true", placeholder: rt.t("namePlaceholder"),
                onChange: (event) => setName(event.target.value),
              })),
            h(FormField, { label: rt.t("descLabel") },
              h("textarea", {
                className: "dmp-input dmp-textarea", value: description, maxLength: 300,
                placeholder: rt.t("descPlaceholder"), rows: 3,
                onChange: (event) => setDescription(event.target.value),
              })),
            error ? h("p", { className: "dmp-form-error", role: "alert" }, error) : null),
          h("div", { className: "dmp-modal-footer" },
            h("button", { type: "button", className: "dmp-btn", onClick: onClose, disabled: busy }, rt.t("cancel")),
            h("button", { type: "submit", className: "dmp-btn dmp-primary", disabled: busy },
              busy ? (isEdit ? rt.t("saving") : rt.t("creating")) : (isEdit ? rt.t("save") : rt.t("create"))))));
    }

    function AddToPlaylistDialog({ track, playlists, onClose, onCreateNew, onSave }) {
      const rt = runtime;
      const [selected, setSelected] = useState(() => new Set(playlists.filter((item) => item.trackIds.includes(track.id)).map((item) => item.id)));
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState("");
      const original = useRef(playlists);

      function toggle(id, checked) {
        setSelected((current) => {
          const next = new Set(current);
          if (checked) next.add(id);
          else next.delete(id);
          return next;
        });
      }

      async function save() {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
          await onSave(track, selected, original.current);
        } catch (saveError) {
          setError(rt.friendlyError(saveError));
          setBusy(false);
        }
      }

      return h(Modal, { title: rt.t("addToPlaylistTitle"), onClose, busy, width: 440 },
        h("div", { className: "dmp-modal-body" },
          playlists.length > 0
            ? [
              h("p", { key: "hint", className: "dmp-modal-hint" }, rt.t("addToPlaylistHint")),
              h("div", { key: "list", className: "dmp-check-list" },
                playlists.map((item) => h("label", { key: item.id, className: "dmp-check-row" },
                  h("input", {
                    type: "checkbox", checked: selected.has(item.id),
                    onChange: (event) => toggle(item.id, event.target.checked),
                  }),
                  h("span", { className: "dmp-check-main" },
                    h("span", { className: "dmp-check-title" }, item.name),
                    h("span", { className: "dmp-check-sub" }, rt.countLabel(item.trackIds.length))),
                  selected.has(item.id) ? h("span", { className: "dmp-check-count" }, icon("check", 15)) : null))),
            ]
            : h("p", { className: "dmp-empty-inline" }, rt.t("noPlaylistsInDialog")),
          error ? h("p", { className: "dmp-form-error", role: "alert" }, error) : null),
        h("div", { className: "dmp-modal-footer" },
          h("button", { type: "button", className: "dmp-btn", onClick: onClose, disabled: busy }, rt.t("cancel")),
          playlists.length === 0
            ? h("button", { type: "button", className: "dmp-btn dmp-primary", onClick: onCreateNew, disabled: busy }, rt.t("newPlaylistFirst"))
            : h("button", { type: "button", className: "dmp-btn dmp-primary", onClick: save, disabled: busy, "data-autofocus": "true" },
              busy ? rt.t("saving") : rt.t("save"))));
    }

    function AddTracksDialog({ playlist, libraryTracks, onClose, onSave }) {
      const rt = runtime;
      const [query, setQuery] = useState("");
      const [selected, setSelected] = useState(() => new Set());
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState("");
      const available = useMemo(() => libraryTracks.filter((track) => !playlist.trackIds.includes(track.id)), [libraryTracks, playlist.trackIds]);
      const q = query.trim().toLocaleLowerCase();
      const filtered = useMemo(() => {
        if (!q) return available;
        return available.filter((track) => `${track.title}\n${track.artist}\n${track.album}`.toLocaleLowerCase().includes(q));
      }, [available, q]);
      const allVisibleSelected = filtered.length > 0 && filtered.every((track) => selected.has(track.id));

      function toggle(id, checked) {
        setSelected((current) => {
          const next = new Set(current);
          if (checked) next.add(id);
          else next.delete(id);
          return next;
        });
      }

      function toggleAll() {
        setSelected((current) => {
          const next = new Set(current);
          for (const track of filtered) {
            if (allVisibleSelected) next.delete(track.id);
            else next.add(track.id);
          }
          return next;
        });
      }

      async function save() {
        if (busy || selected.size === 0) return;
        const ids = libraryTracks.filter((track) => selected.has(track.id)).map((track) => track.id);
        if (ids.length === 0) return;
        setBusy(true);
        setError("");
        try {
          await onSave(playlist.id, ids);
        } catch (saveError) {
          setError(rt.friendlyError(saveError));
          setBusy(false);
        }
      }

      return h(Modal, { title: rt.t("pickSongsTitle", { name: playlist.name }), onClose, busy, width: 500 },
        h("div", { className: "dmp-modal-body" },
          libraryTracks.length === 0
            ? h("p", { className: "dmp-empty-inline" }, rt.t("noLibrarySongs"))
            : available.length === 0
              ? h("p", { className: "dmp-empty-inline" }, rt.t("allAlreadyAdded"))
              : [
                h("div", { key: "tools", className: "dmp-modal-tools" },
                  h("div", { className: "dmp-search" },
                    icon("search", 16),
                    h("input", {
                      className: "dmp-input", value: query, placeholder: rt.t("pickSongsSearch"),
                      "data-autofocus": "true", "aria-label": rt.t("pickSongsSearch"),
                      onChange: (event) => setQuery(event.target.value),
                    })),
                  h("button", {
                    type: "button", className: "dmp-link-btn", onClick: toggleAll, disabled: filtered.length === 0,
                  }, allVisibleSelected ? rt.t("clearSelection") : rt.t("selectAll"))),
                h("div", { key: "list", className: "dmp-check-list" },
                  filtered.length === 0
                    ? h("p", { className: "dmp-empty-inline" }, rt.t("noResultsBody"))
                    : filtered.map((track) => h("label", { key: track.id, className: "dmp-check-row" },
                      h("input", {
                        type: "checkbox", checked: selected.has(track.id),
                        onChange: (event) => toggle(track.id, event.target.checked),
                      }),
                      h("span", { className: "dmp-check-main" },
                        h("span", { className: "dmp-check-title" }, track.title),
                        h("span", { className: "dmp-check-sub" }, `${track.artist || rt.t("unknownArtist")}${track.album ? ` · ${track.album}` : ""}`))))),
              ],
          error ? h("p", { className: "dmp-form-error", role: "alert" }, error) : null),
        h("div", { className: "dmp-modal-footer" },
          h("button", { type: "button", className: "dmp-btn", onClick: onClose, disabled: busy }, rt.t("cancel")),
          selected.size > 0 ? h("span", { className: "dmp-summary" }, rt.t("selectedCount", { count: selected.size })) : null,
          h("button", {
            type: "button", className: "dmp-btn dmp-primary",
            onClick: save, disabled: busy || selected.size === 0 || available.length === 0,
          }, busy ? rt.t("saving") : (selected.size > 0 ? rt.t("addSelected", { count: selected.size }) : rt.t("addSelectedNone")))));
    }

    function ConfirmDialog({ title, body, confirmLabel, onClose, onConfirm, danger = true }) {
      const rt = runtime;
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState("");
      async function confirm() {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
          await onConfirm();
          onClose();
        } catch (confirmError) {
          setError(rt.friendlyError(confirmError));
          setBusy(false);
        }
      }
      return h(Modal, { title, onClose, busy, width: 420 },
        h("div", { className: "dmp-modal-body" },
          h("p", { className: "dmp-confirm-text" }, body),
          error ? h("p", { className: "dmp-form-error", role: "alert" }, error) : null),
        h("div", { className: "dmp-modal-footer" },
          h("button", { type: "button", className: "dmp-btn", onClick: onClose, disabled: busy, "data-autofocus": "true" }, rt.t("cancel")),
          h("button", { type: "button", className: cx("dmp-btn", danger ? "dmp-danger" : "dmp-primary"), onClick: confirm, disabled: busy },
            busy ? rt.t("saving") : confirmLabel)));
    }

    function TrackRow({ track, index, queueIds, isCurrent, isPlaying, onPlay, onAddToPlaylist, onEdit, onDelete }) {
      const t = runtime.t;
      const title = track.title || track.originalName || "—";
      const artist = track.artist || t("unknownArtist");
      const current = isCurrent;
      const onClickPlay = (event) => {
        event.stopPropagation();
        onPlay(track.id, queueIds);
      };
      return h("div", {
        className: cx("dmp-library-row", current && "is-current"),
      },
      h("button", {
        type: "button", className: "dmp-index-btn", onClick: onClickPlay,
        "aria-label": `${current && isPlaying ? t("pause") : t("play")} ${title}`,
        title: current && isPlaying ? t("pause") : t("play"),
      }, current
        ? h("span", { className: cx("dmp-eq", isPlaying && "is-playing"), "aria-hidden": true }, h("span"), h("span"), h("span"))
        : [
          h("span", { key: "num", className: "dmp-index-num" }, String(index + 1).padStart(2, "0")),
          h("span", { key: "play", className: "dmp-index-play" }, icon("play", 13)),
        ]),
      h("div", { className: "dmp-track-main" },
        h("div", { className: "dmp-track-art" },
          icon(current ? "brand" : "library", current ? 20 : 18),
          track.coverMime
            ? h("img", {
                className: "dmp-track-art-img",
                src: coverUrl(track.id),
                alt: "",
                loading: "lazy",
                onError: (event) => { event.currentTarget.style.visibility = "hidden"; },
              })
            : null),
        h("div", { className: "dmp-track-text" },
          h("button", { type: "button", className: "dmp-track-title-btn", title, onClick: onClickPlay }, title, track.url ? h("span", { className: "dmp-track-badge", title: track.url }, t("remoteBadge")) : null),
          h("span", { className: "dmp-track-artist", title: artist }, artist))),
      h("div", { className: "dmp-col-album", title: track.album || "" }, track.album || "—"),
      h("div", { className: "dmp-col-duration" }, formatTime(track.durationSec)),
      h("div", { className: "dmp-row-actions" },
        h("button", { type: "button", className: "dmp-icon-btn", title: t("addToPlaylist"), "aria-label": `${t("addToPlaylist")} ${title}`, onClick: () => onAddToPlaylist(track.id) }, icon("playlist-plus", 17)),
        h("button", { type: "button", className: "dmp-icon-btn", title: t("editTrack"), "aria-label": `${t("editTrack")} ${title}`, onClick: () => onEdit(track.id) }, icon("edit", 16)),
        h("button", { type: "button", className: "dmp-icon-btn is-danger", title: t("deleteTrack"), "aria-label": `${t("deleteTrack")} ${title}`, onClick: () => onDelete(track.id) }, icon("trash", 16))));
    }

    /** Pure: case-insensitive substring filter over title/artist/album/originalName. */
    function filterTracks(tracks, needle) {
      const q = (needle || "").trim().toLocaleLowerCase();
      if (!q) return tracks;
      return tracks.filter((track) => `${track.title}\n${track.artist}\n${track.originalName || ""}`.toLocaleLowerCase().includes(q));
    }

    /** Pure: sort a track list copy by mode; sortLocale drives collation. */
    function sortTracks(list, sort, sortLocale, unknownLabel) {
      const copy = list.slice();
      if (sort === "title") copy.sort((a, b) => (a.title || "").localeCompare(b.title || "", sortLocale, { numeric: true, sensitivity: "base" }));
      else if (sort === "artist") copy.sort((a, b) => (a.artist || unknownLabel).localeCompare(b.artist || unknownLabel, sortLocale, { numeric: true, sensitivity: "base" }) || (a.title || "").localeCompare(b.title || "", sortLocale));
      else if (sort === "duration") copy.sort((a, b) => (b.durationSec || 0) - (a.durationSec || 0));
      return copy;
    }

    // Fixed-stride windowing so libraries with thousands of rows stay smooth:
    // only the visible slice (+ overscan) is rendered, with spacers preserving
    // scroll height. Row stride = .dmp-library-row min-height (58) + list gap (2).
    const ROW_STRIDE = 60;
    const VIRTUAL_OVERSCAN = 8;

    function useVirtualWindow(scrollRef, listRef, total, key) {
      const [range, setRange] = useState({ start: 0, end: total });
      useEffect(() => {
        const el = scrollRef.current;
        if (!el) return undefined;
        let raf = 0;
        const update = () => {
          raf = 0;
          const list = listRef.current;
          const listTop = list
            ? list.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
            : 0;
          const first = Math.max(0, Math.floor((el.scrollTop - listTop) / ROW_STRIDE) - VIRTUAL_OVERSCAN);
          const count = Math.ceil((el.clientHeight || 600) / ROW_STRIDE) + VIRTUAL_OVERSCAN * 2;
          const last = Math.min(total, first + count);
          setRange((prev) => (prev.start === first && prev.end === last ? prev : { start: first, end: last }));
        };
        const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
        el.addEventListener("scroll", onScroll, { passive: true });
        const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
        if (ro) {
          ro.observe(el);
          if (listRef.current) ro.observe(listRef.current);
        }
        window.addEventListener("resize", onScroll);
        update();
        return () => {
          el.removeEventListener("scroll", onScroll);
          window.removeEventListener("resize", onScroll);
          if (ro) ro.disconnect();
          if (raf) cancelAnimationFrame(raf);
        };
      }, [scrollRef, listRef, total, key]);
      return range;
    }

    function LibraryView({ tracks, query, onQuery, sort, onSort, onPlay, onAddToPlaylist, onEdit, onDelete }) {
      const rt = runtime;
      const t = rt.t;
      const player = useStore(rt.player);
      const lang = useStore(rt.app).locale;
      const sortLocale = lang === "en" ? "en" : "zh-CN";
      const filtered = useMemo(
        () => sortTracks(filterTracks(tracks, query), sort, sortLocale, t("unknownArtist")),
        [tracks, query, sort, sortLocale, t],
      );
      const visibleIds = useMemo(() => filtered.map((track) => track.id), [filtered]);
      const scrollRef = useRef(null);
      const listRef = useRef(null);
      const vrange = useVirtualWindow(scrollRef, listRef, filtered.length, "library");

      return h("div", { className: "dmp-scroll", ref: scrollRef },
        h("div", { className: "dmp-content-head" },
          h("div", { className: "dmp-heading" },
            h("h1", { className: "dmp-h1" }, t("allTracks")),
            h("p", { className: "dmp-subtitle" }, t("librarySubtitle")))),
        tracks.length === 0
          ? h(EmptyState, {
            iconName: "library",
            title: t("emptyLibraryTitle"),
            body: t("emptyLibraryBody"),
            hint: t("dropHint", { size: formatBytes(rt.app.get().limits.maxUploadBytes) }),
          })
          : [
            h("div", { key: "toolbar", className: "dmp-toolbar" },
              h("div", { className: "dmp-search" },
                icon("search", 16),
                h("input", {
                  type: "search", className: "dmp-input", value: query, placeholder: t("searchLibrary"),
                  "aria-label": t("searchLibrary"), onChange: (event) => onQuery(event.target.value),
                }),
                query ? h("button", {
                  type: "button", className: "dmp-icon-btn dmp-search-clear", onClick: () => onQuery(""),
                  title: t("clearSearch"), "aria-label": t("clearSearch"),
                }, icon("x", 14)) : null),
              h("select", {
                className: "dmp-select", value: sort, "aria-label": t("sortLabel"), title: t("sortLabel"),
                onChange: (event) => onSort(event.target.value),
              },
              h("option", { value: "recent" }, t("sortRecent")),
              h("option", { value: "title" }, t("sortTitle")),
              h("option", { value: "artist" }, t("sortArtist")),
              h("option", { value: "duration" }, t("sortDuration"))),
              h("div", { className: "dmp-toolbar-spacer" }),
              h("div", { className: "dmp-summary" }, rt.countLabel(filtered.length))),
            filtered.length === 0
              ? h(EmptyState, {
                key: "no-results",
                iconName: "search",
                title: t("noResultsTitle"),
                body: t("noResultsBody"),
              }, h("button", { type: "button", className: "dmp-btn", onClick: () => onQuery("") }, icon("x", 15), t("clearSearch")))
              : h("div", { key: "list", className: "dmp-list-pad" },
                h("div", { className: "dmp-list-header" },
                  h("span", { "aria-hidden": true }),
                  h("span", null, t("tableTrack")),
                  h("span", { className: "dmp-col-album" }, t("tableAlbum")),
                  h("span", null, t("tableDuration")),
                  h("span", { "aria-hidden": true })),
                h("div", { className: "dmp-track-list", role: "list", ref: listRef },
                  vrange.start > 0
                    ? h("div", { key: "v-top", "aria-hidden": true, style: { height: vrange.start * ROW_STRIDE } })
                    : null,
                  filtered.slice(vrange.start, vrange.end).map((track, offset) => h(TrackRow, {
                    key: track.id,
                    track,
                    index: vrange.start + offset,
                    queueIds: visibleIds,
                    isCurrent: player.trackId === track.id,
                    isPlaying: player.isPlaying,
                    onPlay,
                    onAddToPlaylist,
                    onEdit,
                    onDelete,
                  })),
                  vrange.end < filtered.length
                    ? h("div", { key: "v-bottom", "aria-hidden": true, style: { height: (filtered.length - vrange.end) * ROW_STRIDE } })
                    : null)),
          ]);
    }

    function PlaylistRow({ track, index, total, queueIds, isCurrent, isPlaying, reordering, onPlay, onMoveUp, onMoveDown, onRemove }) {
      const t = runtime.t;
      const title = track.title || track.originalName || "—";
      const artist = track.artist || t("unknownArtist");
      const onClickPlay = (event) => {
        event.stopPropagation();
        onPlay(track.id, queueIds);
      };
      return h("div", {
        className: cx("dmp-playlist-row", isCurrent && "is-current"),
      },
      h("div", { className: "dmp-reorder" },
        h("button", {
          type: "button", className: "dmp-icon-btn", disabled: reordering || index === 0,
          onClick: () => onMoveUp(track.id), title: t("moveUp"), "aria-label": `${t("moveUp")} ${title}`,
        }, icon("chevron-up", 15)),
        h("button", {
          type: "button", className: "dmp-icon-btn", disabled: reordering || index === total - 1,
          onClick: () => onMoveDown(track.id), title: t("moveDown"), "aria-label": `${t("moveDown")} ${title}`,
        }, icon("chevron-down", 15))),
      h("button", {
        type: "button", className: "dmp-index-btn", onClick: onClickPlay,
        "aria-label": `${isCurrent && isPlaying ? t("pause") : t("play")} ${title}`,
        title: isCurrent && isPlaying ? t("pause") : t("play"),
      }, isCurrent
        ? h("span", { className: cx("dmp-eq", isPlaying && "is-playing"), "aria-hidden": true }, h("span"), h("span"), h("span"))
        : [
          h("span", { key: "num", className: "dmp-index-num" }, String(index + 1).padStart(2, "0")),
          h("span", { key: "play", className: "dmp-index-play" }, icon("play", 13)),
        ]),
      h("div", { className: "dmp-track-main" },
        h("div", { className: "dmp-track-art" },
          icon(isCurrent ? "brand" : "library", isCurrent ? 19 : 17),
          track.coverMime
            ? h("img", {
                className: "dmp-track-art-img",
                src: coverUrl(track.id),
                alt: "",
                loading: "lazy",
                onError: (event) => { event.currentTarget.style.visibility = "hidden"; },
              })
            : null),
        h("div", { className: "dmp-track-text" },
          h("button", { type: "button", className: "dmp-track-title-btn", title, onClick: onClickPlay }, title, track.url ? h("span", { className: "dmp-track-badge", title: track.url }, t("remoteBadge")) : null),
          h("span", { className: "dmp-track-artist", title: artist }, artist))),
      h("div", { className: "dmp-col-album", title: track.album || "" }, track.album || "—"),
      h("div", { className: "dmp-col-duration" }, formatTime(track.durationSec)),
      h("div", { className: "dmp-row-actions" },
        h("button", {
          type: "button", className: "dmp-icon-btn is-danger", title: t("removeFromPlaylist"),
          "aria-label": `${t("removeFromPlaylist")} ${title}`, onClick: () => onRemove(track.id),
        }, icon("x", 16))));
    }

    function PlaylistView({ playlist, tracks, query, onQuery, onPlay, onAddSongs, onEditPlaylist, onDeletePlaylist, onCreatePlaylist, onImportM3u, onExportM3u, onMove, onRemove, reordering }) {
      const rt = runtime;
      const t = rt.t;
      const player = useStore(rt.player);
      const filtered = filterTracks(tracks, query);
      const visibleIds = filtered.map((track) => track.id);
      const scrollRef = useRef(null);
      const listRef = useRef(null);
      const vrange = useVirtualWindow(scrollRef, listRef, filtered.length, playlist ? playlist.id : "");
      if (!playlist) {
        return h("div", { className: "dmp-scroll" },
          h("div", { className: "dmp-content-head" },
            h("div", { className: "dmp-heading" },
              h("h1", { className: "dmp-h1" }, t("playlists")))),
          h(EmptyState, {
            iconName: "playlist",
            title: t("noPlaylistSelectedTitle"),
            body: t("noPlaylistSelectedBody"),
            hint: t("createdHint"),
          }, h("button", { type: "button", className: "dmp-btn dmp-primary", onClick: onCreatePlaylist }, icon("plus", 16), t("createFirstPlaylist"))));
      }

      const totalCount = tracks.length;
      const totalDuration = tracks.reduce((sum, track) => sum + (Number.isFinite(track.durationSec) && track.durationSec > 0 ? track.durationSec : 0), 0);

      return h("div", { className: "dmp-scroll", ref: scrollRef },
        h("div", { className: "dmp-playlist-hero" },
          h("div", { className: "dmp-playlist-cover", role: "img", "aria-label": t("coverAlt") }, icon("playlist", 46)),
          h("div", { className: "dmp-playlist-hero-info" },
            h("h1", { className: "dmp-playlist-hero-title" }, playlist.name),
            h("p", { className: "dmp-playlist-desc" }, playlist.description || t("playlistNoDesc")),
            h("div", { className: "dmp-playlist-meta" }, `${rt.countLabel(totalCount)} · ${formatTime(totalDuration)}`),
            h("div", { className: "dmp-playlist-actions" },
              h("button", {
                type: "button", className: "dmp-btn dmp-primary dmp-small", disabled: filtered.length === 0,
                onClick: () => onPlay(visibleIds[0], visibleIds),
              }, icon("play", 14), t("playAll")),
              h("button", { type: "button", className: "dmp-btn dmp-small", onClick: onAddSongs }, icon("plus", 14), t("addSongs")),
              h("button", { type: "button", className: "dmp-btn dmp-small", onClick: onImportM3u }, icon("upload", 14), t("importM3u")),
              h("button", { type: "button", className: "dmp-btn dmp-small", disabled: totalCount === 0, onClick: onExportM3u }, icon("download", 14), t("exportM3u")),
              h("button", { type: "button", className: "dmp-btn dmp-small dmp-ghost", onClick: onEditPlaylist }, icon("edit", 14), t("editPlaylist")),
              h("button", { type: "button", className: "dmp-btn dmp-small dmp-ghost dmp-soft-danger", onClick: onDeletePlaylist }, icon("trash", 14), t("deletePlaylist"))))),
        totalCount > 0
          ? h("div", { className: "dmp-toolbar" },
            h("div", { className: "dmp-search" },
              icon("search", 16),
              h("input", {
                type: "search", className: "dmp-input", value: query, placeholder: t("searchPlaylist"),
                "aria-label": t("searchPlaylist"), onChange: (event) => onQuery(event.target.value),
              }),
              query ? h("button", {
                type: "button", className: "dmp-icon-btn dmp-search-clear", onClick: () => onQuery(""),
                title: t("clearSearch"), "aria-label": t("clearSearch"),
              }, icon("x", 14)) : null),
            h("div", { className: "dmp-toolbar-spacer" }),
            h("div", { className: "dmp-summary" }, rt.countLabel(filtered.length)))
          : null,
        totalCount === 0
          ? h(EmptyState, {
            iconName: "playlist",
            title: t("playlistEmptyTitle"),
            body: t("playlistEmptyBody"),
          }, h("button", { type: "button", className: "dmp-btn dmp-primary", onClick: onAddSongs }, icon("plus", 16), t("addSongs")))
          : filtered.length === 0
            ? h(EmptyState, {
              iconName: "search",
              title: t("noResultsTitle"),
              body: t("noResultsBody"),
            }, h("button", { type: "button", className: "dmp-btn", onClick: () => onQuery("") }, icon("x", 15), t("clearSearch")))
            : h("div", { className: "dmp-list-pad" },
              h("div", { className: "dmp-track-list", role: "list", ref: listRef },
                vrange.start > 0
                  ? h("div", { key: "v-top", "aria-hidden": true, style: { height: vrange.start * ROW_STRIDE } })
                  : null,
                filtered.slice(vrange.start, vrange.end).map((track, offset) => h(PlaylistRow, {
                  key: track.id,
                  track,
                  index: vrange.start + offset,
                  total: filtered.length,
                  queueIds: visibleIds,
                  isCurrent: player.trackId === track.id,
                  isPlaying: player.isPlaying,
                  reordering: reordering === true,
                  onPlay,
                  onMoveUp: (trackId) => onMove(playlist.id, trackId, -1, visibleIds),
                  onMoveDown: (trackId) => onMove(playlist.id, trackId, 1, visibleIds),
                  onRemove: (trackId) => onRemove(playlist.id, trackId),
                })),
                vrange.end < filtered.length
                  ? h("div", { key: "v-bottom", "aria-hidden": true, style: { height: (filtered.length - vrange.end) * ROW_STRIDE } })
                  : null)));
    }

    /** Parse lyrics into { synced, lines: [{ t, text }] }; unsynced lines have t=null. */
    function parseLyricsClient(text) {
      const tagRe = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,2}))?\]/g;
      const lines = [];
      let synced = false;
      for (const raw of String(text ?? "").split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        const times = [...line.matchAll(tagRe)];
        const body = line.replace(tagRe, "").trim();
        if (times.length && body) {
          synced = true;
          for (const m of times) {
            const frac = m[3] ? Number(m[3]) / (m[3].length === 2 ? 100 : 1000) : 0;
            lines.push({ t: Number(m[1]) * 60 + Number(m[2]) + frac, text: body });
          }
        } else {
          lines.push({ t: null, text: line });
        }
      }
      lines.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
      return { synced, lines };
    }

    /** Return the synced lyric line active at position seconds ('' when none). */
    function lyricLineAt(text, position) {
      let best = "";
      let bestT = -1;
      for (const line of parseLyricsClient(text).lines) {
        if (line.t === null) continue;
        if (line.t <= position && line.t >= bestT) { bestT = line.t; best = line.text; }
      }
      return best;
    }

    // Minimal ambient lyrics line (shell.overlay): flashes the current lyric line
    // of the playing track, then fades out so it never covers content. On by
    // default; toggle from the player bar. Display-only (pointer-events: none).
    // In-panel synced lyrics: large readable lines, the current line is
    // highlighted and auto-centered, clicking a line seeks to it. Manual
    // scrolling briefly pauses the auto-follow so it never fights the user.
    function LyricView({ onClose }) {
      const rt = runtime;
      const t = rt.t;
      const app = useStore(rt.app);
      const player = useStore(rt.player);
      const [lyrics, setLyrics] = useState("");
      const [paused, setPaused] = useState(false);
      const paneRef = useRef(null);
      const listRef = useRef(null);
      const pauseTimer = useRef(0);
      const trackId = player.trackId;
      const track = trackId ? (app.data?.tracks.find((item) => item.id === trackId) ?? null) : null;

      useEffect(() => {
        let live = true;
        setLyrics("");
        if (!trackId) return () => { live = false; };
        rt.fetchLyrics(trackId).then((text) => { if (live) setLyrics(text); });
        return () => { live = false; };
      }, [trackId]);

      const parsed = useMemo(() => (lyrics ? parseLyricsClient(lyrics) : { synced: false, lines: [] }), [lyrics]);
      const current = useMemo(() => {
        if (!parsed.synced) return -1;
        let idx = -1;
        for (let i = 0; i < parsed.lines.length; i += 1) {
          const lineT = parsed.lines[i].t;
          if (lineT === null) continue;
          if (lineT <= (player.currentTime || 0)) idx = i;
          else break;
        }
        return idx;
      }, [parsed, player.currentTime]);

      useEffect(() => {
        if (paused || current < 0) return;
        const pane = paneRef.current;
        const list = listRef.current;
        const el = list && list.children[current];
        if (!pane || !el) return;
        const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const top = el.offsetTop - pane.clientHeight / 2 + el.offsetHeight / 2;
        pane.scrollTo({ top: Math.max(0, top), behavior: reduced ? "auto" : "smooth" });
      }, [current, paused]);

      useEffect(() => () => window.clearTimeout(pauseTimer.current), []);
      const pauseFollow = () => {
        setPaused(true);
        window.clearTimeout(pauseTimer.current);
        pauseTimer.current = window.setTimeout(() => setPaused(false), 6000);
      };

      const head = h("div", { className: "dmp-lyric-view-head" },
        h("div", null,
          h("div", { className: "dmp-lyric-view-title" }, track ? track.title : t("lyricView")),
          h("div", { className: "dmp-lyric-view-artist" }, track ? (track.artist || t("unknownArtist")) : "")),
        h("div", { className: "dmp-lyric-view-head-actions" },
          paused ? h("button", { type: "button", className: "dmp-btn", onClick: () => setPaused(false) }, t("lyricResume")) : null,
          h("button", { type: "button", className: "dmp-icon-btn", onClick: onClose, "aria-label": t("lyricClose"), title: t("lyricClose") }, icon("x", 16))));

      if (!track) {
        return h("div", { className: "dmp-lyric-view" }, head,
          h("div", { className: "dmp-center-state" }, h("p", { className: "dmp-empty-body" }, t("lyricNothingPlaying"))));
      }
      if (!lyrics) {
        return h("div", { className: "dmp-lyric-view" }, head,
          h("div", { className: "dmp-center-state" }, h("p", { className: "dmp-empty-body" }, t("lyricEmpty"))));
      }
      return h("div", { className: "dmp-lyric-view" }, head,
        h("div", { className: "dmp-lyric-pane", ref: paneRef, onWheel: pauseFollow, onTouchStart: pauseFollow, onKeyDown: pauseFollow },
          h("div", { className: "dmp-lyric-lines", ref: listRef },
            parsed.synced
              ? parsed.lines.map((line, i) => h("button", {
                key: i, type: "button",
                className: cx("dmp-lyric-line", i === current && "is-current"),
                onClick: () => { if (line.t !== null) { rt.seek(line.t); setPaused(false); } },
              }, line.text))
              : h("div", { className: "dmp-lyric-plain" }, lyrics))));
    }

    // Self-contained styling for the floating lyric pill so it looks right even
    // when the music panel is closed (shell.overlay carries its own <style>,
    // mirroring how GlobalToasts injects GLOBAL_TOAST_STYLES).
    const LYRIC_WIDGET_STYLES = `
      .dmp-lyric-widget {
        position: fixed;
        left: 50%;
        bottom: 18px;
        transform: translateX(-50%);
        display: flex;
        align-items: center;
        gap: 8px;
        max-width: min(72vw, 560px);
        padding: 6px 16px;
        border-radius: 999px;
        background: rgba(128, 128, 128, 0.12);
        -webkit-backdrop-filter: blur(10px);
        backdrop-filter: blur(10px);
        border: 1px solid rgba(128, 128, 128, 0.18);
        color: inherit;
        font-size: 13px;
        line-height: 1.4;
        letter-spacing: 0.01em;
        pointer-events: none;
        z-index: 60;
        transition: opacity 0.6s ease;
      }
      .dmp-lyric-widget-note { flex: none; opacity: 0.7; }
      .dmp-lyric-widget-text {
        min-width: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
    `;

    function LyricWidget() {
      const rt = runtime;
      const app = useStore(rt.app);
      const player = useStore(rt.player);
      const [lyrics, setLyrics] = useState("");
      const [shown, setShown] = useState(false);
      const trackId = player.trackId;
      useEffect(() => {
        let live = true;
        setLyrics("");
        if (!trackId) return () => { live = false; };
        rt.fetchLyrics(trackId).then((text) => { if (live) setLyrics(text); });
        return () => { live = false; };
      }, [trackId]);
      const label = lyrics ? lyricLineAt(lyrics, player.currentTime || 0) : "";
      // Ambient, not persistent: flash briefly whenever the active line changes,
      // then fade out so the pill never sits over the composer / status text.
      useEffect(() => {
        if (!label || app.lyricWidget !== true) { setShown(false); return undefined; }
        setShown(true);
        const timer = window.setTimeout(() => setShown(false), 4000);
        return () => window.clearTimeout(timer);
      }, [label, app.lyricWidget]);
      if (app.lyricWidget !== true || !trackId || !label) return null;
      return h(React.Fragment, null,
        h("style", null, LYRIC_WIDGET_STYLES),
        h("div", { className: "dmp-lyric-widget", style: { opacity: shown ? 1 : 0 }, "aria-hidden": true },
          h("span", { className: "dmp-lyric-widget-note" }, "♪"),
          h("span", { className: "dmp-lyric-widget-text" }, label)));
    }

    function PlayerBar() {
      const rt = runtime;
      const t = rt.t;
      const app = useStore(rt.app);
      const player = useStore(rt.player);
      const track = player.trackId ? (app.data?.tracks.find((item) => item.id === player.trackId) ?? null) : null;
      const duration = track ? (player.duration > 0 ? player.duration : (track.durationSec || 0)) : 0;
      const progress = duration > 0 ? Math.min(100, Math.max(0, (player.currentTime / duration) * 100)) : 0;
      const volume = player.muted ? 0 : player.volume;
      const volumePct = Math.round(volume * 100);
      const repeatLabel = player.repeat === "one" ? t("repeatOne") : player.repeat === "all" ? t("repeatAll") : t("repeatOff");
      const kicker = track
        ? (player.loading ? t("loadingTrack") : player.isPlaying ? t("nowPlaying") : t("player"))
        : t("player");
      const [lyricsText, setLyricsText] = useState("");
      useEffect(() => {
        let live = true;
        setLyricsText("");
        const id = track ? track.id : null;
        if (!id) return () => { live = false; };
        rt.fetchLyrics(id).then((text) => { if (live) setLyricsText(text); });
        return () => { live = false; };
      }, [track && track.id]);
      const lyricLine = useMemo(
        () => (lyricsText ? lyricLineAt(lyricsText, player.currentTime || 0) : ""),
        [lyricsText, player.currentTime],
      );

      return h("footer", { className: "dmp-player", "aria-label": t("playerRegion") },
        h("div", { className: "dmp-now" },
          h("div", { className: cx("dmp-now-cover", track && "has-track") },
            icon(track ? "brand" : "library", track ? 23 : 21),
            track && track.coverMime
              ? h("img", {
                  className: "dmp-now-cover-img",
                  src: coverUrl(track.id),
                  alt: "",
                  loading: "lazy",
                  onError: (event) => { event.currentTarget.style.visibility = "hidden"; },
                })
              : null),
          h("div", { className: "dmp-now-text" },
            h("div", { className: "dmp-now-kicker" }, kicker),
            h("div", { className: "dmp-now-title", title: track ? track.title : undefined }, track ? track.title : t("notPlaying")),
            h("div", { className: "dmp-now-artist" }, track ? (track.artist || t("unknownArtist")) : t("notPlayingHint")),
            lyricLine ? h("div", { className: "dmp-now-lyric", title: lyricLine }, lyricLine) : null)),
        h("div", { className: "dmp-controls" },
          h("div", { className: "dmp-transport" },
            h("button", {
              type: "button", className: cx("dmp-icon-btn", player.shuffle && "is-active"),
              onClick: rt.toggleShuffle, "aria-pressed": player.shuffle, "aria-label": t("shuffle"), title: t("shuffle"),
            }, icon("shuffle", 17)),
            h("button", {
              type: "button", className: "dmp-icon-btn", onClick: rt.previous,
              "aria-label": t("previous"), title: t("previous"), disabled: !track,
            }, icon("previous", 19)),
            h("button", {
              type: "button", className: "dmp-play-big", onClick: rt.togglePlay,
              "aria-label": player.isPlaying ? t("pause") : t("play"), title: player.isPlaying ? t("pause") : t("play"),
              disabled: !app.data,
            }, icon(player.isPlaying ? "pause" : "play", 20)),
            h("button", {
              type: "button", className: "dmp-icon-btn", onClick: rt.stop,
              "aria-label": t("stop"), title: t("stop"), disabled: !track,
            }, icon("stop", 16)),
            h("button", {
              type: "button", className: "dmp-icon-btn", onClick: rt.next,
              "aria-label": t("next"), title: t("next"), disabled: !track,
            }, icon("next", 19)),
            h("button", {
              type: "button", className: cx("dmp-icon-btn", player.repeat !== "off" && "is-active"),
              onClick: rt.cycleRepeat, "aria-label": repeatLabel, title: repeatLabel, "aria-pressed": player.repeat !== "off",
            }, icon(player.repeat === "one" ? "repeat-one" : "repeat", 17)),
            h("button", {
              type: "button", className: cx("dmp-icon-btn", app.lyricWidget && "is-active"),
              onClick: () => { const on = app.lyricWidget !== true; rt.app.set({ lyricWidget: on }); rt.rememberUi({ lyricWidget: on }); },
              "aria-label": t("lyricWidget"), title: t("lyricWidget"), "aria-pressed": app.lyricWidget === true,
            }, icon("lyric", 17)),
            h("button", {
              type: "button", className: cx("dmp-icon-btn", app.lyricView && "is-active"),
              onClick: () => rt.app.set({ lyricView: app.lyricView !== true }),
              "aria-label": t("lyricView"), title: t("lyricView"), disabled: !track, "aria-pressed": app.lyricView === true,
            }, icon("expand", 17))),
          h("div", { className: "dmp-progress" },
            h("span", { className: "dmp-time" }, formatTime(player.currentTime)),
            h("input", {
              type: "range", className: "dmp-range", min: 0, max: duration > 0 ? duration : 0, step: 0.1,
              value: duration > 0 ? Math.min(player.currentTime, duration) : 0,
              disabled: !track || !(duration > 0), "aria-label": t("progress"), title: t("progress"),
              style: { "--dmp-fill": `${progress}%` },
              onChange: (event) => rt.seek(Number(event.target.value)),
            }),
            h("span", { className: "dmp-time" }, formatTime(duration)))),
        h("div", { className: "dmp-volume" },
          h("button", {
            type: "button", className: "dmp-icon-btn", onClick: rt.toggleMute,
            "aria-label": player.muted ? t("unmute") : t("mute"), title: player.muted ? t("unmute") : t("mute"),
          }, icon(player.muted || player.volume === 0 ? "volume-x" : "volume", 18)),
          h("input", {
            type: "range", className: "dmp-range", min: 0, max: 1, step: 0.01, value: volume,
            "aria-label": t("volume"), title: t("volume"),
            style: { "--dmp-fill": `${volumePct}%` },
            onChange: (event) => rt.setVolume(Number(event.target.value)),
          })));
    }

    function SidebarIcon(props) {
      const size = props && Number.isFinite(Number(props.size)) ? Number(props.size) : 20;
      return icon("brand", size);
    }

    function MusicPage() {
      const rt = runtime;
      const app = useStore(rt.app);
      const player = useStore(rt.player);
      const t = rt.t;
      const data = app.data;
      const tracks = data ? data.tracks : [];
      const playlists = data ? data.playlists : [];
      const trackMap = useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks]);
      const totalBytes = useMemo(() => tracks.reduce((sum, track) => sum + (Number(track.size) || 0), 0), [tracks]);

      const [view, setView] = useState(rt.prefs.view === "playlist" ? "playlist" : "library");
      const [selectedId, setSelectedId] = useState(rt.prefs.playlistId);
      const [query, setQuery] = useState("");
      const [sort, setSort] = useState("recent");
      const [dialog, setDialog] = useState(null);
      const [remoteUrl, setRemoteUrl] = useState("");
      const [dragOver, setDragOver] = useState(false);
      const [reorderingId, setReorderingId] = useState(null);
      const fileInputRef = useRef(null);
      const m3uInputRef = useRef(null);
      const dragDepth = useRef(0);
      const reorderBusyRef = useRef(null);

      const selectedPlaylist = playlists.find((item) => item.id === selectedId) ?? null;
      const playlistTracks = selectedPlaylist
        ? selectedPlaylist.trackIds.map((id) => trackMap.get(id)).filter(Boolean)
        : [];

      // Tell the runtime whether the panel is mounted: toasts render in-panel
      // while it is open, or route to the global body overlay when closed.
      useEffect(() => {
        rt.setPanelOpen(true);
        return () => rt.setPanelOpen(false);
      }, [rt]);

      useEffect(() => {
        setQuery("");
      }, [view, selectedId]);

      useEffect(() => {
        if (!data) return;
        if (view === "playlist" && selectedId && !playlists.some((item) => item.id === selectedId)) {
          const next = playlists[0]?.id ?? null;
          setSelectedId(next);
          rt.rememberUi({ playlistId: next });
        }
      }, [data, view, selectedId, playlists, rt]);

      useEffect(() => {
        if (data && view === "playlist" && !selectedId && playlists.length > 0) {
          setSelectedId(playlists[0].id);
          rt.rememberUi({ playlistId: playlists[0].id });
        }
      }, [data, view, selectedId, playlists, rt]);

      function addRemoteStream() {
        const url = remoteUrl.trim();
        if (!url) return;
        rt.request("/tracks", { method: "POST", body: { url, title: "" } })
          .then(() => { setRemoteUrl(""); return rt.loadState(); })
          .catch(() => { /* surface via library error state */ });
      }

      function goLibrary() {
        setView("library");
        rt.rememberUi({ view: "library" });
        app.set({ lyricView: false });
      }

      function goPlaylist(id) {
        if (!id) return;
        setView("playlist");
        setSelectedId(id);
        rt.rememberUi({ view: "playlist", playlistId: id });
        app.set({ lyricView: false });
      }

      function newPlaylist() {
        setDialog({ type: "playlistEdit", playlistId: null });
      }

      function openFilePicker() {
        if (rt.app.get().upload) return;
        if (fileInputRef.current) fileInputRef.current.click();
      }

      function openM3uPicker() {
        if (m3uInputRef.current) m3uInputRef.current.click();
      }

      async function onM3uInput(event) {
        const file = event.target.files && event.target.files[0];
        event.target.value = "";
        if (!file) return;
        await importM3u(file);
      }

      async function importM3u(file) {
        try {
          const text = await file.text();
          const entries = parseM3u(text);
          if (entries.length === 0) {
            rt.toast(t("toastM3uEmpty"), "warn");
            return;
          }
          // Split into remote (http/https) and local entries
          const remoteEntries = entries.filter((e) => isRemoteEntry(e.path));
          const localEntries = entries.filter((e) => !isRemoteEntry(e.path));
          // Create remote tracks for http(s) entries via POST /tracks
          const remoteIds = [];
          for (const entry of remoteEntries) {
            try {
              const result = await rt.request("/tracks", {
                method: "POST",
                body: { url: entry.path, title: entry.title || "" },
              });
              if (result && result.track && result.track.id) remoteIds.push(result.track.id);
            } catch { /* skip failed remote, continue */ }
          }
          // Match local entries against library by basename
          const { matchedIds } = matchEntries(localEntries, tracks);
          const allIds = [...matchedIds, ...remoteIds];
          if (allIds.length === 0) {
            rt.toast(t("toastM3uNoMatch"), "warn");
            return;
          }
          const name = (file.name || "").replace(/\.(m3u8?|txt)$/i, "").trim() || t("m3uDefaultName");
          const playlist = await rt.createPlaylist({ name, description: "" });
          await rt.addTracksToPlaylist(playlist.id, allIds);
          rt.toast(t("toastM3uImported", { total: allIds.length, local: matchedIds.length, remote: remoteIds.length }), "success");
          goPlaylist(playlist.id);
        } catch (error) {
          rt.toast(rt.friendlyError(error), "error");
        }
      }

      function exportM3u(playlist, list) {
        try {
          const lines = ["#EXTM3U"];
          for (const track of list) {
            const seconds = Number.isFinite(track.durationSec) && track.durationSec > 0 ? Math.round(track.durationSec) : -1;
            const title = [track.artist, track.title].filter(Boolean).join(" - ") || track.originalName || "—";
            lines.push(`#EXTINF:${seconds},${title}`);
            lines.push(track.originalName || `${track.id}.mp3`);
          }
          const blob = new Blob([lines.join("\n")], { type: "audio/x-mpegurl" });
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = `${String(playlist.name || "playlist").replace(/[\\/:*?"<>|]/g, "_")}.m3u`;
          anchor.click();
          URL.revokeObjectURL(url);
          rt.toast(t("toastM3uExported", { name: playlist.name }), "success");
        } catch (error) {
          rt.toast(rt.friendlyError(error), "error");
        }
      }

      function toggleOrPlay(trackId, queueIds) {
        const playerNow = rt.player.get();
        if (playerNow.trackId === trackId) rt.togglePlay();
        else rt.playTrack(trackId, queueIds);
      }

      async function saveTrack(trackId, patch) {
        await rt.updateTrack(trackId, patch);
        rt.toast(t("toastTrackSaved"), "success");
        setDialog(null);
      }

      async function createPlaylistFromDialog(input, addTrackId) {
        const playlist = await rt.createPlaylist(input);
        if (addTrackId) {
          try {
            await rt.addTracksToPlaylist(playlist.id, [addTrackId]);
          } catch (error) {
            rt.toast(rt.friendlyError(error), "error");
          }
        }
        rt.toast(t("toastPlaylistCreated", { name: playlist.name }), "success");
        goPlaylist(playlist.id);
        setDialog(null);
        return playlist;
      }

      async function updatePlaylistFromDialog(playlistId, input) {
        const playlist = await rt.updatePlaylist(playlistId, input);
        rt.toast(t("toastPlaylistUpdated"), "success");
        setDialog(null);
        return playlist;
      }

      async function savePlaylistMembership(track, selectedIds, originalPlaylists) {
        for (const playlist of originalPlaylists) {
          const had = playlist.trackIds.includes(track.id);
          const has = selectedIds.has(playlist.id);
          if (has && !had) await rt.addTracksToPlaylist(playlist.id, [track.id]);
          else if (!has && had) await rt.removeTrackFromPlaylist(playlist.id, track.id);
        }
        rt.toast(t("toastPlaylistsUpdated"), "success");
        setDialog(null);
      }

      async function saveAddedTracks(playlistId, trackIds) {
        await rt.addTracksToPlaylist(playlistId, trackIds);
        rt.toast(t("toastSongsAdded", { count: trackIds.length }), "success");
        setDialog(null);
      }

      async function confirmDeleteTrack(track) {
        await rt.deleteTrack(track.id);
        rt.toast(t("toastTrackDeleted", { name: track.title || track.originalName }), "success");
      }

      async function confirmDeletePlaylist(playlist) {
        await rt.deletePlaylist(playlist.id);
        rt.toast(t("toastPlaylistDeleted"), "success");
        if (selectedId === playlist.id) {
          const remaining = rt.app.get().data ? rt.app.get().data.playlists : [];
          const next = remaining[0]?.id ?? null;
          setSelectedId(next);
          rt.rememberUi({ playlistId: next });
        }
      }

      async function movePlaylistTrack(playlistId, trackId, direction, visibleIds) {
        if (reorderBusyRef.current) return;
        const playlist = (rt.app.get().data?.playlists ?? []).find((item) => item.id === playlistId);
        if (!playlist) return;
        const from = playlist.trackIds.indexOf(trackId);
        const visible = Array.isArray(visibleIds) ? visibleIds : playlist.trackIds;
        const visibleIndex = visible.indexOf(trackId);
        const neighborId = visibleIndex >= 0 ? visible[visibleIndex + direction] : null;
        const to = neighborId ? playlist.trackIds.indexOf(neighborId) : -1;
        if (from < 0 || to < 0 || to === from) return;
        const next = playlist.trackIds.slice();
        [next[from], next[to]] = [next[to], next[from]];
        reorderBusyRef.current = playlistId;
        setReorderingId(playlistId);
        try {
          await rt.setPlaylistTracks(playlistId, next);
        } catch (error) {
          rt.toast(rt.friendlyError(error), "error");
        } finally {
          reorderBusyRef.current = null;
          setReorderingId(null);
        }
      }

      async function removePlaylistTrack(playlistId, trackId) {
        const track = trackMap.get(trackId);
        try {
          await rt.removeTrackFromPlaylist(playlistId, trackId);
          rt.toast(t("toastRemovedFromPlaylist", { name: track ? track.title : "" }), "info");
        } catch (error) {
          rt.toast(rt.friendlyError(error), "error");
        }
      }

      function hasFiles(event) {
        const types = event.dataTransfer && event.dataTransfer.types;
        return types ? Array.from(types).includes("Files") : false;
      }

      function onDragEnter(event) {
        if (!hasFiles(event) || app.phase !== "ready" || app.upload) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDragOver(true);
      }

      function onDragOver(event) {
        if (!hasFiles(event) || app.phase !== "ready") return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      }

      function onDragLeave(event) {
        if (!hasFiles(event)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragOver(false);
      }

      function onDrop(event) {
        if (!hasFiles(event)) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDragOver(false);
        if (app.phase === "ready" && !rt.app.get().upload) void rt.uploadFiles(event.dataTransfer.files);
      }

      function onFileInput(event) {
        const files = event.target.files;
        if (files && files.length > 0 && !rt.app.get().upload) void rt.uploadFiles(files);
        event.target.value = "";
      }

      let dialogNode = null;
      if (dialog) {
        const activeTrack = dialog.trackId ? trackMap.get(dialog.trackId) : null;
        const activePlaylist = dialog.playlistId ? playlists.find((item) => item.id === dialog.playlistId) : null;
        if (dialog.type === "trackEdit" && activeTrack) {
          dialogNode = h(TrackEditorDialog, {
            key: `track-${activeTrack.id}`,
            track: activeTrack,
            onClose: () => setDialog(null),
            onSave: saveTrack,
          });
        } else if (dialog.type === "playlistEdit") {
          dialogNode = h(PlaylistEditorDialog, {
            key: `playlist-${dialog.playlistId || "new"}`,
            playlist: activePlaylist,
            onClose: () => setDialog(null),
            onCreate: (input) => createPlaylistFromDialog(input, dialog.addTrackId),
            onUpdate: updatePlaylistFromDialog,
          });
        } else if (dialog.type === "addToPlaylist" && activeTrack) {
          dialogNode = h(AddToPlaylistDialog, {
            key: `membership-${activeTrack.id}`,
            track: activeTrack,
            playlists,
            onClose: () => setDialog(null),
            onCreateNew: () => setDialog({ type: "playlistEdit", playlistId: null, addTrackId: dialog.trackId }),
            onSave: savePlaylistMembership,
          });
        } else if (dialog.type === "addTracks" && activePlaylist) {
          dialogNode = h(AddTracksDialog, {
            key: `add-${activePlaylist.id}`,
            playlist: activePlaylist,
            libraryTracks: tracks,
            onClose: () => setDialog(null),
            onSave: saveAddedTracks,
          });
        } else if (dialog.type === "confirmDeleteTrack" && activeTrack) {
          dialogNode = h(ConfirmDialog, {
            key: `delete-track-${activeTrack.id}`,
            title: t("confirmDeleteTrackTitle"),
            body: t("confirmDeleteTrackBody", { name: activeTrack.title || activeTrack.originalName }),
            confirmLabel: t("deleteTrackConfirm"),
            onClose: () => setDialog(null),
            onConfirm: () => confirmDeleteTrack(activeTrack),
            danger: true,
          });
        } else if (dialog.type === "confirmDeletePlaylist" && activePlaylist) {
          dialogNode = h(ConfirmDialog, {
            key: `delete-playlist-${activePlaylist.id}`,
            title: t("confirmDeletePlaylistTitle"),
            body: t("confirmDeletePlaylistBody", { name: activePlaylist.name }),
            confirmLabel: t("deletePlaylistConfirm"),
            onClose: () => setDialog(null),
            onConfirm: () => confirmDeletePlaylist(activePlaylist),
            danger: true,
          });
        }
      }

      return h("div", {
        className: "dmp-root",
        onDragEnter,
        onDragOver,
        onDragLeave,
        onDrop,
      },
      h("style", null, STYLES),
      h("input", {
        ref: fileInputRef, type: "file", accept: ".mp3,.flac,.wav,.ogg,.oga,.opus,.m4a,.m4b,.mp4,.alac,.lrc,audio/mpeg,audio/flac,audio/wav,audio/ogg,audio/opus,audio/mp4", multiple: true,
        className: "dmp-hidden-input", tabIndex: -1, "aria-hidden": true, onChange: onFileInput,
      }),
      h("input", {
        ref: m3uInputRef, type: "file", accept: ".m3u,.m3u8",
        className: "dmp-hidden-input", tabIndex: -1, "aria-hidden": true, onChange: onM3uInput,
      }),
      h("header", { className: "dmp-header" },
        h("div", { className: "dmp-brand" },
          h("div", { className: "dmp-brand-mark" }, icon("brand", 23)),
          h("div", { className: "dmp-brand-text" },
            h("div", { className: "dmp-brand-title" }, t("brand")),
            h("div", { className: "dmp-brand-sub" }, t("brandSubtitle")))),
        h("div", { className: "dmp-header-actions" },
          h("input", {
            type: "url", className: "dmp-input dmp-remote-input", value: remoteUrl,
            placeholder: t("addRemoteStreamHint"), "aria-label": t("addRemoteStream"),
            onChange: (event) => setRemoteUrl(event.target.value),
            onKeyDown: (event) => { if (event.key === "Enter") addRemoteStream(); },
          }),
          h("button", {
            type: "button", className: "dmp-btn", onClick: addRemoteStream,
            disabled: app.phase !== "ready" || !!app.upload || !remoteUrl.trim(),
            "aria-label": t("addRemoteStream"), title: t("addRemoteStream"),
          }, icon("download", 15), h("span", { className: "dmp-import-label" }, t("addRemoteStream"))),
          h("button", {
            type: "button", className: "dmp-btn dmp-primary", onClick: openFilePicker,
            disabled: app.phase !== "ready" || !!app.upload,
            "aria-label": t("importAudio"), title: t("importAudio"),
          }, icon("upload", 16), h("span", { className: "dmp-import-label" }, t("importAudio"))))),
      app.upload
        ? h("div", { className: "dmp-upload-bar", role: "status" },
          h("span", { className: "dmp-spinner", "aria-hidden": true }),
          h("span", { className: "dmp-upload-text" }, t("importing", app.upload)))
        : null,
      app.phase === "loading" && !data
        ? h("div", { className: "dmp-center-state" },
          h("span", { className: "dmp-spinner", "aria-hidden": true }),
          h("span", null, t("loading")))
        : app.phase === "error" && !data
          ? h("div", { className: "dmp-center-state", role: "alert" },
            h("div", { className: "dmp-empty-icon" }, icon("alert", 30)),
            h("h2", { className: "dmp-empty-title" }, t("loadErrorTitle")),
            h("p", { className: "dmp-empty-body" }, t("loadErrorHint")),
            app.error ? h("p", { className: "dmp-form-error" }, app.error) : null,
            h("button", { type: "button", className: "dmp-btn dmp-primary", onClick: () => { void rt.loadState(); } }, t("retry")))
          : data
            ? h(React.Fragment, null,
              h("div", { className: "dmp-body" },
                h("aside", { className: "dmp-nav" },
                  h("nav", { className: "dmp-nav-main", "aria-label": t("library") },
                    h("button", {
                      type: "button", className: cx("dmp-nav-item", view === "library" && "is-active"),
                      onClick: goLibrary, "aria-current": view === "library" ? "page" : undefined,
                    }, icon("library", 17),
                    h("span", { className: "dmp-nav-item-text" }, t("library")),
                    h("span", { className: "dmp-nav-item-count" }, tracks.length))),
                  h("div", { className: "dmp-nav-section" },
                    h("div", { className: "dmp-nav-heading" },
                      h("span", null, t("playlists")),
                      h("button", {
                        type: "button", className: "dmp-icon-btn", onClick: newPlaylist,
                        title: t("newPlaylist"), "aria-label": t("newPlaylist"),
                      }, icon("plus", 16))),
                    h("div", { className: "dmp-nav-list" },
                      playlists.length === 0
                        ? h("p", { className: "dmp-nav-empty" }, t("noPlaylists"))
                        : playlists.map((playlist) => h("button", {
                          key: playlist.id, type: "button",
                          className: cx("dmp-nav-item", view === "playlist" && selectedId === playlist.id && "is-active"),
                          onClick: () => goPlaylist(playlist.id),
                          title: playlist.name,
                          "aria-current": view === "playlist" && selectedId === playlist.id ? "page" : undefined,
                        },
                        h("span", { className: "dmp-nav-dot", "aria-hidden": true }),
                        h("span", { className: "dmp-nav-item-text" }, playlist.name),
                        h("span", { className: "dmp-nav-item-count" }, playlist.trackIds.length))))),
                  h("div", { className: "dmp-nav-foot", title: t("storageLabel") },
                    icon("brand", 15),
                    h("span", null, t("storedLocally", { size: formatBytes(totalBytes) })))),
                h("main", { className: "dmp-content" },
                  app.lyricView === true
                    ? h(LyricView, { onClose: () => rt.app.set({ lyricView: false }) })
                    : view === "library"
                    ? h(LibraryView, {
                      tracks,
                      query,
                      onQuery: setQuery,
                      sort,
                      onSort: setSort,
                      onPlay: toggleOrPlay,
                      onAddToPlaylist: (trackId) => setDialog({ type: "addToPlaylist", trackId }),
                      onEdit: (trackId) => setDialog({ type: "trackEdit", trackId }),
                      onDelete: (trackId) => setDialog({ type: "confirmDeleteTrack", trackId }),
                    })
                    : h(PlaylistView, {
                      playlist: selectedPlaylist,
                      tracks: playlistTracks,
                      query,
                      onQuery: setQuery,
                      onPlay: toggleOrPlay,
                      onCreatePlaylist: newPlaylist,
                      onAddSongs: () => { if (selectedPlaylist) setDialog({ type: "addTracks", playlistId: selectedPlaylist.id }); },
                      onImportM3u: openM3uPicker,
                      onExportM3u: () => { if (selectedPlaylist) exportM3u(selectedPlaylist, playlistTracks); },
                      onEditPlaylist: () => { if (selectedPlaylist) setDialog({ type: "playlistEdit", playlistId: selectedPlaylist.id }); },
                      onDeletePlaylist: () => { if (selectedPlaylist) setDialog({ type: "confirmDeletePlaylist", playlistId: selectedPlaylist.id }); },
                      onMove: movePlaylistTrack,
                      onRemove: removePlaylistTrack,
                      reordering: selectedPlaylist ? reorderingId === selectedPlaylist.id : false,
                    }))),
              h(PlayerBar))
            : null,
      dragOver && app.phase === "ready"
        ? h("div", { className: "dmp-drag-overlay" },
          h("div", { className: "dmp-drag-card" }, icon("upload", 24), t("dropOverlay")))
        : null,
      app.toasts.length > 0
        ? h("div", { className: "dmp-toasts", "aria-live": "polite" },
          app.toasts.map((item) => h("div", {
            key: item.id, className: `dmp-toast is-${item.type}`, role: item.type === "error" ? "alert" : "status",
          },
          h("span", { className: "dmp-toast-text" }, item.text),
          h("button", {
            type: "button", className: "dmp-icon-btn dmp-toast-close", onClick: () => rt.dismissToast(item.id),
            "aria-label": t("close"), title: t("close"),
          }, icon("x", 14)))))
        : null,
      dialogNode);
    }

    function apply(ctx) {
      let localeSvc = null;
      try {
        localeSvc = (typeof ctx.get === "function" ? ctx.get("locale") : null) ?? ctx.locale ?? null;
      } catch {
        try { localeSvc = ctx.locale ?? null; } catch { localeSvc = null; }
      }
      if (localeSvc && typeof localeSvc.register === "function") {
        try {
          ctx.effect(() => {
            try {
              const disposeLocale = localeSvc.register(NS, { zh: ZH, en: EN });
              return typeof disposeLocale === "function" ? disposeLocale : () => {};
            } catch {
              return () => {};
            }
          }, "dsh-music-box: locale dictionaries");
        } catch { /* locale is optional */ }
      }
      let boundTranslate = null;
      try {
        if (localeSvc && typeof localeSvc.bind === "function") boundTranslate = localeSvc.bind(NS);
      } catch { boundTranslate = null; }

      const rt = createRuntime(localeSvc, boundTranslate);
      runtime = rt;
      ctx.effect(() => {
        rt.start();
        let unsubscribe = null;
        try {
          if (localeSvc && typeof localeSvc.subscribe === "function") {
            unsubscribe = localeSvc.subscribe(() => rt.syncLocale());
          }
        } catch { unsubscribe = null; }
        return () => {
          try { if (typeof unsubscribe === "function") unsubscribe(); } catch { /* noop */ }
          rt.dispose();
          if (runtime === rt) runtime = null;
        };
      }, "dsh-music-box: client runtime");

      ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
        name: "sidebar.panellist",
        id: PANEL_ID,
        order: 35,
        label: () => rt.t("navTitle"),
        locale: NS,
      }, SidebarIcon));

      ctx.slots.inject("main", () => ctx.slots.register({
        name: "main",
        key: PANEL_ID,
        locale: NS,
      }, MusicPage));

      // Global toast fallback: rendered in DSH's frame-wide overlay layer
      // (click-through by design) while the music panel is closed.
      ctx.slots.inject("shell.overlay", () => ctx.slots.register({
        name: "shell.overlay",
        id: PANEL_ID + ".toast",
        locale: NS,
      }, GlobalToasts));

      // Minimal always-on lyrics line (off by default; toggled from the player
      // bar). Display-only so it never intercepts clicks.
      ctx.slots.inject("shell.overlay", () => ctx.slots.register({
        name: "shell.overlay",
        id: PANEL_ID + ".lyric",
        locale: NS,
      }, LyricWidget));
    }

    return {
      inject: ["slots"],
      apply,
      // Test hook: exposes the pure client-side logic so Node tests can run the
      // exact same code the browser does (see tests/client-logic.test.js).
      __testables: { parseM3u, matchEntries, isRemoteEntry, filterTracks, sortTracks, lyricLineAt, parseLyricsClient, localeDicts: { zh: Object.keys(ZH), en: Object.keys(EN) } },
    };
  },
});
