/* Savings Quest - private spreadsheet import (Excel .xlsx/.xls and .csv).
   Everything is parsed in the browser with the vendored SheetJS library. Files are never uploaded. */
(function () {
  const SUMMARY_RE = /^(grand\s+)?(totals?|sum|subtotal|net\s*worth|gross\s*worth|change|diff|difference|%|percent|pct|notes?|comments?)\b|%$|\bchange\b|\bdiff(erence)?\b/i;
  const MONTHS = {jan:1,january:1,feb:2,february:2,mar:3,march:3,apr:4,april:4,may:5,jun:6,june:6,jul:7,july:7,aug:8,august:8,sep:9,sept:9,september:9,oct:10,october:10,nov:11,november:11,dec:12,december:12};
  const pad = n => String(n).padStart(2, '0');
  const txt = c => c == null ? '' : String(c.w != null ? c.w : (c.v != null ? c.v : '')).trim();
  const blank = c => c == null || c.v == null || String(c.v).trim() === '';

  function ymOf(y, m) { return (y >= 1900 && y <= 2200 && m >= 1 && m <= 12) ? y + '-' + pad(m) : null; }
  function serialMonth(n) {
    if (!(n > 20000 && n < 80000)) return null;
    const d = XLSX.SSF.parse_date_code(n);
    return d ? ymOf(d.y, d.m) : null;
  }
  const isDateFmt = c => !!(c && c.z && typeof c.z === 'string' && XLSX.SSF.is_date(c.z));

  // Month from a cell. allowSerial: treat plain numbers in the Excel-serial range as dates.
  function monthOf(c, allowSerial) {
    if (blank(c)) return null;
    if (c.t === 'd') {
      const d = c.v instanceof Date ? c.v : new Date(c.v);
      if (!isNaN(d)) return ymOf(d.getUTCFullYear(), d.getUTCMonth() + 1);   // SheetJS stores dates as UTC midnight
    }
    if (c.t === 'n') {
      if (isDateFmt(c)) return serialMonth(c.v);
      const n = c.v;
      if (Number.isInteger(n) && n >= 190001 && n <= 220012 && n % 100 >= 1 && n % 100 <= 12) return ymOf(Math.floor(n / 100), n % 100);
      return allowSerial ? serialMonth(n) : null;
    }
    let s = txt(c).replace(/(\d+)(st|nd|rd|th)\b/gi, '$1');
    let m;
    if ((m = s.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?(?:[ T].*)?$/))) return ymOf(+m[1], +m[2]);
    if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/))) { let y = +m[3]; if (y < 100) y += 2000; return ymOf(y, +m[1]); }
    if ((m = s.match(/^(\d{1,2})[-/.](\d{4})$/))) return ymOf(+m[2], +m[1]);
    if ((m = s.match(/^([A-Za-z]{3,9})\.?,?[\s\-/']*(\d{4}|\d{2})$/))) { const mo = MONTHS[m[1].toLowerCase()]; if (!mo) return null; let y = +m[2]; if (y < 100) y += 2000; return ymOf(y, mo); }
    if ((m = s.match(/^(\d{4})[\s\-/]*([A-Za-z]{3,9})$/))) { const mo = MONTHS[m[2].toLowerCase()]; return mo ? ymOf(+m[1], mo) : null; }
    if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+\d{1,2},?\s+(\d{4})$/))) { const mo = MONTHS[m[1].toLowerCase()]; return mo ? ymOf(+m[2], mo) : null; }
    if ((m = s.match(/^\d{1,2}[\s\-]([A-Za-z]{3,9})[\s\-,]+(\d{4}|\d{2})$/))) { const mo = MONTHS[m[1].toLowerCase()]; if (!mo) return null; let y = +m[2]; if (y < 100) y += 2000; return ymOf(y, mo); }
    return null;
  }

  function moneyOf(c) {
    if (blank(c)) return null;
    if (c.t === 'n') return isDateFmt(c) ? null : c.v;
    if (c.t === 'd' || c.t === 'b') return null;
    let s = txt(c);
    if (/^[-\u2013\u2014]+$/.test(s)) return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/[$£€¥,\s]/g, '');
    if (/^-/.test(s)) { neg = !neg; s = s.slice(1); }
    if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return null;
    const n = parseFloat(s);
    return neg ? -n : n;
  }

  const isSummary = s => SUMMARY_RE.test(String(s || '').trim());

  function grid(ws) {
    if (!ws || !ws['!ref']) return [];
    const r = XLSX.utils.decode_range(ws['!ref']), g = [];
    for (let R = r.s.r; R <= r.e.r; R++) {
      const row = [];
      for (let C = r.s.c; C <= r.e.c; C++) row.push(ws[XLSX.utils.encode_cell({r: R, c: C})] || null);
      g.push(row);
    }
    // drop fully empty trailing columns
    let maxC = -1;
    g.forEach(row => row.forEach((c, i) => { if (!blank(c)) maxC = Math.max(maxC, i); }));
    return g.map(row => row.slice(0, maxC + 1));
  }

  function sheetScore(g) {
    let dates = 0, nums = 0;
    g.forEach(row => row.forEach(c => { if (monthOf(c, false)) dates++; else if (moneyOf(c) != null) nums++; }));
    // serial dates without formatting: count numeric cells in a column/row that looks like dates is harder; add small credit
    return dates * 3 + Math.min(nums, 200) * 0.1;
  }

  const LONG_DATE = /^(date|month|period|month[\s-]*end(\s*date)?|as of|statement date|time)$/i;
  const LONG_ACCT = /^(accounts?|account\s*name|name|bank|institution|category)$/i;
  const LONG_BAL = /^(balance|amount|value|ending\s*balance|month[\s-]*end\s*(balance|value)|total\s*balance|current\s*(balance|value)|\$)$/i;

  function findLong(g) {
    for (let i = 0; i < Math.min(g.length, 30); i++) {
      const row = g[i].map(txt);
      const d = row.findIndex(s => LONG_DATE.test(s)), a = row.findIndex(s => LONG_ACCT.test(s)), b = row.findIndex(s => LONG_BAL.test(s));
      if (d >= 0 && a >= 0 && b >= 0) return {header: i, dCol: d, aCol: a, bCol: b};
    }
    return null;
  }

  // Wide by month: a date column with months going down, account names in a header row above.
  function findWideMonth(g) {
    let best = null;
    const cols = Math.max(0, ...g.map(r => r.length));
    for (let c = 0; c < cols; c++) {
      for (const allowSerial of [false, true]) {
        const hits = [];
        for (let r = 0; r < g.length; r++) if (monthOf(g[r][c], allowSerial)) hits.push(r);
        if (hits.length < 2) continue;
        // header row: nearest non-empty row above the first date row
        let h = hits[0] - 1;
        while (h >= 0 && g[h].every(blank)) h--;
        if (h < 0) continue;
        const names = g[h].filter((x, i) => i !== c && !blank(x) && monthOf(x, false) == null).length;
        if (names < 1) continue;
        const score = hits.length * 2 + names;
        if (!best || score > best.score) best = {score, dateCol: c, header: h, rows: hits, allowSerial};
      }
    }
    return best;
  }

  // Wide by account: months across a header row, account names down a column.
  function findWideAccount(g) {
    let best = null;
    for (let r = 0; r < Math.min(g.length, 40); r++) {
      for (const allowSerial of [false, true]) {
        const mcols = [];
        g[r].forEach((c, i) => { if (monthOf(c, allowSerial)) mcols.push(i); });
        if (mcols.length < 2) continue;
        // name column: a column left of the first month with text labels below
        let nameCol = -1;
        for (let c = 0; c < mcols[0]; c++) {
          let labels = 0;
          for (let rr = r + 1; rr < g.length; rr++) { const x = g[rr][c]; if (!blank(x) && moneyOf(x) == null && monthOf(x, false) == null) labels++; }
          if (labels >= 1) { nameCol = c; break; }
        }
        if (nameCol < 0) continue;
        const score = mcols.length * 2;
        if (!best || score > best.score) best = {score, header: r, mcols, nameCol, allowSerial};
      }
    }
    return best;
  }

  function parseLong(g, L) {
    const accts = new Map(), months = new Set();
    for (let r = L.header + 1; r < g.length; r++) {
      const row = g[r];
      const m = monthOf(row[L.dCol], true), name = txt(row[L.aCol]), v = moneyOf(row[L.bCol]);
      if (!m || !name) continue;
      if (!accts.has(name)) accts.set(name, {name, values: {}, summary: isSummary(name)});
      if (v != null) { accts.get(name).values[m] = v; months.add(m); }
    }
    return {accounts: [...accts.values()], months: [...months].sort(), header: L.header};
  }

  function parseWideMonth(g, W) {
    const hdr = g[W.header], cols = [];
    for (let c = 0; c < hdr.length; c++) {
      if (c === W.dateCol) continue;
      const name = txt(hdr[c]);
      if (!name || monthOf(hdr[c], false)) continue;
      cols.push({c, name, summary: isSummary(name)});
    }
    const months = new Set();
    const accounts = cols.map(k => ({name: k.name, values: {}, summary: k.summary}));
    for (const r of W.rows) {
      if (r <= W.header) continue;
      const m = monthOf(g[r][W.dateCol], W.allowSerial);
      if (!m) continue;
      if (isSummary(txt(g[r][W.dateCol]))) continue;
      cols.forEach((k, i) => { const v = moneyOf(g[r][k.c]); if (v != null) { accounts[i].values[m] = v; months.add(m); } });
    }
    return {accounts, months: [...months].sort(), header: W.header};
  }

  function parseWideAccount(g, W) {
    const accounts = [], months = new Set();
    for (let r = W.header + 1; r < g.length; r++) {
      const name = txt(g[r][W.nameCol]);
      if (!name || monthOf(g[r][W.nameCol], false)) continue;
      const a = {name, values: {}, summary: isSummary(name)};
      W.mcols.forEach(c => {
        const m = monthOf(g[W.header][c], W.allowSerial), v = moneyOf(g[r][c]);
        if (m && v != null) { a.values[m] = v; months.add(m); }
      });
      if (Object.keys(a.values).length || !a.summary) accounts.push(a);
    }
    return {accounts, months: [...months].sort(), header: W.header};
  }

  const LAYOUT_NAMES = {wideMonth: 'Months down rows, accounts across columns', wideAccount: 'Accounts down rows, months across columns', long: 'Long table (Date, Account, Balance)'};

  function analyzeSheet(ws, forced) {
    const g = grid(ws);
    const L = findLong(g), WM = findWideMonth(g), WA = findWideAccount(g);
    const cands = {};
    if (L) cands.long = parseLong(g, L);
    if (WM) cands.wideMonth = parseWideMonth(g, WM);
    if (WA) cands.wideAccount = parseWideAccount(g, WA);
    const quality = p => p ? p.months.length * p.accounts.filter(a => !a.summary && Object.keys(a.values).length).length : 0;
    let layout = forced && cands[forced] ? forced : null;
    if (!layout) {
      if (cands.long) layout = 'long';
      else layout = Object.keys(cands).sort((a, b) => quality(cands[b]) - quality(cands[a]))[0] || null;
      // tie-break: if both wide layouts exist, prefer the one whose header sits higher / has more months
    }
    const parsed = layout ? cands[layout] : {accounts: [], months: [], header: -1};
    return {layout, available: Object.keys(cands), ...parsed, score: sheetScore(g)};
  }

  function readWorkbook(data, isCsv) {
    return XLSX.read(data, {type: 'array', cellDates: true, cellNF: true, raw: isCsv ? false : undefined});
  }

  window.SQImport = {monthOf, moneyOf, grid, analyzeSheet, readWorkbook, sheetScore, LAYOUT_NAMES, isSummary};
})();

/* ---------- Import Excel / CSV (modal + preview) ---------- */
let xlState = null;   // {wb, fileName, sheet, layout, parsed, rows, mode, goal}

function guessType(name) {
  const stock = /stock|shares|bond|brokerage|fund|invest/i.test(name) && !/\b(ira|401k?|roth)\b/i.test(name);
  const group = stock ? 'stocks' : /\b(401k?|ira|roth|retire\w*|pension)\b/i.test(name) ? 'retirement' : 'cash';
  return {stock, group, contrib: /savings|checking|401|ira|roth|cash/i.test(name), employer: /401/i.test(name), moves: /\bcd\b|savings/i.test(name)};
}

function openSheetImport() {
  $('xlModal').hidden = false;
  $('xlFile').value = '';
  $('xlBody').innerHTML = '<p class="muted">Choose an Excel (.xlsx, .xls) or .csv file. It is read only in this browser and never uploaded.</p>' +
    '<p class="muted">Works with months down the rows, accounts down the rows, or a Date / Account / Balance list. Total rows and columns are skipped.</p>';
  $('xlImportBtn').disabled = true;
  xlState = null;
}
function closeSheetImport() { $('xlModal').hidden = true; xlState = null; }

function downloadTemplate() {
  const months = [];
  const now = new Date();
  for (let k = 6; k >= 1; k--) { const d = new Date(now.getFullYear(), now.getMonth() - k, 1); months.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')); }
  const accts = ['Maple Bank savings', 'Summit Credit Union (combined CDs)', 'Harbor 401(k)', 'Cedar Brokerage IRA'];
  const base = [3000, 12000, 8000, 5000], step = [250, 40, 350, 100];
  const rows = [['Month', ...accts]];
  months.forEach((m, i) => rows.push([m, ...base.map((b, j) => b + step[j] * i)]));
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{wch: 10}, ...accts.map(a => ({wch: Math.max(14, a.length + 2)}))];
  for (let r = 1; r < rows.length; r++) for (let c = 1; c <= accts.length; c++) { const cell = ws[XLSX.utils.encode_cell({r, c})]; if (cell) cell.z = '$#,##0.00'; }
  const help = XLSX.utils.aoa_to_sheet([
    ['How to fill this in'],
    ['One row per month. Put the month in the first column (for example 2026-01, Jan 2026, or 1/31/2026).'],
    ['One column per account, with the month-end balance under it.'],
    ['You can also list accounts down the rows with months across the columns, or use a list with Date, Account, Balance columns.'],
    ['Rows or columns named Total, Net Worth, Change, or Notes are skipped.'],
    ['The numbers above are made-up examples. Replace them with your own.'],
  ]);
  help['!cols'] = [{wch: 100}];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Balances');
  XLSX.utils.book_append_sheet(wb, help, 'How to use');
  XLSX.writeFile(wb, 'savings-quest-template.xlsx');
}

function onSheetFile(inp) {
  const f = inp.files[0]; if (!f) return;
  if (typeof XLSX === 'undefined') { $('xlBody').innerHTML = '<p class="neg">The spreadsheet reader did not load. Refresh the page and try again.</p>'; return; }
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const wb = SQImport.readWorkbook(new Uint8Array(rd.result), /\.csv$/i.test(f.name));
      if (!wb.SheetNames.length) throw new Error('empty');
      let best = wb.SheetNames[0], bestScore = -1;
      wb.SheetNames.forEach(n => { const a = SQImport.analyzeSheet(wb.Sheets[n]); const sc = a.score + (a.layout ? a.months.length : 0); if (sc > bestScore) { bestScore = sc; best = n; } });
      xlState = {wb, fileName: f.name, sheet: best, layout: null};
      analyzeCurrent();
    } catch (e) {
      $('xlBody').innerHTML = '<p class="neg">That file could not be read as a spreadsheet. Try saving it as .xlsx or .csv.</p>';
      $('xlImportBtn').disabled = true;
    }
  };
  rd.readAsArrayBuffer(f);
}

function analyzeCurrent() {
  const st = xlState;
  st.parsed = SQImport.analyzeSheet(st.wb.Sheets[st.sheet], st.layout);
  const p = st.parsed;
  st.rows = p.accounts.map(a => ({...guessType(a.name), name: a.name, include: !a.summary && Object.keys(a.values).length > 0, summary: a.summary, values: a.values}));
  st.mode = (S.demo || !enteredMonths().length) ? 'replace' : 'merge';
  drawSheetPreview();
}

function latestOf(values, months) {
  for (let i = months.length - 1; i >= 0; i--) if (values[months[i]] != null) return values[months[i]];
  return null;
}

function drawSheetPreview() {
  const st = xlState, p = st.parsed, e = esc;
  const sheets = st.wb.SheetNames;
  const months = p.months;
  const layouts = ['wideMonth', 'wideAccount', 'long'];
  let h = '<div class="xlmeta"><div><span class="muted">File</span><br><b>' + e(st.fileName) + '</b></div>';
  if (sheets.length > 1) h += '<div><label for="xlSheet">Sheet</label><select id="xlSheet" onchange="xlState.sheet=this.value; xlState.layout=null; analyzeCurrent()">' + sheets.map(n => '<option' + (n === st.sheet ? ' selected' : '') + '>' + e(n) + '</option>').join('') + '</select></div>';
  else h += '<div><span class="muted">Sheet</span><br><b>' + e(st.sheet) + '</b></div>';
  h += '<div><label for="xlLayout">Layout</label><select id="xlLayout" onchange="xlState.layout=this.value; analyzeCurrent()">' + layouts.map(l => '<option value="' + l + '"' + (l === p.layout ? ' selected' : '') + (p.available.includes(l) ? '' : ' disabled') + '>' + SQImport.LAYOUT_NAMES[l] + '</option>').join('') + '</select></div></div>';
  if (!p.layout || !months.length || !st.rows.some(r => !r.summary)) {
    $('xlBody').innerHTML = h + '<p class="neg">No months and account balances were found on this sheet. Try another sheet or layout, or start from the template.</p>';
    $('xlImportBtn').disabled = true;
    return;
  }
  h += '<p id="xlSummary"><b>' + months.length + '</b> months, ' + e(label(months[0])) + ' to ' + e(label(months[months.length - 1])) + '. Detected layout: ' + e(SQImport.LAYOUT_NAMES[p.layout]) + '.</p>';
  h += '<div class="tablewrap"><table class="xltable"><thead><tr><th>Use</th><th>Account</th><th>Category</th><th style="text-align:right">Latest balance</th></tr></thead><tbody>';
  st.rows.forEach((r, i) => {
    const last = latestOf(r.values, months);
    h += '<tr' + (r.include ? '' : ' class="muted"') + '><td><input type="checkbox" aria-label="Include ' + e(r.name) + '" ' + (r.include ? 'checked' : '') + ' onchange="xlState.rows[' + i + '].include=this.checked; drawSheetPreview()"></td>' +
      '<td><input value="' + e(r.name) + '" aria-label="Account name" onchange="xlState.rows[' + i + '].name=this.value.trim()||xlState.rows[' + i + '].name">' + (r.summary ? ' <span class="muted" style="font-size:12px">looks like a total, skipped</span>' : '') + '</td>' +
      '<td><select aria-label="Category" onchange="xlSetGroup(' + i + ', this.value)">' + MONEY_GROUPS.map(g => '<option value="' + g[0] + '"' + (g[0] === r.group ? ' selected' : '') + '>' + g[1] + '</option>').join('') + '</select></td>' +
      '<td style="text-align:right">' + (last == null ? '-' : money2(last)) + '</td></tr>';
  });
  h += '</tbody></table></div>';
  h += '<div class="row" style="margin-top:14px"><div><label>When importing</label>' +
    '<label class="chk"><input type="radio" name="xlMode" value="replace" ' + (st.mode === 'replace' ? 'checked' : '') + ' onchange="xlState.mode=this.value"> Replace existing data</label>' +
    '<label class="chk"><input type="radio" name="xlMode" value="merge" ' + (st.mode === 'merge' ? 'checked' : '') + ' onchange="xlState.mode=this.value"> Merge into existing data</label></div>' +
    '<div><label for="xlGoal">Yearly savings goal ($)</label><input id="xlGoal" type="number" min="0" value="' + (S.goal && S.goal.yearly ? S.goal.yearly : 5000) + '"></div></div>';
  h += '<p class="muted" style="font-size:13px; margin-top:10px">Replace swaps your accounts and balances for the spreadsheet. Merge matches accounts by name, adds new ones, and updates the months in the file. Paychecks are kept either way.</p>';
  $('xlBody').innerHTML = h;
  $('xlImportBtn').disabled = !st.rows.some(r => r.include);
}
function xlSetGroup(i, g) { const r = xlState.rows[i]; r.group = g; r.stock = g === 'stocks'; }

function applySheetImport() {
  const st = xlState; if (!st) return;
  const rows = st.rows.filter(r => r.include && r.name);
  if (!rows.length) return;
  const months = st.parsed.months;
  const goalEl = $('xlGoal'); const goalVal = goalEl ? Number(goalEl.value) : NaN;
  const lastYear = Number(months[months.length - 1].slice(0, 4));
  if (st.mode === 'replace') {
    const keepPay = S.paychecks || [];
    const goal = {...S.goal};
    if (goalVal > 0) goal.yearly = goalVal;
    if (S.demo || !enteredMonths().length) goal.year = lastYear;
    const accounts = [], balances = {};
    rows.forEach(r => {
      const id = uid();
      accounts.push({id, name: r.name, goal: true, stock: !!r.stock, contrib: !!r.contrib, employer: !!r.employer, moves: !!r.moves, group: r.group});
      months.forEach(m => { if (r.values[m] != null) { balances[m] = balances[m] || {}; balances[m][id] = r.values[m]; } });
    });
    S = {goal, accounts, balances, paychecks: keepPay, added: {}, demo: false};
  } else {
    rows.forEach(r => {
      let a = S.accounts.find(x => x.name.trim().toLowerCase() === r.name.trim().toLowerCase());
      if (!a) { a = {id: uid(), name: r.name, goal: true, stock: !!r.stock, contrib: !!r.contrib, employer: !!r.employer, moves: !!r.moves, group: r.group}; S.accounts.push(a); }
      months.forEach(m => { if (r.values[m] != null) { S.balances[m] = S.balances[m] || {}; S.balances[m][a.id] = r.values[m]; } });
    });
    if (goalVal > 0) S.goal.yearly = goalVal;
    S.demo = false;
    // drop the placeholder account from Start fresh if it has no balances
    if (S.accounts.length > rows.length) S.accounts = S.accounts.filter(a => a.name !== 'Savings' || Object.values(S.balances).some(b => b[a.id] != null) || S.accounts.length === 1);
  }
  ci = null; save(); render(); closeSheetImport();
}
