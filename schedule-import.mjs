const sampleRows = [
  {day: '03', name: '員工 A', previous: '', proposed: '早診', status: '新增'},
  {day: '04', name: '員工 B', previous: '早診', proposed: '晚診', status: '變更'},
  {day: '05', name: '員工 C', previous: '午診', proposed: null, status: '待核'}
];

const supportedFiles = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf'
};

function fileError(files) {
  if (files.length > 1) return '請一次選取一份班表。';
  const file = files[0];
  if (!file) return '';
  const ext = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase();
  const mime = file.type.toLowerCase();
  if (!Object.hasOwn(supportedFiles, ext) ||
      (mime && mime !== 'application/octet-stream' && mime !== supportedFiles[ext])) {
    return '檔案格式不支援，請選擇 JPG、PNG 或 PDF。';
  }
  return file.size ? '' : '檔案沒有內容，請重新選擇。';
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
}

function button(text, className, action) {
  const control = node('button', className, text);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

function currentMonth() {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit'
  }).format(new Date());
}

function table(rows, columns) {
  const wrap = node('div', 'si-table-wrap');
  const element = node('table', 'si-table');
  const headings = element.createTHead().insertRow();
  for (const label of columns) {
    const th = node('th', '', label);
    th.scope = 'col';
    headings.append(th);
  }
  const body = element.createTBody();
  for (const values of rows) {
    const tr = body.insertRow();
    values.forEach((value, index) => {
      const td = tr.insertCell();
      td.dataset.label = columns[index];
      td.textContent = value;
    });
  }
  wrap.append(element);
  return wrap;
}

function createSampleImport(onExit) {
  const panel = node('section', 'si-panel');
  let month = currentMonth();
  let filename = '';
  let skipPending = false;
  let finished = false;

  function startStep(step, title, moveFocus = true) {
    const heading = node('div', 'si-heading');
    const h2 = node('h2', '', title);
    h2.tabIndex = -1;
    heading.append(h2, node('span', 'si-badge', '範例測試'));
    const steps = node('ol', 'si-steps');
    steps.setAttribute('aria-label', '班表匯入進度');
    ['上傳班表', '核對預覽', '確認登錄'].forEach((label, index) => {
      const item = node('li');
      if (index + 1 === step) item.setAttribute('aria-current', 'step');
      const number = node('span', 'si-step-number', String(index + 1));
      number.setAttribute('aria-hidden', 'true');
      item.append(number, node('span', '', label));
      steps.append(item);
    });
    panel.replaceChildren(heading, steps);
    if (moveFocus) h2.focus();
  }

  function upload(moveFocus = true) {
    startStep(1, '上傳本月班表', moveFocus);
    const {label:monthLabel, input:monthInput} = monthControl(month);

    const drop = node('label', 'si-drop');
    const input = node('input', 'si-file');
    input.type = 'file';
    input.accept = '.jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf';
    input.setAttribute('aria-label', '選擇班表圖片或 PDF');
    const icon = node('span', 'si-file-icon', 'FILE');
    icon.setAttribute('aria-hidden', 'true');
    drop.append(input, icon, node('strong', '', '選擇班表圖片或 PDF'),
      node('span', '', '或拖曳 JPG、PNG、PDF 檔案到這裡'));

    const status = node('p', 'si-status');
    const clear = button('清除選擇', 'si-secondary', () => selectFiles([]));
    const folder = node('p', 'si-folder', '備份位置：診所自動排班系統－備份');
    const footer = node('div', 'si-footer');
    const preview = button('使用範例班表預覽', 'si-primary', () => {
      if (preview.disabled || !monthInput.reportValidity()) return;
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthInput.value)) {
        monthInput.setCustomValidity('請選擇有效的班表月份。');
        monthInput.reportValidity();
        return;
      }
      if (month !== monthInput.value) skipPending = false;
      month = monthInput.value;
      review();
    });
    monthInput.addEventListener('input', () => monthInput.setCustomValidity(''));
    footer.append(node('p', 'si-note', '本次使用範例資料。選取的檔案只在本機顯示檔名，不會上傳或寫入正式出勤紀錄表。'), preview);

    function showSelection(error = '') {
      status.setAttribute('role', error ? 'alert' : 'status');
      input.setAttribute('aria-invalid', String(Boolean(error)));
      status.textContent = error || (filename ? '已選取：' + filename : '');
      status.hidden = !status.textContent;
      clear.hidden = !filename && !error;
      preview.textContent = filename ? '以此檔名預覽範例' : '使用範例班表預覽';
      preview.disabled = Boolean(error);
    }
    function selectFiles(files) {
      const [file] = files;
      const error = fileError(files);
      filename = '';
      skipPending = false;
      // Only the display name is used. Release the File held by the picker immediately.
      input.value = '';
      if (error) return showSelection(error);
      if (file) filename = file.name;
      showSelection();
    }
    input.addEventListener('change', () => selectFiles(Array.from(input.files)));
    drop.addEventListener('dragover', event => {
      event.preventDefault();
      drop.classList.add('is-dragover');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-dragover'));
    drop.addEventListener('drop', event => {
      event.preventDefault();
      drop.classList.remove('is-dragover');
      selectFiles(Array.from(event.dataTransfer.files));
    });
    showSelection();
    panel.append(monthLabel, drop, status, clear, folder, footer, button('返回班表上傳', 'si-secondary', onExit));
  }

  function sourceDescription() {
    return node('p', 'si-source',
      month + ' ｜ ' + (filename ? '已選檔案：' + filename + ' ｜ ' : '') + '資料來源：固定範例班表');
  }

  function review() {
    startStep(2, '核對預覽');
    const tableRows = sampleRows.map(row => [
      month.slice(5) + '/' + row.day, row.name, row.previous || '未登錄', row.proposed ?? '辨識不清', row.status
    ]);
    const summary = node('p', 'si-summary', '新增 1 筆　變更 1 筆　待核 1 筆');
    const warning = node('div', 'si-warning');
    warning.append(node('p', '', '範例第 1 頁中，員工 C 的班別辨識不清。'));
    const label = node('label');
    const checkbox = node('input');
    checkbox.type = 'checkbox';
    checkbox.checked = skipPending;
    label.append(checkbox, document.createTextNode('略過待核的 1 筆，保留原排班'));
    warning.append(label);
    const actions = node('div', 'si-actions');
    const next = button('前往確認登錄', 'si-primary', () => {
      if (skipPending) confirmImport();
    });
    next.disabled = !skipPending;
    checkbox.addEventListener('change', () => {
      skipPending = checkbox.checked;
      next.disabled = !skipPending;
    });
    actions.append(button('返回上傳', 'si-secondary', () => upload()), next);
    panel.append(sourceDescription(), summary, table(tableRows, ['日期', '員工', '原排班', '新排班', '狀態']), warning, actions);
  }

  function confirmImport() {
    startStep(3, '確認登錄到出勤紀錄表');
    const confirmed = sampleRows.filter(row => row.proposed !== null);
    const rows = confirmed.map(row => [month.slice(5) + '/' + row.day, row.name, row.previous || '未登錄', row.proposed]);
    const actions = node('div', 'si-actions');
    actions.append(button('返回核對', 'si-secondary', review),
      button('模擬確認登錄', 'si-primary', () => {
        if (finished || !skipPending) return;
        finished = true;
        // Simulate applying the reviewed shifts to an isolated attendance ledger.
        const attendance = sampleRows.map(row => ({...row, shift: row.proposed ?? row.previous}));
        complete(attendance);
      }));
    panel.append(sourceDescription(), table(rows, ['日期', '員工', '原排班', '登錄班別']),
      node('p', 'si-warning', '將模擬登錄 2 筆排班。員工 C 的 1 筆待核排班會保留午診。'),
      node('p', 'si-note', '測試結果只顯示於本頁，正式出勤紀錄表不會收到資料。'), actions);
  }

  function complete(attendance) {
    startStep(3, '模擬登錄完成');
    const rows = attendance.map(row => [month.slice(5) + '/' + row.day, row.name, row.shift,
      row.proposed === null ? '略過，保留原排班' : row.status]);
    const reset = button('重新測試', 'si-primary', () => {
      filename = '';
      skipPending = false;
      finished = false;
      month = currentMonth();
      upload();
    });
    const actions = node('div', 'si-actions');
    actions.append(reset);
    panel.append(sourceDescription(), node('p', 'si-summary', '新增 1 筆　變更 1 筆　略過 1 筆'),
      table(rows, ['日期', '員工', '模擬登錄後排班', '結果']),
      node('p', 'si-note', '本次結果僅供範例測試。正式出勤紀錄表未寫入資料。'), actions);
  }

  upload(false);
  return panel;
}

function fileMonth(name) {
  const match = /(?:^|[^\d])(20\d{2})[-_. /年]?(1[0-2]|0?[1-9])(?:月|(?=[^\d]|$))/.exec(name);
  return match ? match[1] + '-' + match[2].padStart(2, '0') : '';
}

const taipeiDateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

function backupTime(backup) {
  const time = Date.parse(backup.modifiedTime);
  return Number.isFinite(time) ? taipeiDateTime.format(time).replaceAll('-', '/') : '';
}

function archiveChoices(items) {
  const groups = new Map();
  const choices = new Map();
  for (const item of items) {
    const time = backupTime(item);
    const key = JSON.stringify([item.name, time]);
    if (!groups.has(key)) groups.set(key, []);
    const choice = {...item, time, version: ''};
    groups.get(key).push(choice);
    choices.set(item.id, choice);
  }
  for (const group of groups.values()) {
    if (group.length === 1) continue;
    const tails = group.map(item => item.id.slice(-6));
    for (const [index, item] of group.entries()) {
      const tail = tails[index];
      item.version = tails.indexOf(tail) === tails.lastIndexOf(tail) ? tail : item.id;
    }
  }
  return choices;
}

function backupDescription(backup) {
  const time = backupTime(backup);
  return [backup.name, time ? time + '（台灣時間）' : '修改時間不明',
    backup.version && '識別碼 ' + backup.version].filter(Boolean).join(' ｜ ');
}

function monthControl(value) {
  const label = node('label', 'si-month');
  const input = node('input');
  input.type = 'month';
  input.required = true;
  input.value = value;
  label.append(node('span', '', '班表月份'), input);
  return {label, input};
}

function sourceLink(backup) {
  const link = node('a', 'si-original', '開啟備份原檔');
  const fallback = 'https://drive.google.com/open?id=' + encodeURIComponent(backup.id);
  let url;
  try { url = new URL(backup.webViewLink); } catch { /* Use the verified file ID. */ }
  link.href = url?.origin === 'https://drive.google.com' ? url.href : fallback;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function reviewSteps(current) {
  const steps = node('ol', 'si-steps si-review-steps');
  steps.setAttribute('aria-label', '班表解析進度');
  for (const [index, text] of ['選擇班表', '核對預覽'].entries()) {
    const item = node('li');
    if (current === index) item.setAttribute('aria-current', 'step');
    const number = node('span', 'si-step-number', String(index + 1));
    number.setAttribute('aria-hidden', 'true');
    item.append(number, node('span', '', text));
    steps.append(item);
  }
  return steps;
}

function resultView(panel, result, month, backup, back) {
  const rows = result.rows;
  const heading = node('h2', '', '班表核對預覽');
  heading.tabIndex = -1;
  const info = node('p', 'si-source', month + ' ｜ ' + backupDescription(backup) + '　');
  info.append(sourceLink(backup));
  const pending = rows.filter(row => row.status !== '已辨識').length;
  const summary = node('p', 'si-summary', '解析 ' + rows.length + ' 筆　待核對 ' + pending + ' 筆');
  const controls = node('div', 'si-filters');
  const nameLabel = node('label', '', '搜尋姓名或原文');
  const search = node('input');
  search.type = 'search';
  nameLabel.append(search);
  const dateLabel = node('label', '', '日期');
  const date = node('select');
  date.append(new Option('全部日期', ''));
  for (const value of [...new Set(rows.map(row => row.date).filter(Boolean))].sort()) {
    date.append(new Option(value, value));
  }
  dateLabel.append(date);
  const pendingLabel = node('label', 'si-pending');
  const check = node('input');
  check.type = 'checkbox';
  pendingLabel.append(check, '只看待核對');
  controls.append(nameLabel, dateLabel, pendingLabel);
  const list = node('div');
  const pageStatus = node('span');
  pageStatus.setAttribute('role', 'status');
  let offset = 0;
  const pageSize = 30;
  const previous = button('上一頁', 'si-secondary', () => { offset -= pageSize; draw(); });
  const next = button('下一頁', 'si-secondary', () => { offset += pageSize; draw(); });
  const pages = node('div', 'si-actions');
  pages.append(pageStatus, previous, next);
  function draw() {
    const term = search.value.trim().toLocaleLowerCase();
    const selected = rows.filter(row =>
      (!check.checked || row.status !== '已辨識') && (!date.value || row.date === date.value) &&
      (!term || [row.name, row.raw].some(value => String(value ?? '').toLocaleLowerCase().includes(term))));
    const slice = selected.slice(offset, offset + pageSize);
    list.replaceChildren(slice.length
      ? table(slice.map(row => [row.date || '待核對', row.shift || '待核對', row.name || '待核對',
        row.raw || '—', row.page ? String(row.page) : '—', row.status || '待核對']),
        ['日期', '班別', '姓名', '原文', '來源頁', '解析狀態'])
      : node('p', 'si-note', rows.length ? '沒有符合條件的排班。' : '未取得可列出的排班，請對照備份原檔。'));
    previous.disabled = offset === 0;
    next.disabled = offset + pageSize >= selected.length;
    previous.hidden = next.hidden = selected.length <= pageSize;
    pageStatus.textContent = slice.length ? '顯示第 ' + (offset + 1) + '–' + (offset + slice.length) + ' 筆，共 ' + selected.length + ' 筆' : '';
  }
  for (const control of [search, date, check]) {
    control.addEventListener(control === search ? 'input' : 'change', () => { offset = 0; draw(); });
  }
  const actions = node('div', 'si-actions');
  actions.append(button('返回選擇班表', 'si-secondary', back));
  panel.replaceChildren(heading, reviewSteps(1), info, summary);
  if (backup.reused === true) panel.append(node('p', 'si-note', '與現有備份完全相同，已重用原檔。'));
  if (result.warnings.length) {
    const warnings = node('ul', 'si-warning');
    for (const warning of result.warnings) warnings.append(node('li', '', warning));
    panel.append(warnings);
  }
  panel.append(controls, list, pages, node('p', 'si-note', '本頁僅供核對。解析結果未登錄到出勤紀錄表。'), actions);
  draw();
  if (panel.isConnected) heading.focus({preventScroll: true});
}

export function createScheduleImport(services) {
  const shell = node('div');
  const panel = node('section', 'si-panel');
  const heading = node('h2', '', '上傳本月班表');
  heading.tabIndex = -1;
  const header = node('div', 'si-heading');
  header.append(heading, node('span', 'si-badge', '僅供核對'));
  const {label:monthLabel, input:month} = monthControl(currentMonth());
  const drop = node('label', 'si-drop');
  const picker = node('input', 'si-file');
  picker.type = 'file';
  picker.accept = '.jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf';
  picker.setAttribute('aria-label', '選擇班表圖片或 PDF');
  const icon = node('span', 'si-file-icon', 'FILE');
  icon.setAttribute('aria-hidden', 'true');
  drop.append(picker, icon, node('strong', '', '選擇班表圖片或 PDF'), node('span', '', '或拖曳 JPG、PNG、PDF 檔案到這裡'));
  const selection = node('p', 'si-source');
  const status = node('p', 'si-status');
  const folder = node('p', 'si-folder', '備份位置：診所自動排班系統－備份');
  const archive = node('div', 'si-archive');
  const archiveLabel = node('label', '', '備份檔案（台灣時間）');
  const archivePicker = node('select');
  archiveLabel.append(archivePicker);
  const archiveList = node('div', 'si-archive-list');
  const archiveSelection = node('p', 'si-source');
  let choices = new Map();
  const browse = button('從備份選擇班表', 'si-secondary', () => run(async () => {
    message('讀取備份資料夾…');
    const items = await services.listBackups();
    if (services.signal?.aborted) return;
    const selected = archivePicker.value;
    const oldName = choices.get(selected)?.name;
    choices = archiveChoices(items);
    archivePicker.replaceChildren(new Option('請選擇班表', ''));
    for (const item of choices.values()) {
      const label = [item.version && '識別碼 ' + item.version, item.time || '修改時間不明', item.name]
        .filter(Boolean).join(' ｜ ');
      archivePicker.append(new Option(label, item.id));
    }
    archivePicker.value = choices.has(selected) ? selected : choices.size === 1 ? choices.keys().next().value : '';
    archiveList.hidden = !choices.size;
    useArchiveChoice(archivePicker.value !== selected || choices.get(selected)?.name !== oldName);
    message(choices.size ? '找到 ' + choices.size + ' 份備份班表。' : '備份資料夾內尚無圖片或 PDF。');
  }));
  const read = button('解析備份班表', 'si-primary', () => {
    const choice = choices.get(archivePicker.value);
    if (!choice || !validMonth()) return;
    run(async () => {
      message('讀取備份原檔…');
      const backup = await services.readBackup(choice.id);
      await parse(backup.file, {...backup, version: choice.version});
    });
  });
  archiveList.append(archiveLabel, read);
  archive.append(browse, archiveList, archiveSelection);
  const footer = node('div', 'si-footer');
  let file = null;
  let uploaded = null;
  let busy = false;
  const upload = button('上傳備份並解析', 'si-primary', () => {
    if (!validMonth() || !file) return;
    run(async () => {
      if (!uploaded) {
        message('正在備份原檔至 Google Drive…');
        uploaded = await services.backupFile(file);
      }
      await parse(file, uploaded);
    });
  });
  const sample = button('範例測試', 'si-secondary', () => {
    shell.replaceChildren(createSampleImport(() => entry(true)));
    shell.querySelector('h2')?.focus({preventScroll:true});
  });
  const actions = node('div', 'si-actions');
  actions.append(sample, upload);
  footer.append(node('p', 'si-note', '新檔會先備份，再解析供核對。選擇既有備份可直接讀取原檔。'), actions);
  const clear = button('清除選擇', 'si-secondary', () => select([]));

  function message(text, error = false) {
    status.setAttribute('role', error ? 'alert' : 'status');
    status.textContent = text;
    status.hidden = !text;
  }
  function validMonth() {
    month.setCustomValidity(/^\d{4}-(0[1-9]|1[0-2])$/.test(month.value) ? '' : '請選擇有效的班表月份。');
    return month.reportValidity();
  }
  function refreshControls() {
    for (const el of [picker, month, archivePicker, sample, clear]) el.disabled = busy;
    browse.disabled = busy || !services;
    read.disabled = busy || !archivePicker.value;
    upload.disabled = busy || !services || !file;
    upload.textContent = uploaded ? '重新解析已備份班表' : '上傳備份並解析';
    clear.hidden = !file;
    const choice = choices.get(archivePicker.value);
    archiveSelection.hidden = !choice;
    archiveSelection.textContent = choice ? backupDescription(choice) : '';
    panel.setAttribute('aria-busy', String(busy));
  }
  async function run(action) {
    if (busy || !services || services.signal?.aborted) return;
    busy = true;
    refreshControls();
    try { await action(); }
    catch (error) {
      if (services.signal?.aborted) return;
      message(error?.message || '班表處理未完成，請重新選擇檔案。', true);
      if (uploaded) status.append('　', sourceLink(uploaded));
    } finally {
      busy = false;
      refreshControls();
    }
  }
  async function parse(source, backup) {
    if (services.signal?.aborted) return;
    message('已取得備份原檔，正在解析…');
    const {parseSchedule} = await import('./schedule-parser.mjs?v=review-fixes-1');
    if (services.signal?.aborted) return;
    const result = await parseSchedule(source, {
      month: month.value, names: services.names, signal: services.signal,
      onProgress: text => { if (!services.signal?.aborted) message(text); }
    });
    if (!services.signal?.aborted) resultView(panel, result, month.value, backup, () => entry(true));
  }
  function useArchiveChoice(inferMonth) {
    const choice = choices.get(archivePicker.value);
    if (choice) {
      file = uploaded = null;
      selection.textContent = '';
      if (inferMonth) {
        const inferred = fileMonth(choice.name);
        if (inferred) month.value = inferred;
      }
    }
    message('');
    refreshControls();
  }
  function select(files) {
    if (busy) return;
    file = uploaded = null;
    picker.value = '';
    archivePicker.value = '';
    selection.textContent = '';
    const picked = files[0];
    const error = fileError(files);
    if (error) message(error, true);
    else {
      file = picked || null;
      message('');
      if (file) {
        selection.textContent = '已選取：' + file.name;
        const inferred = fileMonth(file.name);
        if (inferred) month.value = inferred;
      }
    }
    refreshControls();
  }
  archivePicker.addEventListener('change', () => useArchiveChoice(true));
  picker.addEventListener('change', () => select(Array.from(picker.files)));
  drop.addEventListener('dragover', event => { event.preventDefault(); if (!busy) drop.classList.add('is-dragover'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-dragover'));
  drop.addEventListener('drop', event => {
    event.preventDefault();
    drop.classList.remove('is-dragover');
    select(Array.from(event.dataTransfer.files));
  });
  function entry(focus) {
    shell.replaceChildren(panel);
    panel.replaceChildren(header, reviewSteps(0), monthLabel, drop, selection, clear, folder, archive, footer, status);
    message('');
    refreshControls();
    if (focus && panel.isConnected) heading.focus({preventScroll:true});
  }
  archiveList.hidden = true;
  entry(false);
  return shell;
}
