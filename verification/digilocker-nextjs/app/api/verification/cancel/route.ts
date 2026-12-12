import { requests } from "../../../../lib/owner";
import { verifications } from "../../../../lib/namoid";
import { authorizedForm, go, rejected } from "../../../../lib/session";
export async function POST(request: Request) {
  const auth = await authorizedForm(request);
  if (!auth) return rejected();
  const { session } = auth;
  // The session supplies the ID; the browser cannot choose another renter's ID.
  if (!session.verificationId) return go("/");
  try {
    const result = await verifications(session).cancel(session.verificationId);
    requests().update(result.id,session.userId,result.status);
    if (session.pending) session.pending.returned = true;
    return go("/?notice=cancelled");
  } catch {
    return go("/?notice=verification_unavailable");
  }
}
