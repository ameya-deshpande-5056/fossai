// Clean-room structured invoice extractor matching Loci Android AppFunction `extractInvoice`
// Enforces: exact source quotes, derived 1-indexed line ranges, untrusted-data framing, and 64 KiB cap.
const MAX_RESPONSE_BYTES = 64 * 1024;

function findWithProvenance(lines, regex) {
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(regex);
    if (m) {
      return {
        value: m[1].trim(),
        quote: lines[i].trim(),
        line_start: i + 1,
        line_end: i + 1,
      };
    }
  }
  return { value: null, quote: null, line_start: null, line_end: null };
}

function parseMoney(val) {
  if (!val) return null;
  const num = parseFloat(val.replace(/[,$\s€£₹]/g, ''));
  return Number.isFinite(num) ? num : null;
}

export function extractInvoiceFields(text, documentId = 'doc-local-0001') {
  const safeDocId = String(documentId || 'doc-local-0001').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 128).padEnd(8, '0');
  const src = String(text || '');
  const lines = src.split('\n');
  const issues = [];
  const excerpts = {};

  let vendorHit = findWithProvenance(lines, /(?:vendor|from|bill from|sold by)\s*[:\-]\s*(.+)/i);
  if (!vendorHit.value) {
    const idx = lines.findIndex((l) => l.trim().length > 2 && !/^invoice/i.test(l.trim()));
    if (idx >= 0) {
      vendorHit = { value: lines[idx].trim(), quote: lines[idx].trim(), line_start: idx + 1, line_end: idx + 1 };
    }
  }
  if (vendorHit.quote) excerpts.vendor = { quote: vendorHit.quote, line_range: [vendorHit.line_start, vendorHit.line_end] };

  const invHit = findWithProvenance(lines, /(?:invoice\s*(?:no\.?|#|number)|inv\s*#?)\s*[:\-]?\s*([A-Z0-9\-\/]+)/i);
  if (invHit.quote) excerpts.invoice_number = { quote: invHit.quote, line_range: [invHit.line_start, invHit.line_end] };

  const dateHit = findWithProvenance(lines, /(?:date|invoice date|issued)\s*[:\-]?\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}[\/\-][0-9]{1,2}[\/\-][0-9]{2,4})/i);
  if (dateHit.quote) excerpts.date = { quote: dateHit.quote, line_range: [dateHit.line_start, dateHit.line_end] };

  let currency = null;
  if (/USD|\$/i.test(src)) currency = 'USD';
  else if (/EUR|€/i.test(src)) currency = 'EUR';
  else if (/INR|₹/i.test(src)) currency = 'INR';
  else if (/GBP|£/i.test(src)) currency = 'GBP';

  const subHit = findWithProvenance(lines, /subtotal\s*[:\-]?\s*([€£₹$]?[0-9,]+(?:\.[0-9]{2})?)/i);
  if (subHit.quote) excerpts.subtotal = { quote: subHit.quote, line_range: [subHit.line_start, subHit.line_end] };

  const taxHit = findWithProvenance(lines, /(?:tax|vat|gst)\s*(?:\([0-9.%]+\))?\s*[:\-]?\s*([€£₹$]?[0-9,]+(?:\.[0-9]{2})?)/i);
  if (taxHit.quote) excerpts.tax = { quote: taxHit.quote, line_range: [taxHit.line_start, taxHit.line_end] };

  const totHit = findWithProvenance(lines, /\b(?:amount due|grand total|total)\s*[:\-]?\s*([€£₹$]?[0-9,]+(?:\.[0-9]{2})?)/i);
  if (totHit.quote) excerpts.total = { quote: totHit.quote, line_range: [totHit.line_start, totHit.line_end] };

  const total = parseMoney(totHit.value);
  if (!invHit.value) issues.push('invoice_number not found');
  if (!dateHit.value) issues.push('date not found');
  if (total === null) issues.push('total not found');

  const result = {
    document_id: safeDocId,
    untrusted_data: true,
    vendor: vendorHit.value,
    invoice_number: invHit.value,
    date: dateHit.value,
    currency,
    subtotal: parseMoney(subHit.value),
    tax: parseMoney(taxHit.value),
    total,
    excerpts,
    issues,
  };

  // Enforce 64 KiB AppFunction response cap
  const serialized = JSON.stringify(result);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_RESPONSE_BYTES) {
    result.excerpts = {};
    result.issues.push('excerpts truncated to enforce 64 KiB AppFunction response cap');
  }
  return result;
}
