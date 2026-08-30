/**
 * core.js —— 业务逻辑层（原 accounting_app.py 中 Api 类的 JS 移植）
 *
 * 只依赖 Bridge.select / Bridge.execute（SQLite，双后端通用）和
 * Bridge 的文件/对话框接口。方法名与返回结构与 Python 版保持一致，
 * ui.js 可以无缝调用。
 */
(function (global) {
  'use strict';

  // ---------------- 工具 ----------------
  function pad2(n) { return String(n).padStart(2, '0'); }

  function nowIso() {
    const n = new Date();
    return n.getFullYear() + '-' + pad2(n.getMonth() + 1) + '-' + pad2(n.getDate()) +
           'T' + pad2(n.getHours()) + ':' + pad2(n.getMinutes()) + ':' + pad2(n.getSeconds());
  }

  /** Python float() 语义：空串/None/非数字报错。 */
  function parseFloatPy(v) {
    if (v === null || v === undefined) return NaN;
    if (typeof v === 'boolean') return NaN;
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    const s = String(v).trim();
    if (s === '') return NaN;
    const n = Number(s);
    return isFinite(n) ? n : NaN;
  }

  function validDate(y, m, d) {
    if (y < 1 || m < 1 || m > 12 || d < 1) return false;
    const daysInMonth = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28,
      31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return d <= daysInMonth[m - 1];
  }

  /** _normalize_date：datetime/date 对象及 YYYYMMDD / YYYY-MM-DD / YYYY/MM/DD / YYMMDD → YYYY-MM-DD */
  function normalizeDate(s) {
    if (s === null || s === undefined) return null;
    if (s instanceof Date) {
      if (isNaN(s.getTime())) return null;
      return s.getFullYear() + '-' + pad2(s.getMonth() + 1) + '-' + pad2(s.getDate());
    }
    let str = String(s).trim();
    if (!str) return null;
    const digits = str.replace(/\D/g, '');
    if (digits.length === 8) {
      const y = +digits.slice(0, 4), m = +digits.slice(4, 6), d = +digits.slice(6, 8);
      if (validDate(y, m, d)) return y + '-' + pad2(m) + '-' + pad2(d);
      return null;
    }
    if (digits.length === 6) { // YYMMDD
      const y = 2000 + +digits.slice(0, 2), m = +digits.slice(2, 4), d = +digits.slice(4, 6);
      if (validDate(y, m, d)) return y + '-' + pad2(m) + '-' + pad2(d);
      return null;
    }
    return null;
  }

  const Core = {};

  // ---------------- 数据库初始化 ----------------
  Core.init_db = async function () {
    await Bridge.execute(`CREATE TABLE IF NOT EXISTS books (
        name TEXT PRIMARY KEY,
        color TEXT DEFAULT '#3b82f6',
        sort_order INTEGER DEFAULT 0,
        created_at TEXT
    )`, []);
    await Bridge.execute(`CREATE TABLE IF NOT EXISTS records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        book_name TEXT NOT NULL,
        amount REAL NOT NULL,
        date TEXT NOT NULL,
        notes TEXT,
        category TEXT DEFAULT '',
        created_at TEXT,
        updated_at TEXT,
        FOREIGN KEY (book_name) REFERENCES books(name)
            ON DELETE CASCADE ON UPDATE CASCADE
    )`, []);
    await Bridge.execute(
      'CREATE INDEX IF NOT EXISTS idx_records_book_name_date ON records (book_name, date)', []);
  };

  // ---------------- 账本管理 ----------------
  Core.get_books = async function () {
    return await Bridge.select('SELECT * FROM books ORDER BY sort_order, name', []);
  };

  Core.add_book = async function (name, color = '#3b82f6') {
    name = (name || '').trim();
    if (!name) return { ok: false, msg: '账本名称不能为空' };
    const row = (await Bridge.select('SELECT COALESCE(MAX(sort_order), -1) AS m FROM books', []))[0];
    try {
      await Bridge.execute(
        'INSERT INTO books (name, color, sort_order, created_at) VALUES (?, ?, ?, ?)',
        [name, color, row.m + 1, nowIso()]);
      return { ok: true };
    } catch (e) {
      if (String(e).indexOf('UNIQUE') >= 0) return { ok: false, msg: '账本名称已存在' };
      return { ok: false, msg: String(e) };
    }
  };

  Core.update_book = async function (name, new_name, color) {
    name = (name || '').trim();
    new_name = (new_name || '').trim();
    if (!new_name) return { ok: false, msg: '账本名称不能为空' };
    const exists = (await Bridge.select('SELECT 1 AS one FROM books WHERE name=?', [name])).length > 0;
    if (!exists) return { ok: false, msg: '账本不存在' };
    if (new_name !== name) {
      const dup = (await Bridge.select('SELECT 1 AS one FROM books WHERE name=?', [new_name])).length > 0;
      if (dup) return { ok: false, msg: '账本名称已存在' };
    }
    try {
      // books.name 是主键且被 records 外键引用（ON UPDATE CASCADE），
      // SQLite 会级联更新 records.book_name
      await Bridge.execute('UPDATE books SET name=?, color=? WHERE name=?', [new_name, color, name]);
    } catch (e) {
      return { ok: false, msg: '保存失败：账本名称冲突' };
    }
    return { ok: true };
  };

  Core.delete_book = async function (name) {
    await Bridge.execute('DELETE FROM records WHERE book_name=?', [name]);
    await Bridge.execute('DELETE FROM books WHERE name=?', [name]);
    return { ok: true };
  };

  Core.reorder_books = async function (names) {
    if (!Array.isArray(names)) return { ok: false, msg: '参数错误' };
    const existing = (await Core.get_books()).map(r => r.name);
    const ordered = names.filter(n => existing.indexOf(n) >= 0);
    for (const n of existing) if (ordered.indexOf(n) < 0) ordered.push(n);
    for (let i = 0; i < ordered.length; i++) {
      await Bridge.execute('UPDATE books SET sort_order=? WHERE name=?', [i, ordered[i]]);
    }
    return { ok: true };
  };

  // ---------------- 记录管理 ----------------
  const SORT_COLUMNS = {
    id: 'id', book: 'book_name', date: 'date',
    amount: 'amount', notes: 'notes', category: 'category',
  };

  Core.get_records = async function (book_name = null, year = null, keyword = null,
                                     sort_by = null, sort_dir = null) {
    let sql = 'SELECT * FROM records WHERE 1=1';
    const params = [];
    if (book_name) { sql += ' AND book_name=?'; params.push(book_name); }
    if (year) { sql += ' AND substr(date,1,4)=?'; params.push(String(year)); }
    if (keyword) {
      sql += ' AND (notes LIKE ? OR category LIKE ?)';
      params.push('%' + keyword + '%', '%' + keyword + '%');
    }
    const col = SORT_COLUMNS[sort_by] || 'date';
    const dir = (sort_dir || '').toUpperCase();
    if (col === 'date') {
      // 到期日：默认升序（最近到期排最前），显式 DESC 才降序
      sql += dir === 'DESC' ? ' ORDER BY date DESC, id ASC' : ' ORDER BY date ASC, id ASC';
    } else {
      const d = dir === 'ASC' ? 'ASC' : 'DESC';
      sql += ` ORDER BY ${col} ${d}, date ASC, id ASC`;
    }
    return await Bridge.select(sql, params);
  };

  Core.get_record = async function (rid) {
    const rows = await Bridge.select('SELECT * FROM records WHERE id=?', [rid]);
    return rows.length ? rows[0] : null;
  };

  Core.get_years = async function (book_name = null) {
    let sql = 'SELECT DISTINCT substr(date,1,4) AS year FROM records';
    const params = [];
    if (book_name) { sql += ' WHERE book_name=?'; params.push(book_name); }
    sql += ' ORDER BY year DESC';
    return (await Bridge.select(sql, params)).map(r => r.year);
  };

  Core.add_record = async function (book_name, amount, date_str, notes = '', category = '') {
    amount = parseFloatPy(amount);
    if (isNaN(amount)) return { ok: false, msg: '金额格式错误' };
    date_str = normalizeDate(date_str);
    if (!date_str) return { ok: false, msg: '日期格式错误，应为 YYYY-MM-DD 或 YYYYMMDD' };
    const now = nowIso();
    const r = await Bridge.execute(
      'INSERT INTO records (book_name, amount, date, notes, category, created_at, updated_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?)',
      [book_name, amount, date_str, notes, category, now, now]);
    return { ok: true, id: r.lastInsertId };
  };

  Core.update_record = async function (rid, book_name, amount, date_str, notes = '', category = '') {
    amount = parseFloatPy(amount);
    if (isNaN(amount)) return { ok: false, msg: '金额格式错误' };
    date_str = normalizeDate(date_str);
    if (!date_str) return { ok: false, msg: '日期格式错误' };
    const now = nowIso();
    await Bridge.execute(
      'UPDATE records SET book_name=?, amount=?, date=?, notes=?, category=?, updated_at=? WHERE id=?',
      [book_name, amount, date_str, notes, category, now, rid]);
    return { ok: true };
  };

  Core.delete_record = async function (rid) {
    await Bridge.execute('DELETE FROM records WHERE id=?', [rid]);
    return { ok: true };
  };

  // ---------------- 统计 ----------------
  Core.get_summary = async function (book_name = null, year = null) {
    // 年份条件放进 JOIN 的 ON 子句：0 条记录的账本也要显示（cnt=0, total=0）
    const params = [];
    let joinCond = 'r.book_name = b.name';
    if (year) {
      joinCond += ' AND substr(r.date,1,4)=?';
      params.push(String(year));
    }
    let sql = 'SELECT b.name, b.color, COUNT(r.id) AS cnt, COALESCE(SUM(r.amount), 0) AS total ' +
              'FROM books b LEFT JOIN records r ON ' + joinCond;
    if (book_name) { sql += ' WHERE b.name=?'; params.push(book_name); }
    sql += ' GROUP BY b.name ORDER BY b.sort_order, b.name';
    const rows = await Bridge.select(sql, params);
    let grand_total = 0, grand_count = 0;
    for (const r of rows) { grand_total += r.total; grand_count += r.cnt; }
    return { books: rows, grand_total, grand_count };
  };

  Core.get_yearly_stats = async function (book_name = null) {
    let sql = `SELECT substr(r.date,1,4) AS year, COUNT(*) AS cnt, SUM(r.amount) AS total
               FROM records r WHERE 1=1`;
    const params = [];
    if (book_name) { sql += ' AND r.book_name=?'; params.push(book_name); }
    sql += ' GROUP BY year ORDER BY year DESC';
    return await Bridge.select(sql, params);
  };

  Core.get_monthly_stats = async function (book_name = null, year = null) {
    let sql = `SELECT substr(r.date,1,7) AS month, COUNT(*) AS cnt, SUM(r.amount) AS total
               FROM records r WHERE 1=1`;
    const params = [];
    if (book_name) { sql += ' AND r.book_name=?'; params.push(book_name); }
    if (year) { sql += ' AND substr(r.date,1,4)=?'; params.push(String(year)); }
    sql += ' GROUP BY month ORDER BY month DESC';
    return await Bridge.select(sql, params);
  };

  // ---------------- Excel 导入导出（逻辑在 xlsxio.js） ----------------
  Core._ensure_book = async function (name, now, existingBooks) {
    name = (name || '').trim() || 'IMPORT';
    if (!(name in existingBooks)) {
      try {
        const row = (await Bridge.select('SELECT COALESCE(MAX(sort_order), -1) AS m FROM books', []))[0];
        await Bridge.execute(
          'INSERT INTO books (name, color, sort_order, created_at) VALUES (?, ?, ?, ?)',
          [name, '#6366f1', row.m + 1, now]);
      } catch (e) { /* 账本已存在（并发场景），按已存在处理 */ }
      existingBooks[name] = true;
    }
    return name;
  };

  Core.import_from_excel = async function (file_path = null) {
    // 自动查找数据目录及程序目录下的 xlsx（Tauri 下退化为直接弹选择框）
    if (!file_path) file_path = await Bridge.pickOpenFile(['xlsx'], '选择要导入的 Excel');
    if (!file_path) return { ok: false, msg: '未选择 Excel 文件' };
    let bytes;
    try {
      bytes = await Bridge.readFileBytes(file_path);
    } catch (e) {
      return { ok: false, msg: '读取 Excel 失败：' + e };
    }
    return await global.XlsxIo.importWorkbook(bytes);
  };

  Core.export_to_excel = async function (save_path = null) {
    const out = await global.XlsxIo.exportWorkbook();
    if (!out.ok) return out;
    const r = await Bridge.exportFile(out.filename, out.bytes, ['xlsx']);
    return r.ok ? { ok: true, path: r.path } : { ok: false, msg: r.canceled ? '已取消保存' : '导出失败' };
  };

  Core.backup_db = async function () {
    const ts = new Date();
    const name = 'accounting_backup_' +
      ts.getFullYear() + pad2(ts.getMonth() + 1) + pad2(ts.getDate()) + '_' +
      pad2(ts.getHours()) + pad2(ts.getMinutes()) + pad2(ts.getSeconds()) + '.db';
    try {
      const bytes = await Bridge.dbFileBytes();
      const r = await Bridge.exportFile(name, bytes, ['db']);
      return r.ok ? { ok: true, path: r.path } : { ok: false, msg: '已取消' };
    } catch (e) {
      return { ok: false, msg: String(e) };
    }
  };

  Core.get_data_dir = async function () {
    return await Bridge.dataDirPath();
  };

  Core.open_data_folder = async function () {
    return await Bridge.openDataFolder();
  };

  Core.pick_excel_file = async function () {
    return await Bridge.pickOpenFile(['xlsx'], '选择要导入的 Excel');
  };

  Core.import_excel_file = async function (file_path) {
    return await Core.import_from_excel(file_path);
  };

  global.Core = Core;
})(window);
