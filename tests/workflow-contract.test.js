'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const main = fs.readFileSync(
  path.join(__dirname, '..', 'plugin', 'com.mokeaigc.resolve.autofill', 'main.js'),
  'utf8'
);

test('inputScalingPreset 被拒绝时使用片段缩放回退，不在加入素材前终止', () => {
  assert.match(
    main,
    /const critical = \['timelineResolutionWidth', 'timelineResolutionHeight', 'timelineFrameRate'\]/
  );
  assert.match(main, /AppendToTimeline\(\[source\.clip\]\)/);
  assert.match(main, /failedSettings\.includes\('inputScalingPreset'\)/);
  assert.match(main, /applyCoverFallback\(videoItems\[videoItems\.length - 1\], source\.meta, target\)/);
});

test('时间线必须验证 V1 有素材后才继续', () => {
  assert.match(main, /GetItemListInTrack\('video', 1\)/);
  assert.match(main, /没有出现在视频轨道 V1/);
});

test('交付任务加入队列后打开交付页', () => {
  assert.match(main, /AddRenderJob\(\)/);
  assert.match(main, /OpenPage\('deliver'\)/);
});

test('小于 256 像素的批量尺寸会显示原生警告并停止创建', () => {
  assert.match(main, /dialog\.showMessageBox\(mainWindow/);
  assert.match(main, /Resolve 会自动把较小的边改成/);
  assert.match(main, /await showMinimumSizeWarning\(batch\)/);
});

test('批量处理只在所有任务入队后保存并打开交付页', () => {
  assert.match(main, /for \(const plan of batch\.plans\)/);
  assert.match(main, /const result = await executeOnePlan/);
  assert.match(main, /results\.push\(result\)/);
  assert.match(main, /projectManager\.SaveProject\(\)/);
});

test('总分屏只拼接已经处理好的子时间线，不直接叠放原素材', () => {
  assert.match(main, /const nestedMedia = await cell\.timeline\.GetMediaPoolItem\(\)/);
  assert.match(main, /mediaPoolItem: nestedMedia/);
  assert.match(main, /createCompositeTimeline\(context, plan, cells, fps, diagnostic\)/);
  assert.match(main, /strategy: 'processed-child-timelines'/);
  assert.doesNotMatch(main, /computeSourceCellTransform/);
});

test('嵌套子时间线先用 Fusion Alpha 窗口去掉不透明黑画布', () => {
  assert.match(main, /buildCompositeAlphaMaskComp\(canvas, cellWidth\)/);
  assert.match(main, /Width = Input \{ Value = \$\{widthRatio\.toFixed\(12\)\}/);
  assert.match(main, /TopLeftAlpha = Input \{ Value = 0/);
  assert.match(main, /const composition = await item\.ImportFusionComp\(filePath\)/);
  assert.match(main, /strategy: 'fusion-centered-alpha-window'/);
});

test('透明处理后的子时间线保持原生尺寸无裁切，总时间线只设置水平位置', () => {
  assert.match(main, /\['ZoomX', 1\.0\]/);
  assert.match(main, /\['ZoomY', 1\.0\]/);
  assert.match(main, /\['CropLeft', 0\]/);
  assert.match(main, /\['CropRight', 0\]/);
  assert.match(main, /\['CropTop', 0\]/);
  assert.match(main, /\['CropBottom', 0\]/);
  assert.match(main, /\['Pan', layoutCell\.pan\]/);
  assert.match(main, /strategy: 'processed-child-timeline-alpha-masked'/);
});

test('默认只排队最终成片，独立子画面只在开关开启时输出', () => {
  assert.match(main, /for \(let index = 0; index < plan\.segments\.length; index \+= 1\)/);
  assert.doesNotMatch(main, /if \(!plan\.isComposite \|\| options\.queueSegments\)/);
  assert.match(main, /if \(plan\.isComposite && options\.queueSegments\)/);
  assert.match(main, /finalJobCount/);
  assert.match(main, /segmentJobCount/);
});

test('日志可写入视频输出目录，并在插件内查看、复制或另存', () => {
  assert.match(main, /writeDiagnosticLog/);
  assert.match(main, /智能画幅助手-诊断日志-/);
  assert.match(main, /ipcMain\.handle\('diagnostic:getLast'/);
  assert.match(main, /ipcMain\.handle\('diagnostic:copyLast'/);
  assert.match(main, /ipcMain\.handle\('diagnostic:saveLast'/);
});

test('不再设置 Resolve 全部拒绝的回放帧率项', () => {
  assert.doesNotMatch(main, /timelinePlaybackFrameRate/);
});

test('主进程离线读取 Excel 并提供内置标准模板', () => {
  assert.match(main, /require\('\.\/vendor\/xlsx\.full\.min\.js'\)/);
  assert.match(main, /SpreadsheetImport\.analyzeWorkbook/);
  assert.match(main, /ipcMain\.handle\('spreadsheet:choose'/);
  assert.match(main, /ipcMain\.handle\('spreadsheet:saveTemplate'/);
});

test('全部重置只清空插件暂存素材，不删除 Resolve 项目内容', () => {
  assert.match(main, /ipcMain\.handle\('media:clear'/);
  assert.match(main, /stagedClips = \[\]/);
});

test('主进程可把未加入任务保存成新的 Excel 清单', () => {
  assert.match(main, /SpreadsheetImport\.buildOutstandingWorkbook/);
  assert.match(main, /XLSX\.write\(report\.workbook/);
  assert.match(main, /ipcMain\.handle\('spreadsheet:exportOutstanding'/);
});
