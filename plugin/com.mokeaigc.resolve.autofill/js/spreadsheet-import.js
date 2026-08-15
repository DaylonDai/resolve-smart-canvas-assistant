(function exposeSpreadsheetImport(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SpreadsheetImport = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function createSpreadsheetImport() {
  'use strict';

  const MIN_EDGE = 256;
  const MAX_EDGE = 16384;
  const BLOCKING_NOTE = /先不做|暂不做|不制作|暂停|屏幕已拆|已拆|拆除|取消/i;
  const REVIEW_NOTE = /重装|改尺寸|整改|变更|待确认|帧率|海报|滚动|LOGO|码率|透明屏|拼接|裁切|裁剪|特殊|注意/i;
  const INFORMATIONAL_NOTE = /^(?:无|正常|常规|单画面|二分屏|三分屏|横屏|竖屏|无备注|[-—/])$/i;

  function cellText(value) {
    return String(value === undefined || value === null ? '' : value).trim();
  }

  function normalizeHeader(value) {
    return cellText(value).toLowerCase().replace(/[\s_\-()（）]/g, '');
  }

  function looksLikeResolution(value) {
    const text = cellText(value);
    return /\d+(?:\.\d+)?\s*[xX×✕✖*]\s*[Hh]?\d+(?:\.\d+)?/.test(text)
      || /\d+\s*\+\s*\d+.*[xX×✕✖*]/.test(text);
  }

  function normalizeResolutionText(value) {
    return cellText(value)
      .replace(/\uFE0F/g, '')
      .replace(/[（]/g, '(')
      .replace(/[）]/g, ')')
      .replace(/[＋]/g, '+')
      .replace(/[xX×✕✖*]/g, '×')
      .replace(/[Hh](?=\d)/g, '')
      .replace(/\s+/g, '')
      .replace(/^[^\d(]+/, '')
      .replace(/[^\d)]+$/, '');
  }

  function parseOneResolution(value) {
    const raw = cellText(value);
    let normalized = normalizeResolutionText(raw);
    const warnings = [];
    if (!normalized) return { ok: false, error: '分辨率为空。' };
    if (/\d+\.\d+/.test(normalized)) return { ok: false, error: '尺寸中含有小数，无法确定像素整数。' };

    const paired = normalized.match(/^(\d+×\d+)(?:\+\d+×\d+)+$/);
    if (paired) {
      const pairs = normalized.split('+').map((part) => part.split('×').map(Number));
      const heights = new Set(pairs.map((pair) => pair[1]));
      if (heights.size !== 1) return { ok: false, error: '多组宽高的高度不一致，无法推断分屏方向。' };
      warnings.push('已把“宽×高+宽×高”推断为横向多分屏。');
      return { ok: true, widths: pairs.map((pair) => pair[0]), height: pairs[0][1], warnings };
    }

    normalized = normalized.replace(/[()]/g, '');
    const match = normalized.match(/^(\d+(?:\+\d+)*)×(\d+)$/);
    if (!match) return { ok: false, error: `无法识别分辨率“${raw}”。` };
    const widths = match[1].split('+').map(Number);
    const height = Number(match[2]);
    return { ok: true, widths, height, warnings };
  }

  function validateDimensions(parsed) {
    const messages = [];
    if (parsed.widths.length > 8) messages.push('分屏数量超过 8 个。');
    if (parsed.widths.some((width) => width < MIN_EDGE) || parsed.height < MIN_EDGE) {
      messages.push(`包含小于 ${MIN_EDGE} 像素的边，Resolve 会改变实际尺寸。`);
    }
    if (parsed.widths.some((width) => width > MAX_EDGE) || parsed.height > MAX_EDGE) {
      messages.push(`单边不能超过 ${MAX_EDGE} 像素。`);
    }
    const totalWidth = parsed.widths.reduce((sum, width) => sum + width, 0);
    if (totalWidth > MAX_EDGE) messages.push(`总画布宽度 ${totalWidth} 超过 ${MAX_EDGE} 像素。`);
    return messages;
  }

  function parseResolutionCell(value) {
    const raw = cellText(value);
    const pieces = raw.split(/[、,，;；]+/).map((part) => part.trim()).filter(Boolean);
    if (!pieces.length) return { ok: false, tasks: [], errors: ['分辨率为空。'], warnings: [] };
    const tasks = [];
    const errors = [];
    const warnings = [];
    for (const piece of pieces) {
      const parsed = parseOneResolution(piece);
      if (!parsed.ok) {
        errors.push(parsed.error);
        continue;
      }
      const dimensionErrors = validateDimensions(parsed);
      if (dimensionErrors.length) errors.push(...dimensionErrors.map((message) => `${piece}：${message}`));
      tasks.push({ widths: parsed.widths, height: parsed.height, source: piece });
      warnings.push(...parsed.warnings);
    }
    if (pieces.length > 1) warnings.push(`一个单元格包含 ${pieces.length} 组独立尺寸，将拆成 ${pieces.length} 个任务。`);
    return { ok: !errors.length && tasks.length === pieces.length, tasks, errors, warnings };
  }

  function chooseHeaderRow(matrix) {
    let best = { index: 0, score: -1 };
    for (let rowIndex = 0; rowIndex < Math.min(matrix.length, 12); rowIndex += 1) {
      const row = matrix[rowIndex] || [];
      const populated = row.filter((value) => cellText(value)).length;
      const keywordScore = row.reduce((score, value) => {
        const header = normalizeHeader(value);
        return score + (/名字|店铺|分辨率|尺寸|屏幕|备注|是否/.test(header) ? 3 : 0);
      }, 0);
      const score = populated + keywordScore;
      if (score > best.score) best = { index: rowIndex, score };
    }
    return best.index;
  }

  function profileColumn(matrix, headerRow, columnIndex) {
    const values = matrix.slice(headerRow + 1, Math.min(matrix.length, headerRow + 201))
      .map((row) => cellText((row || [])[columnIndex]))
      .filter(Boolean);
    const total = Math.max(values.length, 1);
    return {
      values,
      resolutionRatio: values.filter(looksLikeResolution).length / total,
      nameRatio: values.filter((value) => !looksLikeResolution(value) && (value.length >= 6 || /[_\-]|VM|vm|[店商场百货中心万达银泰]/.test(value))).length / total,
      typeRatio: values.filter((value) => /屏|LED|LCD|OLED|平面|弧形|L型|L形|三面|U型/i.test(value) && !looksLikeResolution(value)).length / total,
      enabledRatio: values.filter((value) => /^(?:是|否|制作|不做|启用|停用|1|0|true|false)$/i.test(value)).length / total,
      noteRatio: values.filter((value) => value.length >= 8 && !looksLikeResolution(value)).length / total
    };
  }

  function inferColumns(matrix, headerRow) {
    const headers = matrix[headerRow] || [];
    const columnCount = matrix.reduce((max, row) => Math.max(max, (row || []).length), 0);
    const profiles = Array.from({ length: columnCount }, (_, index) => profileColumn(matrix, headerRow, index));
    const score = (index, role) => {
      const header = normalizeHeader(headers[index]);
      const profile = profiles[index];
      if (role === 'resolution') return profile.resolutionRatio * 30 + (/分辨率|尺寸|宽高/.test(header) ? 12 : 0);
      if (role === 'name') return profile.nameRatio * 20 + (/名字|店铺名|店名|shopname/.test(header) ? 10 : 0) - profile.resolutionRatio * 20;
      if (role === 'type') return profile.typeRatio * 20 + (/屏幕类型|屏幕形状|led屏幕类型/.test(header) ? 8 : 0) - profile.resolutionRatio * 12;
      if (role === 'enabled') return profile.enabledRatio * 20 + (/是否制作|是否启用|启用|制作/.test(header) ? 15 : 0);
      if (role === 'note') return profile.noteRatio * 12 + (/备注|说明|要求/.test(header) ? 10 : 0) - profile.resolutionRatio * 10;
      return 0;
    };
    const pick = (role, excluded, minimum) => {
      const candidates = Array.from({ length: columnCount }, (_, index) => ({ index, score: score(index, role) }))
        .filter((candidate) => !excluded.has(candidate.index))
        .sort((a, b) => b.score - a.score);
      return candidates.length && candidates[0].score >= minimum ? candidates[0].index : -1;
    };
    const used = new Set();
    const resolution = pick('resolution', used, 4); if (resolution >= 0) used.add(resolution);
    const name = pick('name', used, 4); if (name >= 0) used.add(name);
    const type = pick('type', used, 3); if (type >= 0) used.add(type);
    const enabled = pick('enabled', used, 8); if (enabled >= 0) used.add(enabled);
    const note = pick('note', used, 4);
    return { name, resolution, type, enabled, note, headers: headers.map(cellText), profiles };
  }

  function analyzeMatrix(matrix, sheetName) {
    const headerRow = chooseHeaderRow(matrix);
    const columns = inferColumns(matrix, headerRow);
    const rows = [];
    if (columns.name < 0 || columns.resolution < 0) {
      return { sheetName, headerRow, columns, rows, score: 0, error: '没有找到名字列和分辨率列。' };
    }
    for (let rowIndex = headerRow + 1; rowIndex < matrix.length; rowIndex += 1) {
      const sourceRow = matrix[rowIndex] || [];
      let name = cellText(sourceRow[columns.name]);
      const resolutionRaw = cellText(sourceRow[columns.resolution]);
      if (!name && !resolutionRaw) continue;
      const messages = [];
      if (/[\\/:*?"<>|]/.test(name)) {
        name = name.replace(/[\\/:*?"<>|]+/g, '-').replace(/-+/g, '-');
        messages.push('名字含有文件名不允许的字符，已自动替换为“-”。');
      }
      const screenType = columns.type >= 0 ? cellText(sourceRow[columns.type]) : '';
      const explicitNote = columns.note >= 0 ? cellText(sourceRow[columns.note]) : '';
      const supplementalNotes = sourceRow
        .map(cellText)
        .filter((value, index) => value
          && ![columns.name, columns.resolution, columns.type, columns.enabled, columns.note].includes(index)
          && (BLOCKING_NOTE.test(value) || REVIEW_NOTE.test(value)));
      const note = Array.from(new Set([explicitNote, ...supplementalNotes].filter(Boolean))).join(' · ');
      const enabledValue = columns.enabled >= 0 ? cellText(sourceRow[columns.enabled]) : '';
      const explicitlyDisabled = /^(?:否|不做|停用|0|false)$/i.test(enabledValue);
      const parsed = parseResolutionCell(resolutionRaw);
      messages.push(...parsed.warnings, ...parsed.errors);

      let status = 'ready';
      let selected = true;
      if (!name || !resolutionRaw || !parsed.ok) {
        status = 'invalid';
        selected = false;
        if (!name) messages.push('缺少名字。');
      } else if (explicitlyDisabled || BLOCKING_NOTE.test(note)) {
        status = 'skipped';
        selected = false;
        messages.push('根据“是否制作”或备注，该行默认不导入。');
      } else if (messages.length || (note && !INFORMATIONAL_NOTE.test(note)) || REVIEW_NOTE.test(note)) {
        status = 'review';
        selected = false;
        if (note) messages.push('请核对上方表格备注。');
      }

      rows.push({
        id: `${sheetName}-${rowIndex + 1}`,
        rowNumber: rowIndex + 1,
        name,
        resolutionRaw,
        screenType,
        note,
        status,
        selected,
        messages: Array.from(new Set(messages)),
        tasks: parsed.tasks.map((task) => ({ baseName: name, widths: task.widths, height: task.height }))
      });
    }
    const parseable = rows.filter((row) => row.status !== 'invalid').length;
    const score = parseable * 10 + (rows.length ? parseable / rows.length : 0) * 100;
    return { sheetName, headerRow, columns, rows, score };
  }

  function analyzeWorkbook(workbook, XLSX) {
    if (!workbook || !XLSX || !XLSX.utils) throw new Error('表格读取组件未正确加载。');
    const analyses = workbook.SheetNames.map((sheetName) => {
      const matrix = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
        header: 1,
        raw: false,
        defval: '',
        blankrows: false
      });
      return analyzeMatrix(matrix, sheetName);
    }).sort((a, b) => b.score - a.score);
    const best = analyses[0];
    if (!best || !best.rows.length) throw new Error('表格中没有找到可识别的名字和分辨率数据。');
    const counts = best.rows.reduce((result, row) => {
      result[row.status] += 1;
      return result;
    }, { ready: 0, review: 0, invalid: 0, skipped: 0 });
    const columnLetters = (index) => {
      let value = index + 1;
      let result = '';
      while (value > 0) {
        value -= 1;
        result = String.fromCharCode(65 + (value % 26)) + result;
        value = Math.floor(value / 26);
      }
      return result;
    };
    const columnDescription = (index) => {
      if (index < 0) return '';
      const header = best.columns.headers[index];
      return `${columnLetters(index)}列${header ? `（表头：${header}）` : ''}`;
    };
    return {
      sheetName: best.sheetName,
      sheetNames: workbook.SheetNames.slice(),
      headerRow: best.headerRow + 1,
      columns: {
        name: columnDescription(best.columns.name),
        resolution: columnDescription(best.columns.resolution),
        type: columnDescription(best.columns.type),
        note: columnDescription(best.columns.note),
        enabled: columnDescription(best.columns.enabled)
      },
      counts,
      rows: best.rows
    };
  }

  const OUTSTANDING_STATUS_LABELS = {
    ready: '正常但未加入',
    review: '需确认',
    invalid: '无法制作',
    skipped: '已跳过'
  };

  function outstandingReason(row) {
    const details = Array.from(new Set((row.messages || []).filter(Boolean)));
    if (row.status === 'review') {
      return details.length ? details.join('；') : '等待人工核对备注或尺寸后再制作。';
    }
    if (row.status === 'invalid') {
      return details.length ? details.join('；') : '当前尺寸或字段无法由插件自动制作。';
    }
    if (row.status === 'skipped') {
      return details.length ? details.join('；') : '原表标记为暂停、不制作或跳过。';
    }
    return details.length ? details.join('；') : '尚未勾选或尚未加入插件任务。';
  }

  function buildOutstandingWorkbook(rows, source, XLSX, generatedAt) {
    if (!XLSX || !XLSX.utils) throw new Error('表格写入组件未正确加载。');
    const outstanding = (rows || []).filter((row) => !row.added);
    if (!outstanding.length) throw new Error('没有未处理项目可导出。');
    const sourceFile = cellText(source && source.fileName) || '未知来源';
    const sourceSheet = cellText(source && source.sheetName) || '未知工作表';
    const headers = ['原表行号', '名字', '分辨率', '屏幕类型', '原始备注', '当前分类', '未处理原因', '来源文件', '来源工作表'];
    const data = outstanding.map((row) => [
      Number(row.rowNumber) || '',
      cellText(row.name),
      cellText(row.resolutionRaw),
      cellText(row.screenType),
      cellText(row.note),
      OUTSTANDING_STATUS_LABELS[row.status] || cellText(row.status),
      outstandingReason(row),
      sourceFile,
      sourceSheet
    ]);
    const workbook = XLSX.utils.book_new();
    const listSheet = XLSX.utils.aoa_to_sheet([headers, ...data]);
    listSheet['!cols'] = [
      { wch: 11 }, { wch: 32 }, { wch: 22 }, { wch: 16 }, { wch: 34 },
      { wch: 15 }, { wch: 52 }, { wch: 30 }, { wch: 20 }
    ];
    listSheet['!autofilter'] = { ref: `A1:I${data.length + 1}` };
    listSheet['!rows'] = [{ hpt: 26 }];
    XLSX.utils.book_append_sheet(workbook, listSheet, '未处理清单');

    const counts = outstanding.reduce((result, row) => {
      result[row.status] = (result[row.status] || 0) + 1;
      return result;
    }, { ready: 0, review: 0, invalid: 0, skipped: 0 });
    const summarySheet = XLSX.utils.aoa_to_sheet([
      ['未处理视频需求清单', ''],
      ['用途', '交给其他人员核对或手动制作；不包含已经加入插件任务的项目。'],
      ['来源文件', sourceFile],
      ['来源工作表', sourceSheet],
      ['未处理总数', outstanding.length],
      ['正常但未加入', counts.ready || 0],
      ['需确认', counts.review || 0],
      ['无法制作', counts.invalid || 0],
      ['已跳过', counts.skipped || 0],
      ['生成时间', generatedAt || new Date().toLocaleString('zh-CN', { hour12: false })]
    ]);
    summarySheet['!cols'] = [{ wch: 18 }, { wch: 72 }];
    summarySheet['!rows'] = [{ hpt: 28 }];
    XLSX.utils.book_append_sheet(workbook, summarySheet, '说明');
    return { workbook, count: outstanding.length, counts };
  }

  return {
    MIN_EDGE,
    MAX_EDGE,
    normalizeResolutionText,
    parseOneResolution,
    parseResolutionCell,
    inferColumns,
    analyzeMatrix,
    analyzeWorkbook,
    outstandingReason,
    buildOutstandingWorkbook
  };
}));
