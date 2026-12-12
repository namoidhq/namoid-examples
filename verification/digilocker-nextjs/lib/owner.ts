import "server-only";
import { chmodSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { NamoIDVerification } from "@namoidhq/js/server";
import { demoMode, required } from "./config";
import { getNamoID } from "./namoid";
import { RequestRepository, type RentalRequest } from "./requests";
import { memory, type AppSession } from "./store";

const globals = globalThis as typeof globalThis & { wayfarerRepositories?: Map<string,RequestRepository> };
export function requests(): RequestRepository {
  const scope = demoMode() ? "demo" : required("NAMOID_CLIENT_ID");
  const folder = resolve(process.env.WAYFARER_DATA_DIR || ".wayfarer");
  const key = folder + "|" + scope;
  const repositories = (globals.wayfarerRepositories ??= new Map());
  let repository = repositories.get(key);
  if (!repository) {
    mkdirSync(folder,{recursive:true,mode:0o700});
    chmodSync(folder,0o700);
    const path = resolve(folder,"requests.sqlite");
    repository = new RequestRepository(path,scope);
    chmodSync(path,0o600);
    repositories.set(key,repository);
  }
  return repository;
}
export function trackRequest(session: AppSession, value: NamoIDVerification): void {
  if (!session.trip) return;
  requests().save({
    verificationId:value.id,userId:session.userId,...session.trip,status:value.status,
    mode:demoMode() ? "demo" : "real",
  });
}
export async function ownerVerification(row: RentalRequest): Promise<NamoIDVerification | null> {
  let value: NamoIDVerification | undefined;
  if (row.mode === "demo") value = memory.demo.get(row.verificationId)?.value;
  else value = await getNamoID().verifications.get(row.verificationId);
  if (!value || value.id !== row.verificationId) return null;
  // Never keep or return a result past NamoID's retention/deletion boundary.
  if (value.result && (!value.result_expires_at || !Number.isFinite(Date.parse(value.result_expires_at)) || Date.parse(value.result_expires_at)<=Date.now())) {
    value = {...value,result:null};
  }
  requests().update(row.verificationId,row.userId,value.status);
  return value;
}
