// Clean-room structured invoice extractor matching Loci Android AppFunction `extractInvoice`
// Fields: vendor, invoice_number, date, currency, subtotal, tax, total, issues

export function extractInvoiceFields(text) {
  const src = String(text || '');
  const issues = [];

  const firstMatch = (regex) => {
    const m = src.match(regex);
    return m ? m[1].trim() : null;
  };
  const parseMoney = (val) => {
    if (!val) return null;
    const num = parseFloat(val.replace(/[,$\s€£₹]/g, ''));
    return Number.isFinite(num) ? num : null;
  };

  const vendor = firstMatch(/(?:vendor|from|bill from|sold by)\s*[:\-]\s*(.+)/i)
    || src.split('\n').map((l) => l.trim()).find((l) => l.length > 2 && !/^invoice/i.test(l)) || null;
  const invoice_number = firstMatch(/(?:invoice\s*(?:no\.?|#|number)|inv\s*#?)\s*[:\-]?\s*([A-Z0-9\-\/]+)/i);
  const date = firstMatch(/(?:date|invoice date|issued)\s*[:\-]?\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}[\/\-][0-9]{1,2}[\/\-][0-9]{2,4})/i);

  let currency = null;
  if (/USD|\$/i.test(src)) currency = 'USD';
  else if (/EUR|€/i.test(src)) currency = 'EUR';
  else if (/INR|₹/i.test(src)) currency = 'INR';
  else if (/GBP|£/i.test(src)) currency = 'GBP';

  const subtotal = parseMoney(firstMatch(/subtotal\s*[:\-]?\s*([€£₹$]?[0-9,]+(?:\.[0-9]{2})?)/i));
  const tax = parseMoney(firstMatch(/(?:tax|vat|gst)\s*(?:\([0-9.%]+\))?\s*[:\-]?\s*([€£₹$]?[0-9,]+(?:\.[0-9]{2})?)/i));
  const total = parseMoney(firstMatch(/\b(?:amount due|grand total|total)\s*[:\-]?\s*([€£₹$]?[0-9,]+(?:\.[0-9]{2})?)/i));

  if (!invoice_number) issues.push('invoice_number not found');
  if (!date) issues.push('date not found');
  if (total === null) issues.push('total not found');

  return { vendor, invoice_number, date, currency, subtotal, tax, total, issues };
}
