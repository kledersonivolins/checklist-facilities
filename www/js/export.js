// Exportação: PDF com o layout da grade mensal (jsPDF + AutoTable) e Excel .xlsx (ExcelJS).
import { loadScript, download, fmtDate, fmtDateTime, MONTHS, WD_SHORT, STATUS_LABEL, FREQ_LABEL, slugify } from './util.js';
import { cellState, CELL_TEXT, dayInfo, weekStatus } from './views/grid-model.js';
import { freqText } from './views/common.js';
import { CONFIG } from './config.js';

const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const argb = (h) => 'FF' + h.slice(1).toUpperCase();

async function imageDataUrl(url) {
  if (!url) return null;
  if (url.startsWith('data:')) return url;
  try {
    const blob = await (await fetch(url)).blob();
    return await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
  } catch { return null; }
}

// ===================== PDF da grade =====================
export async function gridPdf(g) {
  await loadScript('js/vendor/jspdf.umd.min.js');
  await loadScript('js/vendor/jspdf.plugin.autotable.min.js');
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const W = 297, M = 8, primary = hexRgb(g.company.primary_color);
  const S = g.shifts;

  // cabeçalho
  doc.setFillColor(...primary); doc.rect(0, 0, W, 3, 'F');
  let x = M;
  const logo = await imageDataUrl(g.company.logo_url);
  if (logo) { try { doc.addImage(logo, M, 6, 18, 18, undefined, 'FAST'); x = M + 22; } catch {} }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(20);
  doc.text(g.company.name, x, 11);
  doc.setFontSize(11); doc.text(`Checklist de limpeza e manutenção — ${g.room.name}`, x, 17);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
  doc.text(`Mês: ${MONTHS[g.monthNum - 1]} de ${g.year}    Responsável pela sala: ${g.room.responsible_name || '—'}`, x, 22.5);

  const head1 = [{ content: 'Item', rowSpan: 2, styles: { halign: 'left', valign: 'middle' } }, { content: 'Per.', rowSpan: 2, styles: { valign: 'middle' } }];
  const head2 = [];
  for (const dk of g.days) {
    const di = dayInfo(g, dk);
    head1.push({ content: `${Number(dk.slice(8))}\n${WD_SHORT[di.dow]}`, colSpan: S.length, styles: { fillColor: di.off ? [190, 190, 190] : primary } });
    for (const s of S) head2.push({ content: s.code, styles: { fillColor: di.off ? [205, 205, 205] : primary } });
  }
  const body = g.items.map((it) => [
    it.description + (it.critical ? ' *' : ''),
    it.frequency === 'daily' ? 'D' : it.frequency === 'weekly' ? `S-${WD_SHORT[it.weekday]}` : `M-${it.month_day}`,
    ...g.days.flatMap((dk) => S.map((s) => { const c = cellState(g, it, dk, s); return { content: '', _c: c.code }; })),
  ]);
  const dayCols = g.days.length * S.length;
  const avail = W - 2 * M - 62 - 11;
  const cw = avail / dayCols;
  const colStyles = { 0: { cellWidth: 62, halign: 'left' }, 1: { cellWidth: 11 } };
  for (let i = 0; i < dayCols; i++) colStyles[i + 2] = { cellWidth: cw };
  const dayX = {};

  doc.autoTable({
    startY: 27, margin: { left: M, right: M }, head: [head1, head2], body, theme: 'grid',
    styles: { fontSize: 5.5, cellPadding: 0.6, halign: 'center', valign: 'middle', lineColor: [120, 120, 120], lineWidth: 0.1, textColor: 20, overflow: 'linebreak' },
    headStyles: { textColor: 255, fontStyle: 'bold', fontSize: 5.5, fillColor: primary },
    columnStyles: colStyles,
    didParseCell: (d) => {
      if (d.section === 'body' && d.column.index >= 2) {
        const code = d.cell.raw?._c;
        if (code === 'off') d.cell.styles.fillColor = [200, 200, 200];
        else if (code === 'nd') d.cell.styles.fillColor = [240, 240, 240];
        else if (code === 'na') { d.cell.text = ['NA']; d.cell.styles.fontSize = 4; }
        else if (code === 'open') { d.cell.text = ['!']; d.cell.styles.textColor = [200, 90, 0]; d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [255, 236, 210]; }
        else if (code === 'resolved') { d.cell.text = ['R']; d.cell.styles.textColor = [120, 90, 0]; }
        else if (code === 'missing') d.cell.text = ['-'];
      }
      if (d.section === 'body' && d.column.index === 0) d.cell.styles.fontSize = 6;
    },
    didDrawCell: (d) => {
      if (d.section === 'head' && d.row.index === 1) {
        const di = Math.floor((d.column.index - 2) / S.length);
        const dk = g.days[di];
        if (dk && !dayX[dk]) dayX[dk] = { x: d.cell.x };
        if (dk) dayX[dk].end = d.cell.x + d.cell.width;
      }
      if (d.section !== 'body' || d.column.index < 2) return;
      const code = d.cell.raw?._c; const cx = d.cell.x + d.cell.width / 2, cy = d.cell.y + d.cell.height / 2, r = Math.min(d.cell.width, d.cell.height) * 0.28;
      doc.setLineWidth(0.35);
      if (code === 'done') { doc.setDrawColor(20, 130, 60); doc.line(cx - r, cy, cx - r * 0.25, cy + r * 0.8); doc.line(cx - r * 0.25, cy + r * 0.8, cx + r, cy - r * 0.8); }
      if (code === 'not_done') { doc.setDrawColor(200, 30, 30); doc.line(cx - r, cy - r, cx + r, cy + r); doc.line(cx - r, cy + r, cx + r, cy - r); }
    },
  });

  // linha de assinaturas semanais alinhada aos dias
  let y = doc.lastAutoTable.finalY;
  const h = 15;
  doc.setDrawColor(120); doc.setLineWidth(0.1);
  doc.rect(M, y, 73, h); doc.setFontSize(6.5); doc.setFont('helvetica', 'bold'); doc.text('Assinatura do líder', M + 1.5, y + 5);
  doc.setFont('helvetica', 'normal'); doc.text('(por semana)', M + 1.5, y + 8.5);
  for (const w of g.weeks) {
    const a = dayX[w.days[0]], b = dayX[w.days[w.days.length - 1]];
    if (!a || !b) continue;
    const ws = weekStatus(g, w); const bx = a.x, bw = b.end - a.x;
    if (!ws.sig && ws.ended) { doc.setFillColor(255, 236, 210); doc.rect(bx, y, bw, h, 'FD'); } else doc.rect(bx, y, bw, h);
    doc.setFontSize(5.5);
    if (ws.sig) {
      try { doc.addImage(ws.sig.signature_png, 'PNG', bx + 1, y + 0.8, Math.min(bw - 2, 27), 8.5); } catch {}
      doc.text(doc.splitTextToSize(`${ws.sig.signer_name} — ${fmtDateTime(ws.sig.signed_at)}`, bw - 2), bx + 1, y + 11.5);
    } else if (ws.ended) { doc.setTextColor(170, 70, 0); doc.text('SEM ASSINATURA', bx + 1, y + 8); doc.setTextColor(20); }
  }
  y += h + 5;
  doc.setFontSize(7);
  doc.text('Legenda: visto verde = feito · X vermelho = não feito · NA não aplicável · ! pendência aberta · R pendência resolvida · - sem marcação · cinza: domingo/feriado · cinza-claro: não previsto · * item crítico (foto obrigatória)', M, y);
  doc.text(`Gerado em ${fmtDateTime(new Date().toISOString())} · ${CONFIG.appName}`, M, y + 4);
  doc.save(`grade-${slugify(g.room.name)}-${g.month}.pdf`);
}

// ===================== Excel da grade =====================
async function excel() { await loadScript('js/vendor/exceljs.min.js'); return new window.ExcelJS.Workbook(); }
const thin = { style: 'thin', color: { argb: 'FF999999' } };
const border = { top: thin, left: thin, bottom: thin, right: thin };

function addGridSheet(wb, g) {
  const S = g.shifts;
  const ws = wb.addWorksheet(g.room.name.replace(/[\\/*?:[\]]/g, ' ').slice(0, 28) || 'Grade', { views: [{ state: 'frozen', xSplit: 2, ySplit: 5 }],
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const primary = argb(g.company.primary_color);
  ws.getCell('A1').value = g.company.name; ws.getCell('A1').font = { bold: true, size: 14 };
  ws.getCell('A2').value = `Checklist de limpeza — ${g.room.name} — ${MONTHS[g.monthNum - 1]} de ${g.year}`; ws.getCell('A2').font = { bold: true };
  ws.getCell('A3').value = `Responsável pela sala: ${g.room.responsible_name || '—'}`;
  ws.getColumn(1).width = 46; ws.getColumn(2).width = 14;
  const r4 = 4, r5 = 5;
  ws.mergeCells(r4, 1, r5, 1); ws.mergeCells(r4, 2, r5, 2);
  ws.getCell(r4, 1).value = 'Item'; ws.getCell(r4, 2).value = 'Periodicidade';
  let col = 3;
  for (const dk of g.days) {
    const di = dayInfo(g, dk);
    ws.mergeCells(r4, col, r4, col + S.length - 1);
    ws.getCell(r4, col).value = `${Number(dk.slice(8))} ${WD_SHORT[di.dow]}`;
    S.forEach((s, i) => { ws.getCell(r5, col + i).value = s.code; ws.getColumn(col + i).width = 3.6; });
    for (let i = 0; i < S.length; i++) for (const r of [r4, r5]) ws.getCell(r, col + i).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: di.off ? 'FFBFBFBF' : primary } };
    col += S.length;
  }
  for (const r of [r4, r5]) ws.getRow(r).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.alignment = { horizontal: 'center', vertical: 'middle' }; c.border = border; });
  let row = 6;
  const colors = { done: 'FF1E8449', not_done: 'FFC0392B', na: 'FF7F8C8D', open: 'FFD35400', resolved: 'FF9A7D0A', missing: 'FF7F8C8D' };
  for (const it of g.items) {
    ws.getCell(row, 1).value = it.description + (it.critical ? ' (crítico)' : '');
    ws.getCell(row, 2).value = freqText(it);
    let c = 3;
    for (const dk of g.days) for (const s of S) {
      const st = cellState(g, it, dk, s); const cell = ws.getCell(row, c++);
      cell.value = CELL_TEXT[st.code] || null;
      cell.alignment = { horizontal: 'center' };
      if (colors[st.code]) cell.font = { bold: true, color: { argb: colors[st.code] } };
      if (st.code === 'off') cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD0D0D0' } };
      if (st.code === 'nd') cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
      if (st.code === 'open') cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFECD2' } };
      if (st.mark) cell.note = `${STATUS_LABEL[st.mark.status]} — ${st.mark.marked_by_name} — ${fmtDateTime(st.mark.marked_at)}${st.mark.note ? '\n' + st.mark.note : ''}`;
    }
    ws.getRow(row).eachCell({ includeEmpty: true }, (cell) => { cell.border = border; });
    row++;
  }
  // assinaturas
  ws.getCell(row, 1).value = 'Assinatura do líder (semana)'; ws.getCell(row, 1).font = { bold: true };
  ws.getRow(row).height = 42;
  for (const w of g.weeks) {
    const first = 3 + g.days.indexOf(w.days[0]) * S.length, last = 3 + (g.days.indexOf(w.days[w.days.length - 1]) + 1) * S.length - 1;
    ws.mergeCells(row, first, row, last);
    const cell = ws.getCell(row, first); const st = weekStatus(g, w);
    cell.value = st.sig ? `${st.sig.signer_name}\n${fmtDateTime(st.sig.signed_at)}` : st.ended ? 'SEM ASSINATURA' : '';
    cell.alignment = { wrapText: true, vertical: 'bottom', horizontal: 'center' }; cell.border = border;
    if (!st.sig && st.ended) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFECD2' } };
    if (st.sig) {
      const id = wb.addImage({ base64: st.sig.signature_png, extension: 'png' });
      ws.addImage(id, { tl: { col: first - 1 + 0.1, row: row - 1 + 0.05 }, ext: { width: 80, height: 26 } });
    }
  }
  ws.getCell(row + 2, 1).value = 'Legenda: ✓ feito · ✗ não feito · NA não aplicável · ! pendência aberta · R pendência resolvida · – sem marcação · cinza = domingo/feriado';
}

export async function gridXlsx(grids) {
  const wb = await excel();
  wb.creator = CONFIG.appName;
  for (const g of grids) addGridSheet(wb, g);
  const buf = await wb.xlsx.writeBuffer();
  const g = grids[0];
  download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    grids.length === 1 ? `grade-${slugify(g.room.name)}-${g.month}.xlsx` : `grades-${g.month}.xlsx`);
}

// ===================== Excel do relatório =====================
export async function reportXlsx(rep) {
  const wb = await excel();
  wb.creator = CONFIG.appName;
  const sheet = (name, columns, rows) => {
    const ws = wb.addWorksheet(name);
    ws.columns = columns.map(([header, key, width]) => ({ header, key, width: width || 16 }));
    ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(rep.company.primary_color) } }; });
    ws.addRows(rows);
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
    return ws;
  };
  const statCols = [['Previstos', 'expected', 11], ['Feitos', 'done', 9], ['Não feitos', 'not_done', 11], ['N/A', 'na', 7], ['Sem marcação', 'missing', 13], ['% conclusão', 'pct', 12]];
  const r0 = wb.addWorksheet('Resumo');
  r0.addRows([[rep.company.name], ['Relatório de conclusão'], [`Período: ${fmtDate(rep.from)} a ${fmtDate(rep.to)}`], [`Sala: ${rep.roomLabel} · Turno: ${rep.shiftLabel}`],
    [`Gerado em ${fmtDateTime(new Date().toISOString())}`], [], ['Indicador', 'Valor'],
    ['Itens previstos', rep.stats.total.expected], ['Feitos', rep.stats.total.done], ['Não feitos', rep.stats.total.not_done],
    ['Não aplicável', rep.stats.total.na], ['Sem marcação', rep.stats.total.missing], ['% de conclusão', rep.totalPct == null ? '-' : rep.totalPct / 100]]);
  r0.getCell('A1').font = { bold: true, size: 14 }; r0.getColumn(1).width = 30; r0.getColumn(2).width = 16; r0.getCell('B13').numFmt = '0.0%';
  r0.addRow([]); r0.addRow(['% de conclusão = feitos ÷ (previstos − não aplicáveis). Turnos em andamento só contam itens já marcados.']);
  const pctRow = (r) => ({ ...r, pct: r.pct == null ? null : r.pct / 100 });
  const fmtPct = (ws) => { ws.getColumn('pct').numFmt = '0.0%'; };
  fmtPct(sheet('Por sala', [['Sala', 'name', 34], ...statCols], rep.byRoom.map(pctRow)));
  fmtPct(sheet('Por item', [['Sala', 'room', 26], ['Item', 'name', 44], ['Periodicidade', 'freq', 16], ...statCols], rep.byItem.map(pctRow)));
  fmtPct(sheet('Por turno', [['Turno', 'name', 16], ...statCols], rep.byShift.map(pctRow)));
  fmtPct(sheet('Por dia', [['Data', 'name', 12], ...statCols], rep.byDay.map(pctRow)));
  sheet('Pendências', [['Data', 'date', 12], ['Turno', 'shift', 10], ['Sala', 'room', 28], ['Item', 'item', 44], ['Situação', 'status', 12], ['Resolvida por', 'by', 20], ['Resolvida em', 'at', 18], ['Observação', 'note', 40]],
    rep.pendencies.map((p) => ({ date: fmtDate(p.date), shift: p.shiftName, room: p.roomName, item: p.itemName, status: p.status === 'open' ? 'Aberta' : 'Resolvida', by: p.resolved_by_name || '', at: fmtDateTime(p.resolved_at), note: p.resolution_note || '' })));
  sheet('Não conformidades', [['Data', 'date', 12], ['Turno', 'shift', 10], ['Sala', 'room', 28], ['Item', 'item', 44], ['Marcado por', 'by', 20], ['Hora', 'at', 18], ['Observação', 'note', 40], ['Foto', 'photo', 12]],
    rep.nonConformities.map((m) => ({ date: fmtDate(m.date), shift: m.shiftName, room: m.roomName, item: m.itemName, by: m.marked_by_name, at: fmtDateTime(m.marked_at), note: m.note || '', photo: m.photo_path ? 'Sim' : 'Não' })));
  sheet('Marcações', [['Data', 'date', 12], ['Turno', 'shift', 10], ['Sala', 'room', 28], ['Item', 'item', 44], ['Situação', 'status', 14], ['Marcado por', 'by', 20], ['Data/hora', 'at', 18], ['Observação', 'note', 36], ['Foto', 'photo', 8]],
    rep.marks.map((m) => ({ date: fmtDate(m.date), shift: m.shiftName, room: m.roomName, item: m.itemName, status: STATUS_LABEL[m.status], by: m.marked_by_name, at: fmtDateTime(m.marked_at), note: m.note || '', photo: m.photo_path ? 'Sim' : 'Não' })));
  for (const g of rep.grids || []) addGridSheet(wb, g);
  const buf = await wb.xlsx.writeBuffer();
  download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `relatorio-${rep.from}-a-${rep.to}.xlsx`);
}
export { FREQ_LABEL };
