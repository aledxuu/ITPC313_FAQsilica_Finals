// Pure functions used by the ETL step (minimum requirement 4: reconcile inconsistent data).
// Unit-tested in tests/unit/normalize.test.js.

// "org-17", "ORG17", " org 017 ", "ORG-017" -> "ORG-017". Returns null if no number is found.
function normalizeOrgCode(raw) {
  const m = /^\s*org[\s_-]*(\d{1,3})\s*$/i.exec(String(raw || ''));
  if (!m || Number(m[1]) === 0) return null;
  return 'ORG-' + m[1].padStart(3, '0');
}

// "active", "ACTIVE", "A", "Accredited" -> "ACTIVE"; "probation", "P" -> "PROBATION"; else "EXPIRED"
function normalizeStatus(raw) {
  const s = String(raw || '').trim().toUpperCase();
  if (['ACTIVE', 'A', 'ACCREDITED'].includes(s)) return 'ACTIVE';
  if (['PROBATION', 'P', 'PROBATIONARY'].includes(s)) return 'PROBATION';
  return 'EXPIRED';
}

// "PHP 50,000.00", "50000", "₱8,000" -> 50000.00 (number). Returns null for blanks or negatives.
function parseAmount(raw) {
  const cleaned = String(raw || '').replace(/[^0-9.]/g, '');
  if (!cleaned) return null;
  const n = Math.round(Number(cleaned) * 100) / 100;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// Very small CSV reader: no quoted commas in this export.
function parseCsv(text) {
  const [header, ...lines] = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const cols = header.split(',').map((c) => c.trim());
  return lines.map((line, i) => {
    const cells = line.split(',');
    const row = { _line: i + 2 };
    cols.forEach((c, j) => { row[c] = (cells[j] || '').trim(); });
    return row;
  });
}

// Normalizes rows, rejects bad ones, and keeps the latest export per organization.
function reconcile(rows) {
  const accepted = new Map();
  const rejected = [];
  for (const r of rows) {
    const orgId = normalizeOrgCode(r.org_code);
    const balance = parseAmount(r.fund_balance);
    if (!orgId) { rejected.push({ line: r._line, reason: `bad org_code "${r.org_code}"` }); continue; }
    if (balance === null) { rejected.push({ line: r._line, reason: `bad fund_balance "${r.fund_balance}"` }); continue; }
    const rec = { orgId, status: normalizeStatus(r.accreditation), balance, exportedAt: r.exported_at };
    const prev = accepted.get(orgId);
    if (!prev || rec.exportedAt > prev.exportedAt) accepted.set(orgId, rec);
  }
  return { accepted: [...accepted.values()].sort((a, b) => a.orgId.localeCompare(b.orgId)), rejected };
}

module.exports = { normalizeOrgCode, normalizeStatus, parseAmount, parseCsv, reconcile };
