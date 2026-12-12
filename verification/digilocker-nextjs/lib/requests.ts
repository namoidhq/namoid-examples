import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export type RentalRequest = {
  id: string;
  verificationId: string;
  userId: string | null;
  car: "city" | "trail";
  pickup: string;
  dropoff: string;
  createdAt: number;
  expiresAt: number;
  status: string;
  mode: "demo" | "real";
};
const columns = "id, verification_id AS verificationId, user_id AS userId, car, pickup, dropoff, created_at AS createdAt, expires_at AS expiresAt, status, mode";
export class RequestRepository {
  private db: DatabaseSync;
  private scope: string;
  constructor(path: string, scope: string) {
    this.scope = scope;
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS wayfarer_owners (scope TEXT PRIMARY KEY, user_id TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS rental_requests (" +
      "id TEXT PRIMARY KEY, scope TEXT NOT NULL, verification_id TEXT NOT NULL, user_id TEXT," +
      "car TEXT NOT NULL, pickup TEXT NOT NULL, dropoff TEXT NOT NULL, created_at INTEGER NOT NULL," +
      "expires_at INTEGER NOT NULL, status TEXT NOT NULL, mode TEXT NOT NULL, UNIQUE(scope, verification_id));" +
      "CREATE INDEX IF NOT EXISTS rental_requests_scope_created ON rental_requests(scope, created_at);"
    );
  }
  claimOwner(userId: string): boolean {
    this.db.prepare("INSERT OR IGNORE INTO wayfarer_owners(scope,user_id) VALUES (?,?)").run(this.scope,userId);
    return this.isOwner(userId);
  }
  isOwner(userId: string): boolean {
    const row = this.db.prepare("SELECT user_id FROM wayfarer_owners WHERE scope=?").get(this.scope);
    return Boolean(row && row.user_id === userId);
  }
  prune(now = Date.now()): void {
    this.db.prepare("DELETE FROM rental_requests WHERE expires_at<=?").run(now);
  }
  save(input: Omit<RentalRequest,"id"|"createdAt"|"expiresAt">, now = Date.now()): RentalRequest {
    this.prune(now);
    this.db.prepare(
      "INSERT OR IGNORE INTO rental_requests(id,scope,verification_id,user_id,car,pickup,dropoff,created_at,expires_at,status,mode) VALUES (?,?,?,?,?,?,?,?,?,?,?)"
    ).run(randomUUID(),this.scope,input.verificationId,input.userId,input.car,input.pickup,input.dropoff,now,now+86400000,input.status,input.mode);
    return this.byVerification(input.verificationId)!;
  }
  byVerification(id: string): RentalRequest | null {
    return (this.db.prepare("SELECT "+columns+" FROM rental_requests WHERE scope=? AND verification_id=?").get(this.scope,id) as RentalRequest | undefined) ?? null;
  }
  get(id: string): RentalRequest | null {
    this.prune();
    return (this.db.prepare("SELECT "+columns+" FROM rental_requests WHERE scope=? AND id=?").get(this.scope,id) as RentalRequest | undefined) ?? null;
  }
  list(): RentalRequest[] {
    this.prune();
    return this.db.prepare("SELECT "+columns+" FROM rental_requests WHERE scope=? ORDER BY created_at DESC LIMIT 100").all(this.scope) as RentalRequest[];
  }
  update(verificationId: string, userId: string | null, status: string): void {
    this.db.prepare("UPDATE rental_requests SET status=? WHERE scope=? AND verification_id=? AND user_id IS ?").run(status,this.scope,verificationId,userId);
  }
  close(): void { this.db.close(); }
}
