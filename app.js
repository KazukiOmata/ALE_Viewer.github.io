(function () {
  "use strict";

  const fileInput = document.getElementById('fileInput');
  const dropZone = document.getElementById('dropZone');
  const browseLink = document.getElementById('browseLink');
  const viewer = document.getElementById('viewer');
  const metaBar = document.getElementById('metaBar');
  const headerSection = document.getElementById('headerSection');
  const thead = document.getElementById('thead');
  const tbody = document.getElementById('tbody');
  const searchEl = document.getElementById('search');
  const fileInfo = document.getElementById('fileInfo');
  const noResults = document.getElementById('noResults');
  const exportBtn = document.getElementById('exportBtn');
  const colsBtn = document.getElementById('colsBtn');
  const viewToggle = document.getElementById('viewToggle');
  const tableWrap = document.getElementById('tableWrap');
  const rawWrap = document.getElementById('rawWrap');
  const rawContent = document.getElementById('rawContent');
  const encodingSel = document.getElementById('encodingSel');
  const delimSel = document.getElementById('delimSel');

  let parsed = null;        // {header, columns, rows}
  let visibleCols = [];
  let sortState = { col: null, dir: 1 };
  let colMenuEl = null;
  let lastFile = null;      // keep the raw File for re-decoding

  const TC_RE = /^\d{1,2}[:;]\d{2}[:;]\d{2}[:;]\d{2}$/;

  // ---------- Encoding ----------
  // "auto" tries UTF-8 first, then Shift_JIS if replacement chars appear.
  function decodeBuffer(buffer, encoding) {
    const bytes = new Uint8Array(buffer);

    // Strip BOM if UTF-8 BOM present and let it be handled naturally
    if (encoding === 'auto') {
      const utf8 = tryDecode(bytes, 'utf-8');
      if (utf8 !== null && !hasReplacementChar(utf8)) return utf8;
      const sjis = tryDecode(bytes, 'shift_jis');
      if (sjis !== null && !hasReplacementChar(sjis)) return sjis;
      // fallback: whichever produced fewer replacement chars
      const utf8Count = utf8 ? countReplacement(utf8) : Infinity;
      const sjisCount = sjis ? countReplacement(sjis) : Infinity;
      return (sjisCount < utf8Count ? sjis : utf8) || tryDecode(bytes, 'utf-8', true) || '';
    }
    const decoded = tryDecode(bytes, encoding);
    return decoded !== null ? decoded : tryDecode(bytes, 'utf-8', true) || '';
  }

  function tryDecode(bytes, label, dontFatal) {
    try {
      const dec = new TextDecoder(label, { fatal: false });
      return dec.decode(bytes);
    } catch (e) {
      return null;
    }
  }
  function hasReplacementChar(s) { return s.indexOf('\uFFFD') !== -1; }
  function countReplacement(s) { let n = 0; for (const c of s) if (c === '\uFFFD') n++; return n; }

  // ---------- Delimiter ----------
  // Returns the delimiter character based on the FIELD_DELIM header or manual selection.
  function resolveDelimiter(headerDelimText, manual) {
    if (manual && manual !== 'auto') {
      return { TABS: '\t', COMMA: ',', SEMICOLON: ';', PIPE: '|' }[manual] || '\t';
    }
    const d = (headerDelimText || '').toUpperCase().trim();
    if (d === 'COMMA' || d === 'COMMAS' || d === ',') return ',';
    if (d === 'SEMICOLON' || d === ';') return ';';
    if (d === 'PIPE' || d === '|') return '|';
    return '\t'; // default TABS
  }

  // ---------- Parsing ----------
  function parseALE(text, manualDelim) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const header = {};
    const columns = [];
    const rows = [];
    let section = null;

    // First pass to read FIELD_DELIM from heading (uses tab for the heading itself,
    // since the "Key<TAB>Value" heading lines are always tab-separated per spec).
    let delim = '\t';
    let delimDecided = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (trimmed === '') continue;

      if (trimmed === 'Heading') { section = 'Heading'; continue; }
      if (trimmed === 'Column')  {
        section = 'Column';
        // Now that heading is fully read, resolve the delimiter.
        delim = resolveDelimiter(header['FIELD_DELIM'], manualDelim);
        delimDecided = true;
        continue;
      }
      if (trimmed === 'Data')    {
        section = 'Data';
        if (!delimDecided) { delim = resolveDelimiter(header['FIELD_DELIM'], manualDelim); delimDecided = true; }
        continue;
      }

      if (section === 'Heading') {
        const idx = line.indexOf('\t');
        if (idx >= 0) header[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
        else header[trimmed] = '';
      } else if (section === 'Column') {
        splitLine(line, delim).forEach(c => { if (c.trim() !== '') columns.push(c.trim()); });
      } else if (section === 'Data') {
        const cells = splitLine(line, delim);
        const row = {};
        columns.forEach((col, ci) => { row[col] = (cells[ci] !== undefined ? cells[ci] : '').trim(); });
        rows.push(row);
      }
    }
    return { header, columns, rows, _delim: delim };
  }

  function splitLine(line, delim) {
    // Simple split; ALE fields are not quoted. For comma-delimited files this is
    // adequate because ALE does not define CSV-style quoting.
    return line.split(delim);
  }

  // ---------- Rendering ----------
  function render() {
    if (!parsed) return;
    renderMeta();
    renderHeaderSection();
    renderTable();
    renderRaw();
  }

  function delimLabel(d) {
    return { '\t': 'TAB', ',': 'COMMA', ';': 'SEMICOLON', '|': 'PIPE' }[d] || d;
  }

  function renderMeta() {
    metaBar.innerHTML = '';
    const items = [
      ['クリップ数', parsed.rows.length],
      ['カラム数', parsed.columns.length],
      ['区切り', delimLabel(parsed._delim)],
    ];
    if (parsed.header['VIDEO_FORMAT']) items.push(['映像', parsed.header['VIDEO_FORMAT']]);
    if (parsed.header['FPS']) items.push(['FPS', parsed.header['FPS']]);
    items.forEach(([k, v]) => {
      const d = document.createElement('div');
      d.className = 'meta-item';
      d.innerHTML = k + '<b>' + escapeHtml(String(v)) + '</b>';
      metaBar.appendChild(d);
    });
  }

  function renderHeaderSection() {
    const keys = Object.keys(parsed.header);
    if (keys.length === 0) { headerSection.classList.add('hidden'); return; }
    headerSection.classList.remove('hidden');
    headerSection.innerHTML = keys.map(k =>
      '<span class="hpair">' + escapeHtml(k) + ': <b>' + escapeHtml(parsed.header[k] || '—') + '</b></span>'
    ).join('');
  }

  function getFilteredRows() {
    const q = searchEl.value.trim().toLowerCase();
    let rows = parsed.rows;
    if (q) {
      rows = rows.filter(r => visibleCols.some(c => (r[c] || '').toLowerCase().includes(q)));
    }
    if (sortState.col) {
      const col = sortState.col, dir = sortState.dir;
      rows = rows.slice().sort((a, b) => {
        const av = a[col] || '', bv = b[col] || '';
        const an = parseFloat(av), bn = parseFloat(bv);
        let cmp;
        if (!isNaN(an) && !isNaN(bn) && av.match(/^-?[\d.]+$/) && bv.match(/^-?[\d.]+$/)) cmp = an - bn;
        else cmp = av.localeCompare(bv);
        return cmp * dir;
      });
    }
    return rows;
  }

  function renderTable() {
    let hh = '<tr><th class="rownum">#</th>';
    visibleCols.forEach(c => {
      let arrow = '';
      if (sortState.col === c) arrow = '<span class="arrow">' + (sortState.dir === 1 ? '▲' : '▼') + '</span>';
      hh += '<th data-col="' + escapeAttr(c) + '">' + escapeHtml(c) + arrow + '</th>';
    });
    hh += '</tr>';
    thead.innerHTML = hh;

    thead.querySelectorAll('th[data-col]').forEach(th => {
      th.addEventListener('click', () => {
        const c = th.getAttribute('data-col');
        if (sortState.col === c) sortState.dir *= -1;
        else { sortState.col = c; sortState.dir = 1; }
        renderTable();
      });
    });

    const rows = getFilteredRows();
    if (rows.length === 0) { tbody.innerHTML = ''; noResults.classList.remove('hidden'); return; }
    noResults.classList.add('hidden');

    const frag = [];
    rows.forEach((r, i) => {
      let tr = '<tr><td class="rownum">' + (i + 1) + '</td>';
      visibleCols.forEach(c => {
        const val = r[c] || '';
        let cls = '';
        if (val === '') cls = 'empty-cell';
        else if (TC_RE.test(val)) cls = 'tc-cell';
        tr += '<td class="' + cls + '" title="' + escapeAttr(val) + '">' + (val === '' ? '—' : escapeHtml(val)) + '</td>';
      });
      tr += '</tr>';
      frag.push(tr);
    });
    tbody.innerHTML = frag.join('');
  }

  function renderRaw() { rawContent.textContent = parsed._raw || ''; }

  // ---------- Column chooser ----------
  function toggleColMenu() {
    if (colMenuEl) { colMenuEl.remove(); colMenuEl = null; return; }
    colMenuEl = document.createElement('div');
    colMenuEl.className = 'col-menu';
    parsed.columns.forEach(c => {
      const label = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = visibleCols.includes(c);
      cb.addEventListener('change', () => {
        if (cb.checked) {
          if (!visibleCols.includes(c)) visibleCols = parsed.columns.filter(col => visibleCols.includes(col) || col === c);
        } else {
          visibleCols = visibleCols.filter(x => x !== c);
        }
        renderTable();
      });
      label.appendChild(cb);
      label.appendChild(document.createTextNode(c));
      colMenuEl.appendChild(label);
    });
    document.body.appendChild(colMenuEl);
  }
  document.addEventListener('click', (e) => {
    if (colMenuEl && !colMenuEl.contains(e.target) && e.target !== colsBtn) { colMenuEl.remove(); colMenuEl = null; }
  });

  // ---------- CSV export ----------
  function exportCSV() {
    const rows = getFilteredRows();
    const esc = v => { v = v || ''; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    let csv = visibleCols.map(esc).join(',') + '\n';
    rows.forEach(r => { csv += visibleCols.map(c => esc(r[c])).join(',') + '\n'; });
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (parsed._filename || 'ale').replace(/\.[^.]+$/, '') + '.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // ---------- File handling ----------
  function loadFile(file) {
    lastFile = file;
    const reader = new FileReader();
    reader.onload = e => decodeAndParse(e.target.result, file.name);
    reader.readAsArrayBuffer(file);
  }

  function decodeAndParse(buffer, filename) {
    const text = decodeBuffer(buffer, encodingSel.value);
    parsed = parseALE(text, delimSel.value);
    parsed._raw = text;
    parsed._filename = filename;
    visibleCols = parsed.columns.slice();
    sortState = { col: null, dir: 1 };

    dropZone.classList.add('hidden');
    viewer.classList.remove('hidden');
    searchEl.classList.remove('hidden');
    exportBtn.classList.remove('hidden');
    colsBtn.classList.remove('hidden');
    viewToggle.classList.remove('hidden');
    searchEl.value = '';

    fileInfo.textContent = filename + ' — ' + parsed.rows.length + ' クリップ / ' + parsed.columns.length + ' カラム';
    render();
  }

  // Re-decode the last file when encoding/delimiter changes
  function reparse() {
    if (!lastFile) return;
    const reader = new FileReader();
    reader.onload = e => decodeAndParse(e.target.result, lastFile.name);
    reader.readAsArrayBuffer(lastFile);
  }

  // ---------- Events ----------
  fileInput.addEventListener('change', e => { if (e.target.files[0]) loadFile(e.target.files[0]); });
  browseLink.addEventListener('click', () => fileInput.click());
  searchEl.addEventListener('input', renderTable);
  exportBtn.addEventListener('click', exportCSV);
  colsBtn.addEventListener('click', toggleColMenu);
  encodingSel.addEventListener('change', reparse);
  delimSel.addEventListener('change', reparse);

  viewToggle.querySelectorAll('button').forEach(b => {
    b.addEventListener('click', () => {
      viewToggle.querySelectorAll('button').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      const v = b.getAttribute('data-view');
      if (v === 'table') { tableWrap.classList.remove('hidden'); rawWrap.classList.add('hidden'); }
      else { tableWrap.classList.add('hidden'); rawWrap.classList.remove('hidden'); }
    });
  });

  ['dragenter', 'dragover'].forEach(ev => dropZone.addEventListener(ev, e => { e.preventDefault(); dropZone.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(ev => dropZone.addEventListener(ev, e => { e.preventDefault(); dropZone.classList.remove('drag'); }));
  dropZone.addEventListener('drop', e => { if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]); });
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => e.preventDefault());

  // ---------- Helpers ----------
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
  }
  function escapeAttr(s) { return escapeHtml(s).replace(/"/g, '&quot;'); }

})();
