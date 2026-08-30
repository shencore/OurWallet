/**
 * UI 集成冒烟测试：jsdom 加载真实 index.html + ui.js，
 * Bridge 用 Node 侧 sql.js mock，覆盖初始化、新增记录、账本管理、导入导出调用链。
 * 运行：node tests/test_ui.cjs
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const initSqlJs = require('sql.js');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');

(async () => {
  const SQL = await initSqlJs();
  let db = new SQL.Database();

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

  const exports_ = [];
  const BridgeMock = {
    platform: 'browser',
    mobile: false,
    select, execute,
    ready(cb) { window.Core.init_db().then(cb); },
    async readFileBytes(p) { return new Uint8Array(fs.readFileSync(p)); },
    async exportFile(name, bytes) {
      exports_.push(name);
      return { ok: true, path: '/tmp/' + name };
    },
    async pickOpenFile() {
      return path.join(__dirname, 'fixtures', 'standard.xlsx');
    },
    async dataDirPath() { return '/tmp/mock-data'; },
    async dbFileBytes() { return Buffer.from('fake-db-bytes'); },
    async openDataFolder() { return { ok: true }; },
  };

  // 读 index.html，去掉外部 <script>，改为注入 mock 与被测脚本
  let html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf-8');
  html = html.replace(/<script src="[^"]*"><\/script>\s*/g, '');

  const dom = new JSDOM(html, {
    url: 'http://localhost/index.html',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.confirm = () => true;   // 自动接受所有确认框
      window.alert = () => {};
      window.Bridge = BridgeMock;
      window.XLSX = require(path.join(SRC, 'vendor/xlsx.full.min.js'));
    },
  });

  const { window } = dom;
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const errors = [];
  const check = (name, cond, detail = '') => {
    if (cond) console.log(`  PASS ${name}`);
    else { errors.push(name); console.log(`  FAIL ${name} ${detail}`); }
  };

  window.console.error = (...a) => { errors.push('console.error: ' + a.join(' ')); };

  // 按真实顺序加载脚本
  window.eval(fs.readFileSync(path.join(SRC, 'core.js'), 'utf-8'));
  window.eval(fs.readFileSync(path.join(SRC, 'xlsxio.js'), 'utf-8'));
  window.eval(fs.readFileSync(path.join(SRC, 'ui.js'), 'utf-8'));

  // 等 init() 完成
  await wait(600);

  console.log('[1] 初始化渲染（mock 下空库引导会自动导入示例 Excel）');
  const body = window.document.body;
  check('日期显示', body.textContent.includes('年') && body.textContent.includes('星期'),
        '顶部日期未渲染');
  check('引导导入已生效', body.textContent.includes('示例存单'), '初始化后无数据');

  console.log('[2] 新增记录');
  window.openAddModal();
  window.document.getElementById('fAmount').value = '888.66';
  window.document.getElementById('fDate').value = '2026-08-30';
  window.document.getElementById('fNotes').value = '测试存入';
  window.document.getElementById('fCategory').value = '测试分类';
  window.document.getElementById('bName').value = '测试账本';
  await window.addBook();
  await wait(200);
  const sel = window.document.getElementById('fBook');
  check('账本出现在下拉框（引导2个+新建1个）', sel.options.length === 3,
        `options=${sel.options.length}`);
  sel.value = '测试账本';  // 新增记录落到新建账本，供后续级联删除校验
  await window.saveRecord();
  await wait(300);
  const savedRecs = await window.Core.get_records('测试账本');
  check('记录已保存到测试账本',
        savedRecs.length === 1 && Math.abs(savedRecs[0].amount - 888.66) < 1e-9,
        JSON.stringify(savedRecs));
  const tbody = window.document.getElementById('recordsBody');

  console.log('[3] 统计视图');
  window.switchView('stats');
  await wait(300);
  check('统计卡片', body.textContent.includes('¥'), '统计未渲染');
  window.switchView('records');   // 切回记录视图，后续步骤依赖它
  await wait(200);

  console.log('[4] 导入 Excel（标准示例文件）');
  await window.importExcel();
  await wait(800);
  const books = await window.Core.get_books();
  check('导入后账本', books.some(b => b.name === '账本甲') && books.some(b => b.name === '账本乙'),
        JSON.stringify(books.map(b => b.name)));
  const recs = await window.Core.get_records();
  check('导入后记录数（10引导+1新增，重复导入不增加）', recs.length === 11, `实际 ${recs.length}`);
  check('表格渲染', tbody.textContent.includes('示例存单'), '表格未含备注');

  console.log('[5] 导出 Excel / 备份');
  await window.exportExcel();
  await wait(300);
  check('导出触发', exports_.some(n => n.startsWith('记账导出_')), JSON.stringify(exports_));
  await window.backupDb();
  await wait(300);
  check('备份触发', exports_.some(n => n.startsWith('accounting_backup_')), JSON.stringify(exports_));

  console.log('[6] 账本删除级联');
  await window.deleteBook('测试账本');
  await wait(400);
  const recs2 = await window.Core.get_records();
  check('级联删除', recs2.length === 10, `剩 ${recs2.length}`);

  console.log('[7] 窄屏/竖屏卡片布局');
  window.__FORCE_NARROW__ = true;    // 模拟竖屏（isNarrow 钩子）
  window.applyNarrowClass();
  await window.loadData();
  await wait(400);
  check('body.narrow 已切换', window.document.body.classList.contains('narrow'));
  const cards = window.document.getElementById('recordsCards');
  check('卡片列表渲染', cards.querySelector('.rec-card') !== null, cards.innerHTML.slice(0, 80));
  check('卡片含金额（按元显示）',
        cards.textContent.includes('¥ 46,000') && !cards.textContent.includes('.00'),
        cards.textContent.slice(0, 100));
  check('标签显示在卡片左上', cards.querySelector('.badge') !== null);
  window.selectBook(null);   // 切到「全部账本」
  await wait(500);
  check('全部账本时也有标签', cards.querySelector('.badge') !== null);
  const bs = await window.Core.get_books();
  window.selectBook(bs[0].name);
  await wait(400);

  console.log('[8] 窄屏排序下拉');
  check('默认日期排序', window.document.getElementById('sortSelect').value === 'date-asc');
  window.onSortSelect('amount-desc');
  await wait(400);
  const firstAmt = cards.querySelector('.rc-amount');
  check('金额排序（最大 ¥ 60,000 在前）',
        firstAmt && firstAmt.textContent.includes('60,000'), firstAmt && firstAmt.textContent);
  check('下拉与状态同步', window.document.getElementById('sortSelect').value === 'amount-desc');
  check('选项只有两个', window.document.getElementById('sortSelect').options.length === 2);
  window.onSortSelect('date-asc');
  await wait(400);
  check('恢复日期排序', window.document.getElementById('sortSelect').value === 'date-asc');

  console.log('[9] 安卓编辑模式（防误触）');
  window.document.body.classList.add('platform-mobile');   // 模拟安卓
  check('菜单含编辑模式开关', window.document.getElementById('mEditToggle') !== null);
  check('默认非编辑模式', !window.document.body.classList.contains('edit-mode'));
  window.toggleEditMode();
  check('开启后进入编辑模式', window.document.body.classList.contains('edit-mode'));
  check('开关文案变化', window.document.getElementById('mEditToggle').textContent.includes('关闭'));
  window.toggleEditMode();
  check('再点退出编辑模式', !window.document.body.classList.contains('edit-mode'));
  window.document.body.classList.remove('platform-mobile');

  check('卡片不可整卡点击', cards.querySelector('.rec-card').getAttribute('onclick') === null);
  check('仅按钮绑定编辑', cards.querySelector('.rc-edit').getAttribute('onclick').includes('editRecord'));
  check('表格已让位给卡片', window.document.getElementById('recordsBody').innerHTML === '');
  check('⋮ 菜单存在', window.document.getElementById('moreMenu') !== null);
  window.toggleMoreMenu();
  check('菜单可展开', window.document.getElementById('moreMenu').classList.contains('open'));
  window.closeMoreMenu();
  window.__FORCE_NARROW__ = false;
  window.applyNarrowClass();
  await window.loadData();
  await wait(300);
  check('恢复桌面表格', window.document.getElementById('recordsBody').querySelector('tr') !== null);

  console.log();
  if (errors.length) {
    console.log('UI_TEST_FAIL:', errors.length, '项 ->', errors.slice(0, 8));
    process.exit(1);
  }
  console.log('UI_TEST_OK');
  process.exit(0);
})().catch(e => { console.error('UI_TEST_CRASH', e); process.exit(1); });
