let currentBook = null;   // null = 全部；非 null 时存账本名称（name 即唯一标识）
let currentView = 'records';
let booksCache = [];
let searchTimer = null;
// 排序状态：默认按到期日升序（由近及远）
let sortState = { by: 'date', dir: 'asc' };
// 分页状态：每页条数固定，翻页在客户端完成
const PAGE_SIZE = 50;
let currentPage = 1;
let currentRecs = [];

async function call(fn, ...args) {
  try {
    const r = await window.Core[fn](...args);
    return r;
  } catch (e) {
    console.error(fn, e);
    showToast('调用失败：' + e, 'error');
    return null;
  }
}

function showToast(msg, type='') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast show ' + type;
  setTimeout(() => t.classList.remove('show'), 2500);
}

function fmtMoney(n) {
  // 窄屏（手机）下按元显示、省略角分；桌面保留两位小数
  const digits = isNarrow() ? 0 : 2;
  return Number(n == null ? 0 : n).toLocaleString('zh-CN',
    {minimumFractionDigits: digits, maximumFractionDigits: digits});
}

function fmtDate(s) {
  if (!s) return '';
  return s;  // 已是 YYYY-MM-DD
}

function localToday() {
  // 本地日期（避免 toISOString 的 UTC 偏移导致凌晨取到"昨天"）
  const n = new Date();
  return n.getFullYear() + '-' +
         String(n.getMonth() + 1).padStart(2, '0') + '-' +
         String(n.getDate()).padStart(2, '0');
}

// ---------- 视图切换 ----------
function switchView(v) {
  currentView = v;
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
  document.querySelector(`.nav-item[data-view="${v}"]`).classList.add('active');
  document.getElementById('view-records').style.display = v === 'records' ? '' : 'none';
  document.getElementById('view-stats').style.display = v === 'stats' ? '' : 'none';
  if (v === 'stats') loadStats();
  else loadData();
}

// ---------- 账本列表 ----------
async function loadBooks() {
  booksCache = await call('get_books') || [];
  renderBookList();
  // 填充表单下拉
  const sel = document.getElementById('fBook');
  sel.innerHTML = booksCache.map(b => `<option value="${escapeHtml(b.name)}">${escapeHtml(b.name)}</option>`).join('');
  // 年份过滤（后端 DISTINCT 查询，避免全量拉取记录）
  const years = await call('get_years') || [];
  const yf = document.getElementById('yearFilter');
  yf.innerHTML = '<option value="">全部年份</option>' +
    years.map(y => `<option value="${escapeHtml(y)}">${escapeHtml(y)} 年</option>`).join('');
}

function renderBookList() {
  const list = document.getElementById('bookList');
  // 个人账本在前，"全部账本"汇总项放在最后
  // 点击通过 bookList 上的事件委托处理（见 init），账本名称来自
  // 导入的 Excel 等外部输入，必须转义后再进 HTML
  list.innerHTML =
    booksCache.map(b => `
      <div class="book-item ${currentBook===b.name?'active':''}" data-name="${escapeHtml(b.name)}">
        <span class="book-dot" style="background:${escapeHtml(b.color)}"></span>
        <span class="name">${escapeHtml(b.name)}</span>
      </div>`).join('') +
    `<div class="book-divider"></div>` +
    `<div class="book-item ${currentBook===null?'active':''} book-item-all" data-name="">
      <span class="book-dot" style="background:#6b7280"></span>
      <span class="name">全部账本</span>
    </div>`;
}

function selectBook(code) {
  currentBook = code;
  renderBookList();
  if (currentView === 'records') loadData();
  else loadStats();
}

// ---------- 排序 ----------
function sortBy(field) {
  if (sortState.by === field) {
    // 同列再次点击：切换升降序
    sortState.dir = sortState.dir === 'asc' ? 'desc' : 'asc';
  } else {
    // 新列：到期日默认升序（由近及远），其他列默认降序
    sortState.by = field;
    sortState.dir = (field === 'date') ? 'asc' : 'desc';
  }
  syncSortSelect();
  updateSortIcons();
  loadData();
}

/** 窄屏排序下拉 → 更新排序状态（默认日期升序） */
function onSortSelect(v) {
  const i = v.lastIndexOf('-');
  sortState.by = v.slice(0, i);
  sortState.dir = v.slice(i + 1);
  syncSortSelect();
  updateSortIcons();
  loadData();
}

/** 让排序下拉与当前排序状态保持一致（下拉只有两个选项，
 *  桌面表头产生的其他排序状态就近映射显示） */
function syncSortSelect() {
  const sel = document.getElementById('sortSelect');
  if (sel) sel.value = (sortState.by === 'amount') ? 'amount-desc' : 'date-asc';
}

function updateSortIcons() {
  document.querySelectorAll('th.sortable').forEach(th => {
    th.classList.remove('asc', 'desc', 'active');
    if (th.dataset.sort === sortState.by) {
      th.classList.add('active', sortState.dir);
    }
  });
}

// ---------- 数据加载 ----------
async function loadData(resetPage = true) {
  if (resetPage) currentPage = 1;
  const year = document.getElementById('yearFilter').value || null;
  const kw = document.getElementById('searchInput').value.trim() || null;
  const recs = await call('get_records', currentBook, year, kw,
                          sortState.by, sortState.dir) || [];
  renderRecords(recs);
  await loadSummary();
}

function renderRecords(recs) {
  currentRecs = recs;
  const totalPages = Math.max(1, Math.ceil(recs.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;
  const start = (currentPage - 1) * PAGE_SIZE;
  const pageRecs = recs.slice(start, start + PAGE_SIZE);
  if (isNarrow()) {
    // 窄屏/竖屏：渲染卡片列表
    document.getElementById('recordsBody').innerHTML = '';
    renderCards(pageRecs);
    renderPager(recs.length, totalPages);
    return;
  }
  const tbody = document.getElementById('recordsBody');
  if (pageRecs.length === 0) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="7">暂无记录，点击「新增记录」开始记账</td></tr>';
    document.getElementById('pager').innerHTML = '';
    return;
  }
  tbody.innerHTML = pageRecs.map(r => {
    const book = booksCache.find(b => b.name === r.book_name);
    const bName = book ? book.name : r.book_name;
    const bColor = book ? book.color : '#999';
    return `
      <tr>
        <td style="color:var(--text-light)">${r.id}</td>
        <td><span class="badge" style="background:${escapeHtml(bColor)}20; color:${escapeHtml(bColor)}">${escapeHtml(bName)}</span></td>
        <td class="date-cell">${fmtDate(r.date)}</td>
        <td class="amount">¥ ${fmtMoney(r.amount)}</td>
        <td class="notes">${escapeHtml(r.notes || '')}</td>
        <td>${escapeHtml(r.category || '')}</td>
        <td>
          <div class="row-actions">
            <button class="btn btn-sm" style="background:#e5e7eb" onclick="editRecord(${r.id})">编辑</button>
            <button class="btn btn-danger btn-sm" onclick="delRecord(${r.id})">删除</button>
          </div>
        </td>
      </tr>`;
  }).join('');
  renderPager(recs.length, totalPages);
}

function renderPager(total, totalPages) {
  const el = document.getElementById('pager');
  if (totalPages <= 1) {
    el.innerHTML = `<span>共 ${total} 条</span>`;
    return;
  }
  el.innerHTML = `
    <span>共 ${total} 条 · 第 ${currentPage} / ${totalPages} 页</span>
    <button class="btn btn-sm" style="background:#e5e7eb" ${currentPage <= 1 ? 'disabled' : ''} onclick="changePage(-1)">上一页</button>
    <button class="btn btn-sm" style="background:#e5e7eb" ${currentPage >= totalPages ? 'disabled' : ''} onclick="changePage(1)">下一页</button>`;
}

function changePage(delta) {
  currentPage += delta;
  renderRecords(currentRecs);
}

// ---------- 窄屏/竖屏自适应 ----------
const narrowMq = (typeof window.matchMedia === 'function')
  ? window.matchMedia('(max-width: 640px)')
  : null;

function isNarrow() {
  if (typeof window.__FORCE_NARROW__ === 'boolean') return window.__FORCE_NARROW__;
  return narrowMq ? narrowMq.matches : false;
}

function applyNarrowClass() {
  document.body.classList.toggle('narrow', isNarrow());
}

if (narrowMq) {
  // 旋转屏幕或拖动窗口宽度时，跨越阈值则按新布局重渲染当前视图
  const onNarrowChange = () => {
    const was = document.body.classList.contains('narrow');
    applyNarrowClass();
    if (was !== document.body.classList.contains('narrow')) {
      if (currentView === 'records') renderRecords(currentRecs);
      else loadStats();
    }
  };
  if (narrowMq.addEventListener) narrowMq.addEventListener('change', onNarrowChange);
  else if (narrowMq.addListener) narrowMq.addListener(onNarrowChange);
}

// 窄屏卡片列表（记录表格的移动端形态）
function renderCards(pageRecs) {
  const box = document.getElementById('recordsCards');
  if (pageRecs.length === 0) {
    box.innerHTML = '<div class="card-empty">暂无记录，点击右下角 ＋ 开始记账</div>';
    return;
  }
  // 标签始终显示在卡片左上（老人模式下账本归属要一目了然）
  box.innerHTML = pageRecs.map(r => {
    const book = booksCache.find(b => b.name === r.book_name);
    const bName = book ? book.name : r.book_name;
    const bColor = book ? book.color : '#999';
    // 注意：卡片本身不绑定点击，只有「编辑」「删除」按钮可操作
    return `
      <div class="rec-card">
        <div class="rc-top">
          <span class="badge" style="background:${escapeHtml(bColor)}20; color:${escapeHtml(bColor)}">${escapeHtml(bName)}</span>
          <span class="rc-date">${fmtDate(r.date)}</span>
          <span class="rc-amount">¥ ${fmtMoney(r.amount)}</span>
        </div>
        ${r.notes ? `<div class="rc-notes">${escapeHtml(r.notes)}</div>` : ''}
        <div class="rc-bottom">
          <span class="rc-cat">${escapeHtml(r.category || '')}</span>
          <span class="rc-cat">#${r.id}</span>
          <span class="row-actions">
            <button class="btn btn-sm rc-edit" style="background:#e5e7eb" onclick="editRecord(${r.id})">编辑</button>
            <button class="btn btn-danger btn-sm rc-del" onclick="delRecord(${r.id})">删除</button>
          </span>
        </div>
      </div>`;
  }).join('');
}

// ---------- 顶栏 ⋮ 更多菜单（窄屏用） ----------
function toggleMoreMenu(e) {
  if (e) e.stopPropagation();
  document.getElementById('moreMenu').classList.toggle('open');
}

function closeMoreMenu() {
  document.getElementById('moreMenu').classList.remove('open');
}

// ---------- 编辑模式（安卓防误触，默认关闭） ----------
// 关闭时隐藏「编辑/删除/新增」所有入口；开启后恢复。仅移动端菜单提供开关。
function toggleEditMode() {
  const on = document.body.classList.toggle('edit-mode');
  const btn = document.getElementById('mEditToggle');
  if (btn) btn.textContent = on ? '✅ 编辑模式已开启（点击关闭）' : '✏️ 开启编辑模式';
  showToast(on ? '编辑模式已开启，可增删改记录' : '已退出编辑模式（防误触）');
}

document.addEventListener('click', e => {
  const m = document.getElementById('moreMenu');
  if (m && m.classList.contains('open') && !m.contains(e.target)) m.classList.remove('open');
});

function escapeHtml(s) {
  if (s == null) return '';
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

async function loadSummary() {
  const year = document.getElementById('yearFilter').value || null;
  const s = await call('get_summary', currentBook, year);
  if (!s) return;
  const grid = document.getElementById('statsGrid');
  let html = '';
  if (currentBook === null) {
    s.books.forEach(b => {
      html += `
        <div class="stat-card" style="border-left-color:${escapeHtml(b.color)}">
          <div class="label">${escapeHtml(b.name)}</div>
          <div class="value">¥ ${fmtMoney(b.total)}</div>
          <div class="sub">${b.cnt} 条记录</div>
        </div>`;
    });
  }
  html += `
    <div class="stat-card total">
      <div class="label">${currentBook ? '本账本合计' : '所有账本合计'}</div>
      <div class="value">¥ ${fmtMoney(s.grand_total)}</div>
      <div class="sub">${s.grand_count} 条记录</div>
    </div>`;
  grid.innerHTML = html;
}

// ---------- 统计视图 ----------
async function loadStats() {
  const s = await call('get_summary', currentBook, null);
  const grid = document.getElementById('statsGrid2');
  let html = '';
  if (currentBook === null) {
    s.books.forEach(b => {
      html += `
        <div class="stat-card" style="border-left-color:${escapeHtml(b.color)}">
          <div class="label">${escapeHtml(b.name)}</div>
          <div class="value">¥ ${fmtMoney(b.total)}</div>
          <div class="sub">${b.cnt} 条记录</div>
        </div>`;
    });
  }
  html += `
    <div class="stat-card total">
      <div class="label">总计</div>
      <div class="value">¥ ${fmtMoney(s.grand_total)}</div>
      <div class="sub">${s.grand_count} 条记录</div>
    </div>`;
  grid.innerHTML = html;

  // 年度图
  const yearly = await call('get_yearly_stats', currentBook) || [];
  const yMax = Math.max(...yearly.map(y => y.total || 0), 1);
  document.getElementById('yearlyChart').innerHTML = yearly.length === 0 ?
    '<div style="color:var(--text-light); text-align:center; padding:20px">暂无数据</div>' :
    yearly.map(y => `
      <div class="bar-row">
        <div class="bar-label">${y.year}</div>
        <div class="bar-track">
          <div class="bar-fill" style="width:${(y.total/yMax*100).toFixed(1)}%">${y.cnt} 条</div>
        </div>
        <div class="bar-value">¥ ${fmtMoney(y.total)}</div>
      </div>`).join('');

  // 月度图
  const monthly = await call('get_monthly_stats', currentBook, null) || [];
  const m12 = monthly.slice(0, 12).reverse();
  const mMax = Math.max(...m12.map(m => m.total || 0), 1);
  document.getElementById('monthlyChart').innerHTML = m12.length === 0 ?
    '<div style="color:var(--text-light); text-align:center; padding:20px">暂无数据</div>' :
    m12.map(m => `
      <div class="bar-row">
        <div class="bar-label">${m.month}</div>
        <div class="bar-track">
          <div class="bar-fill" style="width:${(m.total/mMax*100).toFixed(1)}%">${m.cnt} 条</div>
        </div>
        <div class="bar-value">¥ ${fmtMoney(m.total)}</div>
      </div>`).join('');
}

// ---------- 新增/编辑 ----------
function openAddModal() {
  document.getElementById('modalTitle').textContent = '新增记录';
  document.getElementById('recordId').value = '';
  document.getElementById('fAmount').value = '';
  document.getElementById('fDate').value = localToday();
  document.getElementById('fCategory').value = '';
  document.getElementById('fNotes').value = '';
  if (currentBook) document.getElementById('fBook').value = currentBook;
  document.getElementById('recordModal').classList.add('show');
  document.getElementById('fAmount').focus();
}

async function editRecord(id) {
  const r = await call('get_record', id);
  if (!r) {
    showToast('记录不存在或已被删除', 'error');
    loadData();
    return;
  }
  document.getElementById('modalTitle').textContent = '编辑记录 #' + id;
  document.getElementById('recordId').value = r.id;
  document.getElementById('fBook').value = r.book_name;
  document.getElementById('fAmount').value = r.amount;
  document.getElementById('fDate').value = r.date;
  document.getElementById('fCategory').value = r.category || '';
  document.getElementById('fNotes').value = r.notes || '';
  document.getElementById('recordModal').classList.add('show');
}

async function saveRecord() {
  const id = document.getElementById('recordId').value;
  const data = {
    book: document.getElementById('fBook').value,
    amount: document.getElementById('fAmount').value,
    date: document.getElementById('fDate').value,
    category: document.getElementById('fCategory').value,
    notes: document.getElementById('fNotes').value,
  };
  if (!data.amount || !data.date || !data.book) {
    showToast('请填写账本、金额和到期日', 'error');
    return;
  }
  let r;
  if (id) {
    r = await call('update_record', parseInt(id), data.book, data.amount, data.date, data.notes, data.category);
  } else {
    r = await call('add_record', data.book, data.amount, data.date, data.notes, data.category);
  }
  if (r && r.ok) {
    showToast(id ? '已更新' : '已添加', 'success');
    closeModal('recordModal');
    await loadBooks();
    await loadData(false);   // 保持当前页
  } else {
    showToast((r && r.msg) || '保存失败', 'error');
  }
}

async function delRecord(id) {
  if (!confirm('确定删除这条记录吗？')) return;
  const r = await call('delete_record', id);
  if (r && r.ok) {
    showToast('已删除', 'success');
    await loadBooks();
    await loadData(false);   // 保持当前页
  }
}

// ---------- 账本管理 ----------
function openBookModal() {
  renderBookTable();
  document.getElementById('bookModal').classList.add('show');
}

async function renderBookTable() {
  const books = await call('get_books') || [];
  const summary = await call('get_summary') || {};
  const tbody = document.getElementById('bookTableBody');
  tbody.innerHTML = books.map((b, i) => {
    const s = summary.books.find(x => x.name === b.name) || {cnt:0, total:0};
    // 点击统一由 bookTableBody 上的事件委托处理（见 init）；
    // data-name 记录渲染时的原始名称，行内输入框允许改名（改名将级联更新该账本下所有记录）
    return `
      <tr draggable="false" data-name="${escapeHtml(b.name)}">
        <td class="drag-handle" title="拖动调整顺序">⠿</td>
        <td><input class="b-name-input" type="text" value="${escapeHtml(b.name)}" maxlength="50" style="padding:4px 8px; border:1px solid var(--border); border-radius:4px; width:100%"></td>
        <td><input class="b-color-input" type="color" value="${escapeHtml(b.color)}" style="height:28px; padding:2px"></td>
        <td>${s.cnt}</td>
        <td>
          <div class="row-actions">
            <button class="btn btn-sm act-up" style="background:#e5e7eb" title="上移" ${i === 0 ? 'disabled' : ''}>▲</button>
            <button class="btn btn-sm act-down" style="background:#e5e7eb" title="下移" ${i === books.length - 1 ? 'disabled' : ''}>▼</button>
            <button class="btn btn-sm act-save" style="background:#e5e7eb" title="保存修改（修改名称会同步更新该账本下的所有记录）">保存</button>
            <button class="btn btn-danger btn-sm act-del">删除</button>
          </div>
        </td>
      </tr>`;
  }).join('');
  attachBookDragHandlers();
}

async function onBookTableClick(e) {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  const tr = btn.closest('tr[data-name]');
  if (!tr) return;
  if (btn.classList.contains('act-save')) {
    await updateBook(tr);
  } else if (btn.classList.contains('act-del')) {
    await deleteBook(tr.dataset.name);
  } else if (btn.classList.contains('act-up') || btn.classList.contains('act-down')) {
    const rows = [...document.querySelectorAll('#bookTableBody tr[data-name]')];
    moveBook(rows.indexOf(tr), btn.classList.contains('act-up') ? -1 : 1);
  }
}

// ---------- 账本排序（拖动行首 ⠿ 或 ▲▼ 按钮） ----------
async function persistBookOrder() {
  const names = [...document.querySelectorAll('#bookTableBody tr[data-name]')].map(tr => tr.dataset.name);
  const r = await call('reorder_books', names);
  if (r && r.ok) {
    showToast('账本顺序已更新', 'success');
    await loadBooks();   // 内部会按新顺序重绘侧边栏
  } else {
    showToast((r && r.msg) || '排序失败', 'error');
  }
}

function moveBook(idx, delta) {
  const tbody = document.getElementById('bookTableBody');
  const rows = [...tbody.querySelectorAll('tr[data-name]')];
  const j = idx + delta;
  if (j < 0 || j >= rows.length) return;
  if (delta < 0) tbody.insertBefore(rows[idx], rows[j]);
  else tbody.insertBefore(rows[j], rows[idx]);
  persistBookOrder();
}

function attachBookDragHandlers() {
  const tbody = document.getElementById('bookTableBody');
  let dragRow = null;
  tbody.querySelectorAll('tr[data-name]').forEach(row => {
    // 仅从行首手柄发起拖动，避免干扰名称/颜色输入框
    const handle = row.querySelector('.drag-handle');
    if (handle) handle.addEventListener('mousedown', () => { row.draggable = true; });
    row.addEventListener('dragstart', e => {
      if (!row.draggable) { e.preventDefault(); return; }
      dragRow = row;
      row.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', '');
    });
    row.addEventListener('dragend', () => {
      row.draggable = false;
      row.classList.remove('dragging');
      dragRow = null;
      tbody.querySelectorAll('tr').forEach(r => r.classList.remove('drag-over'));
    });
    row.addEventListener('dragover', e => {
      e.preventDefault();
      if (!dragRow || row === dragRow) return;
      tbody.querySelectorAll('tr').forEach(r => r.classList.remove('drag-over'));
      row.classList.add('drag-over');
    });
    row.addEventListener('drop', e => {
      e.preventDefault();
      if (!dragRow || row === dragRow) return;
      tbody.insertBefore(dragRow, row);
      persistBookOrder();
    });
  });
}

async function addBook() {
  const name = document.getElementById('bName').value.trim();
  const color = document.getElementById('bColor').value;
  if (!name) { showToast('请填写账本名称', 'error'); return; }
  const r = await call('add_book', name, color);
  if (r && r.ok) {
    showToast('已添加账本', 'success');
    document.getElementById('bName').value = '';
    await loadBooks();
    renderBookTable();
  } else {
    showToast((r && r.msg) || '添加失败', 'error');
  }
}

async function updateBook(tr) {
  const oldName = tr.dataset.name;
  const newName = tr.querySelector('.b-name-input').value.trim();
  const color = tr.querySelector('.b-color-input').value;
  if (!newName) {
    showToast('账本名称不能为空', 'error');
    return;
  }
  const r = await call('update_book', oldName, newName, color);
  if (r && r.ok) {
    showToast(newName !== oldName ? '已更新（名称已重命名，记录已同步）' : '已更新', 'success');
    // 当前选中的账本被重命名时同步跟进
    if (currentBook === oldName) currentBook = newName;
    await loadBooks();
    renderBookTable();
  } else {
    showToast((r && r.msg) || '更新失败', 'error');
  }
}

async function deleteBook(name) {
  if (!confirm(`删除账本 ${name} 将同时删除其下所有记录，确定吗？`)) return;
  const r = await call('delete_book', name);
  if (r && r.ok) {
    showToast('已删除账本', 'success');
    // 若删除的是当前账本，自动切到第一个剩余个人账本（而非"全部账本"）
    if (currentBook === name) {
      currentBook = null;
      await loadBooks();
      if (booksCache.length > 0) {
        currentBook = booksCache[0].name;
      }
    } else {
      await loadBooks();
    }
    renderBookList();
    renderBookTable();
    loadData(false);
  }
}

// ---------- 导入导出 ----------
async function exportExcel() {
  const r = await call('export_to_excel');
  if (r && r.ok) {
    showToast('已导出：' + r.path, 'success');
  } else {
    showToast((r && r.msg) || '导出失败', 'error');
  }
}

async function importExcel() {
  // 弹出文件选择对话框，支持导入任意类似排列的 Excel
  const filePath = await call('pick_excel_file');
  if (!filePath) return;  // 用户取消
  const r = await call('import_excel_file', filePath);
  if (r && r.ok) {
    const dupInfo = r.duplicates ? `，重复 ${r.duplicates} 条` : '';
    showToast(`已导入 ${r.imported} 条记录（跳过 ${r.skipped} 行${dupInfo}）`, 'success');
    await loadBooks();
    // 导入后默认选中第一个个人账本
    if (booksCache.length > 0) {
      currentBook = booksCache[0].name;
      renderBookList();
    }
    await loadData();
  } else {
    showToast((r && r.msg) || '导入失败', 'error');
  }
}

async function backupDb() {
  const r = await call('backup_db');
  if (r && r.ok) {
    showToast('已备份：' + r.path, 'success');
  } else {
    showToast('备份失败', 'error');
  }
}

async function openDataFolder() {
  const r = await call('open_data_folder');
  if (!r || !r.ok) {
    showToast((r && r.msg) || '打开文件夹失败', 'error');
  }
}

// ---------- 当前日期显示 ----------
function updateTodayDisplay() {
  const el = document.getElementById('todayDisplay');
  if (!el) return;
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const w = weekdays[now.getDay()];
  el.innerHTML = `<span class="today-icon">📅</span>` +
                 `<span>${y}年${m}月${d}日</span>` +
                 `<span class="today-weekday">${w}</span>`;
}

// ---------- 模态框 ----------
function closeModal(id) {
  document.getElementById(id).classList.remove('show');
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-overlay.show').forEach(m => m.classList.remove('show'));
  }
});

function onSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadData, 300);
}

// ---------- 初始化 ----------
async function init() {
  applyNarrowClass();  // 先按窗口宽度决定布局形态
  // 事件委托：侧边栏账本列表、账本管理表格的按钮（容器固定，只绑定一次）
  document.getElementById('bookList').addEventListener('click', e => {
    const item = e.target.closest('.book-item');
    if (item) selectBook(item.dataset.name || null);
  });
  document.getElementById('bookTableBody').addEventListener('click', onBookTableClick);
  await loadBooks();
  // 默认选中第一个个人账本，进入软件即可看到该用户的存款情况
  if (currentBook === null && booksCache.length > 0) {
    currentBook = booksCache[0].name;
    renderBookList();
  }
  updateSortIcons();   // 初始化排序图标
  syncSortSelect();    // 排序下拉对齐默认值（日期升序）
  updateTodayDisplay(); // 显示当前日期
  // 每分钟刷新一次日期显示（跨日自动更新）
  setInterval(updateTodayDisplay, 60000);
  await loadData();
  // 空库引导：提示从程序所在文件夹导入 Excel；没有则直接以空表进入
  const s = await call('get_summary') || {};
  if ((s.grand_count || 0) === 0) {
    if (confirm('当前没有任何数据，是否从程序所在文件夹的 Excel 文件导入历史数据？')) {
      const r = await call('import_from_excel');
      if (r && r.ok && r.imported > 0) {
        const dupInfo = r.duplicates ? `，重复 ${r.duplicates} 条` : '';
        showToast(`已导入 ${r.imported} 条记录${dupInfo}`, 'success');
      } else if (r && r.ok) {
        showToast('未在文件夹中找到可导入的 Excel 数据，已进入空账本');
      } else {
        showToast((r && r.msg) || '导入失败', 'error');
      }
      await loadBooks();
      if (currentBook === null && booksCache.length > 0) {
        currentBook = booksCache[0].name;
      }
      renderBookList();
      await loadData();
    }
  }
}

Bridge.ready(init);
