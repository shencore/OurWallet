/**
 * bridge.js —— 平台桥接层
 *
 * 上层（core.js / ui.js）只依赖这一层暴露的接口，向下有两种实现：
 *  - Tauri 后端：tauri-plugin-sql (SQLite) + tauri-plugin-fs + tauri-plugin-dialog
 *  - 浏览器后端：sql.js (wasm) + IndexedDB 持久化 + 下载/文件选择
 * 两个后端都是 SQLite 方言，core.js 里的 SQL 完全通用。
 */
(function (global) {
  'use strict';

  const Bridge = {
    platform: 'browser',   // 'tauri-desktop' | 'tauri-mobile' | 'browser'
    mobile: false,
    _db: null,             // Tauri: 连接名；Browser: SQL.Database 实例
    _connStr: 'sqlite:accounting.db',
    _fileCache: new Map(), // 浏览器模式：伪路径 -> Uint8Array
    _saveTimer: null,
  };

  // ------------------------------------------------------------------
  // Tauri 探测
  // ------------------------------------------------------------------
  function tauriPresent() {
    return typeof global.__TAURI_INTERNALS__ !== 'undefined' ||
           typeof global.__TAURI__ !== 'undefined';
  }

  function tauriGlobals() {
    // withGlobalTauri: true 时插件 API 挂在 window.__TAURI__ 下
    return global.__TAURI__ || null;
  }

  function rawInvoke(cmd, args, options) {
    const core = tauriGlobals().core;
    // 兼容 core.invoke(cmd, args, options) 三参签名：
    //   - args 为普通对象 → JSON body（用于 sql/dialog 等普通命令）
    //   - args 为 Uint8Array/ArrayBuffer → Raw body（用于 fs|write_file 写二进制）
    //   - options.headers → 附加到请求头（write_file 的 path 走这里）
    return core.invoke(cmd, args, options);
  }

  function debugLog(msg) {
    try {
      const core = tauriGlobals().core;
      if (core && core.invoke) core.invoke('debug_log', { msg: String(msg) });
    } catch (_) { /* ignore */ }
  }

  // ------------------------------------------------------------------
  // SQL 后端（tauri-plugin-sql 命令直调，不依赖 guest JS 全局对象）
  // ------------------------------------------------------------------
  async function initTauriSql() {
    await rawInvoke('plugin:sql|load', { db: Bridge._connStr });
  }

  function sqlJsSelect(db, sql, params) {
    const stmt = db.prepare(sql);
    try {
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      return rows;
    } finally {
      stmt.free();
    }
  }

  function sqlJsExecute(db, sql, params) {
    db.run(sql, params);
    const rowsAffected = db.getRowsModified();
    let lastInsertId = 0;
    const stmt = db.prepare('SELECT last_insert_rowid() AS id');
    try {
      if (stmt.step()) lastInsertId = stmt.getAsObject().id;
    } finally {
      stmt.free();
    }
    return { rowsAffected, lastInsertId };
  }

  function scheduleBrowserPersist() {
    clearTimeout(Bridge._saveTimer);
    Bridge._saveTimer = setTimeout(persistBrowserDb, 250);
  }

  async function persistBrowserDb() {
    if (!Bridge._db) return;
    const bytes = Bridge._db.export();   // Uint8Array
    await idbPut('ourwallet-db', bytes);
  }

  // --- IndexedDB 最小封装（仅浏览器后端使用） ---
  function idbOpen() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('ourwallet', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(key, value) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbGet(key) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readonly');
      const req = tx.objectStore('kv').get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function initBrowserSql() {
    if (typeof global.initSqlJs !== 'function') {
      throw new Error('浏览器模式需要 vendor/sql-wasm.js');
    }
    const SQL = await global.initSqlJs({
      locateFile: (f) => 'vendor/' + f,
    });
    const saved = await idbGet('ourwallet-db');
    Bridge._db = saved ? new SQL.Database(saved) : new SQL.Database();
  }

  // ------------------------------------------------------------------
  // 对 core.js 暴露的 SQL 接口
  // ------------------------------------------------------------------
  Bridge.select = async function (sql, params) {
    if (Bridge.platform === 'browser') {
      return sqlJsSelect(Bridge._db, sql, params || []);
    }
    return await rawInvoke('plugin:sql|select',
      { db: Bridge._connStr, query: sql, values: params || [] });
  };

  Bridge.execute = async function (sql, params) {
    if (Bridge.platform === 'browser') {
      const r = sqlJsExecute(Bridge._db, sql, params || []);
      scheduleBrowserPersist();
      return r;
    }
    const r = await rawInvoke('plugin:sql|execute',
      { db: Bridge._connStr, query: sql, values: params || [] });
    // execute 返回 (rowsAffected, LastInsertId) 元组，LastInsertId 是枚举
    if (Array.isArray(r)) {
      let last = r[1];
      if (last && typeof last === 'object') {
        last = last.Sqlite ?? last.MySql ?? 0;
      }
      return { rowsAffected: r[0], lastInsertId: Number(last) || 0 };
    }
    return r;
  };

  // ------------------------------------------------------------------
  // 文件与对话框
  // ------------------------------------------------------------------
  function fileFilters(exts) {
    // dialog 插件格式：{ name, extensions: ['xlsx'] }
    return [{ name: exts.join('/').toUpperCase() + ' 文件', extensions: exts }];
  }

  Bridge.pickOpenFile = async function (exts, title) {
    if (Bridge.platform === 'browser') {
      return await browserPickRead(exts[0]);
    }
    const picked = await rawInvoke('plugin:dialog|open', {
      options: {
        title: title || '选择文件',
        multiple: false,
        directory: false,
        filters: fileFilters(exts),
      },
    });
    if (Array.isArray(picked)) return picked[0] || null;
    return picked || null;
  };

  Bridge.pickSaveFile = async function (defaultName, exts, title) {
    if (Bridge.platform === 'browser') return null; // 浏览器走下载
    const picked = await rawInvoke('plugin:dialog|save', {
      options: {
        title: title || '保存文件',
        defaultPath: defaultName,
        filters: fileFilters(exts),
      },
    });
    return picked || null;
  };

  Bridge.readFileBytes = async function (path) {
    if (Bridge.platform === 'browser') {
      const bytes = Bridge._fileCache.get(path);
      if (!bytes) throw new Error('文件缓存不存在: ' + path);
      return bytes;
    }
    const data = await rawInvoke('plugin:fs|read_file', { path });
    // 二进制响应可能是 ArrayBuffer 或 {0:..} 形式的对象
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (data && typeof data === 'object' && typeof data.length === 'number') {
      return new Uint8Array(Array.from(data, (v) => v & 0xff));
    }
    throw new Error('read_file 返回类型异常');
  };

  Bridge.writeFileBytes = async function (path, bytes) {
    if (Bridge.platform === 'browser') {
      throw new Error('浏览器模式不支持任意路径写入');
    }
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    // 修复：write_file 命令要求 path 走请求头、contents 走原始二进制 body。
    // 旧实现 `rawInvoke('plugin:fs|write_file', { path, contents: Array.from(arr) })`
    // 把 path/contents 包成普通对象 → body 变成 JSON 对象，而 Rust 端
    //   request.headers().get("path")  → None（"missing file path"）
    //   request.body()                 → InvokeBody::Json(Object)（"unexpected invoke body"）
    // 双重不匹配，导致 Windows / Android 导出 xlsx 全部失败。
    // 正确写法（与官方 @tauri-apps/plugin-fs writeFile 一致）：
    //   - path 经 options.headers 传递（Rust 端 percent_decode + SafeFilePath::from_str）
    //   - Uint8Array 直接作为 payload → InvokeBody::Raw（原始字节 body）
    //   - 安卓不支持 Raw body，会自动退化为 Json(Array)，Rust 端同样能解析
    await rawInvoke('plugin:fs|write_file', arr, {
      headers: { path: encodeURIComponent(path) }
    });
  };

  /** 统一导出入口：桌面弹保存对话框；移动端优先 SAF 另存为，
   *  失败则退回应用数据目录；浏览器直接触发下载。 */
  Bridge.exportFile = async function (defaultName, bytes, exts) {
    if (Bridge.platform === 'browser') {
      downloadBlob(defaultName, bytes);
      return { ok: true, path: defaultName };
    }
    let path = null;
    try {
      path = await Bridge.pickSaveFile(defaultName, exts || ['xlsx']);
    } catch (e) {
      debugLog('保存对话框不可用，退回数据目录: ' + e);
    }
    // 安卓 SAF 对话框返回 content:// URI，但 plugin:fs|write_file 底层用
    // std::fs 无法识别 content:// 路径，必须退回应用私有目录。
    // 旧逻辑只在 path 为 null 时回退，但 SAF 返回了非空 content:// URI，
    // 导致回退不触发、write_file 直接报错。
    const isContentUri = typeof path === 'string' && path.startsWith('content://');
    if ((!path || isContentUri) && Bridge.mobile) {
      // Android 退路：写到应用数据目录
      const dbp = await Bridge.dbFilePath();
      const dir = dbp.slice(0, Math.max(dbp.lastIndexOf('/'), dbp.lastIndexOf('\\')));
      path = dir + '/' + defaultName;
    }
    if (!path) return { ok: false, canceled: true };
    await Bridge.writeFileBytes(path, bytes);
    return { ok: true, path };
  };

  /** 浏览器模式：用 <input type=file> 选文件并缓存字节。 */
  function browserPickRead(ext) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.' + ext;
      input.onchange = () => {
        const f = input.files && input.files[0];
        if (!f) return resolve(null);
        const reader = new FileReader();
        reader.onload = () => {
          const bytes = new Uint8Array(reader.result);
          const pseudoPath = 'file:' + f.name;
          Bridge._fileCache.set(pseudoPath, bytes);
          resolve(pseudoPath);
        };
        reader.readAsArrayBuffer(f);
      };
      input.click();
    });
  }

  function downloadBlob(name, bytes) {
    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // ------------------------------------------------------------------
  // 数据目录 / 备份 / 平台
  // ------------------------------------------------------------------
  Bridge.dbFilePath = async function () {
    if (Bridge.platform === 'browser') return null;
    return await rawInvoke('db_path');
  };

  Bridge.dataDirPath = async function () {
    if (Bridge.platform === 'browser') return 'IndexedDB（浏览器模式）';
    const p = await Bridge.dbFilePath();
    // 返回所在目录（与旧版 get_data_dir 语义一致）
    const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
    return i > 0 ? p.slice(0, i) : p;
  };

  Bridge.openDataFolder = async function () {
    if (Bridge.platform === 'browser') {
      return { ok: false, msg: '浏览器模式没有数据文件夹' };
    }
    try {
      await rawInvoke('open_data_folder');
      return { ok: true };
    } catch (e) {
      return { ok: false, msg: String(e) };
    }
  };

  Bridge.dbFileBytes = async function () {
    if (Bridge.platform === 'browser') {
      return Bridge._db.export();
    }
    const p = await Bridge.dbFilePath();
    return await Bridge.readFileBytes(p);
  };

  function detectPlatform() {
    if (!tauriPresent()) return 'browser';
    const ua = navigator.userAgent || '';
    return /Android|iPhone|iPad/i.test(ua) ? 'tauri-mobile' : 'tauri-desktop';
  }

  // ------------------------------------------------------------------
  // 初始化
  // ------------------------------------------------------------------
  Bridge.ready = function (cb) {
    window.addEventListener('DOMContentLoaded', async () => {
      Bridge.platform = detectPlatform();
      Bridge.mobile = Bridge.platform === 'tauri-mobile';
      document.body.classList.add(Bridge.mobile ? 'platform-mobile' : 'platform-desktop');
      try {
        if (Bridge.platform === 'browser') {
          await initBrowserSql();
        } else {
          await initTauriSql();
          // 自检：SQL 链路 + 文件读取链路（仅输出到 stderr 日志）
          const pong = await Bridge.select('SELECT 1 AS one', []);
          debugLog('sql 自检: ' + JSON.stringify(pong));
          const dbp = await rawInvoke('db_path');
          const head = await Bridge.readFileBytes(dbp);
          debugLog('fs 自检: db=' + dbp + ' bytes=' + head.length);
        }
      } catch (e) {
        debugLog('初始化失败: ' + (e && e.stack ? e.stack : e));
        console.error('初始化失败', e);
        document.body.innerHTML =
          '<div style="padding:40px;font-family:sans-serif;color:#b91c1c">' +
          '初始化失败：' + String(e) + '</div>';
        return;
      }
          if (global.Core && global.Core.init_db) {
            await global.Core.init_db();
            debugLog('init_db 完成');
          } else {
            debugLog('Core 不可用: ' + typeof global.Core);
          }
          cb();
    });
  };

  global.Bridge = Bridge;
})(window);
