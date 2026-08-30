#!/usr/bin/env python3
"""生成测试夹具：标准格式的示例账本 Excel（确定性数据，无任何真实信息）。

运行：uv run --with openpyxl --no-project python tests/make_fixtures.py
产物：tests/fixtures/standard.xlsx （标准导出格式，两个工作表）
      tests/fixtures/noheader.xlsx （无表头格式，供尽力识别测试）
"""
import os

import openpyxl

HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURES = os.path.join(HERE, 'fixtures')
os.makedirs(FIXTURES, exist_ok=True)

HEADERS = ['ID', '账本', '金额', '到期日', '备注', '分类', '创建时间', '更新时间']
TS = '2026-08-30T12:00:00'

ROWS_A = [
    (46000, '2026-09-13', '示例存单A'),
    (20000, '2026-10-08', '示例存单A'),
    (31400, '2026-10-13', ''),
    (48300, '2026-10-13', '示例存单B'),
    (23000, '2026-11-08', ''),
    (60000, '2027-07-15', ''),
]
ROWS_B = [
    (13000, '2026-09-20', ''),
    (10000, '2026-10-10', ''),
    (38465, '2026-10-20', ''),
    (15000, '2029-04-30', ''),
]


def sheet(rows, book, start_id=1):
    out = [HEADERS]
    for i, (amount, date, notes) in enumerate(rows):
        out.append([start_id + i, book, amount, date, notes, '', TS, TS])
    out.append([])
    out.append(['', '合计', sum(r[0] for r in rows), '', '', '', '', ''])
    return out


# --- standard.xlsx：本软件导出的标准格式 ---
wb = openpyxl.Workbook()
wb.remove(wb.active)
for name, rows in (('账本甲', ROWS_A), ('账本乙', ROWS_B)):
    ws = wb.create_sheet(title=name)
    for row in sheet(rows, name):
        ws.append(row)
wb.save(os.path.join(FIXTURES, 'standard.xlsx'))

# --- noheader.xlsx：无表头，供"尽力识别"路径测试 ---
# 期望识别结果：2 条导入、1 行跳过（第 3 行无有效数据）
wb2 = openpyxl.Workbook()
ws2 = wb2.active
ws2.append(['示例存单', '2026-03-01', 12345.67])
ws2.append(['20260402', '示例银行', 100])
ws2.append([1, 2])
wb2.save(os.path.join(FIXTURES, 'noheader.xlsx'))

print('fixtures written to', FIXTURES)
