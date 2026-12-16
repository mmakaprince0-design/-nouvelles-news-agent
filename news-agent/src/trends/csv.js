// Reads the file you get from Keyword Planner's "Download keyword ideas" button.
// This lets you use Keyword Planner data today, with no API approval: export, then commit the
// file into data/keyword-planner/. Handles the UTF-16 tab-separated format Google uses, plain CSV,
// and the ranges ("1K – 10K") Google shows when an Ads account has little spend.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function decodeBuffer(input) {
  if (typeof input === 'string') return input;
  const b = Buffer.from(input);
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le');
  if (b[0] === 0xfe && b[1] === 0xff) {
    const swapped = Buffer.from(b.subarray(2));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.subarray(3).toString('utf8');
  return b.toString('utf8');
}

export function parseDelimited(text, delim) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

/** "1,200" -> 1200, "10K" -> 10000, "1K – 10K" -> 1000 (lower bound, flagged approximate) */
export function parseCount(raw) {
  const s = String(raw ?? '').trim();
  if (!s || s === '-' || s === '—') return null;
  const parts = s.split(/\s*[–—-]\s*/).filter(Boolean);
  const one = (p) => {
    const m = p.replace(/,/g, '').match(/^([\d.]+)\s*([KkMm])?$/);
    if (!m) return null;
    return Math.round(parseFloat(m[1]) * ({ k: 1e3, m: 1e6 }[(m[2] || '').toLowerCase()] || 1));
  };
  const lo = one(parts[0]);
  if (lo == null) return null;
  return { value: lo, approx: parts.length > 1 };
}

export function parseKeywordPlannerExport(input) {
  const text = decodeBuffer(input).replace(/^﻿/, '');
  const lines = text.split(/\r?\n/);
  const headerIdx = lines.findIndex((l) => {
    const low = l.toLowerCase();
    return low.includes('keyword') && low.includes('avg. monthly searches');
  });
  if (headerIdx === -1) return [];

  const delim = lines[headerIdx].includes('\t') ? '\t' : ',';
  const rows = parseDelimited(lines.slice(headerIdx).join('\n'), delim);
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const iKeyword = header.findIndex((h) => h === 'keyword');
  const iVolume = header.findIndex((h) => h.startsWith('avg. monthly searches'));
  const iComp = header.findIndex((h) => h.startsWith('competition'));
  if (iKeyword === -1 || iVolume === -1) return [];

  const out = [];
  for (const r of rows.slice(1)) {
    const term = (r[iKeyword] || '').trim();
    const vol = parseCount(r[iVolume]);
    if (!term || !vol) continue;
    out.push({
      term,
      avgMonthly: vol.value,
      approx: vol.approx,
      competition: iComp >= 0 ? (r[iComp] || '').trim().toUpperCase() || null : null,
    });
  }
  return out;
}

/** Reads every .csv / .tsv / .txt file in a folder; keeps the highest volume for repeated keywords. */
export function loadKeywordPlannerFolder(dir) {
  let files;
  try {
    files = readdirSync(dir).filter((f) => /\.(csv|tsv|txt)$/i.test(f));
  } catch {
    return [];
  }
  const best = new Map();
  for (const f of files) {
    for (const row of parseKeywordPlannerExport(readFileSync(join(dir, f)))) {
      const key = row.term.toLowerCase();
      if (!best.has(key) || best.get(key).avgMonthly < row.avgMonthly) best.set(key, row);
    }
  }
  return [...best.values()];
}
