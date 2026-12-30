import { subtypeLabel, SUBTYPES } from '../lib/labels';

type P = { subtype: string; type: string; state: 'active' | 'unknown' | 'past'; n: number };
const STATE_TITLE = { active: 'בתוקף / פעיל', unknown: 'סטטוס לא ידוע – לבדיקה', past: 'הסתיים' };

/** Compact product summary: active first, then unknown, then up to 3 past. */
export default function ProductChips({ products, max = 6 }: { products: P[] | null; max?: number }) {
  if (!products?.length) return <span className="muted small">ללא מוצרים</span>;
  const shown = products.slice(0, max);
  return (
    <span className="chips">
      {shown.map((p, i) => (
        <span key={i} className={`chip ${p.state} t-${p.type}`} title={`${subtypeLabel(p.subtype, p.type)} – ${STATE_TITLE[p.state]}`}>
          {p.state !== 'unknown' && <span className="typedot" />}
          {SUBTYPES[p.subtype]?.icon && <span aria-hidden>{SUBTYPES[p.subtype].icon}</span>}
          {subtypeLabel(p.subtype, p.type)}{p.state === 'unknown' && ' ?'}{p.n > 1 && <span className="n">×{p.n}</span>}
        </span>
      ))}
      {products.length > max && <span className="chip past">+{products.length - max}</span>}
    </span>
  );
}
