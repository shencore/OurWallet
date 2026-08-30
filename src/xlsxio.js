/**
 * xlsxio.js —— Excel 导入导出（openpyxl 逻辑的 SheetJS 移植）
 *
 * 标准格式（本软件导出的格式，见 tests/fixtures/standard.xlsx）：
 *   每个账本一个工作表，表头：ID / 账本 / 金额 / 到期日 / 备注 / 分类 / 创建时间 / 更新时间
 *   数据行后跟一个空行与「合计」行。
 * 导入：识别该表头；无表头时尽力识别（正数=金额、日期=到期日、文本=备注）；
 *       只与导入前库内已有数据判重，文件内部重复行全部导入。
 */
(function (global) {
  'use strict';

  const XlsxIo = {};

  // ---------------- 通用小工具 ----------------
  function pad2(n) { return String(n).padStart(2, '0'); }

  /** 模拟 Python str(cell) 的字符串化 */
  function pyStr(c) {
    if (c === null || c === undefined) return '';
    if (typeof c === 'boolean') return c ? 'True' : 'False';
    if (c instanceof Date) {
      const base = c.getFullYear() + '-' + pad2(c.getMonth() + 1) + '-' + pad2(c.getDate());
      if (c.getHours() || c.getMinutes() || c.getSeconds()) {
        return base + ' ' + pad2(c.getHours()) + ':' + pad2(c.getMinutes()) + ':' + pad2(c.getSeconds());
      }
      return base;
    }
    return String(c);
  }

  function parseFloatPy(v) {
    if (v === null || v === undefined || typeof v === 'boolean') return NaN;
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    const s = String(v).trim();
    if (s === '') return NaN;
    const n = Number(s);
    return isFinite(n) ? n : NaN;
  }

  function validDate(y, m, d) {
    if (y < 1 || m < 1 || m > 12 || d < 1) return false;
    const dim = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28,
      31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return d <= dim[m - 1];
  }

  function normalizeDate(s) {
    if (s === null || s === undefined) return null;
    if (s instanceof Date) {
      if (isNaN(s.getTime())) return null;
      return s.getFullYear() + '-' + pad2(s.getMonth() + 1) + '-' + pad2(s.getDate());
    }
    const str = String(s).trim();
    if (!str) return null;
    const digits = str.replace(/\D/g, '');
    if (digits.length === 8) {
      const y = +digits.slice(0, 4), m = +digits.slice(4, 6), d = +digits.slice(6, 8);
      return validDate(y, m, d) ? y + '-' + pad2(m) + '-' + pad2(d) : null;
    }
    if (digits.length === 6) {
      const y = 2000 + +digits.slice(0, 2), m = +digits.slice(2, 4), d = +digits.slice(4, 6);
      return validDate(y, m, d) ? y + '-' + pad2(m) + '-' + pad2(d) : null;
    }
    return null;
  }

  /** 账本名 → 合法 Excel 工作表名（≤31 字符） */
  function sheetTitle(name) {
    const t = (name || '').replace(/[\\/*?:[\]]/g, '_').trim() || 'Sheet';
    return t.slice(0, 31);
  }

  function cellAt(row, index) {
    if (index === null || index === undefined || !row) return null;
    return (index >= 0 && index < row.length) ? row[index] : null;
  }

  // ---------------- 导入 ----------------
  XlsxIo.importWorkbook = async function (bytes) {
    let wb;
    try {
      wb = XLSX.read(bytes, { type: 'array', cellDates: true });
    } catch (e) {
      return { ok: false, msg: '读取 Excel 失败：' + e };
    }

    // 导入前的现有数据快照：只与这些已有数据判重，文件内部重复行不判重
    const existingRows = await Bridge.select(
      'SELECT book_name, amount, date, notes, category FROM records', []);
    const existingKeys = new Set(existingRows.map(r =>
      [r.book_name, r.amount, r.date, r.notes || '', r.category || ''].join('\u0001')));

    const existingBooks = {};
    (await Bridge.select('SELECT name FROM books', [])).forEach(r => { existingBooks[r.name] = true; });

    let imported = 0, skipped = 0, duplicates = 0;
    const pending = [];
    const now = new Date();
    const nowIso = now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()) +
      'T' + pad2(now.getHours()) + ':' + pad2(now.getMinutes()) + ':' + pad2(now.getSeconds());

    for (const sn of wb.SheetNames) {
      const ws = wb.Sheets[sn];
      const sheetRows = XLSX.utils.sheet_to_json(ws, {
        header: 1, raw: true, defval: null, blankrows: true, cellDates: true,
      });
      const sheetName = (sn || '').trim();
      const defaultName = sheetName || 'IMPORT';

      // 1) 尝试识别表头（本软件导出格式）
      let headerMap = null, dataStart = 0;
      for (let idx = 0; idx < sheetRows.length; idx++) {
        const cells = sheetRows[idx].map(c => pyStr(c).trim());
        if (!cells.some(c => c !== '')) continue;
        if (cells.some(c => c.indexOf('金额') >= 0) &&
            cells.some(c => c.indexOf('到期日') >= 0 || c.indexOf('日期') >= 0)) {
          headerMap = {};
          for (let ci = 0; ci < cells.length; ci++) {
            const h = cells[ci];
            if (!h) continue;
            if (h.indexOf('账本') >= 0) headerMap.book ??= ci;
            else if (h.indexOf('金额') >= 0) headerMap.amount ??= ci;
            else if (h.indexOf('到期日') >= 0 || h.indexOf('日期') >= 0) headerMap.date ??= ci;
            else if (h.indexOf('备注') >= 0) headerMap.notes ??= ci;
            else if (h.indexOf('分类') >= 0) headerMap.category ??= ci;
          }
          dataStart = idx + 1;
          break;
        }
      }

      if (headerMap) {
        for (let i = dataStart; i < sheetRows.length; i++) {
          const row = sheetRows[i];
          const amountRaw = cellAt(row, headerMap.amount);
          const dateRaw = cellAt(row, headerMap.date);
          const notesRaw = cellAt(row, headerMap.notes);
          const categoryRaw = cellAt(row, headerMap.category);
          const bookRaw = cellAt(row, headerMap.book);

          // 跳过空行 / 合计行
          if (amountRaw === null || (typeof amountRaw === 'string' && !amountRaw.trim())) continue;
          if (bookRaw !== null && pyStr(bookRaw).trim() !== '' &&
              ['合计', '总计'].indexOf(pyStr(bookRaw).trim()) >= 0) continue;

          const amount = parseFloatPy(amountRaw);
          if (isNaN(amount)) { skipped++; continue; }
          const dateStr = normalizeDate(dateRaw);
          if (!dateStr) { skipped++; continue; }

          const bookName = (bookRaw !== null && pyStr(bookRaw).trim() !== '')
            ? pyStr(bookRaw).trim() : defaultName;
          const notes = notesRaw === null || notesRaw === undefined ? '' : pyStr(notesRaw).trim();
          const category = categoryRaw === null || categoryRaw === undefined ? '' : pyStr(categoryRaw).trim();

          const bn = await Core._ensure_book(bookName, nowIso, existingBooks);
          const key = [bn, amount, dateStr, notes, category].join('\u0001');
          if (existingKeys.has(key)) { duplicates++; continue; }
          pending.push([bn, amount, dateStr, notes, category, nowIso, nowIso]);
          imported++;
        }
      } else {
        // 2) 无表头：尽力识别
        for (const row of sheetRows) {
          if (!row.some(c => c !== null && c !== undefined && pyStr(c).trim() !== '')) continue;
          let amount = null, dateStr = null;
          const notesParts = [];
          for (const cell of row) {
            if (cell === null || cell === undefined) continue;
            if (cell instanceof Date) {
              if (dateStr === null) dateStr = normalizeDate(cell);
              continue;
            }
            if (typeof cell === 'string') {
              const s = cell.trim();
              if (!s) continue;
              if (dateStr === null) {
                const d = normalizeDate(s);
                if (d) { dateStr = d; continue; }
              }
              if (s !== '合计' && s !== '总计' && !/^\d+$/.test(s)) notesParts.push(s);
              continue;
            }
            if (typeof cell === 'number') {
              const n = cell;
              if (Number.isInteger(cell) && n >= 19900101 && n <= 29991231 && dateStr === null) {
                dateStr = normalizeDate(n);
              } else if (n > 0) {
                amount = n; // 取最后一个正数，避免误把 ID 当金额
              }
            }
          }
          if (amount === null || !dateStr) { skipped++; continue; }
          const notes = notesParts.join(' ').trim();
          const bn = await Core._ensure_book(defaultName, nowIso, existingBooks);
          const key = [bn, amount, dateStr, notes, ''].join('\u0001');
          if (existingKeys.has(key)) { duplicates++; continue; }
          pending.push([bn, amount, dateStr, notes, '', nowIso, nowIso]);
          imported++;
        }
      }
    }

    if (pending.length) {
      await Bridge.execute('BEGIN', []);
      try {
        for (const p of pending) {
          await Bridge.execute(
            'INSERT INTO records (book_name, amount, date, notes, category, created_at, updated_at) ' +
            'VALUES (?, ?, ?, ?, ?, ?, ?)', p);
        }
        await Bridge.execute('COMMIT', []);
      } catch (e) {
        await Bridge.execute('ROLLBACK', []);
        return { ok: false, msg: '导入写入失败：' + e };
      }
    }
    return { ok: true, imported, skipped, duplicates };
  };

  // ---------------- 导出 ----------------
  XlsxIo.exportWorkbook = async function () {
    const books = await Core.get_books();
    const wb = XLSX.utils.book_new();
    const usedTitles = new Set();
    let grandTotal = 0, grandCount = 0;

    for (const b of books) {
      const base = sheetTitle(b.name);
      let title = base, n = 2;
      while (usedTitles.has(title)) {
        title = base.slice(0, 28) + '_' + n;
        n++;
      }
      usedTitles.add(title);

      const recs = await Bridge.select(
        'SELECT * FROM records WHERE book_name=? ORDER BY date ASC, id ASC', [b.name]);
      const aoa = [['ID', '账本', '金额', '到期日', '备注', '分类', '创建时间', '更新时间']];
      let total = 0;
      for (const r of recs) {
        aoa.push([r.id, b.name, r.amount, r.date, r.notes, r.category, r.created_at, r.updated_at]);
        total += r.amount;
      }
      grandTotal += total;
      grandCount += recs.length;
      aoa.push([]);
      aoa.push(['', '合计', total, '', '', '', '', '']);

      const ws = XLSX.utils.aoa_to_sheet(aoa);
      XLSX.utils.book_append_sheet(wb, ws, title);
    }

    const d = new Date();
    const filename = '记账导出_' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) +
      '_' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds()) + '.xlsx';
    const bytes = new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
    return { ok: true, filename, bytes, books: books.length, records: grandCount, grandTotal };
  };

  global.XlsxIo = XlsxIo;
})(window);
