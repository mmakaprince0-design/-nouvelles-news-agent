import { wordCount } from './util.js';

// Sentences where the model comments on its own source instead of reporting the news.
const META = new RegExp(
  [
    '\\b(the )?lead (was|is|does|did|offers|gives|provides|has)\\b',
    '\\bexcerpt\\b',
    '\\bthis draft\\b',
    '\\bcut off\\b',
    '\\btruncated\\b',
    '\\bfrom this source\\b',
    '\\bunquantified\\b',
    '\\bbefore publication\\b',
    '\\b(should|needs? to|must) be (checked|verified|confirmed|reviewed|fact-checked)\\b',
    '\\beditor\'?s? note\\b',
    '\\b(differs|discrepancy|inconsistent) (between|in)\\b',
    '\\bthe (report|source|article|piece|outlet) (does not|did not|doesn\'t|didn\'t|offers no|gives no|provides no|is silent|has no)\\b',
    '\\b(report|source|article) (does not|did not) (give|provide|offer|include|specify|say)\\b',
  ].join('|'),
  'i',
);

// Stories that name people in crime or violence, or involve children. These are left unpublished.
const SENSITIVE =
  /\b(suspect|suspects|arrest|arrested|accused|alleg\w*|charged|convict\w*|rape|raped|sexual\w*|murder\w*|killed|killing|slain|dead|death|died|corpse|abduct\w*|kidnap\w*|minor|minors|victim\w*|suicide|lynch\w*)\b/i;

export function autoPublishVerdict(draft, { minWords = 140, maxWords = 450 } = {}) {
  const headline = String(draft.headline || '').trim();
  const summary = String(draft.summary || '').trim();
  const text = `${headline}\n${summary}`;

  if (!draft.image_url) return { ok: false, reason: 'no image' };
  if (draft.confidence === 'low') return { ok: false, reason: 'low confidence' };
  if (headline.length < 20 || headline.length > 100) return { ok: false, reason: 'headline length' };
  const words = wordCount(summary);
  if (words < minWords || words > maxWords) return { ok: false, reason: 'summary length' };
  if (META.test(text)) return { ok: false, reason: 'mentions its own source or draft' };
  if (SENSITIVE.test(text)) return { ok: false, reason: 'sensitive topic' };
  if (/[<>]|https?:\/\//i.test(text)) return { ok: false, reason: 'contains markup or links' };
  return { ok: true };
}