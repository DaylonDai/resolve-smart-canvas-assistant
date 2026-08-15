'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const SpreadsheetImport = require('../plugin/com.mokeaigc.resolve.autofill/js/spreadsheet-import.js');
const XLSX = require('../plugin/com.mokeaigc.resolve.autofill/vendor/xlsx.full.min.js');

test('识别单画面与括号内多分屏写法', () => {
  assert.deepEqual(SpreadsheetImport.parseOneResolution('960*640'), {
    ok: true, widths: [960], height: 640, warnings: []
  });
  assert.deepEqual(SpreadsheetImport.parseOneResolution('(192+576)*864'), {
    ok: true, widths: [192, 576], height: 864, warnings: []
  });
  assert.deepEqual(SpreadsheetImport.parseOneResolution('（384＋512＋384）×768').widths, [384, 512, 384]);
});

test('一个单元格中的多组尺寸拆成独立任务', () => {
  const result = SpreadsheetImport.parseResolutionCell('560*320、320*560');
  assert.equal(result.ok, true);
  assert.equal(result.tasks.length, 2);
  assert.match(result.warnings.join(''), /拆成 2 个任务/);
});

test('正确识别但阻止 Resolve 不支持的小尺寸', () => {
  const result = SpreadsheetImport.parseResolutionCell('(192+576)*864');
  assert.equal(result.ok, false);
  assert.deepEqual(result.tasks[0].widths, [192, 576]);
  assert.match(result.errors.join(''), /小于 256/);
});

test('无法确定的尺寸进入异常而不是静默猜测', () => {
  assert.equal(SpreadsheetImport.parseResolutionCell('384.5*768').ok, false);
  assert.equal(SpreadsheetImport.parseResolutionCell('778*384+896*512').ok, false);
});

test('列名错位时仍按内容识别名字、类型和分辨率', () => {
  const matrix = [
    ['店铺等级', '店铺代码', '店铺名称', '城市', 'LED屏幕类型', '备注'],
    ['S001', '青岛-青岛万达', '青岛', 'L型屏', '(560+440)*320', ''],
    ['S002', '上海-上海广场', '上海', '平面屏', '960*640', '']
  ];
  const columns = SpreadsheetImport.inferColumns(matrix, 0);
  assert.equal(columns.name, 1);
  assert.equal(columns.type, 3);
  assert.equal(columns.resolution, 4);
});

test('标准 5 列表格产生正常、待确认、跳过和异常状态', () => {
  const matrix = [
    ['是否制作', '名字', '分辨率', '屏幕类型', '备注'],
    ['是', '项目-A', '960*640', '平面屏', ''],
    ['是', '项目-B', '560*320', '平面屏', '注意帧率'],
    ['否', '项目-C', '560*320', '平面屏', ''],
    ['是', '项目-D', '192*864', '竖屏', '']
  ];
  const result = SpreadsheetImport.analyzeMatrix(matrix, '导入数据');
  assert.deepEqual(result.rows.map((row) => row.status), ['ready', 'review', 'skipped', 'invalid']);
  assert.deepEqual(result.rows.map((row) => row.selected), [true, false, false, false]);
  assert.equal(result.rows[1].note, '注意帧率');
});

test('普通 LED 屏幕类型不会被误判为需确认', () => {
  const matrix = [
    ['是否制作', '名字', '分辨率', '屏幕类型', '备注'],
    ['是', '长沙万家丽', '256*576', '店铺LED屏幕', ''],
    ['是', '南京弘扬广场', '1920*1080', '商场LED屏幕', '常规']
  ];
  const result = SpreadsheetImport.analyzeMatrix(matrix, 'Sheet2');
  assert.deepEqual(result.rows.map((row) => row.status), ['ready', 'ready']);
});

test('需确认行保留原始备注供界面直接显示', () => {
  const matrix = [
    ['是否制作', '名字', '分辨率', '屏幕类型', '备注'],
    ['是', '项目-A', '(560+440)*320', 'L型屏', '注意：左屏优先保留人物']
  ];
  const row = SpreadsheetImport.analyzeMatrix(matrix, '导入数据').rows[0];
  assert.equal(row.status, 'review');
  assert.equal(row.note, '注意：左屏优先保留人物');
  assert.match(row.messages.join(''), /核对上方表格备注/);
});

test('备注写在非标准列时只提取明确异常词，不误收普通字段', () => {
  const matrix = [
    ['代码', '名字', '分辨率', '屏幕类型', '备注', '现场补充'],
    ['S001', '项目-A', '960*640', '店铺LED屏幕', '', '先不做，等待商场通知'],
    ['S002', '项目-B', '960*640', '店铺LED屏幕', '', '普通门店']
  ];
  const result = SpreadsheetImport.analyzeMatrix(matrix, 'Sheet2');
  assert.equal(result.rows[0].status, 'skipped');
  assert.match(result.rows[0].note, /先不做/);
  assert.equal(result.rows[1].status, 'ready');
  assert.equal(result.rows[1].note, '');
});

test('代表性工作簿可自动找到主工作表和错位列', () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['说明'],
    ['请填写屏幕分辨率']
  ]), '填写说明');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['店铺等级', '店铺代码', '店铺名称', '城市', 'LED屏幕类型', '备注'],
    ['S', '项目-A', '青岛', 'L型屏', '(560+440)*320', '注意：左屏优先保留人物'],
    ['A', '项目-B', '上海', '平面屏', '960*640', ''],
    ['A', '项目-C', '北京', '竖屏', '192*864', '待确认']
  ]), '屏幕分辨率');
  const analysis = SpreadsheetImport.analyzeWorkbook(workbook, XLSX);
  assert.equal(analysis.sheetName, '屏幕分辨率');
  assert.match(analysis.columns.name, /^B列/);
  assert.match(analysis.columns.resolution, /^E列/);
  assert.equal(analysis.rows.length, 3);
  assert.deepEqual(analysis.counts, { ready: 1, review: 1, invalid: 1, skipped: 0 });
});

test('未处理清单排除已加入项目并保留人工交接信息', () => {
  const rows = [
    { rowNumber: 2, name: '已加入-A', resolutionRaw: '960*640', screenType: '平面屏', note: '', status: 'ready', added: true, messages: [] },
    { rowNumber: 3, name: '待确认-B', resolutionRaw: '(560+440)*320', screenType: 'L型屏', note: '注意人物位置', status: 'review', added: false, messages: ['请核对上方表格备注。'] },
    { rowNumber: 4, name: '无法制作-C', resolutionRaw: '192*864', screenType: '竖屏', note: '', status: 'invalid', added: false, messages: ['包含小于 256 像素的边。'] }
  ];
  const report = SpreadsheetImport.buildOutstandingWorkbook(
    rows,
    { fileName: '测试需求.xlsx', sheetName: '屏幕分辨率' },
    XLSX,
    '2026-07-18 10:00:00'
  );
  assert.equal(report.count, 2);
  assert.deepEqual(report.counts, { ready: 0, review: 1, invalid: 1, skipped: 0 });
  const matrix = XLSX.utils.sheet_to_json(report.workbook.Sheets['未处理清单'], { header: 1, raw: false });
  assert.equal(matrix.length, 3);
  assert.deepEqual(matrix.slice(1).map((row) => row[1]), ['待确认-B', '无法制作-C']);
  assert.match(matrix[1][6], /核对/);
  assert.match(matrix[2][6], /小于 256/);
  const serialized = XLSX.write(report.workbook, { type: 'buffer', bookType: 'xlsx' });
  const reopened = XLSX.read(serialized, { type: 'buffer' });
  assert.deepEqual(reopened.SheetNames, ['未处理清单', '说明']);
});
