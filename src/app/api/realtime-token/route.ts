import { NextResponse } from "next/server";
import { z } from "zod";

import { env, hasOpenAIEnv, hasSupabaseEnv } from "@/lib/env";
import {
  buildRealtimeInstructions,
  buildStudentSessionContext,
  createPersonalizedSessionPlan,
} from "@/lib/student-context";
import { ADAPTIVE_COACHING_RULES, LANGUAGE_RULES, VOICE_LADDER_NOTE } from "@/lib/agent/coaching";
import { listPlaybooks, loadPlaybookContent, playbooksForSession } from "@/lib/agent/playbooks";
import { createClient } from "@/lib/supabase/server";
import type { PersonalizedSessionPlan } from "@/lib/types";

const requestSchema = z.object({
  currentPrompt: z.string().max(1000).optional(),
  sessionFocus: z.string().max(500).nullable().optional(),
  sessionPrompts: z.array(z.string().max(1000)).max(10).optional(),
  sessionTitle: z.string().max(140).optional(),
  // New coach (beta): apply the shared adaptive-coaching rules to live voice.
  adaptiveCoach: z.boolean().optional(),
});

export async function GET() {
  return createRealtimeToken({});
}

export async function POST(request: Request) {
  const parsed = requestSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid realtime session payload." }, { status: 400 });
  }

  return createRealtimeToken(parsed.data);
}

async function createRealtimeToken(sessionRequest: z.infer<typeof requestSchema>) {
  if (!hasOpenAIEnv()) {
    return NextResponse.json(
      { error: "OPENAI_API_KEY is not configured." },
      { status: 200 },
    );
  }

  let instructions =
    "You are Cultvr, a warm but concise college planning coach. Help the student talk through achievements, activities, goals, and next tasks. Do not claim to be a licensed counselor. Ask permission before suggesting durable updates to their workspace.";
  let questionPlan: PersonalizedSessionPlan | null = null;

  if (hasSupabaseEnv()) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const studentContext = await buildStudentSessionContext(supabase, user.id);
    const plan = createPersonalizedSessionPlan({
      context: studentContext,
      currentPrompt: sessionRequest.currentPrompt,
      defaultPrompts: sessionRequest.sessionPrompts,
      sessionFocus: sessionRequest.sessionFocus,
      sessionTitle: sessionRequest.sessionTitle ?? "Open college planning session",
    });

    instructions = buildRealtimeInstructions(plan, studentContext.adminInstructions);
    questionPlan = plan;

    // Playbooks the admin attached to this guided session (voice can't load
    // them mid-conversation, so they're included up front; at most two).
    const attached = playbooksForSession(await listPlaybooks(supabase), sessionRequest.sessionTitle).slice(0, 2);
    const loaded = await loadPlaybookContent(supabase, attached.map((p) => p.id));
    for (const p of loaded) {
      const name = attached.find((a) => a.id === p.id)?.name ?? "Playbook";
      instructions += `\n\nCOACHING PLAYBOOK "${name}" (from the program's counselors; follow it, and don't mention it to the student):\n${p.content.slice(0, 24_000)}`;
    }
  }

  instructions += `\n\n${LANGUAGE_RULES}`;

  if (sessionRequest.adaptiveCoach) {
    instructions += `\n\n${ADAPTIVE_COACHING_RULES}\n${VOICE_LADDER_NOTE}`;
  }

  const response = await fetch(
    "https://api.openai.com/v1/realtime/client_secrets",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.openaiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        session: {
          type: "realtime",
          model: env.openaiRealtimeModel,
          audio: {
            output: {
              voice: "alloy",
            },
          },
          instructions,
        },
      }),
    },
  );

  if (!response.ok) {
    return NextResponse.json(
      { error: await response.text() },
      { status: response.status },
    );
  }

  return NextResponse.json({ ...(await response.json()), instructions, questionPlan });
}
