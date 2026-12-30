import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCustomerFull } from '../../../lib/customers';
import { SUBTYPES, CUSTOMER_STATUS, STATUS_REASON, PRODUCT_TYPES, fmtDate, initials, subtypeLabel, type ProductType } from '../../../lib/labels';
import Tabs from '../../../components/Tabs';
import DocViewer from '../../../components/DocViewer';
import { ElementaryCard, LifeCard } from '../../../components/ProductCards';
import CloudActions from '../../../components/CloudActions';
import { listTasks } from '../../../lib/tasks';
import { q } from '../../../lib/db';

export const dynamic = 'force-dynamic';

const intl = (p: string) => { const d = p.replace(/\D/g, ''); return d.startsWith('0') ? '972' + d.slice(1) : d; };
const isMobile = (p: string) => /^05\d{8}$/.test(p.replace(/\D/g, ''));

function KV({ items }: { items: [string, React.ReactNode][] }) {
  const shown = items.filter(([, v]) => v != null && v !== '' && v !== false);
  return shown.length ? <dl className="kv">{shown.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> : <div className="empty-state">אין נתונים</div>;
}

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getCustomerFull(Number(id));
  if (!data) notFound();
  const { customer: c, policies, life_policies, documents, claims, notes, communications, contacts, recent_activity } = data;
  const st = CUSTOMER_STATUS[c.status] ?? CUSTOMER_STATUS.inactive;
  const docs = documents.filter((d: any) => !d.is_deleted);
  const live = policies.filter((p: any) => p.status !== 'deleted');
  const docCounts: Record<string, number> = {};
  for (const d of docs) if (d.policy_key) docCounts[d.policy_key] = (docCounts[d.policy_key] ?? 0) + 1;
  // label of every policy, for the documents tab
  const policyLabels: Record<string, string> = {};
  for (const p of live) policyLabels[p.policy_key] = `${subtypeLabel(p.subtype, p.product_type)} · ${p.company_name ?? ''} · ${p.policy_number}${p.end_date ? ` (עד ${fmtDate(p.end_date)})` : ''}`;
  for (const l of life_policies) policyLabels[l.policy_key] = `${subtypeLabel(l.subtype, l.product_type)} · ${l.company_name ?? ''} · ${l.policy_number}`;
  const today = new Date().toISOString().slice(0, 10);
  const [{ n: openTasks }] = await q<{ n: number }>(`SELECT count(*)::int n FROM agency_tasks WHERE lak_num = $1 AND status = 'open'`, [c.lak_num]);
  const companies = await q<{ code: number; name: string }>(`SELECT code, name FROM companies WHERE NOT is_quote ORDER BY name`);
  const pendingPolicies = (await listTasks('open', c.lak_num)).filter((t) => t.kind === 'policy_new');
  const policyOptions = [...live.filter((p: any) => p.status === 'active'), ...life_policies].map((p: any) => ({ key: p.policy_key, number: p.policy_number, label: policyLabels[p.policy_key] }));
  const unknownOpen = life_policies.filter((l: any) => l.status === 'unknown' && (!l.expected_end_date || l.expected_end_date >= today));

  const phones = ([['נייד', c.phone_mobile], ['נייד 2', c.phone_mobile2], ['נייד 3', c.phone_mobile3], ['בית', c.phone_home], ['בית 2', c.phone_home2],
    ['עבודה', c.phone_work], ['עבודה 2', c.phone_work2]] as [string, string | null][]).filter((x): x is [string, string] => !!x[1]);

  // group products by type; within a type: active → unknown → rest
  const rank = (s: string) => ({ active: 0, unknown: 1 } as Record<string, number>)[s] ?? 2;
  const byType = (t: ProductType) => ({
    elem: live.filter((p: any) => p.product_type === t).sort((a: any, b: any) => rank(a.status) - rank(b.status) || (b.end_date ?? '').localeCompare(a.end_date ?? '')),
    life: life_policies.filter((l: any) => l.product_type === t).sort((a: any, b: any) => rank(a.status) - rank(b.status) || (b.start_date ?? '').localeCompare(a.start_date ?? '')),
  });

  const currentCount = (t: ProductType) => { const { elem, life } = byType(t);
    return elem.filter((p: any) => p.status === 'active').length + life.filter((l: any) => l.status === 'active' || (l.status === 'unknown' && (!l.expected_end_date || l.expected_end_date >= today))).length; };
  const productsPanel = (onlyCurrent: boolean) => (
    <>
      {pendingPolicies.length > 0 && (
        <section className="type-section">
          <div className="type-title"><h2>נוספו באתר · ממתינות להזנה ברבידים</h2><a className="muted small" href={`/tasks?customer=${c.lak_num}`}>לכרטיסים ←</a></div>
          <div className="products">{pendingPolicies.map((t) => (
            <div key={t.id} className="card product pending-policy">
              <div className="row" style={{ justifyContent: 'space-between' }}><b>{SUBTYPES[t.payload.subtype]?.icon} {t.payload.subtype_label}</b>
                <span className="pill tone-amber">ממתינה לרבידים</span></div>
              <div className="muted small">{t.payload.company_name ?? ''} · פוליסה <span className="ltr">{t.payload.policy_number}</span></div>
              {(t.payload.start_date || t.payload.end_date) && <div className="small">{fmtDate(t.payload.start_date)} – {fmtDate(t.payload.end_date)}</div>}
              {t.payload.premium && <div className="small">פרמיה ₪{t.payload.premium}</div>}
              <div className="muted small">נוספה ע"י {t.created_by} · {new Date(t.created_at).toLocaleDateString('he-IL')}</div>
            </div>))}</div>
        </section>)}
      {(Object.keys(PRODUCT_TYPES) as ProductType[]).sort((a, b) => currentCount(b) - currentCount(a)).map((t) => {
        const { elem, life } = byType(t);
        const isCurrent = (s: string, end?: string) => s === 'active' || (s === 'unknown' && (!end || end >= today));
        const cur = [...elem.filter((p: any) => isCurrent(p.status)), ...life.filter((l: any) => isCurrent(l.status, l.expected_end_date))];
        const past = [...elem.filter((p: any) => !isCurrent(p.status)), ...life.filter((l: any) => !isCurrent(l.status, l.expected_end_date))];
        if (!cur.length && !past.length) return null;
        const card = (x: any) => ('policy_key' in x && x.policy_key.startsWith('L:') ? <LifeCard key={x.policy_key} l={x} docCount={docCounts[x.policy_key]} /> : <ElementaryCard key={x.policy_key} p={x} docCount={docCounts[x.policy_key]} />);
        return (
          <section key={t} className={`type-section t-${t}`}>
            <div className="type-title"><span className="typedot" /><h2>{PRODUCT_TYPES[t].he}</h2>
              <span className="muted">{cur.length} פעילים / לבדיקה · {past.length} הסתיימו</span></div>
            {cur.length > 0 && <div className="products">{cur.map(card)}</div>}
            {past.length > 0 && (onlyCurrent
              ? <details><summary className="small" style={{ color: 'var(--accent)', cursor: 'pointer' }}>הצג {past.length} פוליסות שהסתיימו</summary>
                  <div className="products" style={{ marginTop: 10 }}>{past.map(card)}</div></details>
              : <div className="products">{past.map(card)}</div>)}
          </section>);
      })}
      {!live.length && !life_policies.length && <div className="empty-state">ללקוח זה אין פוליסות ברבידים</div>}
    </>
  );

  const notesList = (items: any[]) => items.length ? (
    <ul className="timeline">{items.map((n: any) => (
      <li key={n.id}><time>{fmtDate(n.note_date ?? n.written_date)}</time>
        <div><div className="text">{n.text}</div>
          <div className="meta">{n.user_name && <span>👤 {n.user_name}</span>}{n.kind_label && <span>{n.kind_label}</span>}
            {n.status_label && <span>{n.status_label}</span>}{n.policy_number && <span>פוליסה <span className="ltr">{n.policy_number}</span></span>}
            {n.is_done && <span>✓ טופל</span>}
            {n.origin === 'cloud' && <span className="pill tone-blue">נוסף באתר{n.created_by ? ` ע"י ${n.created_by}` : ''}</span>}</div></div></li>))}</ul>
  ) : <div className="empty-state">אין הערות</div>;

  return (
    <>
      <div className="small" style={{ marginBottom: 10 }}><Link href="/customers">→ חזרה ללקוחות</Link></div>

      <div className="card">
        <div className="profile">
          <div className="profile-top">
            <span className="avatar">{initials(c.full_name)}</span>
            <div className="profile-id">
              <div className="row"><h1>{c.full_name ?? '(ללא שם)'}</h1>
                <span className={`pill pill-${c.status}`} title={st.hint}>{st.he}</span>
                <span className="muted small">{STATUS_REASON[c.status_reason]}</span>
                {c.is_deleted && <span className="pill tone-red">בוטל ברבידים</span>}
                {c.is_vip && <span className="pill tone-blue">VIP</span>}
                {c.source === 'policy_only' && <span className="pill tone-amber" title="הלקוח חסר בטבלת הלקוחות ברבידים ונבנה מנתוני הפוליסה">נבנה מפוליסה</span>}
              </div>
              <div className="profile-meta">
                <span>מס' לקוח {c.lak_num}</span>{c.id_number && <span>ת.ז {c.id_number}</span>}
                {c.birth_date && <span>נולד/ה {fmtDate(c.birth_date)}</span>}{c.created_date && <span>לקוח מ-{fmtDate(c.created_date)}</span>}
                {c.agent_name && <span>סוכן: {c.agent_name}</span>}<span>פעילות אחרונה {fmtDate(c.last_activity_date)}</span>
              </div>
            </div>
            <div className="profile-actions">
              <a className="btn ghost sm" href={`/api/customers/${c.lak_num}`} target="_blank">{'{ }'} JSON</a>
              <a className="btn ghost sm" href={`/api/export/workbook?q=${c.lak_num}`}>⇩ Excel</a>
            </div>
          </div>
          <div className="contact-strip">
            {phones.map(([label, p]) => (
              <span key={label} className="row" style={{ gap: 4 }}>
                <a className="contact" href={`tel:${p}`}><small>{label}</small><span className="ltr">{p}</span></a>
                {isMobile(p) && <a className="contact" href={`https://wa.me/${intl(p)}`} target="_blank" title="וואטסאפ">💬</a>}
              </span>))}
            {c.email && <a className="contact" href={`mailto:${c.email}`}><small>אימייל</small><span className="ltr">{c.email}</span></a>}
            {(c.address || c.city) && <span className="contact"><small>כתובת</small>{[c.address, c.city].filter(Boolean).join(', ')}</span>}
            {!phones.length && !c.email && <span className="muted small">אין פרטי קשר</span>}
          </div>
        </div>
        <div className="stats">
          <div><b>{c.active_policy_count}</b><span>פוליסות אלמנטריות בתוקף</span></div>
          <div><b>{life_policies.length}</b><span>פוליסות חיים / פנסיה</span></div>
          <div><b>{docs.length}</b><span>מסמכים</span></div>
          <div><b>{claims.length}</b><span>תביעות</span></div>
          <div><b>{notes.length}</b><span>הערות</span></div>
        </div>
      </div>

      <CloudActions lak={c.lak_num} openTasks={openTasks} policies={policyOptions} companies={companies}
        customer={{ phone_mobile: c.phone_mobile, phone_mobile2: c.phone_mobile2, phone_home: c.phone_home, phone_work: c.phone_work,
          email: c.email, address: c.address, city: c.city, zip: c.zip }} />

      {unknownOpen.length > 0 && (
        <div className="alert" style={{ marginTop: 14 }}>
          <span aria-hidden>⚠️</span>
          <div><b>{unknownOpen.length === 1 ? 'פוליסת חיים/פנסיה אחת ממתינה לבדיקה.' : `${unknownOpen.length} פוליסות חיים/פנסיה ממתינות לבדיקה.`}</b> רבידים לא עודכן מאז 2010 – בדקו מול החברה / הר הביטוח וסמנו בכל פוליסה אם היא פעילה.</div>
        </div>)}

      <Tabs tabs={[
        { id: 'overview', label: 'מוצרים', count: live.length + life_policies.length, content: productsPanel(true) },
        { id: 'documents', label: 'מסמכים', count: docs.length, content: <DocViewer docs={docs} policyLabels={policyLabels} contact={{ name: c.full_name, mobile: c.phone_mobile ?? c.phone_mobile2 ?? null, email: c.email }} /> },
        { id: 'claims', label: 'תביעות', count: claims.length, content: claims.length ? (
          <div className="card table-wrap"><table>
            <thead><tr><th>תביעה</th><th>חברה</th><th>פוליסה</th><th>אירוע</th><th>נפתחה</th><th>סטטוס</th><th className="num">סכום</th><th>מוסך / שמאי</th><th>פרטים</th></tr></thead>
            <tbody>{claims.map((t: any) => (
              <tr key={t.id}><td>{t.claim_number}{t.company_claim && <div className="muted small"><span className="ltr">{t.company_claim}</span></div>}</td><td>{t.company_name}</td>
                <td className="ltr">{t.policy_number}</td><td>{fmtDate(t.event_date)}</td><td>{fmtDate(t.open_date)}</td>
                <td>{t.status_label ?? '—'}</td><td className="num">{t.amount ? '₪' + Number(t.amount).toLocaleString('he-IL') : '—'}</td>
                <td className="small">{[t.garage, t.appraiser].filter(Boolean).join(' / ')}</td>
                <td className="small" style={{ whiteSpace: 'pre-wrap', maxWidth: 320 }}>{t.description}</td></tr>))}</tbody></table></div>
        ) : <div className="empty-state">אין תביעות</div> },
        { id: 'notes', label: 'הערות ומשימות', count: notes.length, content: <div className="card">{notesList(notes)}</div> },
        { id: 'details', label: 'פרטים אישיים', content: (
          <div className="stack">
            <div className="card card-pad"><h2 style={{ marginBottom: 14 }}>פרטים</h2><KV items={[
              ['כתובת', [c.address, c.city, c.zip].filter(Boolean).join(', ')],
              ['כתובת למכתבים', [c.mail_name, c.mail_address, c.mail_city, c.mail_zip].filter(Boolean).join(', ')],
              ['פקס', c.fax], ['אתר', c.website], ['מקצוע', c.profession], ['מקום עבודה', [c.workplace, c.work_address].filter(Boolean).join(', ')],
              ['רישיון נהיגה', c.driving_license && [c.driving_license.number, fmtDate(c.driving_license.date)].filter(Boolean).join(' · ')],
              ['בן/בת זוג', c.spouse && <>{[c.spouse.name, c.spouse.id_number && `ת.ז ${c.spouse.id_number}`, c.spouse.birth_date && fmtDate(c.spouse.birth_date)].filter(Boolean).join(' · ')}
                {c.spouse.customer_number && <> · <Link href={`/customers/${c.spouse.customer_number}`}>תיק לקוח {c.spouse.customer_number}</Link></>}</>],
              ['ילדים', c.children?.map((k: any) => [k.name, k.birth && fmtDate(k.birth)].filter(Boolean).join(' ')).join(', ')],
              ['חשבונות בנק', c.bank_accounts?.map((b: any) => [b.bank_name ?? (b.bank && `בנק ${b.bank}`), b.branch && `סניף ${b.branch}`, b.account && `חשבון ${b.account}`].filter(Boolean).join(' ')).join(' | ')],
            ]} />
            {c.remarks && <><h3 style={{ margin: '18px 0 6px' }}>הערות כלליות</h3><div style={{ whiteSpace: 'pre-wrap' }}>{c.remarks}</div></>}</div>
            {contacts.length > 0 && <div className="card"><div className="card-head"><h2>אנשי קשר נוספים</h2></div><div className="table-wrap"><table>
              <thead><tr><th>שם</th><th>נייד</th><th>בית</th><th>עבודה</th><th>אימייל</th><th>הערה</th></tr></thead>
              <tbody>{contacts.map((k: any) => (<tr key={k.id}><td>{k.name}</td><td className="ltr">{k.phone_mobile}</td><td className="ltr">{k.phone_home}</td>
                <td className="ltr">{k.phone_work}</td><td>{k.email}</td><td>{k.remarks}</td></tr>))}</tbody></table></div></div>}
          </div>) },
        { id: 'comms', label: 'מיילים ופקסים', count: communications.length, content: communications.length ? (
          <div className="msg-list">{communications.map((m: any) => (
            <details key={m.id} className={'msg card' + (m.is_deleted ? ' msg-deleted' : '')}>
              <summary>
                <span className="msg-kind">{m.channel === 'fax' ? '📠 פקס' : '✉️ מייל'}</span>
                <span className="msg-subject">{m.subject || <span className="muted">(ללא נושא)</span>}</span>
                <span className="msg-preview muted">{m.body ? m.body.replace(/\s+/g, ' ').slice(0, 90) : 'אין תוכן'}</span>
                <span className="msg-date muted">{fmtDate(m.sent_date)}</span>
              </summary>
              <div className="msg-meta muted">
                {m.sender && <span>מאת: {m.sender}</span>}
                {m.recipient && <span>אל: {m.recipient}</span>}
                {m.policy_number && <span>פוליסה: <span className="ltr">{m.policy_number}</span></span>}
                {m.claim_number && <span>תביעה: {m.claim_number}</span>}
                {m.attachment && <span>קובץ מצורף: <span className="ltr">{m.attachment}</span></span>}
                {m.is_deleted && <span className="badge">נמחק ברבידים</span>}
              </div>
              {m.body ? <div className="msg-body">{m.body}</div> : <div className="muted">אין תוכן להודעה זו</div>}
              {m.remarks && <div className="msg-body msg-remarks"><strong>הערות: </strong>{m.remarks}</div>}
            </details>))}</div>
        ) : <div className="empty-state">אין תכתובות</div> },
        { id: 'activity', label: 'יומן פעילות', count: recent_activity.length, content: (
          <div className="card table-wrap"><table className="small"><thead><tr><th>תאריך</th><th>שעה</th><th>פעולה</th><th>משתמש</th><th>פרטים</th></tr></thead>
            <tbody>{recent_activity.map((a: any, i: number) => (<tr key={i}><td>{fmtDate(a.at_date)}</td><td>{a.at_time}</td><td>{a.op}</td><td>{a.user_id}</td><td>{a.params}</td></tr>))}</tbody></table></div>) },
      ]} />
    </>
  );
}
