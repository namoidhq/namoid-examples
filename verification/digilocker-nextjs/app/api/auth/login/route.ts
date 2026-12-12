import { cookies } from "next/headers";
import { appUrl } from "../../../../lib/config";
import { requests } from "../../../../lib/owner";
import { demoMode } from "../../../../lib/config";
import { getNamoID } from "../../../../lib/namoid";
import {
  go,
  readSession,
  sameOrigin,
  setSessionCookie,
  rejected,
} from "../../../../lib/session";
import { createSession, memory, randomSecret } from "../../../../lib/store";
export async function POST(request: Request) {
  if (!sameOrigin(request)) return rejected();
  const data = await request.formData();
  const ownerReturn = data.get("return_to") === "/owner";
  const cookieJar = await cookies();
  if (ownerReturn) cookieJar.set("wayfarer_after_login","owner",{
    httpOnly:true,secure:appUrl().startsWith("https:"),sameSite:"lax",path:"/",maxAge:600,
  });
  else cookieJar.delete("wayfarer_after_login");
  if (!demoMode()) return getNamoID().login();
  const old = await readSession();
  if (old) memory.sessions.delete(old.id);
  const session = createSession(
    { userId: "synthetic-renter", accessToken: randomSecret() },
    1800,
  );
  requests().claimOwner(session.userId);
  await setSessionCookie(session);
  return go(ownerReturn ? "/owner" : "/");
}
