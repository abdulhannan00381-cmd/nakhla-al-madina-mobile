import ExcelJS from 'exceljs';
import type { FastifyReply } from 'fastify';

export type Row = Record<string, string | number | boolean | null | undefined | Date>;

function cell(v: Row[string]): string {
  if (v == null) return '';
  const s = v instanceof Date ? v.toISOString() : String(v);
  // CSV-injection guard: neutralise leading formula characters (OWASP)
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows: Row[], columns?: string[]): string {
  const cols = columns ?? (rows[0] ? Object.keys(rows[0]) : []);
  return '﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
}

export function parseCsv(text: string): Record<string, string>[] {
  const s = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const [header, ...data] = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (!header) return [];
  const keys = header.map((h) => h.trim());
  return data.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim().replace(/^'(?=[=+\-@])/, '')])));
}

export async function toXlsx(sheetName: string, rows: Row[], columns?: string[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Nakhla Al Madina';
  const ws = wb.addWorksheet(sheetName.slice(0, 31));
  const cols = columns ?? (rows[0] ? Object.keys(rows[0]) : []);
  ws.columns = cols.map((c) => ({ header: c, key: c, width: Math.min(40, Math.max(12, c.length + 2)) }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) ws.addRow(Object.fromEntries(cols.map((c) => [c, r[c] ?? null])));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function sendExport(reply: FastifyReply, name: string, format: 'csv' | 'xlsx', rows: Row[], columns?: string[]) {
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'xlsx') {
    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="${name}-${stamp}.xlsx"`)
      .send(await toXlsx(name, rows, columns));
  }
  return reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="${name}-${stamp}.csv"`).send(toCsv(rows, columns));
}
