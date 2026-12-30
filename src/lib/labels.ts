export type Tone = 'green' | 'amber' | 'red' | 'gray' | 'blue';

export const CUSTOMER_STATUS: Record<string, { he: string; tone: Tone; hint: string }> = {
  active:      { he: 'פעיל',      tone: 'green', hint: 'יש לפחות פוליסה אחת בתוקף או פוליסת חיים/פנסיה שאושרה כפעילה' },
  needs_check: { he: 'לבדיקה',    tone: 'amber', hint: 'יש פוליסות חיים/פנסיה שהסטטוס שלהן לא ידוע (רבידים לא עודכן מאז 2010)' },
  inactive:    { he: 'לא פעיל',   tone: 'gray',  hint: 'אין פוליסות בתוקף' },
};

export const STATUS_REASON: Record<string, string> = {
  in_force: 'פוליסה בתוקף',
  life_verified: 'חיים/פנסיה – אושר פעיל',
  life_unverified: 'חיים/פנסיה – סטטוס לא ידוע',
  expired: 'פוליסות פגו',
  cancelled: 'פוליסות בוטלו',
  life_ended: 'חיים/פנסיה – הסתיים',
  quote: 'הצעת מחיר בלבד',
  no_policies: 'ללא פוליסות',
};

export const POLICY_STATUS: Record<string, { he: string; tone: Tone }> = {
  active:    { he: 'בתוקף',          tone: 'green' },
  expired:   { he: 'פג תוקף',        tone: 'gray' },
  cancelled: { he: 'בוטלה',          tone: 'red' },
  deleted:   { he: 'נמחקה ברבידים',  tone: 'red' },
  quote:     { he: 'הצעת מחיר',      tone: 'blue' },
  unknown:   { he: 'לא ידוע – לבדיקה', tone: 'amber' },
  inactive:  { he: 'לא פעילה (נבדק)', tone: 'gray' },
};

export const PRODUCT_TYPES = {
  elementary: { he: 'אלמנטרי',         short: 'אלמנטרי', color: 'var(--series-1)' },
  life:       { he: 'חיים ובריאות',     short: 'חיים',    color: 'var(--series-2)' },
  pension:    { he: 'פנסיוני ופיננסי',  short: 'פנסיוני', color: 'var(--series-3)' },
} as const;
export type ProductType = keyof typeof PRODUCT_TYPES;

export const SUBTYPES: Record<string, { he: string; type: ProductType; icon: string }> = {
  car:               { he: 'רכב',                type: 'elementary', icon: '🚗' },
  home:              { he: 'דירה',               type: 'elementary', icon: '🏠' },
  business:          { he: 'עסק',                type: 'elementary', icon: '🏢' },
  liability:         { he: 'חבויות',             type: 'elementary', icon: '⚖️' },
  personal_accident: { he: 'תאונות אישיות',      type: 'elementary', icon: '🩹' },
  other:             { he: 'אחר',                type: 'elementary', icon: '📄' },
  risk:              { he: 'ריסק / חיים',        type: 'life',       icon: '🛡️' },
  health:            { he: 'בריאות',             type: 'life',       icon: '🩺' },
  nursing:           { he: 'סיעודי',             type: 'life',       icon: '🤝' },
  disability:        { he: 'אובדן כושר עבודה',   type: 'life',       icon: '💼' },
  accident:          { he: 'תאונות / נכות',      type: 'life',       icon: '🩹' },
  managers:          { he: 'ביטוח מנהלים',       type: 'pension',    icon: '📈' },
  pension_fund:      { he: 'קרן פנסיה',          type: 'pension',    icon: '🏦' },
  study_fund:        { he: 'קרן השתלמות',        type: 'pension',    icon: '🎓' },
  provident:         { he: 'קופת גמל',           type: 'pension',    icon: '💰' },
  savings:           { he: 'חיסכון / פוליסת חיסכון', type: 'pension', icon: '💰' },
  annuity:           { he: 'גמלא / קצבה',        type: 'pension',    icon: '📅' },
};

export const subtypeLabel = (s: string, type?: string) => (s === 'other' && type === 'life' ? 'חיים – אחר' : s === 'other' && type === 'pension' ? 'פנסיוני – אחר' : SUBTYPES[s]?.he ?? s);

export const fmtDate = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');
export const fmtMoney = (n: number | null | undefined) => (n == null || n === 0 ? '—' : '₪' + Math.round(n).toLocaleString('he-IL'));
/** Whole calendar days from today (Israel time) to a 'YYYY-MM-DD' date: tomorrow = 1, whatever the hour. */
export const daysUntil = (d: string | null) => {
  if (!d) return null;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date()); // YYYY-MM-DD
  return Math.round((Date.parse(d.slice(0, 10)) - Date.parse(today)) / 86400000);
};

export function initials(name: string | null) {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  return (parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '');
}
