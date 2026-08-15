(function exposeParser(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NameParser = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function createParser() {
  'use strict';

  const MULTIPLY = '[xX×✕✖]';
  const RESOLVE_MIN_TIMELINE_EDGE = 256;

  function normalizeName(input) {
    return String(input || '')
      .trim()
      .replace(/\uFE0F/g, '')
      .replace(/\s+/g, ' ')
      .replace(/[✕✖xX]/g, '×');
  }

  function parseName(input) {
    const raw = String(input || '').trim();
    if (!raw) return { ok: false, error: '请输入任务名字。' };
    const value = raw.replace(/\uFE0F/g, '');
    const expression = new RegExp(`^(.*?)[\\s_-]*[（(]?\\s*(\\d+(?:\\s*\\+\\s*\\d+)*)\\s*[）)]?\\s*${MULTIPLY}\\s*(\\d+)\\s*$`);
    const match = value.match(expression);
    if (!match) return { ok: false, error: '没有识别到尺寸。示例：青岛-万达广场-560×320 或 青岛-万达广场-（560+440）×320' };

    const baseName = match[1].replace(/[\s_-]+$/, '').trim();
    if (!baseName) return { ok: false, error: '尺寸前还需要填写文件名字。' };
    if (/[\\/:*?"<>|]/.test(baseName)) return { ok: false, error: '名字不能包含 \\ / : * ? " < > | 这些文件名字符。' };
    const widths = match[2].split('+').map((part) => Number(part.trim()));
    const height = Number(match[3]);
    if (widths.some((width) => !Number.isInteger(width) || width < 16) || !Number.isInteger(height) || height < 16) {
      return { ok: false, error: '宽高必须是大于等于 16 的整数。' };
    }
    if (widths.length > 8) return { ok: false, error: '当前最多支持 8 个横向分屏。' };
    const totalWidth = widths.reduce((sum, width) => sum + width, 0);
    if (totalWidth > 16384 || height > 16384) return { ok: false, error: '总画布不能超过 16384×16384。' };
    const isComposite = widths.length > 1;
    const undersizedSegments = widths
      .map((width, index) => ({ index, width, height }))
      .filter((segment) => segment.width < RESOLVE_MIN_TIMELINE_EDGE || segment.height < RESOLVE_MIN_TIMELINE_EDGE);
    const normalizedName = isComposite
      ? `${baseName}-（${widths.join('+')}）×${height}`
      : `${baseName}-${widths[0]}×${height}`;
    return {
      ok: true,
      rawName: raw,
      normalizedName,
      baseName,
      widths,
      height,
      totalWidth,
      isComposite,
      undersizedSegments,
      segments: widths.map((width) => ({ width, height }))
    };
  }

  function computeCoverZoom(source, target) {
    if (!source || !target || !source.width || !source.height || !target.width || !target.height) return 1;
    const sourceAspect = source.width / source.height;
    const targetAspect = target.width / target.height;
    return Math.max(sourceAspect / targetAspect, targetAspect / sourceAspect);
  }

  function parseTaskBatch(input) {
    const entries = String(input || '')
      .split(/\r?\n|[;；]+/)
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (!entries.length) return { ok: false, error: '请输入至少一个任务名字。', plans: [] };

    const plans = [];
    let inheritedBaseName = '';
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      let result = parseName(entry);
      if (!result.ok && inheritedBaseName) {
        result = parseName(`${inheritedBaseName}-${entry.replace(/^[\s_-]+/, '')}`);
      }
      if (!result.ok) {
        return { ok: false, error: `第 ${index + 1} 项无法识别：${result.error}`, plans: [] };
      }
      if (!inheritedBaseName) inheritedBaseName = result.baseName;
      plans.push(result);
    }

    return {
      ok: true,
      plans,
      count: plans.length,
      undersized: plans.flatMap((plan, planIndex) => plan.undersizedSegments.map((segment) => ({
        planIndex,
        taskName: plan.rawName,
        ...segment
      })))
    };
  }

  function parseStructuredTask(task) {
    const baseName = String(task && task.baseName || '').trim();
    const rawWidths = task && Array.isArray(task.widths) ? task.widths : [];
    const rawHeight = task ? task.height : '';
    if (!baseName) return { ok: false, error: '请填写名字。' };
    if (!rawWidths.length) return { ok: false, error: '请至少填写一个分屏宽度。' };
    if (rawWidths.some((width) => String(width).trim() === '') || String(rawHeight).trim() === '') {
      return { ok: false, error: '请填写完整的宽度和高度。' };
    }
    const widths = rawWidths.map((width) => Number(width));
    const height = Number(rawHeight);
    if (widths.some((width) => !Number.isInteger(width)) || !Number.isInteger(height)) {
      return { ok: false, error: '宽度和高度必须是整数。' };
    }
    const widthExpression = widths.length > 1 ? `（${widths.join('+')}）` : String(widths[0]);
    return parseName(`${baseName}-${widthExpression}×${height}`);
  }

  function parseStructuredTaskBatch(tasks) {
    if (!Array.isArray(tasks) || !tasks.length) {
      return { ok: false, error: '请至少添加一个尺寸要求。', plans: [] };
    }
    const plans = [];
    for (let index = 0; index < tasks.length; index += 1) {
      const result = parseStructuredTask(tasks[index]);
      if (!result.ok) {
        return { ok: false, error: `第 ${index + 1} 个尺寸要求：${result.error}`, plans: [] };
      }
      plans.push(result);
    }
    return {
      ok: true,
      plans,
      count: plans.length,
      undersized: plans.flatMap((plan, planIndex) => plan.undersizedSegments.map((segment) => ({
        planIndex,
        taskName: plan.rawName,
        ...segment
      })))
    };
  }

  function computeHorizontalLayout(widths) {
    const totalWidth = widths.reduce((sum, width) => sum + width, 0);
    let left = 0;
    const cells = widths.map((width, index) => {
      const center = left + width / 2;
      const cell = { index, width, left, center, pan: center - totalWidth / 2 };
      left += width;
      return cell;
    });
    return { totalWidth, cells };
  }

  return {
    RESOLVE_MIN_TIMELINE_EDGE,
    normalizeName,
    parseName,
    parseTaskBatch,
    parseStructuredTask,
    parseStructuredTaskBatch,
    computeCoverZoom,
    computeHorizontalLayout
  };
}));
