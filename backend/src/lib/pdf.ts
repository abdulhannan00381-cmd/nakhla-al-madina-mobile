import PDFDocument from 'pdfkit';
import type { Order, OrderItem } from '@prisma/client';
import { formatMoney } from './money.js';
import type { ContactSettings } from '../services/settings.js';

const GREEN = '#3F6B22';
const INK = '#151D1B';
const MUTED = '#5C605F';

function collect(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

function header(doc: PDFKit.PDFDocument, title: string, contact: ContactSettings, trn: string | null) {
  doc.fillColor(GREEN).fontSize(20).font('Helvetica-Bold').text('Nakhla Al Madina', 50, 50);
  doc.fillColor(MUTED).fontSize(9).font('Helvetica').text(contact.companyName).text(contact.address).text(`${contact.phone} · ${contact.email}`);
  if (trn) doc.text(`TRN: ${trn}`);
  doc.fillColor(INK).fontSize(16).font('Helvetica-Bold').text(title, 350, 50, { width: 195, align: 'right' });
  doc.moveDown(3);
}

function addressBlock(doc: PDFKit.PDFDocument, o: Order, y: number) {
  doc.fillColor(MUTED).fontSize(9).font('Helvetica-Bold').text('DELIVER TO', 50, y);
  doc.fillColor(INK).font('Helvetica').fontSize(10)
    .text(o.contactName)
    .text([o.line1, o.line2].filter(Boolean).join(', '))
    .text([o.area, o.city, o.countryCode].filter(Boolean).join(', '))
    .text(o.contactPhone);
  if (o.instructions) doc.fillColor(MUTED).fontSize(9).text(`Note: ${o.instructions}`, { width: 260 });
  doc.fillColor(MUTED).fontSize(9).font('Helvetica-Bold').text('ORDER', 350, y, { width: 195, align: 'right' });
  doc.fillColor(INK).font('Helvetica').fontSize(10)
    .text(o.number, 350, undefined, { width: 195, align: 'right' })
    .text(o.placedAt.toISOString().slice(0, 10), 350, undefined, { width: 195, align: 'right' })
    .text(o.deliveryDate ? `Delivery ${o.deliveryDate.toISOString().slice(0, 10)} ${o.deliverySlot ?? ''}` : '', 350, undefined, { width: 195, align: 'right' })
    .text(`Payment: ${o.paymentMethod === 'cod' ? 'Cash on delivery' : 'Card'} (${o.paymentStatus.toLowerCase()})`, 350, undefined, { width: 195, align: 'right' });
}

export async function invoicePdf(o: Order & { items: OrderItem[] }, contact: ContactSettings, trn: string | null, footer: string) {
  const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Invoice ${o.number}` } });
  header(doc, 'TAX INVOICE', contact, trn);
  addressBlock(doc, o, 140);
  let y = 250;
  doc.fontSize(9).fillColor(MUTED).font('Helvetica-Bold');
  doc.text('ITEM', 50, y).text('QTY', 330, y, { width: 40, align: 'right' }).text('UNIT', 380, y, { width: 80, align: 'right' }).text('TOTAL', 465, y, { width: 80, align: 'right' });
  y += 16;
  doc.moveTo(50, y).lineTo(545, y).strokeColor('#DBDCDC').stroke();
  y += 8;
  doc.font('Helvetica').fontSize(10).fillColor(INK);
  for (const it of o.items) {
    if (y > 720) { doc.addPage(); y = 50; }
    doc.text(it.productName + (it.variantName ? ` — ${it.variantName}` : ''), 50, y, { width: 270 })
      .text(String(it.quantity), 330, y, { width: 40, align: 'right' })
      .text(formatMoney(it.unitPriceMinor, o.currency), 380, y, { width: 80, align: 'right' })
      .text(formatMoney(it.lineTotalMinor, o.currency), 465, y, { width: 80, align: 'right' });
    y += 20;
  }
  y += 10;
  const line = (label: string, v: string, bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 12 : 10).text(label, 330, y, { width: 130, align: 'right' }).text(v, 465, y, { width: 80, align: 'right' });
    y += bold ? 22 : 16;
  };
  line('Subtotal', formatMoney(o.subtotalMinor, o.currency));
  if (o.discountMinor) line(`Discount${o.couponCode ? ` (${o.couponCode})` : ''}`, `-${formatMoney(o.discountMinor, o.currency)}`);
  line('Delivery', formatMoney(o.deliveryFeeMinor, o.currency));
  if (o.taxRateBps > 0) line(`${o.taxLabel ?? 'Tax'} ${(o.taxRateBps / 100).toFixed(2)}%${o.taxInclusive ? ' (incl.)' : ''}`, formatMoney(o.taxMinor, o.currency));
  line('Total', formatMoney(o.totalMinor, o.currency), true);
  if (o.refundedMinor) line('Refunded', `-${formatMoney(o.refundedMinor, o.currency)}`);
  doc.fontSize(9).fillColor(MUTED).font('Helvetica').text(footer, 50, 770, { width: 495, align: 'center' });
  return collect(doc);
}

export async function packingSlipPdf(o: Order & { items: OrderItem[] }, contact: ContactSettings) {
  const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Packing slip ${o.number}` } });
  header(doc, 'PACKING SLIP', contact, null);
  addressBlock(doc, o, 140);
  let y = 250;
  doc.fontSize(9).fillColor(MUTED).font('Helvetica-Bold').text('ITEM', 75, y).text('SKU', 360, y).text('QTY', 480, y, { width: 65, align: 'right' });
  y += 16;
  doc.moveTo(50, y).lineTo(545, y).strokeColor('#DBDCDC').stroke();
  y += 10;
  doc.font('Helvetica').fontSize(11).fillColor(INK);
  for (const it of o.items) {
    if (y > 740) { doc.addPage(); y = 50; }
    doc.rect(50, y, 12, 12).strokeColor(INK).stroke();
    doc.text(it.productName + (it.variantName ? ` — ${it.variantName}` : ''), 75, y, { width: 280 }).text(it.sku ?? '—', 360, y).font('Helvetica-Bold').text(String(it.quantity), 480, y, { width: 65, align: 'right' }).font('Helvetica');
    y += 24;
  }
  doc.fontSize(9).fillColor(MUTED).text(`Items: ${o.items.reduce((s, i) => s + i.quantity, 0)}`, 50, y + 10);
  return collect(doc);
}
