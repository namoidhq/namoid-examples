import type { ReactNode } from 'react';
export const metadata = { title: 'NamoID Android sign-in example', description: 'Native Android and TWA authentication reference integration' };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body style={{ fontFamily: 'system-ui', maxWidth: 720, margin: '3rem auto', padding: '0 1.5rem', lineHeight: 1.6 }}>{children}</body></html>;
}
