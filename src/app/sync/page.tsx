import { getSyncStatus } from '../../lib/sync';
import SyncProgress from './SyncProgress';

export const dynamic = 'force-dynamic';

export default async function SyncPage() {
  const initial = await getSyncStatus();
  return (
    <>
      <div className="page-head"><div><h1>סנכרון מסמכים</h1>
        <p className="muted">העלאת המסמכים המוצפנים לענן ושיוך המסמכים לפוליסות. מתעדכן אוטומטית.</p></div></div>
      <SyncProgress initial={initial} />
    </>
  );
}
