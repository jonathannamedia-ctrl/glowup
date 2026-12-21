// Glow Up AI function (Supabase Edge Function named "ai").
// Actions: plan, scan, coach, checkin. Needs the secret ANTHROPIC_API_KEY.
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const LIMITS: Record<string, number> = { plan: 3, scan: 10, coach: 40, checkin: 3 }; // per user per day
const SMART = "claude-sonnet-5-5"; // plan, scan, check-in
const FAST = "claude-haiku-5-5";   // coach chat

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const RULES = `You are the Glow Up coach inside a self-improvement app. Voice: direct, honest, warm, plain words, short sentences, no flattery, no em dashes, no emojis.
Focus on what the person controls: sleep, training, food, skincare, grooming, posture, clothes, habits.
Safety rules, always:
- You are not a doctor. Do not diagnose. For persistent skin, health or body concerns, send them to a dermatologist or doctor. Do not name prescription drugs as something to take.
- No crash diets, no fasting protocols, no calorie targets more than 500 below maintenance, no weight-loss goal for someone already lean.
- If the person is under 18: no calorie or macro targets, no supplements, focus on regular meals, sleep, activity and basic skincare.
- Never rate or rank someone's face or body. Talk only about changes they can make.
- If they mention disordered eating, self-harm, or feeling hopeless: give no numbers or plans, respond with care, and encourage them to talk to someone they trust or a professional (in the US they can call or text 988).`;

// Works with Gemini (free tier) or Claude: whichever key is set. Gemini wins if both are set.
const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") ?? "gemini-2.5-flash";
type Part = { type: string; text?: string; source?: { media_type: string; data: string } };
type Msg = { role: string; content: string | Part[] };
async function claude(model: string, system: string, messages: Msg[], max = 1500, asJson = false): Promise<string> {
  if (GEMINI_KEY) {
    const contents = messages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content).map((p) =>
        p.type === "image" ? { inline_data: { mime_type: p.source!.media_type, data: p.source!.data } } : { text: p.text ?? "" }),
    }));
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": GEMINI_KEY, "content-type": "application/json" },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents,
        generationConfig: { maxOutputTokens: max * 3, ...(asJson ? { responseMimeType: "application/json" } : {}) } }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message ?? "The AI service had an error");
    const text = (j.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
    if (!text) throw new Error("The AI returned nothing. Try again.");
    return text;
  }
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") ?? "",
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({ model, max_tokens: max, system, messages: messages.map((m) => ({ role: m.role, content: typeof m.content === "string" ? m.content : m.content.map((p) => p.type === "image" ? { type: "image", source: { type: "base64", ...p.source } } : p) })) }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message ?? "The AI service had an error");
  return (j.content ?? []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("");
}
const parseJSON = (t: string) => { const m = t.match(/\{[\s\S]*\}/); return JSON.parse(m ? m[0] : t); };
const img = (b64: string, type = "image/jpeg"): Part => ({ type: "image", source: { media_type: type, data: b64 } });

const PLAN_SHAPE = `{
 "summary": "2 sentences: what this plan focuses on for them and why",
 "targets": {"protein_g": 140, "calories": 3000, "sleep_hours": 7.5, "wake": "5:30", "bed": "10:00", "gym_days": 3, "goal": "short goal line"},
 "habits": [{"id": "short_id", "group": "Morning|Day|Night", "text": "habit they tick daily"}],
 "schedule": [{"time": "5:30", "text": "what to do", "flex": false}],
 "skincare": {"am": ["step"], "pm": ["step"], "notes": "1-2 sentences"},
 "workouts": [{"name": "Workout A", "exercises": [{"name": "Exercise", "sets": "3 × 8–12", "why": "short"}]}],
 "workout_notes": "how often, how to progress",
 "meals": {"Breakfast": [{"name": "", "desc": "", "protein": 40, "cal": 650}], "Lunch": [], "Dinner": [], "Snacks": []},
 "sections": [{"title": "Sleep", "subtitle": "short", "bullets": ["..."]}],
 "shopping": [{"item": "", "why": "", "price": "$15"}],
 "timeline": [{"when": "Week 1", "what": ""}]
}`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    // works with both the old (service_role) and new (sb_secret_) key systems
    let secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!secret) {
      try { secret = String(Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] ?? ""); } catch { secret = ""; }
    }
    const admin = createClient(url, secret, { auth: { persistSession: false } });
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = jwt ? await admin.auth.getUser(jwt) : { data: { user: null } };
    if (!user) return json({ error: "Please sign in again." }, 401);

    const body = await req.json();
    const kind = String(body.action ?? "");
    if (!LIMITS[kind]) return json({ error: "Unknown action" }, 400);

    const today = new Date().toISOString().slice(0, 10);
    const { data: used } = await admin.from("ai_usage").select("count").eq("user_id", user.id).eq("day", today).eq("kind", kind).maybeSingle();
    const n = used?.count ?? 0;
    if (n >= LIMITS[kind]) return json({ error: "You've hit today's limit for this. It resets tomorrow." }, 429);
    await admin.from("ai_usage").upsert({ user_id: user.id, day: today, kind, count: n + 1 });

    const { data: profile } = await admin.from("profiles").select("*").eq("id", user.id).maybeSingle();
    const about = profile?.answers ? `About this person (their own answers): ${JSON.stringify(profile.answers)}` : "No profile yet.";

    if (kind === "plan") {
      const answers = body.answers ?? {};
      const text = await claude(SMART, `${RULES}\nYou write a complete personal glow-up plan as JSON only, no other text. Make every part specific to their answers (schedule around their wake time, job and school; food from their budget and dislikes; skincare for their skin concerns using products they already own when sensible; gym or home training based on their access). 10 to 14 habits. 8 to 14 schedule rows (flex: true for rows that move around work or school). Two workouts if they train 3 days a week. 4 options per meal slot, 6 snacks. Sections: Sleep, Under-eyes or Skin extras if relevant, Hair & grooming, Teeth & scent, Posture, Wardrobe. 6 to 10 shopping items, cheapest first. Timeline from Week 1 to Month 12. Shape:\n${PLAN_SHAPE}`,
        [{ role: "user", content: `My answers: ${JSON.stringify(answers)}` }], 8000, true);
      const plan = parseJSON(text);
      await admin.from("profiles").upsert({ id: user.id, name: answers.name ?? null, answers, plan, updated_at: new Date().toISOString() });
      return json({ plan });
    }

    if (kind === "scan") {
      if (!body.image) return json({ error: "No photo" }, 400);
      const text = await claude(SMART, `${RULES}\n${about}\nYou check a product from a photo for this person. Read the brand, name and ingredients if visible. Judge how well it fits THEIR goals and routine. If you can't read the product, say so in "why" and use verdict "Maybe". Reply as JSON only:\n{"name":"","brand":"","category":"Skincare|Hair|Body|Teeth|Fragrance|Supplement|Food|Other","verdict":"Buy|Maybe|Skip","score":1-10,"why":"1-2 sentences","howTo":"where it fits in their routine","watch":"warning or empty","price":"if known else empty"}`,
        [{ role: "user", content: [img(body.image, body.type), { type: "text", text: "Check this product for me." }] }], 900, true);
      const data = parseJSON(text);
      const { data: row } = await admin.from("products").insert({ user_id: user.id, data, status: "Want" }).select().single();
      return json({ product: row });
    }

    if (kind === "coach") {
      const msg = String(body.message ?? "").slice(0, 2000);
      if (!msg) return json({ error: "Empty message" }, 400);
      const { data: hist } = await admin.from("chat").select("role,content").eq("user_id", user.id).order("id", { ascending: false }).limit(16);
      const past: Msg[] = (hist ?? []).reverse().map((m) => ({ role: m.role, content: m.content }));
      const planBrief = profile?.plan ? JSON.stringify({ summary: profile.plan.summary, targets: profile.plan.targets, habits: profile.plan.habits, skincare: profile.plan.skincare }) : "none";
      const reply = await claude(FAST, `${RULES}\n${about}\nTheir current plan: ${planBrief}\nAnswer like a coach who knows them. Keep it short and specific (under 150 words unless they ask for more). Use short lists when it helps.`,
        [...past, { role: "user", content: msg }], 700);
      await admin.from("chat").insert([{ user_id: user.id, role: "user", content: msg }, { user_id: user.id, role: "assistant", content: reply }]);
      return json({ reply });
    }

    if (kind === "checkin") {
      const lb = body.lb ? Number(body.lb) : null;
      const { data: ws } = await admin.from("weights").select("day,lb").eq("user_id", user.id).order("day", { ascending: false }).limit(8);
      const { data: prev } = await admin.from("checkins").select("day,feedback").eq("user_id", user.id).order("created_at", { ascending: false }).limit(2);
      const content: Part[] = [];
      if (body.image) content.push(img(body.image, body.type));
      content.push({ type: "text", text: `Weekly check-in. Weight today: ${lb ?? "not given"}. Recent weights: ${JSON.stringify(ws ?? [])}. Last feedback: ${JSON.stringify(prev ?? [])}. ${body.note ? "Their note: " + String(body.note).slice(0, 500) : ""}` });
      const feedback = await claude(SMART, `${RULES}\n${about}\nGive a weekly check-in review: what improved, what to tighten this week (max 3 actions), and whether their weight trend matches their goal. If there is a photo, comment only on things they control (skin, grooming, posture, lighting for progress photos), never rate their looks. Under 180 words.`,
        [{ role: "user", content }], 900);
      if (lb) await admin.from("weights").upsert({ user_id: user.id, day: today, lb });
      const { data: row } = await admin.from("checkins").insert({ user_id: user.id, day: today, lb, photo_path: body.photo_path ?? null, feedback }).select().single();
      return json({ checkin: row });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
