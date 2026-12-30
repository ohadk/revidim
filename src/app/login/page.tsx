import LoginForm from './LoginForm';

export const metadata = { title: 'כניסה – תיק לקוחות' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login') ? next : '/';
  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand"><span className="brand-mark">ר</span><div><strong>תיק לקוחות</strong><small>נתוני רבידים</small></div></div>
        <h1>כניסה למערכת</h1>
        <p className="muted">הזינו את פרטי המשתמש של הסוכנות</p>
        <LoginForm next={safeNext} />
        <p className="login-foot muted">🔒 המידע האישי מוצפן</p>
      </div>
    </div>
  );
}
