import { NextRequest, NextResponse } from "next/server";
import { requireCallerUser } from "../../_lib/slice";
import { aiService } from "@/core/services/aiService";

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  try {
    const { categoryId, description, city } = await req.json();
    if (!categoryId || !description) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "دسته‌بندی و توضیحات الزامی هستند" },
        { status: 400 }
      );
    }
    const estimate = await aiService.estimatePrice({ categoryId, description, city });
    return NextResponse.json(
      {
        success: estimate.available,
        data: estimate,
        message: estimate.message,
      },
      { status: estimate.available ? 200 : 503 }
    );
  } catch {
    return NextResponse.json(
      { error: "AI_ERROR", message: "خطا در برآورد قیمت" },
      { status: 500 }
    );
  }
}
