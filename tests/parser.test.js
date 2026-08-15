'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  RESOLVE_MIN_TIMELINE_EDGE,
  computeCoverZoom,
  computeHorizontalLayout,
  parseName,
  parseTaskBatch,
  parseStructuredTaskBatch
} = require('../plugin/com.mokeaigc.resolve.autofill/js/parser.js');

test('解析普通横屏尺寸和 emoji 变体选择符', () => {
  const result = parseName('青岛-青岛万达广场-560✖️320');
  assert.equal(result.ok, true);
  assert.equal(result.baseName, '青岛-青岛万达广场');
  assert.deepEqual(result.segments, [{ width: 560, height: 320 }]);
  assert.equal(result.normalizedName, '青岛-青岛万达广场-560×320');
});

test('解析竖屏尺寸', () => {
  const result = parseName('青岛-青岛万达广场-320x560');
  assert.equal(result.ok, true);
  assert.equal(result.totalWidth, 320);
  assert.equal(result.height, 560);
});

test('解析中文括号多分屏并保留顺序', () => {
  const result = parseName('青岛-青岛万达广场-（560+440）✖️320');
  assert.equal(result.ok, true);
  assert.equal(result.isComposite, true);
  assert.equal(result.totalWidth, 1000);
  assert.deepEqual(result.widths, [560, 440]);
  assert.deepEqual(result.segments, [
    { width: 560, height: 320 },
    { width: 440, height: 320 }
  ]);
});

test('支持三个以上横向分屏和空格', () => {
  const result = parseName('项目 A - ( 300 + 400 + 500 ) × 600');
  assert.equal(result.ok, true);
  assert.equal(result.totalWidth, 1200);
  assert.equal(result.segments.length, 3);
});

test('拒绝没有名字或尺寸的输入', () => {
  assert.equal(parseName('560×320').ok, false);
  assert.equal(parseName('青岛-万达广场').ok, false);
});

test('拒绝过小、超大和过多分屏', () => {
  assert.equal(parseName('项目-10×320').ok, false);
  assert.equal(parseName('项目-20000×320').ok, false);
  assert.equal(parseName('项目-(100+100+100+100+100+100+100+100+100)×320').ok, false);
});

test('拒绝操作系统不允许的文件名字符', () => {
  assert.equal(parseName('青岛/万达-560×320').ok, false);
  assert.equal(parseName('青岛:万达-560×320').ok, false);
});

test('按括号顺序计算从左到右的原生像素位置', () => {
  const layout = computeHorizontalLayout([560, 440]);
  assert.equal(layout.totalWidth, 1000);
  assert.deepEqual(layout.cells, [
    { index: 0, width: 560, left: 0, center: 280, pan: -220 },
    { index: 1, width: 440, left: 560, center: 780, pan: 280 }
  ]);
});

test('标记 Resolve 会自动钳制的小画布', () => {
  const result = parseName('青岛-万达-360×240');
  assert.equal(result.ok, true);
  assert.equal(RESOLVE_MIN_TIMELINE_EDGE, 256);
  assert.deepEqual(result.undersizedSegments, [{ index: 0, width: 360, height: 240 }]);
});

test('计算默认适配模式下充满画布所需缩放', () => {
  const zoom = computeCoverZoom({ width: 3840, height: 2160 }, { width: 360, height: 240 });
  assert.ok(Math.abs(zoom - 32 / 27) < 0.000001);
  assert.equal(computeCoverZoom({ width: 2160, height: 3840 }, { width: 320, height: 560 }) > 1, true);
});

test('用户截图中的五组多屏尺寸都生成连续且无缝的原生像素边界', () => {
  const cases = [
    { widths: [384, 768, 384], height: 1152 },
    { widths: [320, 320, 320], height: 832 },
    { widths: [256, 384, 384], height: 704 },
    { widths: [448, 576, 448], height: 736 },
    { widths: [512, 448], height: 672 }
  ];
  for (const sample of cases) {
    const layout = computeHorizontalLayout(sample.widths);
    assert.equal(layout.totalWidth, sample.widths.reduce((sum, width) => sum + width, 0));
    assert.equal(layout.cells[0].left, 0);
    assert.equal(layout.cells.at(-1).left + layout.cells.at(-1).width, layout.totalWidth);
    for (let index = 1; index < layout.cells.length; index += 1) {
      assert.equal(layout.cells[index - 1].left + layout.cells[index - 1].width, layout.cells[index].left);
    }
  }
});

test('批量输入后续行可以继承第一行名字', () => {
  const batch = parseTaskBatch('青岛-青岛万达广场-560×320\n320×560\n（560+440）×320');
  assert.equal(batch.ok, true);
  assert.equal(batch.count, 3);
  assert.deepEqual(batch.plans.map((plan) => plan.normalizedName), [
    '青岛-青岛万达广场-560×320',
    '青岛-青岛万达广场-320×560',
    '青岛-青岛万达广场-（560+440）×320'
  ]);
});

test('批量校验会收集所有过小尺寸', () => {
  const batch = parseTaskBatch('项目-360×240；240×360');
  assert.equal(batch.ok, true);
  assert.equal(batch.undersized.length, 2);
});

test('结构化任务卡可生成单画面和三分屏名称', () => {
  const batch = parseStructuredTaskBatch([
    { baseName: '青岛-青岛万达', widths: ['960'], height: '640' },
    { baseName: '青岛-青岛万达', widths: ['960', '640', '640'], height: '640' }
  ]);
  assert.equal(batch.ok, true);
  assert.deepEqual(batch.plans.map((plan) => plan.normalizedName), [
    '青岛-青岛万达-960×640',
    '青岛-青岛万达-（960+640+640）×640'
  ]);
});

test('结构化任务卡会指出缺失字段所在项', () => {
  const batch = parseStructuredTaskBatch([
    { baseName: '项目', widths: [960], height: 640 },
    { baseName: '项目', widths: [''], height: 640 }
  ]);
  assert.equal(batch.ok, false);
  assert.match(batch.error, /第 2 个尺寸要求/);
});
