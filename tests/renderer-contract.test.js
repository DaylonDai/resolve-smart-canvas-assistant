'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const pluginRoot = path.join(__dirname, '..', 'plugin', 'com.mokeaigc.resolve.autofill');
const preload = fs.readFileSync(path.join(pluginRoot, 'preload.js'), 'utf8');
const renderer = fs.readFileSync(path.join(pluginRoot, 'renderer.js'), 'utf8');
const index = fs.readFileSync(path.join(pluginRoot, 'index.html'), 'utf8');

test('渲染脚本不重复声明 contextBridge 注入的全局名称', () => {
  assert.match(preload, /exposeInMainWorld\(['"]resolveAPI['"]/);
  assert.doesNotMatch(renderer, /^(?:const|let|var)\s+resolveAPI\b/m);
});

test('三个素材入口都通过桥接调用主进程', () => {
  assert.match(renderer, /apiBridge\.chooseMedia\(\)/);
  assert.match(renderer, /apiBridge\.stagePaths\(paths\)/);
  assert.match(renderer, /apiBridge\.useSelectedMedia\(\)/);
});

test('独立任务卡以结构化数据提交给主进程', () => {
  assert.match(renderer, /tasks:\s*taskPayloads\(\)/);
  assert.match(renderer, /NameParser\.parseStructuredTaskBatch/);
  assert.match(renderer, /removeTask\.addEventListener\('click'/);
  assert.match(renderer, /addScreen\.addEventListener\('click'/);
  assert.doesNotMatch(renderer, /dimension-paren/);
});

test('Excel 智能导入通过隔离桥接并在确认后加入任务卡', () => {
  assert.match(preload, /chooseSpreadsheet: \(\) => ipcRenderer\.invoke\('spreadsheet:choose'\)/);
  assert.match(preload, /saveSpreadsheetTemplate: \(\) => ipcRenderer\.invoke\('spreadsheet:saveTemplate'\)/);
  assert.match(renderer, /renderImportPanel\(analysis\)/);
  assert.match(renderer, /row\.status === 'invalid'/);
  assert.match(renderer, /applySpreadsheetImport/);
});

test('Excel 审核面板支持批量选择、筛选搜索和真实备注展示', () => {
  assert.match(renderer, /setImportSelection\('ready'\)/);
  assert.match(renderer, /setImportSelection\('review'\)/);
  assert.match(renderer, /setImportSelection\('invalid'\)/);
  assert.match(renderer, /setImportSelection\('all'\)/);
  assert.match(renderer, /setImportSelection\('none'\)/);
  assert.match(renderer, /filteredImportRows\(\)/);
  assert.match(renderer, /noteText\.textContent = row\.note/);
  assert.match(renderer, /row\.status === 'review' && row\.selected/);
});

test('新批次、清空尺寸和全部重置具有彼此独立的入口', () => {
  assert.match(index, /id="clearTasks"/);
  assert.match(index, /id="nextBatch"/);
  assert.match(index, /id="resetAll"/);
  assert.match(renderer, /function clearTaskRequirements/);
  assert.match(renderer, /function startNextBatch/);
  assert.match(renderer, /function requestFullReset/);
  assert.match(preload, /clearMedia: \(\) => ipcRenderer\.invoke\('media:clear'\)/);
});

test('提交成功后锁定当前批次，编辑任务后重新开放', () => {
  assert.match(renderer, /let batchSubmitted = false/);
  assert.match(renderer, /running \|\| batchSubmitted \|\| !currentBatch/);
  assert.match(renderer, /batchSubmitted = true;\s*elements\.completedActions\.classList\.remove/s);
  assert.match(renderer, /function refreshBatch\(\) \{\s*batchSubmitted = false;/s);
});

test('分批加入 Excel 任务后保留未处理行并支持导出清单', () => {
  assert.match(preload, /exportOutstandingSpreadsheet: \(payload\) => ipcRenderer\.invoke\('spreadsheet:exportOutstanding', payload\)/);
  assert.match(index, /id="exportOutstanding"/);
  assert.match(index, /value="pending"/);
  assert.match(index, /value="added"/);
  assert.match(renderer, /row\.added = true/);
  assert.match(renderer, /importFilter = 'pending'/);
  assert.match(renderer, /apiBridge\.exportOutstandingSpreadsheet/);
  assert.match(renderer, /syncImportAddedState/);
});

test('计划预览和执行结果各自限高滚动', () => {
  const styles = fs.readFileSync(path.join(pluginRoot, 'css', 'styles.css'), 'utf8');
  assert.match(styles, /\.plan-preview \{[^}]*max-height:\s*420px[^}]*overflow-y:\s*auto/s);
  assert.match(styles, /\.message \{[^}]*max-height:\s*140px[^}]*overflow-y:\s*auto/s);
});

test('默认只输出最终成片，可开关保存诊断日志', () => {
  assert.match(index, /id="queueSegments" type="checkbox">/);
  assert.match(index, /id="writeDiagnosticLog" type="checkbox" checked/);
  assert.match(renderer, /queueSegments:\s*elements\.queueSegments\.checked/);
  assert.match(renderer, /writeDiagnosticLog:\s*elements\.writeDiagnosticLog\.checked/);
  assert.match(preload, /getDiagnosticLog/);
  assert.match(preload, /copyDiagnosticLog/);
  assert.match(preload, /saveDiagnosticLog/);
});
