import { NextResponse } from "next/server";
import { clearSpotifyCookies } from "@/lib/cookies";
import { requestOrigin } from "@/lib/requestOrigin";

export const dynamic = "force-dynamic";

export async function POST() {
  await clearSpotifyCookies();
  return NextResponse.json({ ok: true });
}

export async function GET(req: Request) {
  await clearSpotifyCookies();
  return NextResponse.redirect(`${requestOrigin(req)}/`);
}
