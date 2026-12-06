const sampleRows = [
  {day: '03', name: '員工 A', previous: '', proposed: '早診', status: '新增'},
  {day: '04', name: '員工 B', previous: '早診', proposed: '晚診', status: '變更'},
  {day: '05', name: '員工 C', previous: '午診', proposed: null, status: '待核'}
];

const supportedFiles = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf'
};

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

export function createScheduleImport() {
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
    const monthLabel = node('label', 'si-month');
    const monthInput = node('input');
    monthInput.type = 'month';
    monthInput.required = true;
    monthInput.value = month;
    monthLabel.append(node('span', '', '班表月份'), monthInput);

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
      const extension = /\.([^.]+)$/.exec(file?.name ?? '')?.[1].toLowerCase();
      const mime = file?.type.toLowerCase();
      const valid = file && Object.hasOwn(supportedFiles, extension) &&
        (!mime || mime === 'application/octet-stream' || mime === supportedFiles[extension]);
      filename = '';
      skipPending = false;
      // Only the display name is used. Release the File held by the picker immediately.
      input.value = '';
      if (files.length > 1) return showSelection('請一次選取一份班表。');
      if (file && !valid) return showSelection('檔案格式不支援，請選擇 JPG、PNG 或 PDF。');
      if (file && !file.size) return showSelection('檔案沒有內容，請重新選擇。');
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
    panel.append(monthLabel, drop, status, clear, folder, footer);
  }

  function sourceDescription() {
    return node('p', 'si-source',
      month + ' ｜ ' + (filename ? '已選檔案：' + filename + ' ｜ ' : '') + '資料來源：固定範例班表');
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
