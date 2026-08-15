'use strict';

const { app, BrowserWindow, clipboard, dialog, ipcMain } = require('electron');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const XLSX = require('./vendor/xlsx.full.min.js');
const SpreadsheetImport = require('./js/spreadsheet-import.js');
const {
  RESOLVE_MIN_TIMELINE_EDGE,
  computeCoverZoom,
  computeHorizontalLayout,
  parseTaskBatch,
  parseStructuredTaskBatch
} = require('./js/parser.js');

const PLUGIN_ID = 'com.mokeaigc.resolve.autofill';
const PLUGIN_VERSION = '0.2.7';
const BRIDGE_PATH = path.join(__dirname, 'WorkflowIntegration.node');
const TEMPLATE_PATH = path.join(__dirname, 'templates', '智能画幅助手-标准导入模板.xlsx');

let mainWindow = null;
let bridge = null;
let resolve = null;
let stagedClips = [];
let lastDiagnostic = { text: '', filePath: null, updatedAt: null };

function diagnosticTimestamp(date = new Date()) {
  return date.toISOString().replace('T', ' ').replace('Z', ' UTC');
}

function diagnosticFileStamp(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').replace('T', '-').replace(/\..+$/, '');
}

function createDiagnosticLog(taskInput, options) {
  return {
    pluginVersion: PLUGIN_VERSION,
    startedAt: diagnosticTimestamp(),
    finishedAt: '',
    status: 'running',
    taskInputCount: Array.isArray(taskInput) ? taskInput.length : 0,
    options: {
      renderPreset: options.renderPreset || '',
      outputDirectory: options.outputDirectory || '',
      queueSegments: Boolean(options.queueSegments),
      writeDiagnosticLog: Boolean(options.writeDiagnosticLog)
    },
    outputDirectory: '',
    events: []
  };
}

function addDiagnosticEvent(log, level, action, data) {
  if (!log) return;
  log.events.push({ time: diagnosticTimestamp(), level, action, data: data || {} });
}

function formatDiagnosticLog(log) {
  const lines = [
    '智能画幅助手诊断日志',
    `插件版本：${log.pluginVersion}`,
    `开始时间：${log.startedAt}`,
    `结束时间：${log.finishedAt || '尚未结束'}`,
    `执行状态：${log.status}`,
    `输入任务数：${log.taskInputCount}`,
    `输出目录：${log.outputDirectory || log.options.outputDirectory || '未能读取'}`,
    `仅输出最终成片：${log.options.queueSegments ? '否（同时输出独立子画面）' : '是'}`,
    '',
    '事件明细：'
  ];
  for (const event of log.events) {
    lines.push(`[${event.time}] ${event.level.toUpperCase()} ${event.action} ${JSON.stringify(event.data)}`);
  }
  return `${lines.join('\n')}\n`;
}

async function inferOutputDirectory(project, jobIds) {
  if (!project || typeof project.GetRenderJobList !== 'function') return '';
  const wanted = new Set((jobIds || []).map(String));
  const jobs = await project.GetRenderJobList() || [];
  for (const job of jobs) {
    const id = String(valueByKeys(job, ['JobId', 'JobID', 'jobId', 'Id', 'id']) || '');
    if (wanted.size && id && !wanted.has(id)) continue;
    const directory = valueByKeys(job, ['TargetDir', 'targetDir', 'OutputDir', 'outputDir']);
    if (directory) return String(directory);
  }
  return '';
}

async function finalizeDiagnosticLog(log, options, context, jobIds, status) {
  if (!log) return lastDiagnostic;
  log.status = status;
  log.finishedAt = diagnosticTimestamp();
  let outputDirectory = String(options.outputDirectory || '');
  if (!outputDirectory && context && context.project) {
    try {
      outputDirectory = await inferOutputDirectory(context.project, jobIds);
    } catch (error) {
      addDiagnosticEvent(log, 'warning', 'log.outputDirectory.lookupFailed', { error: cleanError(error) });
    }
  }
  log.outputDirectory = outputDirectory;
  let filePath = null;
  if (options.writeDiagnosticLog) {
    if (outputDirectory) {
      try {
        await fs.mkdir(outputDirectory, { recursive: true });
        filePath = path.join(outputDirectory, `智能画幅助手-诊断日志-${diagnosticFileStamp()}.txt`);
        addDiagnosticEvent(log, 'info', 'log.write', { filePath });
        await fs.writeFile(filePath, formatDiagnosticLog(log), 'utf8');
      } catch (error) {
        addDiagnosticEvent(log, 'error', 'log.writeFailed', { error: cleanError(error), outputDirectory });
        filePath = null;
      }
    } else {
      addDiagnosticEvent(log, 'warning', 'log.outputDirectory.unavailable', {
        message: '未手动选择输出目录，并且无法从交付任务读取 TargetDir。'
      });
    }
  }
  lastDiagnostic = { text: formatDiagnosticLog(log), filePath, updatedAt: log.finishedAt };
  return lastDiagnostic;
}

function cleanError(error) {
  return error instanceof Error ? error.message : String(error);
}

function getBridge() {
  if (bridge) return bridge;
  try {
    bridge = require(BRIDGE_PATH);
    return bridge;
  } catch (error) {
    throw new Error('插件桥接模块缺失。请重新运行安装脚本，使插件匹配当前 Resolve 版本。');
  }
}

async function getResolve() {
  if (resolve) return resolve;
  const workflow = getBridge();
  const initialized = await workflow.Initialize(PLUGIN_ID);
  if (!initialized) throw new Error('无法连接 DaVinci Resolve，请从“工作区 → 工作流程集成”启动本插件。');
  resolve = await workflow.GetResolve();
  if (!resolve) throw new Error('Resolve API 初始化失败。Workflow Integration 需要 DaVinci Resolve Studio。');
  return resolve;
}

async function getContext() {
  const resolveObject = await getResolve();
  const projectManager = await resolveObject.GetProjectManager();
  const project = projectManager && await projectManager.GetCurrentProject();
  if (!project) throw new Error('请先打开一个 Resolve 项目。');
  const mediaPool = await project.GetMediaPool();
  if (!mediaPool) throw new Error('无法访问当前项目的媒体池。');
  return { resolve: resolveObject, projectManager, project, mediaPool };
}

function valueByKeys(object, keys) {
  if (!object) return '';
  for (const key of keys) {
    if (object[key] !== undefined && object[key] !== null && object[key] !== '') return object[key];
  }
  const lowerKeys = keys.map((key) => key.toLowerCase());
  for (const [key, value] of Object.entries(object)) {
    if (lowerKeys.includes(key.toLowerCase()) && value !== '') return value;
  }
  return '';
}

function parseResolution(raw) {
  const match = String(raw || '').match(/(\d+)\s*[xX×✕✖]\s*(\d+)/);
  return match ? { width: Number(match[1]), height: Number(match[2]) } : { width: 0, height: 0 };
}

function parseFrameRate(raw) {
  const match = String(raw || '').replace(',', '.').match(/\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : 0;
}

async function serializeClip(clip, index) {
  const properties = await clip.GetClipProperty();
  const resolution = parseResolution(valueByKeys(properties, ['Resolution', '分辨率']));
  const fps = parseFrameRate(valueByKeys(properties, ['FPS', 'Video Frame Rate', 'Frame Rate', '帧率']));
  const filePath = String(valueByKeys(properties, ['File Path', 'Path', '文件路径']) || '');
  const name = String(await clip.GetName() || path.basename(filePath) || `素材 ${index + 1}`);
  return {
    id: typeof clip.GetMediaId === 'function' ? await clip.GetMediaId() : String(index),
    name,
    filePath,
    width: resolution.width,
    height: resolution.height,
    fps,
    orientation: resolution.width >= resolution.height ? 'horizontal' : 'vertical'
  };
}

async function serializeClips(clips) {
  const result = [];
  for (let index = 0; index < clips.length; index += 1) {
    result.push(await serializeClip(clips[index], index));
  }
  return result;
}

async function stageFiles(filePaths) {
  const { resolve: resolveObject } = await getContext();
  const mediaStorage = await resolveObject.GetMediaStorage();
  if (!mediaStorage) throw new Error('无法访问 Resolve 媒体存储。');
  const imported = await mediaStorage.AddItemListToMediaPool(filePaths);
  if (!imported || !imported.length) throw new Error('没有可导入的视频文件，请检查文件格式和路径。');
  stagedClips = imported;
  return serializeClips(stagedClips);
}

async function stageSelectedClips() {
  const { mediaPool } = await getContext();
  const selected = await mediaPool.GetSelectedClips();
  if (!selected || !selected.length) throw new Error('请先在媒体池中选中横版、竖版素材。');
  stagedClips = selected;
  return serializeClips(stagedClips);
}

async function analyzeSpreadsheet(filePath) {
  const data = await fs.readFile(filePath);
  let workbook;
  try {
    workbook = XLSX.read(data, { type: 'buffer', cellDates: false, raw: false });
  } catch (error) {
    throw new Error(`无法读取表格：${cleanError(error)}`);
  }
  const analysis = SpreadsheetImport.analyzeWorkbook(workbook, XLSX);
  return { ...analysis, fileName: path.basename(filePath) };
}

async function saveSpreadsheetTemplate() {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '保存智能画幅助手标准模板',
    defaultPath: '智能画幅助手-标准导入模板.xlsx',
    filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }]
  });
  if (result.canceled || !result.filePath) return null;
  await fs.copyFile(TEMPLATE_PATH, result.filePath);
  return result.filePath;
}

async function exportOutstandingSpreadsheet(payload) {
  const rows = payload && Array.isArray(payload.rows) ? payload.rows : [];
  const source = payload && payload.source ? payload.source : {};
  const report = SpreadsheetImport.buildOutstandingWorkbook(rows, source, XLSX);
  const sourceBase = path.basename(String(source.fileName || '视频需求'), path.extname(String(source.fileName || '')))
    .replace(/[\\/:*?"<>|]+/g, '-') || '视频需求';
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '导出未处理视频需求清单',
    defaultPath: `${sourceBase}-未处理清单.xlsx`,
    filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }]
  });
  if (result.canceled || !result.filePath) return null;
  const data = XLSX.write(report.workbook, { type: 'buffer', bookType: 'xlsx', compression: true });
  await fs.writeFile(result.filePath, data);
  return { filePath: result.filePath, count: report.count };
}

function aspectDistance(clip, target) {
  if (!clip.width || !clip.height) return Number.POSITIVE_INFINITY;
  return Math.abs(Math.log((clip.width / clip.height) / (target.width / target.height)));
}

function pickSource(clips, target) {
  const wantsHorizontal = target.width >= target.height;
  const sameOrientation = clips.filter((clip) => {
    if (!clip.meta.width || !clip.meta.height) return false;
    return wantsHorizontal ? clip.meta.width >= clip.meta.height : clip.meta.width < clip.meta.height;
  });
  const candidates = sameOrientation.length ? sameOrientation : clips;
  return candidates.slice().sort((a, b) => aspectDistance(a.meta, target) - aspectDistance(b.meta, target))[0];
}

async function setTimelineFormat(timeline, width, height, fps, scalingPreset) {
  const settings = [
    ['useCustomSettings', '1'],
    ['timelineResolutionWidth', String(width)],
    ['timelineResolutionHeight', String(height)],
    ['timelineFrameRate', String(fps)],
    ['inputScalingPreset', scalingPreset]
  ];
  const failed = [];
  for (const [key, value] of settings) {
    if (!await timeline.SetSetting(key, value)) failed.push(key);
  }
  const critical = ['timelineResolutionWidth', 'timelineResolutionHeight', 'timelineFrameRate'];
  const rejectedCritical = failed.filter((key) => critical.includes(key));
  if (rejectedCritical.length) {
    throw new Error(`Resolve 拒绝关键时间线设置（${rejectedCritical.join(', ')}，目标 ${width}×${height} @ ${fps} fps），为避免错误画幅已停止。`);
  }
  return failed;
}

async function applyCoverFallback(item, source, target) {
  const zoom = computeCoverZoom(source, target);
  const gangSet = await item.SetProperty('ZoomGang', true);
  const zoomXSet = await item.SetProperty('ZoomX', zoom);
  const zoomYSet = await item.SetProperty('ZoomY', zoom);
  if (!gangSet || !zoomXSet || !zoomYSet) {
    throw new Error(`Resolve 无法为素材“${source.name}”设置充满画面的缩放值。`);
  }
  return zoom;
}

async function uniqueTimelineName(project, requested) {
  const names = new Set();
  const count = await project.GetTimelineCount();
  for (let index = 1; index <= count; index += 1) {
    const timeline = await project.GetTimelineByIndex(index);
    if (timeline) names.add(await timeline.GetName());
  }
  if (!names.has(requested)) return requested;
  let suffix = 2;
  while (names.has(`${requested} (${suffix})`)) suffix += 1;
  return `${requested} (${suffix})`;
}

async function createCellTimeline(context, name, target, source, fps, diagnostic) {
  const timelineName = await uniqueTimelineName(context.project, name);
  const timeline = await context.mediaPool.CreateEmptyTimeline(timelineName);
  if (!timeline) throw new Error(`无法创建时间线：${timelineName}`);
  await context.project.SetCurrentTimeline(timeline);
  try {
    const failedSettings = await setTimelineFormat(
      timeline,
      target.width,
      target.height,
      fps,
      'Scale full frame with crop'
    );
    const items = await context.mediaPool.AppendToTimeline([source.clip]);
    if (!items || !items.length) throw new Error(`无法将素材“${source.meta.name}”加入时间线。`);
    const videoItems = await timeline.GetItemListInTrack('video', 1);
    if (!videoItems || !videoItems.length) throw new Error(`素材“${source.meta.name}”没有出现在视频轨道 V1。`);
    const usedCoverFallback = failedSettings.includes('inputScalingPreset');
    if (usedCoverFallback) {
      await applyCoverFallback(videoItems[videoItems.length - 1], source.meta, target);
    }
    const result = {
      timeline,
      timelineName,
      target,
      source: source.meta,
      usedCoverFallback,
      failedSettings: failedSettings.filter((key) => key !== 'inputScalingPreset')
    };
    addDiagnosticEvent(diagnostic, 'info', 'timeline.cell.created', {
      timelineName,
      target,
      source: source.meta,
      usedCoverFallback,
      failedSettings: result.failedSettings
    });
    return result;
  } catch (error) {
    await context.mediaPool.DeleteTimelines([timeline]);
    throw error;
  }
}

function buildCompositeAlphaMaskComp(canvas, cellWidth) {
  const widthRatio = cellWidth / canvas.width;
  return `{
  Tools = ordered() {
    MediaIn1 = MediaIn {
      ViewInfo = OperatorInfo { Pos = { -330, 0 } },
    },
    TransparentBackground = Background {
      Inputs = {
        Width = Input { Value = ${canvas.width}, },
        Height = Input { Value = ${canvas.height}, },
        UseFrameFormatSettings = Input { Value = 0, },
        TopLeftAlpha = Input { Value = 0, },
      },
      ViewInfo = OperatorInfo { Pos = { -330, 110 } },
    },
    CellBounds = RectangleMask {
      Inputs = {
        MaskWidth = Input { Value = ${canvas.width}, },
        MaskHeight = Input { Value = ${canvas.height}, },
        PixelAspect = Input { Value = { 1, 1 }, },
        UseFrameFormatSettings = Input { Value = 0, },
        ClippingMode = Input { Value = FuID { "None" }, },
        Center = Input { Value = { 0.5, 0.5 }, },
        Width = Input { Value = ${widthRatio.toFixed(12)}, },
        Height = Input { Value = 1, },
        BorderWidth = Input { Value = 0, },
        SoftEdge = Input { Value = 0, },
        Solid = Input { Value = 1, },
      },
      ViewInfo = OperatorInfo { Pos = { -110, 110 } },
    },
    ApplyCellAlpha = Merge {
      Inputs = {
        Background = Input { SourceOp = "TransparentBackground", Source = "Output", },
        Foreground = Input { SourceOp = "MediaIn1", Source = "Output", },
        EffectMask = Input { SourceOp = "CellBounds", Source = "Mask", },
        PerformDepthMerge = Input { Value = 0, },
      },
      ViewInfo = OperatorInfo { Pos = { 110, 0 } },
    },
    MediaOut1 = MediaOut {
      Inputs = {
        Input = Input { SourceOp = "ApplyCellAlpha", Source = "Output", },
      },
      ViewInfo = OperatorInfo { Pos = { 330, 0 } },
    }
  },
  ActiveTool = "MediaOut1"
}`;
}

async function applyCompositeAlphaMask(item, cell, canvas, trackIndex, diagnostic) {
  if (typeof item.ImportFusionComp !== 'function') {
    throw new Error('当前 Resolve 版本没有提供嵌套分屏所需的 Fusion 合成接口。');
  }
  const beforeCount = typeof item.GetFusionCompCount === 'function'
    ? Number(await item.GetFusionCompCount() || 0)
    : 0;
  const filePath = path.join(
    os.tmpdir(),
    `resolve-smart-canvas-mask-${process.pid}-${Date.now()}-${trackIndex}.comp`
  );
  try {
    await fs.writeFile(filePath, buildCompositeAlphaMaskComp(canvas, cell.target.width), 'utf8');
    const composition = await item.ImportFusionComp(filePath);
    if (!composition) throw new Error(`无法为第 ${trackIndex} 个分屏导入透明边界。`);
    const afterCount = typeof item.GetFusionCompCount === 'function'
      ? Number(await item.GetFusionCompCount() || 0)
      : beforeCount + 1;
    if (afterCount <= beforeCount) throw new Error(`第 ${trackIndex} 个分屏没有生成 Fusion 透明边界。`);
    addDiagnosticEvent(diagnostic, 'info', 'composite.cell.alphaMask', {
      trackIndex,
      strategy: 'fusion-centered-alpha-window',
      childTimeline: cell.timelineName,
      canvas,
      cellWidth: cell.target.width,
      normalizedWidth: cell.target.width / canvas.width,
      fusionCompCountBefore: beforeCount,
      fusionCompCountAfter: afterCount
    });
  } finally {
    try { await fs.unlink(filePath); } catch (_error) { /* 临时文件清理失败不影响 Resolve 内已导入的合成。 */ }
  }
}

async function appendProcessedCell(context, finalTimeline, cell, trackIndex, layoutCell, canvas, diagnostic) {
  while (await finalTimeline.GetTrackCount('video') < trackIndex) {
    if (!await finalTimeline.AddTrack('video')) throw new Error('无法为分屏增加视频轨道。');
  }
  const startFrame = await finalTimeline.GetStartFrame();
  const nestedMedia = await cell.timeline.GetMediaPoolItem();
  if (!nestedMedia) throw new Error(`无法获取已处理子时间线“${cell.timelineName}”的媒体项。`);
  const items = await context.mediaPool.AppendToTimeline([{
    mediaPoolItem: nestedMedia,
    mediaType: 1,
    trackIndex,
    recordFrame: startFrame
  }]);
  if (!items || !items.length) throw new Error(`无法把已处理子时间线“${cell.timelineName}”加入总分屏时间线。`);
  const item = items[0];

  // Resolve 会把嵌套子时间线补成父画布宽度，而且补出的黑色区域是不透明的。
  // 先用 Fusion Alpha 窗口只保留子画面原生宽度，使两侧父画布区域透明，再做水平位移。
  await applyCompositeAlphaMask(item, cell, canvas, trackIndex, diagnostic);

  // 子时间线的画布已经等于该屏目标尺寸，素材也已经在子时间线内完成充满处理。
  // 父时间线与子时间线高度相同，因此这里保持 1:1、清空所有裁切，只移动到目标中心。
  // 不能再次按原素材像素计算 Crop/Zoom；Resolve 对这些属性的单位和缩放顺序会因输入缩放模式而变化。
  const properties = [
    ['ZoomGang', true],
    ['ZoomX', 1.0],
    ['ZoomY', 1.0],
    ['CropLeft', 0],
    ['CropRight', 0],
    ['CropTop', 0],
    ['CropBottom', 0],
    ['CropSoftness', 0],
    ['Pan', layoutCell.pan]
  ];
  const rejected = [];
  for (const [key, value] of properties) {
    if (!await item.SetProperty(key, value)) rejected.push(key);
  }
  if (rejected.length) {
    throw new Error(`Resolve 无法设置第 ${trackIndex} 个分屏的变换（${rejected.join(', ')}）。`);
  }
  let appliedProperties = {};
  if (typeof item.GetProperty === 'function') {
    try {
      const current = await item.GetProperty() || {};
      for (const key of ['ZoomX', 'ZoomY', 'CropLeft', 'CropRight', 'CropTop', 'CropBottom', 'Pan']) {
        if (current[key] !== undefined) appliedProperties[key] = current[key];
      }
    } catch (_error) { /* 旧版 Resolve 无法回读时不中断任务。 */ }
  }
  const expectedBounds = {
    left: layoutCell.left,
    right: layoutCell.left + layoutCell.width,
    width: layoutCell.width,
    height: cell.target.height
  };
  const diagnosticTransform = {
    trackIndex,
    strategy: 'processed-child-timeline-alpha-masked',
    childTimeline: cell.timelineName,
    source: cell.source.name,
    targetSize: `${cell.target.width}x${cell.target.height}`,
    zoom: 1,
    cropLeft: 0,
    cropRight: 0,
    cropTop: 0,
    cropBottom: 0,
    pan: layoutCell.pan,
    expectedBounds,
    appliedProperties
  };
  addDiagnosticEvent(diagnostic, 'info', 'composite.cell.transform', diagnosticTransform);
  return { item, nestedMedia, source: cell.source, transform: diagnosticTransform };
}

async function createCompositeTimeline(context, plan, cells, fps, diagnostic) {
  const timelineName = await uniqueTimelineName(context.project, plan.rawName);
  const timeline = await context.mediaPool.CreateEmptyTimeline(timelineName);
  if (!timeline) throw new Error(`无法创建总分屏时间线：${timelineName}`);
  await context.project.SetCurrentTimeline(timeline);
  const failedSettings = await setTimelineFormat(
    timeline,
    plan.totalWidth,
    plan.height,
    fps,
    'Scale entire image to fit'
  );
  addDiagnosticEvent(diagnostic, 'info', 'composite.assemblyStrategy', {
    strategy: 'processed-child-timelines',
    requestedPreset: 'Scale entire image to fit',
    inputScalingRejected: failedSettings.includes('inputScalingPreset'),
    canvas: { width: plan.totalWidth, height: plan.height }
  });

  const layout = computeHorizontalLayout(plan.widths);
  const placed = [];
  for (let index = 0; index < cells.length; index += 1) {
    placed.push(await appendProcessedCell(
      context,
      timeline,
      cells[index],
      index + 1,
      layout.cells[index],
      { width: plan.totalWidth, height: plan.height },
      diagnostic
    ));
  }

  // 只保留第一个分屏的声音，避免横竖版同一内容叠音。
  const firstPlaced = placed[0];
  if (firstPlaced) {
    const startFrame = await timeline.GetStartFrame();
    await context.mediaPool.AppendToTimeline([{
      mediaPoolItem: firstPlaced.nestedMedia,
      mediaType: 2,
      trackIndex: 1,
      recordFrame: startFrame
    }]);
  }

  return {
    timeline,
    timelineName,
    target: { width: plan.totalWidth, height: plan.height },
    placed,
    failedSettings: failedSettings.filter((key) => key !== 'inputScalingPreset')
  };
}

async function queueTimeline(context, timelineInfo, customName, fps, options, diagnostic) {
  await context.project.SetCurrentTimeline(timelineInfo.timeline);
  if (options.renderPreset) {
    const loaded = await context.project.LoadRenderPreset(options.renderPreset);
    if (!loaded) throw new Error(`无法加载交付预设：${options.renderPreset}`);
  }
  await context.project.SetCurrentRenderMode(1);
  const settings = {
    SelectAllFrames: true,
    CustomName: customName,
    FormatWidth: timelineInfo.target.width,
    FormatHeight: timelineInfo.target.height,
    FrameRate: fps
  };
  if (options.outputDirectory) settings.TargetDir = options.outputDirectory;
  if (!await context.project.SetRenderSettings(settings)) {
    throw new Error(`无法设置交付参数：${customName}`);
  }
  const jobId = await context.project.AddRenderJob();
  if (!jobId) throw new Error(`无法把“${customName}”加入交付队列。`);
  addDiagnosticEvent(diagnostic, 'info', 'render.job.added', {
    jobId,
    customName,
    timelineName: timelineInfo.timelineName,
    target: timelineInfo.target,
    targetDir: options.outputDirectory || '沿用当前交付设置'
  });
  return jobId;
}

async function showMinimumSizeWarning(batch) {
  if (batch.undersized.length) {
    const sizes = batch.undersized.map((segment) => `${segment.width}×${segment.height}`).join('、');
    const message = `你输入的画布 ${sizes} 含有小于 ${RESOLVE_MIN_TIMELINE_EDGE} 像素的边。`;
    await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '画布尺寸过小',
      message: 'DaVinci Resolve 不支持这么小的时间线尺寸',
      detail: `${message}\n\nResolve 会自动把较小的边改成 ${RESOLVE_MIN_TIMELINE_EDGE}，例如 360×240 会变成 360×256。为避免输出尺寸错误，插件已停止创建。请修改任务名字后重试。`,
      buttons: ['返回修改'],
      defaultId: 0
    });
    throw new Error(`${message} 请将每个子画面的宽和高都设置为至少 ${RESOLVE_MIN_TIMELINE_EDGE} 像素。`);
  }
}

async function executeOnePlan(plan, options, context, clipEntries, diagnostic) {
  if (!stagedClips.length) throw new Error('请先添加素材，或读取媒体池选中素材。');
  const sources = plan.segments.map((segment) => pickSource(clipEntries, segment));
  if (sources.some((source) => !source)) throw new Error('没有可用于目标画幅的视频素材。');
  const fps = sources.map((source) => source.meta.fps).find((value) => value > 0) || 25;
  const warnings = [];
  addDiagnosticEvent(diagnostic, 'info', 'plan.start', {
    name: plan.rawName,
    baseName: plan.baseName,
    isComposite: plan.isComposite,
    widths: plan.widths,
    height: plan.height,
    totalWidth: plan.totalWidth,
    frameRate: fps
  });
  addDiagnosticEvent(diagnostic, 'info', 'plan.sources.selected', {
    name: plan.rawName,
    selections: sources.map((source, index) => ({ target: plan.segments[index], source: source.meta }))
  });
  if (sources.some((source) => !source.meta.width || !source.meta.height)) {
    warnings.push('部分素材无法读取分辨率，已按可用素材顺序选择。');
  }

  const cells = [];
  for (let index = 0; index < plan.segments.length; index += 1) {
    const segment = plan.segments[index];
    const childName = plan.isComposite
      ? `${plan.baseName}-${segment.width}×${segment.height}`
      : plan.rawName;
    const cell = await createCellTimeline(context, childName, segment, sources[index], fps, diagnostic);
    cells.push(cell);
    if (cell.failedSettings.length) warnings.push(`${cell.timelineName} 有设置项未被 Resolve 接受：${cell.failedSettings.join(', ')}`);
  }

  let finalTimeline = cells[0];
  if (plan.isComposite) {
    finalTimeline = await createCompositeTimeline(context, plan, cells, fps, diagnostic);
    if (finalTimeline.failedSettings.length) warnings.push(`总分屏时间线有设置项未被 Resolve 接受：${finalTimeline.failedSettings.join(', ')}`);
    addDiagnosticEvent(diagnostic, 'info', 'timeline.composite.created', {
      timelineName: finalTimeline.timelineName,
      target: finalTimeline.target,
      cellCount: finalTimeline.placed.length,
      failedSettings: finalTimeline.failedSettings
    });
  }

  const jobs = [];
  if (plan.isComposite && options.queueSegments) {
    for (let index = 0; index < cells.length; index += 1) {
      jobs.push(await queueTimeline(
        context,
        cells[index],
        `${plan.baseName}-${cells[index].target.width}×${cells[index].target.height}`,
        fps,
        options,
        diagnostic
      ));
    }
  }
  jobs.push(await queueTimeline(context, finalTimeline, plan.rawName, fps, options, diagnostic));
  await context.project.SetCurrentTimeline(finalTimeline.timeline);

  addDiagnosticEvent(diagnostic, 'info', 'plan.complete', {
    name: plan.rawName,
    timelineName: finalTimeline.timelineName,
    renderJobCount: jobs.length,
    warningCount: warnings.length
  });
  if (warnings.length) addDiagnosticEvent(diagnostic, 'warning', 'plan.warnings', { name: plan.rawName, warnings });

  return {
    ok: true,
    timelineName: finalTimeline.timelineName,
    frameRate: fps,
    jobs,
    warnings,
    selections: sources.map((source, index) => ({ target: plan.segments[index], source: source.meta }))
  };
}

async function executeBatch(taskInput, rawOptions = {}) {
  const options = {
    renderPreset: rawOptions.renderPreset || '',
    outputDirectory: rawOptions.outputDirectory || '',
    queueSegments: Boolean(rawOptions.queueSegments),
    writeDiagnosticLog: rawOptions.writeDiagnosticLog !== false
  };
  const diagnostic = createDiagnosticLog(taskInput, options);
  let context = null;
  const results = [];
  const jobs = [];

  try {
    const batch = Array.isArray(taskInput)
      ? parseStructuredTaskBatch(taskInput)
      : parseTaskBatch(taskInput);
    if (!batch.ok) throw new Error(batch.error);
    addDiagnosticEvent(diagnostic, 'info', 'batch.parsed', {
      planCount: batch.plans.length,
      compositeCount: batch.plans.filter((plan) => plan.isComposite).length,
      expectedFinalJobs: batch.plans.length,
      expectedSegmentJobs: options.queueSegments
        ? batch.plans.reduce((count, plan) => count + (plan.isComposite ? plan.segments.length : 0), 0)
        : 0
    });
    await showMinimumSizeWarning(batch);
    if (!stagedClips.length) throw new Error('请先添加素材，或读取媒体池选中素材。');

    context = await getContext();
    let projectName = '';
    let resolveVersion = '';
    try {
      projectName = await context.project.GetName() || '';
      resolveVersion = await context.resolve.GetVersionString() || '';
    } catch (_error) { /* 诊断元数据不影响主流程。 */ }
    addDiagnosticEvent(diagnostic, 'info', 'resolve.connected', { projectName, resolveVersion });

    const clipEntries = [];
    for (let index = 0; index < stagedClips.length; index += 1) {
      clipEntries.push({ clip: stagedClips[index], meta: await serializeClip(stagedClips[index], index) });
    }
    addDiagnosticEvent(diagnostic, 'info', 'media.ready', {
      count: clipEntries.length,
      clips: clipEntries.map((entry) => entry.meta)
    });

    for (const plan of batch.plans) {
      const result = await executeOnePlan(plan, options, context, clipEntries, diagnostic);
      results.push(result);
      jobs.push(...result.jobs);
    }

    const warnings = results.flatMap((result) => result.warnings);
    if (!await context.projectManager.SaveProject()) warnings.push('项目自动保存失败，请手动保存项目。');
    if (!await context.resolve.OpenPage('deliver')) warnings.push('渲染任务已加入队列，但 Resolve 未能自动切换到交付页，请手动打开交付页。');
    if (warnings.length) addDiagnosticEvent(diagnostic, 'warning', 'batch.warnings', { warnings });

    const finalJobCount = results.length;
    const segmentJobCount = Math.max(0, jobs.length - finalJobCount);
    addDiagnosticEvent(diagnostic, 'info', 'batch.complete', {
      timelineGroupCount: results.length,
      finalJobCount,
      segmentJobCount,
      totalJobCount: jobs.length,
      warningCount: warnings.length
    });
    const logResult = await finalizeDiagnosticLog(diagnostic, options, context, jobs, 'success');

    return {
      ok: true,
      batchCount: results.length,
      timelineName: results[results.length - 1].timelineName,
      timelineNames: results.map((result) => result.timelineName),
      jobs,
      finalJobCount,
      segmentJobCount,
      warnings,
      selections: results.flatMap((result) => result.selections),
      logFilePath: logResult.filePath
    };
  } catch (error) {
    addDiagnosticEvent(diagnostic, 'error', 'batch.failed', {
      error: cleanError(error),
      completedPlanCount: results.length,
      queuedJobCount: jobs.length
    });
    await finalizeDiagnosticLog(diagnostic, options, context, jobs, 'failed');
    throw error;
  }
}

async function saveLastDiagnosticLog() {
  if (!lastDiagnostic.text) throw new Error('还没有可保存的诊断日志，请先执行一次任务。');
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '保存智能画幅助手诊断日志',
    defaultPath: `智能画幅助手-诊断日志-${diagnosticFileStamp()}.txt`,
    filters: [{ name: '文本日志', extensions: ['txt'] }]
  });
  if (result.canceled || !result.filePath) return null;
  await fs.writeFile(result.filePath, lastDiagnostic.text, 'utf8');
  lastDiagnostic.filePath = result.filePath;
  return result.filePath;
}

async function getRenderPresets() {
  const { project } = await getContext();
  return await project.GetRenderPresetList() || [];
}

async function safeHandler(handler) {
  try {
    return { ok: true, data: await handler() };
  } catch (error) {
    return { ok: false, error: cleanError(error) };
  }
}

function registerHandlers() {
  ipcMain.handle('media:choose', () => safeHandler(async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择横版、竖版视频素材',
      buttonLabel: '添加素材',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '视频', extensions: ['mov', 'mp4', 'mxf', 'm4v', 'avi', 'mts', 'm2ts', 'webm'] }]
    });
    if (result.canceled) return null;
    return stageFiles(result.filePaths);
  }));
  ipcMain.handle('media:stagePaths', (_event, paths) => safeHandler(() => stageFiles(paths)));
  ipcMain.handle('media:useSelected', () => safeHandler(stageSelectedClips));
  ipcMain.handle('media:clear', () => safeHandler(async () => {
    stagedClips = [];
    return true;
  }));
  ipcMain.handle('spreadsheet:choose', () => safeHandler(async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择店铺分辨率表格',
      buttonLabel: '识别表格',
      properties: ['openFile'],
      filters: [
        { name: 'Excel / CSV', extensions: ['xlsx', 'xls', 'xlsb', 'csv'] }
      ]
    });
    if (result.canceled || !result.filePaths.length) return null;
    return analyzeSpreadsheet(result.filePaths[0]);
  }));
  ipcMain.handle('spreadsheet:saveTemplate', () => safeHandler(saveSpreadsheetTemplate));
  ipcMain.handle('spreadsheet:exportOutstanding', (_event, payload) => safeHandler(() => exportOutstandingSpreadsheet(payload)));
  ipcMain.handle('output:choose', () => safeHandler(async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择输出文件夹',
      buttonLabel: '使用此文件夹',
      properties: ['openDirectory', 'createDirectory']
    });
    return result.canceled ? null : result.filePaths[0];
  }));
  ipcMain.handle('resolve:getRenderPresets', () => safeHandler(getRenderPresets));
  ipcMain.handle('resolve:execute', (_event, payload) => safeHandler(() => executeBatch(payload.tasks || payload.taskNames, payload.options)));
  ipcMain.handle('diagnostic:getLast', () => safeHandler(async () => lastDiagnostic));
  ipcMain.handle('diagnostic:copyLast', () => safeHandler(async () => {
    if (!lastDiagnostic.text) throw new Error('还没有可复制的诊断日志。');
    clipboard.writeText(lastDiagnostic.text);
    return true;
  }));
  ipcMain.handle('diagnostic:saveLast', () => safeHandler(saveLastDiagnosticLog));
  ipcMain.handle('resolve:cleanup', () => safeHandler(async () => {
    if (bridge) await bridge.CleanUp();
    resolve = null;
    return true;
  }));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 720,
    height: 860,
    minWidth: 620,
    minHeight: 720,
    useContentSize: true,
    backgroundColor: '#111318',
    title: '智能画幅助手',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.setMenu(null);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadFile('index.html');
}

app.whenReady().then(() => {
  registerHandlers();
  createWindow();
});

app.on('window-all-closed', () => app.quit());

app.on('before-quit', () => {
  if (bridge) {
    try { bridge.CleanUp(); } catch (_error) { /* Resolve may already be closed. */ }
  }
});
