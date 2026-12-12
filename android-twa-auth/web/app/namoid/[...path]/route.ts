import { getRuntime } from "../../../lib/runtime.mjs";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return getRuntime().handler(request); }
export async function POST(request: Request) { return getRuntime().handler(request); }
