'use strict';

const previewMode = !window.resolveAPI && /^https?:$/.test(window.location.protocol);
const apiBridge = window.resolveAPI || {
  chooseMedia: async () => ({ ok: false, error: '浏览器预览模式不能连接 Resolve。' }),
  stagePaths: async () => ({ ok: false, error: '浏览器预览模式不能导入素材。' }),
  useSelectedMedia: async () => ({ ok: false, error: '浏览器预览模式不能读取媒体池。' }),
  clearMedia: async () => ({ ok: true, data: true }),
  chooseSpreadsheet: async () => ({ ok: false, error: '浏览器预览模式不能读取 Excel。' }),
  saveSpreadsheetTemplate: async () => ({ ok: false, error: '浏览器预览模式不能保存模板。' }),
  exportOutstandingSpreadsheet: async ({ rows }) => ({ ok: true, data: { filePath: '浏览器预览-未处理清单.xlsx', count: rows.filter((row) => !row.added).length } }),
  chooseOutputDirectory: async () => ({ ok: true, data: null }),
  getRenderPresets: async () => ({ ok: true, data: [] }),
  getDiagnosticLog: async () => ({ ok: true, data: { text: '', filePath: null, updatedAt: null } }),
  copyDiagnosticLog: async () => ({ ok: true, data: true }),
  saveDiagnosticLog: async () => ({ ok: true, data: '浏览器预览-诊断日志.txt' }),
  execute: async ({ tasks: previewTasks }) => ({
    ok: true,
    data: {
      warnings: [],
      batchCount: previewTasks.length,
      timelineName: previewTasks[0] ? previewTasks[0].baseName : '预览任务',
      jobs: previewTasks.map((_, index) => `preview-job-${index + 1}`),
      finalJobCount: previewTasks.length,
      segmentJobCount: 0,
      logFilePath: null
    }
  }),
  cleanup: async () => ({ ok: true, data: true }),
  pathForFile: () => ''
};

const elements = {
  dropZone: document.getElementById('dropZone'),
  useSelected: document.getElementById('useSelected'),
  mediaList: document.getElementById('mediaList'),
  importSpreadsheet: document.getElementById('importSpreadsheet'),
  saveTemplate: document.getElementById('saveTemplate'),
  importPanel: document.getElementById('importPanel'),
  importFileName: document.getElementById('importFileName'),
  importMapping: document.getElementById('importMapping'),
  importStats: document.getElementById('importStats'),
  importRows: document.getElementById('importRows'),
  selectReady: document.getElementById('selectReady'),
  selectReview: document.getElementById('selectReview'),
  clearInvalid: document.getElementById('clearInvalid'),
  selectAllImportable: document.getElementById('selectAllImportable'),
  clearImportSelection: document.getElementById('clearImportSelection'),
  importSearch: document.getElementById('importSearch'),
  importStatusFilter: document.getElementById('importStatusFilter'),
  importFilterSummary: document.getElementById('importFilterSummary'),
  importSelection: document.getElementById('importSelection'),
  applyImport: document.getElementById('applyImport'),
  exportOutstanding: document.getElementById('exportOutstanding'),
  closeImport: document.getElementById('closeImport'),
  taskSection: document.getElementById('taskSection'),
  addTask: document.getElementById('addTask'),
  clearTasks: document.getElementById('clearTasks'),
  taskList: document.getElementById('taskList'),
  parseState: document.getElementById('parseState'),
  planPreview: document.getElementById('planPreview'),
  renderPreset: document.getElementById('renderPreset'),
  outputDirectory: document.getElementById('outputDirectory'),
  chooseOutput: document.getElementById('chooseOutput'),
  queueSegments: document.getElementById('queueSegments'),
  queueSegmentsLabel: document.getElementById('queueSegmentsLabel'),
  writeDiagnosticLog: document.getElementById('writeDiagnosticLog'),
  runButton: document.getElementById('runButton'),
  completedActions: document.getElementById('completedActions'),
  nextBatch: document.getElementById('nextBatch'),
  resetAll: document.getElementById('resetAll'),
  message: document.getElementById('message'),
  diagnosticCard: document.getElementById('diagnosticCard'),
  diagnosticState: document.getElementById('diagnosticState'),
  diagnosticLog: document.getElementById('diagnosticLog'),
  copyDiagnostic: document.getElementById('copyDiagnostic'),
  saveDiagnostic: document.getElementById('saveDiagnostic')
};

let stagedMedia = [];
let tasks = [];
let nextTaskId = 1;
let currentBatch = null;
let running = false;
let importAnalysis = null;
let importQuery = '';
let importFilter = 'all';
let resetAllArmed = false;
let resetAllTimer = null;
let batchSubmitted = false;

function unwrap(response) {
  if (!response || !response.ok) throw new Error(response && response.error ? response.error : '操作失败。');
  return response.data;
}

function setMessage(text, type) {
  elements.message.textContent = text || '';
  elements.message.className = `message${type ? ` ${type}` : ''}`;
}

async function refreshDiagnosticLog(openCard = false) {
  try {
    const diagnostic = unwrap(await apiBridge.getDiagnosticLog());
    const hasLog = Boolean(diagnostic && diagnostic.text);
    elements.diagnosticLog.textContent = hasLog ? diagnostic.text : '尚无日志。执行任务后会在这里显示。';
    elements.copyDiagnostic.disabled = !hasLog;
    elements.saveDiagnostic.disabled = !hasLog;
    if (!hasLog) elements.diagnosticState.textContent = '等待运行';
    else if (diagnostic.filePath) elements.diagnosticState.textContent = `已保存至输出目录`;
    else elements.diagnosticState.textContent = '已保留在插件中';
    if (openCard && hasLog) elements.diagnosticCard.open = true;
    return diagnostic;
  } catch (error) {
    elements.diagnosticState.textContent = '读取失败';
    return null;
  }
}

async function copyDiagnosticLog() {
  try {
    unwrap(await apiBridge.copyDiagnosticLog());
    setMessage('诊断日志已复制，可直接发给我检查。', 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  }
}

async function saveDiagnosticLog() {
  try {
    const filePath = unwrap(await apiBridge.saveDiagnosticLog());
    if (filePath) {
      await refreshDiagnosticLog();
      setMessage(`诊断日志已保存到：${filePath}`, 'success');
    }
  } catch (error) {
    setMessage(error.message, 'error');
  }
}

function hideCompletedActions() {
  elements.completedActions.classList.add('hidden');
}

function resetImportState() {
  importAnalysis = null;
  importQuery = '';
  importFilter = 'all';
  elements.importSearch.value = '';
  elements.importStatusFilter.value = 'all';
  elements.importPanel.classList.add('hidden');
  elements.importStats.replaceChildren();
  elements.importRows.replaceChildren();
  elements.importFilterSummary.textContent = '';
  elements.importSelection.textContent = '已勾选 0 行 / 0 个尺寸任务';
  elements.exportOutstanding.disabled = true;
}

function syncImportAddedState() {
  if (!importAnalysis) return;
  const activeRowIds = new Set(tasks.map((task) => task.importRowId).filter(Boolean));
  let changed = false;
  for (const row of importAnalysis.rows) {
    if (row.added && !activeRowIds.has(row.id)) {
      row.added = false;
      changed = true;
    }
  }
  if (changed) {
    renderImportStats();
    renderImportRows();
  }
}

function clearTaskRequirements(options = {}) {
  tasks = [];
  nextTaskId = 1;
  currentBatch = null;
  syncImportAddedState();
  renderTaskCards();
  hideCompletedActions();
  if (!options.silent) setMessage('已清空全部尺寸要求；素材和交付设置保持不变。', 'success');
}

function seedBlankTask() {
  tasks = [];
  nextTaskId = 1;
  currentBatch = null;
  addTask({ baseName: '', widths: [960], height: 640 });
}

function startNextBatch() {
  resetImportState();
  hideCompletedActions();
  seedBlankTask();
  setMessage(`已开始下一批：保留 ${stagedMedia.length} 个素材和当前交付设置。`, 'success');
  elements.taskSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function disarmFullReset() {
  resetAllArmed = false;
  elements.resetAll.classList.remove('armed');
  elements.resetAll.textContent = '全部重置';
  if (resetAllTimer) clearTimeout(resetAllTimer);
  resetAllTimer = null;
}

async function requestFullReset() {
  if (!resetAllArmed) {
    resetAllArmed = true;
    elements.resetAll.classList.add('armed');
    elements.resetAll.textContent = '再次点击确认';
    setMessage('再次点击“再次点击确认”将清空素材、尺寸要求和交付设置；已经创建的时间线和渲染任务不会删除。');
    resetAllTimer = setTimeout(disarmFullReset, 5000);
    return;
  }
  try {
    unwrap(await apiBridge.clearMedia());
    disarmFullReset();
    renderMediaList([]);
    resetImportState();
    hideCompletedActions();
    elements.renderPreset.value = '';
    elements.outputDirectory.value = '';
    elements.queueSegments.checked = false;
    elements.writeDiagnosticLog.checked = true;
    seedBlankTask();
    setMessage('插件表单已全部重置；已经创建的时间线和交付队列保持不变。', 'success');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (error) {
    disarmFullReset();
    setMessage(error.message, 'error');
  }
}

function taskPayloads() {
  return tasks.map((task) => ({
    baseName: task.baseName,
    widths: task.widths.slice(),
    height: task.height
  }));
}

function updateRunState() {
  elements.runButton.disabled = running || batchSubmitted || !currentBatch || !currentBatch.ok || stagedMedia.length === 0;
}

function renderMediaList(media) {
  stagedMedia = media || [];
  elements.mediaList.replaceChildren();
  for (const item of stagedMedia) {
    const row = document.createElement('div');
    row.className = 'media-item';
    const thumb = document.createElement('div');
    thumb.className = `media-thumb${item.orientation === 'vertical' ? ' vertical' : ''}`;
    const copy = document.createElement('div');
    copy.className = 'media-copy';
    const title = document.createElement('strong');
    title.textContent = item.name;
    const info = document.createElement('span');
    info.textContent = item.width && item.height
      ? `${item.width}×${item.height} · ${item.fps || '?'} fps`
      : '分辨率待 Resolve 识别';
    copy.append(title, info);
    const tag = document.createElement('span');
    tag.className = 'media-tag';
    tag.textContent = item.orientation === 'vertical' ? '竖版' : '横版';
    row.append(thumb, copy, tag);
    elements.mediaList.append(row);
  }
  updateRunState();
}

function createPlanPreview(plan) {
  const wrapper = document.createElement('div');
  wrapper.className = 'batch-plan';
  const title = document.createElement('p');
  title.className = 'batch-title';
  title.textContent = plan.normalizedName;
  wrapper.append(title);
  const bar = document.createElement('div');
  bar.className = 'canvas-bar';
  for (const segment of plan.segments) {
    const cell = document.createElement('div');
    cell.className = 'canvas-cell';
    cell.style.flex = `${segment.width} 1 0`;
    cell.textContent = `${segment.width}×${segment.height}`;
    bar.append(cell);
  }
  const meta = document.createElement('div');
  meta.className = 'plan-meta';
  const mode = document.createElement('span');
  mode.textContent = plan.isComposite ? `${plan.segments.length} 分屏 · 左 → 右` : '单画面 · 自动充满';
  const size = document.createElement('span');
  size.textContent = `总画布 ${plan.totalWidth}×${plan.height}`;
  meta.append(mode, size);
  wrapper.append(bar, meta);
  return wrapper;
}

function renderPlan(batch) {
  currentBatch = batch && batch.ok ? batch : null;
  if (!batch || !batch.ok) {
    elements.parseState.textContent = tasks.length ? '待完善' : '等待添加';
    elements.parseState.className = `parse-state${tasks.length ? ' invalid' : ''}`;
    elements.planPreview.className = 'plan-preview empty';
    elements.planPreview.textContent = batch && batch.error ? batch.error : '添加尺寸要求后在这里预览';
    elements.queueSegmentsLabel.classList.add('hidden');
    elements.runButton.querySelector('span').textContent = '创建时间线并加入交付队列';
    updateRunState();
    return;
  }

  elements.parseState.textContent = batch.count > 1 ? `已识别 ${batch.count} 项` : '已识别';
  elements.parseState.className = 'parse-state valid';
  elements.planPreview.className = 'plan-preview';
  elements.planPreview.replaceChildren();
  for (const plan of batch.plans) elements.planPreview.append(createPlanPreview(plan));
  if (batch.undersized && batch.undersized.length) {
    const warning = document.createElement('div');
    warning.className = 'size-warning';
    warning.textContent = '尺寸警告：Resolve 的时间线宽和高不能小于 256 像素，点击创建时会提示修改。';
    elements.planPreview.append(warning);
    elements.parseState.textContent = '尺寸过小';
    elements.parseState.className = 'parse-state warning';
  }
  elements.queueSegmentsLabel.classList.toggle('hidden', !batch.plans.some((plan) => plan.isComposite));
  elements.runButton.querySelector('span').textContent = batch.count > 1
    ? `创建 ${batch.count} 组时间线并加入交付队列`
    : '创建时间线并加入交付队列';
  updateRunState();
}

function refreshBatch() {
  batchSubmitted = false;
  hideCompletedActions();
  renderPlan(window.NameParser.parseStructuredTaskBatch(taskPayloads()));
}

function dimensionInput(value, label, onInput) {
  const input = document.createElement('input');
  input.type = 'number';
  input.inputMode = 'numeric';
  input.min = '16';
  input.max = '16384';
  input.step = '1';
  input.value = value;
  input.placeholder = label.includes('高') ? '640' : '960';
  input.setAttribute('aria-label', label);
  input.addEventListener('input', () => onInput(input.value));
  return input;
}

function renderTaskCards(focusTaskId) {
  elements.taskList.replaceChildren();
  elements.clearTasks.disabled = tasks.length === 0;
  if (!tasks.length) {
    const empty = document.createElement('div');
    empty.className = 'task-list-empty';
    empty.textContent = '还没有尺寸要求，点击右上角“添加尺寸要求”。';
    elements.taskList.append(empty);
    refreshBatch();
    return;
  }

  tasks.forEach((task, taskIndex) => {
    const card = document.createElement('article');
    card.className = 'task-card';
    card.dataset.taskId = String(task.id);

    const header = document.createElement('div');
    header.className = 'task-card-header';
    const heading = document.createElement('div');
    heading.className = 'task-card-heading';
    const number = document.createElement('span');
    number.textContent = String(taskIndex + 1);
    const title = document.createElement('strong');
    title.textContent = `尺寸要求 ${taskIndex + 1}`;
    const mode = document.createElement('em');
    mode.textContent = task.widths.length > 1 ? `${task.widths.length} 分屏` : '单画面';
    heading.append(number, title, mode);
    const removeTask = document.createElement('button');
    removeTask.type = 'button';
    removeTask.className = 'remove-task';
    removeTask.textContent = '删除';
    removeTask.setAttribute('aria-label', `删除尺寸要求 ${taskIndex + 1}`);
    removeTask.addEventListener('click', () => {
      tasks = tasks.filter((candidate) => candidate.id !== task.id);
      syncImportAddedState();
      renderTaskCards();
    });
    header.append(heading, removeTask);

    const nameLabel = document.createElement('label');
    nameLabel.className = 'field-label';
    nameLabel.textContent = '名字';
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'task-name-input';
    nameInput.value = task.baseName;
    nameInput.placeholder = '例如：青岛-青岛万达';
    nameInput.autocomplete = 'off';
    nameInput.spellcheck = false;
    nameInput.addEventListener('input', () => {
      task.baseName = nameInput.value;
      refreshBatch();
    });

    const resolutionLabel = document.createElement('span');
    resolutionLabel.className = 'field-label resolution-label';
    resolutionLabel.textContent = '分辨率';
    const resolution = document.createElement('div');
    resolution.className = 'resolution-builder';
    const widths = document.createElement('div');
    widths.className = 'width-fields';

    task.widths.forEach((width, widthIndex) => {
      if (widthIndex > 0) {
        const plus = document.createElement('span');
        plus.className = 'dimension-operator';
        plus.textContent = '＋';
        widths.append(plus);
      }
      const chip = document.createElement('div');
      chip.className = 'dimension-chip';
      chip.append(dimensionInput(width, `第 ${widthIndex + 1} 屏宽度`, (nextValue) => {
        task.widths[widthIndex] = nextValue;
        refreshBatch();
      }));
      if (task.widths.length > 1) {
        const removeWidth = document.createElement('button');
        removeWidth.type = 'button';
        removeWidth.className = 'remove-width';
        removeWidth.textContent = '×';
        removeWidth.setAttribute('aria-label', `删除第 ${widthIndex + 1} 个分屏`);
        removeWidth.addEventListener('click', () => {
          task.widths.splice(widthIndex, 1);
          renderTaskCards(task.id);
        });
        chip.append(removeWidth);
      }
      widths.append(chip);
    });

    const times = document.createElement('span');
    times.className = 'dimension-operator times';
    times.textContent = '×';
    const heightChip = document.createElement('div');
    heightChip.className = 'dimension-chip height-chip';
    heightChip.append(dimensionInput(task.height, '画布高度', (nextValue) => {
      task.height = nextValue;
      refreshBatch();
    }));
    resolution.append(widths, times, heightChip);

    const addScreen = document.createElement('button');
    addScreen.type = 'button';
    addScreen.className = 'add-screen';
    addScreen.textContent = '＋ 增加一个分屏';
    addScreen.disabled = task.widths.length >= 8;
    addScreen.addEventListener('click', () => {
      task.widths.push('');
      renderTaskCards(task.id);
    });

    card.append(header, nameLabel, nameInput, resolutionLabel, resolution, addScreen);
    elements.taskList.append(card);
  });
  refreshBatch();
  if (focusTaskId) {
    const focusCard = elements.taskList.querySelector(`[data-task-id="${focusTaskId}"]`);
    const emptyInput = focusCard && Array.from(focusCard.querySelectorAll('input')).find((input) => !input.value);
    if (emptyInput) emptyInput.focus();
  }
}

function addTask(initial) {
  const previous = tasks[tasks.length - 1];
  const task = {
    id: nextTaskId,
    baseName: initial && initial.baseName !== undefined ? initial.baseName : (previous ? previous.baseName : ''),
    widths: initial && initial.widths ? initial.widths.map(String) : (previous ? [''] : ['960']),
    height: initial && initial.height !== undefined ? String(initial.height) : (previous ? '' : '640')
  };
  nextTaskId += 1;
  tasks.push(task);
  renderTaskCards(task.id);
}

const importStatus = {
  ready: { label: '正常', detail: '可以直接加入' },
  review: { label: '需确认', detail: '请核对推断和备注' },
  invalid: { label: '无法制作', detail: '请先修改原表' },
  skipped: { label: '已跳过', detail: '可手动勾选恢复' },
  added: { label: '已加入', detail: '已经生成下方任务卡，不会重复加入' }
};

function importBadgeLabel(row) {
  if (row.added) return importStatus.added.label;
  if (row.status === 'review' && row.selected) return '已确认';
  if (row.status === 'skipped' && row.selected) return '已恢复';
  return importStatus[row.status].label;
}

function importedTaskCount() {
  if (!importAnalysis) return 0;
  return importAnalysis.rows
    .filter((row) => row.selected && !row.added && row.status !== 'invalid')
    .reduce((count, row) => count + row.tasks.length, 0);
}

function importedRowCount() {
  if (!importAnalysis) return 0;
  return importAnalysis.rows.filter((row) => row.selected && !row.added && row.status !== 'invalid').length;
}

function filteredImportRows() {
  if (!importAnalysis) return [];
  const query = importQuery.trim().toLowerCase();
  return importAnalysis.rows.filter((row) => {
    const matchesStatus = importFilter === 'all'
      || (importFilter === 'selected' && row.selected && !row.added)
      || (importFilter === 'pending' && !row.added)
      || (importFilter === 'added' && row.added)
      || row.status === importFilter;
    if (!matchesStatus) return false;
    if (!query) return true;
    const haystack = [row.name, row.resolutionRaw, row.screenType, row.note, ...(row.messages || [])]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
}

function updateImportSelection() {
  const taskCount = importedTaskCount();
  const rowCount = importedRowCount();
  const visibleCount = filteredImportRows().length;
  const pendingCount = importAnalysis ? importAnalysis.rows.filter((row) => !row.added).length : 0;
  elements.importSelection.textContent = `已勾选 ${rowCount} 行 / ${taskCount} 个尺寸任务 · 待处理 ${pendingCount} 行`;
  elements.importFilterSummary.textContent = `当前显示 ${visibleCount} 行，共 ${importAnalysis ? importAnalysis.rows.length : 0} 行`;
  elements.applyImport.disabled = taskCount === 0;
  elements.exportOutstanding.disabled = pendingCount === 0;
}

function renderImportStats() {
  elements.importStats.replaceChildren();
  if (!importAnalysis) return;
  const counts = importAnalysis.rows.reduce((result, row) => {
    result[row.status] = (result[row.status] || 0) + 1;
    if (row.added) result.added += 1;
    return result;
  }, { ready: 0, review: 0, invalid: 0, skipped: 0, added: 0 });
  for (const status of ['ready', 'review', 'invalid', 'skipped', 'added']) {
    const stat = document.createElement('span');
    stat.className = status;
    stat.textContent = `${importStatus[status].label} ${counts[status] || 0}`;
    elements.importStats.append(stat);
  }
}

function renderImportRows() {
  elements.importRows.replaceChildren();
  const visibleRows = filteredImportRows();
  if (!visibleRows.length) {
    const empty = document.createElement('div');
    empty.className = 'import-empty';
    empty.textContent = '没有符合当前搜索或筛选条件的项目。';
    elements.importRows.append(empty);
    updateImportSelection();
    return;
  }
  for (const row of visibleRows) {
    const item = document.createElement('label');
    item.className = `import-row ${row.status}${row.added ? ' added' : ''}`;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = Boolean(row.selected);
    checkbox.disabled = row.added || row.status === 'invalid' || !row.tasks.length;
    checkbox.addEventListener('change', () => {
      row.selected = checkbox.checked;
      item.classList.toggle('selected', checkbox.checked);
      badge.textContent = importBadgeLabel(row);
      if (importFilter === 'selected') renderImportRows();
      else updateImportSelection();
    });
    item.classList.toggle('selected', checkbox.checked);

    const copy = document.createElement('span');
    copy.className = 'import-row-copy';
    const title = document.createElement('strong');
    title.textContent = `${row.name || '未填写名字'} · ${row.resolutionRaw || '未填写分辨率'}`;
    const meta = document.createElement('small');
    const normalized = row.tasks.map((task) => `${task.widths.length > 1 ? `(${task.widths.join('+')})` : task.widths[0]}×${task.height}`).join('、');
    meta.textContent = `第 ${row.rowNumber} 行${row.screenType ? ` · ${row.screenType}` : ''}${normalized ? ` · 识别为 ${normalized}` : ''}`;
    copy.append(title, meta);
    if (row.note) {
      const note = document.createElement('span');
      note.className = 'import-note';
      const noteLabel = document.createElement('b');
      noteLabel.textContent = '表格备注';
      const noteText = document.createElement('span');
      noteText.textContent = row.note;
      note.append(noteLabel, noteText);
      copy.append(note);
    }
    if (row.messages.length) {
      const message = document.createElement('small');
      message.className = 'import-row-message';
      message.textContent = row.messages.join('；');
      copy.append(message);
    }

    const badge = document.createElement('span');
    badge.className = 'import-status';
    badge.textContent = importBadgeLabel(row);
    badge.title = row.added ? importStatus.added.detail : importStatus[row.status].detail;
    item.append(checkbox, copy, badge);
    elements.importRows.append(item);
  }
  updateImportSelection();
}

function renderImportPanel(analysis) {
  importAnalysis = analysis;
  for (const row of importAnalysis.rows) row.added = Boolean(row.added);
  importQuery = '';
  importFilter = 'all';
  elements.importSearch.value = '';
  elements.importStatusFilter.value = 'all';
  elements.importPanel.classList.remove('hidden');
  elements.importFileName.textContent = `${analysis.fileName || '导入表格'} · ${analysis.sheetName}`;
  elements.importMapping.textContent = `名字：${analysis.columns.name}　分辨率：${analysis.columns.resolution}`;
  renderImportStats();
  renderImportRows();
  elements.importPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function setImportSelection(mode) {
  if (!importAnalysis) return;
  for (const row of importAnalysis.rows) {
    if (row.added) continue;
    if (mode === 'ready' && row.status === 'ready') row.selected = true;
    if (mode === 'review' && row.status === 'review') row.selected = true;
    if (mode === 'invalid' && row.status === 'invalid') row.selected = false;
    if (mode === 'all') row.selected = row.status !== 'invalid' && row.tasks.length > 0;
    if (mode === 'none') row.selected = false;
  }
  renderImportRows();
  const feedback = {
    ready: '已勾选全部正常项目。',
    review: '已确认并勾选全部“需确认”项目，请仍留意每行备注。',
    invalid: '已取消全部“无法制作”项目；此分类始终不会加入任务。',
    all: '已勾选全部可制作项目；无法制作的项目已自动排除。',
    none: '已清空全部勾选。'
  };
  setMessage(feedback[mode], mode === 'invalid' ? '' : 'success');
}

async function chooseSpreadsheet() {
  try {
    setMessage('正在识别表格，请稍候…');
    const analysis = unwrap(await apiBridge.chooseSpreadsheet());
    if (!analysis) {
      setMessage('');
      return;
    }
    renderImportPanel(analysis);
    setMessage(`已识别 ${analysis.rows.length} 行；绿色项目已自动勾选，黄色项目等待你确认。`, 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  }
}

async function saveSpreadsheetTemplate() {
  try {
    const filePath = unwrap(await apiBridge.saveSpreadsheetTemplate());
    setMessage(filePath ? `标准模板已保存到：${filePath}` : '', filePath ? 'success' : '');
  } catch (error) {
    setMessage(error.message, 'error');
  }
}

function applySpreadsheetImport() {
  if (!importAnalysis) return;
  const selected = importAnalysis.rows.filter((row) => row.selected && !row.added && row.status !== 'invalid');
  const incoming = selected.flatMap((row) => row.tasks.map((task) => ({
    id: nextTaskId++,
    baseName: task.baseName,
    widths: task.widths.map(String),
    height: String(task.height),
    importRowId: row.id
  })));
  if (!incoming.length) return;
  const onlyBlankDefault = tasks.length === 1 && !tasks[0].baseName.trim();
  if (onlyBlankDefault) tasks = [];
  tasks.push(...incoming);
  for (const row of selected) {
    row.added = true;
    row.selected = false;
  }
  renderTaskCards();
  importFilter = 'pending';
  elements.importStatusFilter.value = 'pending';
  renderImportStats();
  renderImportRows();
  const pendingCount = importAnalysis.rows.filter((row) => !row.added).length;
  setMessage(`已加入 ${incoming.length} 个尺寸任务；仍有 ${pendingCount} 行保留在审核区，可继续确认或导出未处理清单。`, 'success');
}

async function exportOutstandingSpreadsheet() {
  if (!importAnalysis) return;
  const pendingCount = importAnalysis.rows.filter((row) => !row.added).length;
  if (!pendingCount) {
    setMessage('没有未处理项目可导出。');
    return;
  }
  try {
    setMessage(`正在生成 ${pendingCount} 行未处理清单…`);
    const result = unwrap(await apiBridge.exportOutstandingSpreadsheet({
      source: {
        fileName: importAnalysis.fileName,
        sheetName: importAnalysis.sheetName
      },
      rows: importAnalysis.rows
    }));
    if (!result) {
      setMessage('');
      return;
    }
    setMessage(`已导出 ${result.count} 行未处理项目：${result.filePath}`, 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  }
}

async function chooseMedia() {
  try {
    setMessage('正在读取素材…');
    const media = unwrap(await apiBridge.chooseMedia());
    if (media) {
      renderMediaList(media);
      setMessage(`已添加 ${media.length} 个素材。`, 'success');
    } else setMessage('');
  } catch (error) {
    setMessage(error.message, 'error');
  }
}

async function useSelectedMedia() {
  try {
    setMessage('正在读取媒体池选中素材…');
    const media = unwrap(await apiBridge.useSelectedMedia());
    renderMediaList(media);
    setMessage(`已读取 ${media.length} 个素材。`, 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  }
}

async function handleDrop(event) {
  event.preventDefault();
  elements.dropZone.classList.remove('dragging');
  try {
    const files = Array.from(event.dataTransfer.files || []);
    const paths = files.map((file) => apiBridge.pathForFile(file)).filter(Boolean);
    if (!paths.length) throw new Error('没有读取到可用文件路径，请点击选择素材。');
    setMessage('正在导入拖入的素材…');
    const media = unwrap(await apiBridge.stagePaths(paths));
    renderMediaList(media);
    setMessage(`已添加 ${media.length} 个素材。`, 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  }
}

async function chooseOutputDirectory() {
  try {
    const directory = unwrap(await apiBridge.chooseOutputDirectory());
    if (directory) elements.outputDirectory.value = directory;
  } catch (error) {
    setMessage(error.message, 'error');
  }
}

async function loadRenderPresets() {
  try {
    const presets = unwrap(await apiBridge.getRenderPresets());
    for (const preset of presets) {
      const option = document.createElement('option');
      option.value = preset;
      option.textContent = preset;
      elements.renderPreset.append(option);
    }
  } catch (error) {
    setMessage(`交付预设暂不可用：${error.message}`);
  }
}

async function execute() {
  if (!currentBatch || running) return;
  running = true;
  elements.runButton.classList.add('running');
  updateRunState();
  setMessage('正在创建时间线和交付任务，请稍候…');
  try {
    const result = unwrap(await apiBridge.execute({
      tasks: taskPayloads(),
      options: {
        renderPreset: elements.renderPreset.value,
        outputDirectory: elements.outputDirectory.value,
        queueSegments: elements.queueSegments.checked,
        writeDiagnosticLog: elements.writeDiagnosticLog.checked
      }
    }));
    const warning = result.warnings.length ? ` 有 ${result.warnings.length} 条兼容性提示，详情见诊断日志。` : '';
    const created = result.batchCount > 1 ? `已创建 ${result.batchCount} 组时间线` : `已创建“${result.timelineName}”`;
    const segmentSummary = result.segmentJobCount
      ? `，另加入 ${result.segmentJobCount} 个独立子画面任务`
      : '';
    const logSummary = result.logFilePath
      ? '诊断日志已写入视频输出文件夹。'
      : (elements.writeDiagnosticLog.checked ? '日志已保留在插件中，可手动另存。' : '日志已保留在插件中。');
    setMessage(`完成：${created}，加入 ${result.finalJobCount || result.batchCount} 个最终成片任务${segmentSummary}。${warning}\n${logSummary}`, 'success');
    await refreshDiagnosticLog(Boolean(result.warnings.length));
    batchSubmitted = true;
    elements.completedActions.classList.remove('hidden');
  } catch (error) {
    setMessage(error.message, 'error');
    await refreshDiagnosticLog(true);
  } finally {
    running = false;
    elements.runButton.classList.remove('running');
    updateRunState();
  }
}

elements.dropZone.addEventListener('click', chooseMedia);
elements.dropZone.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') chooseMedia();
});
elements.dropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  elements.dropZone.classList.add('dragging');
});
elements.dropZone.addEventListener('dragleave', () => elements.dropZone.classList.remove('dragging'));
elements.dropZone.addEventListener('drop', handleDrop);
elements.useSelected.addEventListener('click', useSelectedMedia);
elements.importSpreadsheet.addEventListener('click', chooseSpreadsheet);
elements.saveTemplate.addEventListener('click', saveSpreadsheetTemplate);
elements.applyImport.addEventListener('click', applySpreadsheetImport);
elements.exportOutstanding.addEventListener('click', exportOutstandingSpreadsheet);
elements.closeImport.addEventListener('click', () => elements.importPanel.classList.add('hidden'));
elements.selectReady.addEventListener('click', () => setImportSelection('ready'));
elements.selectReview.addEventListener('click', () => setImportSelection('review'));
elements.clearInvalid.addEventListener('click', () => setImportSelection('invalid'));
elements.selectAllImportable.addEventListener('click', () => setImportSelection('all'));
elements.clearImportSelection.addEventListener('click', () => setImportSelection('none'));
elements.importSearch.addEventListener('input', () => {
  importQuery = elements.importSearch.value;
  renderImportRows();
});
function updateImportStatusFilter() {
  importFilter = elements.importStatusFilter.value;
  renderImportRows();
}
elements.importStatusFilter.addEventListener('input', updateImportStatusFilter);
elements.importStatusFilter.addEventListener('change', updateImportStatusFilter);
elements.addTask.addEventListener('click', () => addTask());
elements.clearTasks.addEventListener('click', () => clearTaskRequirements());
elements.chooseOutput.addEventListener('click', chooseOutputDirectory);
elements.runButton.addEventListener('click', execute);
elements.nextBatch.addEventListener('click', startNextBatch);
elements.resetAll.addEventListener('click', requestFullReset);
elements.copyDiagnostic.addEventListener('click', copyDiagnosticLog);
elements.saveDiagnostic.addEventListener('click', saveDiagnosticLog);

window.addEventListener('DOMContentLoaded', () => {
  loadRenderPresets();
  refreshDiagnosticLog();
  if (previewMode) {
    renderMediaList([
      { name: '青岛万达广场_横版.mov', width: 3840, height: 2160, fps: 25, orientation: 'horizontal' },
      { name: '青岛万达广场_竖版.mov', width: 2160, height: 3840, fps: 25, orientation: 'vertical' }
    ]);
    addTask({ baseName: '青岛-青岛万达', widths: [960], height: 640 });
    addTask({ baseName: '青岛-青岛万达', widths: [960, 640, 640], height: 640 });
    renderImportPanel({
      fileName: '26秋季店铺视频线下分辨率.xlsx',
      sheetName: '屏幕分辨率',
      columns: { name: 'B列（表头：店铺代码）', resolution: 'E列（表头：LED屏幕类型）' },
      counts: { ready: 275, review: 23, invalid: 13, skipped: 3 },
      rows: [
        { rowNumber: 2, name: '青岛-青岛万达', resolutionRaw: '960*640', screenType: '平面屏', note: '', status: 'ready', selected: true, messages: [], tasks: [{ baseName: '青岛-青岛万达', widths: [960], height: 640 }] },
        { rowNumber: 3, name: '青岛-青岛万达-L屏', resolutionRaw: '(560+440)*320', screenType: 'L型屏', note: '注意：左屏需要优先保留人物，右屏展示环境。', status: 'review', selected: false, messages: ['请核对上方表格备注。'], tasks: [{ baseName: '青岛-青岛万达-L屏', widths: [560, 440], height: 320 }] },
        { rowNumber: 4, name: '示例-小尺寸', resolutionRaw: '(192+576)*864', screenType: '转角屏', note: '现场屏幕宽度已调整。', status: 'invalid', selected: false, messages: ['192×864 小于 Resolve 支持的 256 像素。'], tasks: [{ baseName: '示例-小尺寸', widths: [192, 576], height: 864 }] },
        { rowNumber: 5, name: '示例-暂不制作', resolutionRaw: '640*960', screenType: '竖屏', note: '暂不做，等待商场确认。', status: 'skipped', selected: false, messages: ['根据“是否制作”或备注，该行默认不导入。'], tasks: [{ baseName: '示例-暂不制作', widths: [640], height: 960 }] }
      ]
    });
    setMessage('界面预览模式：Resolve 操作已禁用。');
  } else {
    addTask({ baseName: '', widths: [960], height: 640 });
  }
});
window.addEventListener('beforeunload', () => apiBridge.cleanup());
