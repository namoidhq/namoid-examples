import Link from "next/link";
import { readSession } from "../../lib/session";
import { requests, ownerVerification } from "../../lib/owner";
import type { NamoIDVerification } from "@namoidhq/js/server";

export const metadata = {title:"Owner desk · Wayfarer",robots:{index:false,follow:false}};
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const carName = (car: string) => car === "city" ? "City hatchback" : "Trail SUV";
const dateTime = (value: number) => new Intl.DateTimeFormat("en-IN",{timeZone:"Asia/Kolkata",dateStyle:"medium",timeStyle:"short"}).format(value);
const label = (value: string) => value.charAt(0).toUpperCase()+value.slice(1);
export default async function Owner({searchParams}:{searchParams:Promise<{request?:string}>}) {
  const session = await readSession();
  const query = await searchParams;
  if (!session) return (
    <main className="owner-shell"><Link href="/" className="owner-brand">w. wayfarer ®</Link>
      <section className="owner-empty"><p className="eyebrow">OWNER DESK</p><h1>Your rental requests, in one place.</h1>
      <p>Sign in with the first NamoID account used in this example to view received licence details.</p>
      <form method="post" action="/api/auth/login"><input type="hidden" name="return_to" value="/owner"/><button className="primary">Sign in to owner desk ↗</button></form>
      <Link href="/">Back to the rental app</Link></section></main>
  );
  const repository = requests();
  if (!repository.claimOwner(session.userId)) return (
    <main className="owner-shell"><Link href="/" className="owner-brand">w. wayfarer ®</Link>
      <section className="owner-empty"><p className="eyebrow">OWNER DESK</p><h1>This account is a renter.</h1>
      <p>Only the first signed-in account for this application can open the owner desk.</p>
      <Link href="/">Return to your rental</Link></section></main>
  );
  const rows = repository.list();
  const selected = query.request ? repository.get(query.request) : rows[0] ?? null;
  let verification: NamoIDVerification | null = null;
  let unavailable = false;
  if (selected) {
    try { verification = await ownerVerification(selected); } catch { unavailable = true; }
  }
  const result = verification?.result;
  const completed = rows.filter(row=>row.status === "completed").length;
  return (
    <main className="owner-shell">
      <header className="owner-header"><Link href="/" className="owner-brand">w. wayfarer ®</Link>
        <nav><Link href="/owner">Refresh requests ↻</Link><Link href="/">Rental app ↗</Link></nav></header>
      <div className="owner-title"><div><p className="eyebrow">WAYFARER OWNER DESK</p><h1>Ready for the next journey.</h1>
        <p>Rental requests and licence details shared with your application.</p></div><span className="owner-badge">Owner access</span></div>
      <section className="owner-metrics" aria-label="Request overview">
        <div><span>Rental requests</span><strong>{rows.length}</strong></div>
        <div><span>Checks completed</span><strong>{completed}</strong></div>
        <div><span>Awaiting a result</span><strong>{rows.filter(row=>row.status==="pending"||row.status==="processing").length}</strong></div>
      </section>
      <p className="owner-policy">Example request records are retained for 24 hours. Licence details are fetched from NamoID and disappear when its result expires or is deleted. This desk does not approve rentals.</p>
      <div className="owner-grid">
        <section className="owner-list" aria-label="Rental requests"><h2>Rental requests <span>{rows.length}</span></h2>
          {rows.length===0 ? <div className="owner-empty"><h3>No rental requests yet.</h3><p>Requests appear here when a renter starts a licence check.</p><Link href="/">Start an example rental ↗</Link></div>
          : rows.map(row=><Link key={row.id} href={"/owner?request="+row.id} className={"owner-request "+(selected?.id===row.id?"selected":"")}>
            <div><strong>{carName(row.car)}</strong><span className={"owner-status "+(row.status==="completed"?"done":"")}>{label(row.status)}</span></div>
            <p>{row.pickup} → {row.dropoff}</p><small>{dateTime(row.createdAt)} · {row.mode==="demo"?"Synthetic demo":"Real DigiLocker"} · #{row.id.slice(0,8)}</small>
          </Link>)}
        </section>
        <section className="owner-detail" aria-label="Selected rental request">
          {!selected ? <div className="owner-empty"><h2>A request's details will appear here.</h2><p>Choose a rental request to inspect the details shared by its renter.</p></div>
          : <><p className="eyebrow">REQUEST #{selected.id.slice(0,8)}</p><h2>{carName(selected.car)}</h2>
            <dl className="owner-facts"><div><dt>Pickup</dt><dd>{selected.pickup}</dd></div><div><dt>Return</dt><dd>{selected.dropoff}</dd></div>
              <div><dt>Verification</dt><dd>{label(verification?.status??selected.status)}</dd></div><div><dt>Received</dt><dd>{dateTime(selected.createdAt)}</dd></div></dl>
            {unavailable ? <div className="owner-message">NamoID is temporarily unavailable. Refresh to fetch the current licence result.</div>
            : result ? <><div className="owner-person"><span>LICENCE DETAILS RECEIVED</span><h3>{result.holder_name}</h3><p>{result.licence_number_masked}</p></div>
              <dl className="owner-facts"><div><dt>Issuer</dt><dd>{result.issuer}</dd></div><div><dt>Issued on</dt><dd>{result.issued_on||"Not provided"}</dd></div>
                <div><dt>Document source</dt><dd>Checked</dd></div><div><dt>Download integrity</dt><dd>Checked</dd></div>
                <div><dt>Validity dates</dt><dd>{result.checks.expiry==="valid"?"Current":result.checks.expiry==="expired"?"Expired · review needed":"Unknown · review needed"}</dd></div>
                <div><dt>Issuer signature</dt><dd>{result.checks.issuer_signature==="passed"?"Checked":result.checks.issuer_signature==="not_present"?"Not present":"Not verified"}</dd></div>
              </dl>
              <h3 className="owner-subheading">Validity periods</h3>{result.validity_periods.map((period,i)=><div className="owner-period" key={i}><strong>{period.kind}</strong><span>{period.valid_from||"Not provided"} → {period.expires_on||"Not provided"}</span></div>)}
              <p className="owner-note">These document checks do not establish live suspension status, biometric identity, or driving eligibility. The rental team must review the request.</p>
            </> : <div className="owner-message">{verification?.status==="completed"?"Licence details have expired or been deleted.":verification?.error_code?"The check ended without licence details. Error: "+verification.error_code:"No licence details have been shared for this request yet."}</div>}
          </>}
        </section>
      </div>
    </main>
  );
}
