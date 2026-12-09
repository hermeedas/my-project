// ─── KARIXO SERVER-SIDE CALLER RESOLUTION ─────────────────────────────────
// Every protected route derives the caller from the server-side session:
//   HttpOnly cookie → sessions table (SHA-256 hash lookup) → users table.
//
// The old client-constructible `karixo_token_{userId}_{ts}` format is no
// longer accepted: getCaller() validates against the sessions table, so a
// forged token (or a raw user id in the Authorization header) resolves to
// null → 401.
//
// All M4+ ownership/authorization layers consume this helper unchanged.

import { NextRequest } from "next/server";
import { validateSession, getSessionToken } from "./session-manager";

export interface Caller {
  id: string;
  role: string;
}

export async function getCaller(req: NextRequest): Promise<Caller | null> {
  const token = getSessionToken(req);
  if (!token) return null;

  const sessionUser = await validateSession(token);
  if (!sessionUser) return null;

  return { id: sessionUser.id, role: sessionUser.role };
}
