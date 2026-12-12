import { cookies } from "next/headers";
import { requests } from "../../../../lib/owner";
import { demoMode } from "../../../../lib/config";
import { getNamoID } from "../../../../lib/namoid";
import { go, readSession, setSessionCookie } from "../../../../lib/session";
import { createSession, memory } from "../../../../lib/store";
export async function GET(request: Request) {
  if (demoMode())
    return new Response("Real sign-in is disabled in demo mode", {
      status: 404,
    });
  return getNamoID().callback(request, {
    async onSuccess({ identity, tokens }) {
      const old = await readSession();
      if (old) memory.sessions.delete(old.id);
      const session = createSession(
        {
          userId: identity.sub,
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token,
          idToken: tokens.id_token,
        },
        tokens.expires_in ?? 900,
      );
      requests().claimOwner(session.userId);
      await setSessionCookie(session);
      const cookieJar = await cookies();
      const ownerReturn = cookieJar.get("wayfarer_after_login")?.value === "owner";
      cookieJar.delete("wayfarer_after_login");
      return go(ownerReturn ? "/owner" : "/");
    },
    onError: () => go("/?notice=login_failed"),
  });
}
