// Classify every product into a type (אלמנטרי / חיים ובריאות / פנסיוני ופיננסי) and a sub-type.
export type ProductType = 'elementary' | 'life' | 'pension';

const has = (s: string, re: RegExp) => re.test(s);

/** Elementary policies (fpolisot). Always type 'elementary', except life/health products sold under the elementary module. */
export function classifyElementary(productName: string | null, groupCode: number | null): { type: ProductType; subtype: string } {
  const n = productName ?? '';
  if (has(n, /סיעוד/)) return { type: 'life', subtype: 'nursing' };
  if (has(n, /בריאות|ניתוח/)) return { type: 'life', subtype: 'health' };
  if (has(n, /^חיים$|ביטוח חיים/)) return { type: 'life', subtype: 'risk' };
  if (has(n, /חוות המוצר/)) return { type: 'elementary', subtype: 'liability' };
  if (has(n, /תאונות אישיות|ת\. ?אישיות/)) return { type: 'elementary', subtype: 'personal_accident' };
  if (has(n, /רכב|חובה|מקיף|צד ג|צד שלישי|אופנוע|משאית|מוניות|גריר|שמשות|שירותי דרך|צ\.מ\.ה|משאי|טרקטור|נגרר|אוטו|G ?NET|GNT|UPGRADE$|מסחרי|נכים|צמ"ה/i))
    return { type: 'elementary', subtype: 'car' };
  if (has(n, /דיר|מבנ|תכולה|בית|אש|צנרת|רימון|עד הגג|אדירה/)) return { type: 'elementary', subtype: 'home' };
  if (has(n, /חבות|אחריות/)) return { type: 'elementary', subtype: 'liability' };
  if (has(n, /עסק|משרד|קבלנ|הקמה|סחורה|ציוד|שבר|כספים|אופיס|ספורט|עובדים זרים|חתונה/)) return { type: 'elementary', subtype: 'business' };
  // fall back to Revidim's product group (fpolname.FANF_KVUZ)
  if (groupCode === 1) return { type: 'elementary', subtype: 'car' };
  if (groupCode === 2) return { type: 'elementary', subtype: 'home' };
  if (groupCode === 3 || groupCode === 5 || groupCode === 786) return { type: 'elementary', subtype: 'business' };
  if (groupCode === 4 || groupCode === 12) return { type: 'elementary', subtype: 'personal_accident' };
  return { type: 'elementary', subtype: 'other' };
}

/** Life-module coverage line (rtwlfpol): sub-type from plan / product name, then Revidim group (RTWLFANF.FANF_KVUZ). */
export function classifyLifeLine(text: string, groupCode: number | null): { type: ProductType; subtype: string } {
  const t = text ?? '';
  if (has(t, /השתלמות/)) return { type: 'pension', subtype: 'study_fund' };
  if (has(t, /קרן פנסי|מקפת|מבטחים|פנסיה/)) return { type: 'pension', subtype: 'pension_fund' };
  if (has(t, /גמל(?!א)|תגמולים/)) return { type: 'pension', subtype: 'provident' };
  if (has(t, /מנהלים|פרופיל/)) return { type: 'pension', subtype: 'managers' };
  if (has(t, /גמלא|גימלא|קצב/)) return { type: 'pension', subtype: 'annuity' };
  if (has(t, /חסכון|חיסכון|הון|השקעות|finance|מעורב|כל החיים|עלומים|דרור|זפ"ק|מענק/i)) return { type: 'pension', subtype: 'savings' };
  if (has(t, /סיעוד|משענת|שיבה טובה/)) return { type: 'life', subtype: 'nursing' };
  if (has(t, /בריא|ניתוח|השתל|שיניים|סרטן|רפוא|מזור|קו (ירוק|לבן|בריאות|ספורט)|כמו גדולים/)) return { type: 'life', subtype: 'health' };
  if (has(t, /אכ"ע|א\.כ\.ע|אי כושר|אובדן כושר|פיצוי|שלב|שמש|שלוה|ויתור|שחרור|רצף הכנסה|פ"נ|בראש מורם|דואגים למחר/)) return { type: 'life', subtype: 'disability' };
  if (has(t, /תאונ|נכות|איבוד איברים|מוות/)) return { type: 'life', subtype: 'accident' };
  if (has(t, /ריסק|ריזיקו|מגן|צמד|עדיף|עוז|הכנסה למשפחה|פ"ש|משכנתא|ביטוח בס|סטטוס/)) return { type: 'life', subtype: 'risk' };
  switch (groupCode) {
    case 1: case 9: case 14: return { type: 'life', subtype: 'risk' };
    case 2: case 16: return { type: 'pension', subtype: 'savings' };
    case 8: return { type: 'pension', subtype: 'annuity' };
    case 3: case 10: case 12: case 17: return { type: 'life', subtype: 'disability' };
    case 4: case 6: case 7: return { type: 'life', subtype: 'health' };
    case 11: return { type: 'life', subtype: 'nursing' };
    case 13: case 22: case 23: return { type: 'pension', subtype: 'managers' };
    case 15: return { type: 'life', subtype: 'accident' };
  }
  return { type: 'life', subtype: 'other' };
}

/**
 * Whole life-module policy from its coverage lines.
 * Employer-paid policies (POL_KIND=1, almost always with an employer code) are managers' insurance → pension.
 * Otherwise a policy with any savings/pension component is pension; else the main (first) line decides.
 */
export function classifyLifePolicy(lines: { type: ProductType; subtype: string }[], employerPaid: boolean) {
  if (employerPaid) return { type: 'pension' as ProductType, subtype: lines.find((l) => l.type === 'pension' && l.subtype !== 'savings')?.subtype ?? 'managers' };
  const pension = lines.find((l) => l.type === 'pension');
  if (pension) return pension;
  const specific = lines.find((l) => l.subtype !== 'other' && l.subtype !== 'disability' && l.subtype !== 'accident') ?? lines.find((l) => l.subtype !== 'other');
  return specific ?? lines[0] ?? { type: 'life' as ProductType, subtype: 'other' };
}
