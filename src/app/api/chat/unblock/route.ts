import { NextRequest } from "next/server";
import { changeChatBlock } from "../../_lib/chat-block";

export function POST(req: NextRequest) { return changeChatBlock(req, false); }
