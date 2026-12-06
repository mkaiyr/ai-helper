/* Метрики распознавания речи для lab/stt-lab.html: WER, CER и ошибки в особых казахских буквах. */
export const SPECIAL = ['ә', 'ғ', 'қ', 'ң', 'ө', 'ұ', 'ү', 'һ', 'і'];

export const normText = s => String(s || '').toLowerCase().replace(/ё/g, 'е')
  .replace(/[«»"“”„.,!?;:()…—–-]/g, ' ').replace(/\s+/g, ' ').trim();

function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
}

/** Доля ошибок по словам (подстановки + вставки + пропуски) / слов в эталоне. */
export function wer(ref, hyp) {
  const r = normText(ref).split(' ').filter(Boolean), h = normText(hyp).split(' ').filter(Boolean);
  return r.length ? editDistance(r, h) / r.length : (h.length ? 1 : 0);
}
/** То же по буквам (без пробелов). */
export function cer(ref, hyp) {
  const r = [...normText(ref).replace(/ /g, '')], h = [...normText(hyp).replace(/ /g, '')];
  return r.length ? editDistance(r, h) / r.length : (h.length ? 1 : 0);
}
/** Сколько особых букв эталона потерялось в распознанном тексте (по количеству каждой буквы). */
export function specialLetterErrors(ref, hyp) {
  const r = normText(ref), h = normText(hyp);
  const out = { total: 0, missed: 0, byLetter: {} };
  for (const ch of SPECIAL) {
    const nr = [...r].filter(c => c === ch).length;
    if (!nr) continue;
    const nh = [...h].filter(c => c === ch).length;
    const miss = Math.max(0, nr - nh);
    out.total += nr; out.missed += miss;
    out.byLetter[ch] = { ref: nr, missed: miss };
  }
  return out;
}
export function toCsv(rows) {
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['id', 'lang', 'engine', 'reference', 'hypothesis', 'wer', 'cer', 'special_total', 'special_missed', 'ms'];
  return [head.join(','), ...rows.map(r => head.map(k => esc(typeof r[k] === 'number' ? +r[k].toFixed(3) : r[k])).join(','))].join('\n');
}
