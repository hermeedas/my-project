import { NextRequest, NextResponse } from "next/server";
import { karixoAgent } from "@/core/agent/KarixoAgentCore";
import { getCaller } from "../../_lib/session";
import { enforceRateLimit } from "../../_lib/rate-limit";
import { RATE_LIMITS } from "@/core/security/rateLimiter";

export async function POST(req: NextRequest) {
  try {
    const { query } = await req.json();
    if (!query || typeof query !== "string" || query.trim().length === 0) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "متن جستجو الزامی است" },
        { status: 400 }
      );
    }

    const caller = await getCaller(req);

    // Public endpoint (works before signup) — bound the cost per caller.
    const limited = await enforceRateLimit(req, "agent:search", RATE_LIMITS.agentSearch, caller?.id);
    if (limited) return limited;

    const result = await karixoAgent.parseAndSearch(query, caller?.id);

    return NextResponse.json({
      success: true,
      message: "نتایج جستجوی هوشمند آماده است",
      data: result,
    });
  } catch (err) {
    console.error("[api/agent/search] failed:", err);
    return NextResponse.json(
      { error: "AGENT_SEARCH_ERROR", message: "خطا در پردازش جستجوی هوشمند" },
      { status: 500 }
    );
  }
}
