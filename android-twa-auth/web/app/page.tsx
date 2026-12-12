'use client';
import { useEffect, useState } from 'react';
type Session = { signedIn: boolean; issuer?: string; subject?: string; csrf?: string };
export default function Home() {
  const [session, setSession] = useState<Session>(), [error, setError] = useState(false);
  async function check() {
    setError(false);
    try {
      const response = await fetch('/namoid/session', { cache: 'no-store' });
      if (!response.ok) throw new Error();
      setSession(await response.json());
    } catch { setSession(undefined); setError(true); }
  }
  useEffect(() => { void check(); }, []);
  return <main><p>NamoID reference application</p><h1>{session?.signedIn ? 'You’re signed in' : 'Continue from the Android app'}</h1>
    {error ? <p role="alert">We couldn’t verify your session. Return to the Android app if signing in again is needed.</p> : !session ? <p>Checking your session…</p> : session.signedIn ? <>
      <p>Your web session is separate from your Android session.</p><dl><dt>Issuer</dt><dd>{session.issuer}</dd><dt>Subject</dt><dd>{session.subject}</dd></dl>
      <form method="post" action="/namoid/logout"><input type="hidden" name="csrf" value={session.csrf} /><button>Sign out of web</button></form>
    </> : <p>Open the Android example to sign in and continue here.</p>}
    <p><button onClick={() => void check()}>Check session</button></p>
  </main>;
}
