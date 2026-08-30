/**
 * JS 移植版回归测试：与 tests/py_reference.py 的基准对齐。
 * 运行：node tests/test_js.cjs
 */
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const ROOT = path.join(__dirname, '..');
const XLSX_PATH = path.join(__dirname, 'fixtures', 'standard.xlsx');
const OUT_DIR = __dirname;

// ---------- sql.js 后端 + Bridge mock ----------
let SQL, db;

function select(sql, params) {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally { stmt.free(); }
}

function execute(sql, params) {
  db.run(sql, params);
  let lastInsertId = 0;
  const stmt = db.prepare('SELECT last_insert_rowid() AS id');
  try { if (stmt.step()) lastInsertId = stmt.getAsObject().id; } finally { stmt.free(); }
  return { rowsAffected: db.getRowsModified(), lastInsertId };
}

global.window = global;
global.Bridge = {
  platform: 'browser',
  select,
  execute,
  async readFileBytes(p) { return new Uint8Array(fs.readFileSync(p)); },
  async exportFile(name, bytes) {
    const target = path.join(OUT_DIR, 'out_js_export.xlsx');
    fs.writeFileSync(target, Buffer.from(bytes));
    return { ok: true, path: target };
  },
  async pickOpenFile() { return XLSX_PATH; },
  async dataDirPath() { return '/tmp'; },
  async dbFileBytes() { return Buffer.alloc(0); },
  async openDataFolder() { return { ok: true }; },
};
global.XLSX = require(path.join(ROOT, 'src/vendor/xlsx.full.min.js'));

// 加载被测代码（IIFE 挂到 window）
eval(fs.readFileSync(path.join(ROOT, 'src/core.js'), 'utf-8'));
eval(fs.readFileSync(path.join(ROOT, 'src/xlsxio.js'), 'utf-8'));

(async () => {
  SQL = await initSqlJs();
  db = new SQL.Database();
  const Core = global.Core;

  const result = {};
  await Core.init_db();

  result.import1 = await Core.import_excel_file(XLSX_PATH);

  const rows = select(
    'SELECT book_name, amount, date, notes, category FROM records ' +
    'ORDER BY book_name, date, amount, notes, category', [])
    .map(r => [r.book_name, r.amount, r.date, r.notes, r.category]);
  result.rows = rows;

  result.books = select(
    'SELECT name, color, sort_order FROM books ORDER BY sort_order, name', [])
    .map(r => [r.name, r.color, r.sort_order]);

  await Core.export_to_excel();   // 写入 out_js_export.xlsx

  result.import2 = await Core.import_excel_file(XLSX_PATH);  // 二次导入全判重

  // 无表头解析冒烟（与 Python 用同一个文件）
  const noheader = path.join(__dirname, 'fixtures', 'noheader.xlsx');
  // 清空重导，模拟独立库
  execute('DELETE FROM records', []);
  execute('DELETE FROM books', []);
  result.noheader_import = await Core.import_excel_file(noheader);
  result.noheader_rows = select(
    'SELECT book_name, amount, date, notes FROM records ORDER BY book_name, date, amount', [])
    .map(r => [r.book_name, r.amount, r.date, r.notes]);

  fs.writeFileSync(path.join(OUT_DIR, 'out_js.json'),
                   JSON.stringify(result, null, 1));
  console.log('JS_TEST_OK imported=%s rows=%s', result.import1.imported, rows.length);
// 期望值：standard.xlsx = 账本甲6条 + 账本乙4条 = 10 条
})().catch(e => { console.error('JS_TEST_FAIL', e); process.exit(1); });
