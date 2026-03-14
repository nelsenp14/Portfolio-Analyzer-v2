// Rate limiting: per-IP daily + global daily cap
const ipCalls = new Map();
let globalCalls = 0;
let resetDay = new Date().toDateString();

const DAILY_PER_IP = parseInt(process.env.DAILY_LIMIT_PER_USER || "10");
const DAILY_GLOBAL = parseInt(process.env.DAILY_LIMIT_GLOBAL || "500");

function checkLimit(ip) {
  const today = new Date().toDateString();
  if (today !== resetDay) { ipCalls.clear(); globalCalls = 0; resetDay = today; }
  if (globalCalls >= DAILY_GLOBAL) return { ok: false, msg: "Daily limit reached. Come back tomorrow." };
  const count = ipCalls.get(ip) || 0;
  if (count >= DAILY_PER_IP) return { ok: false, msg: `You've used your ${DAILY_PER_IP} free AI calls today. Come back tomorrow.`, used: count };
  ipCalls.set(ip, count + 1);
  globalCalls++;
  return { ok: true, remaining: DAILY_PER_IP - count - 1 };
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  const ip = req.headers["x-forwarded-for"]?.split(",")[0] || req.socket?.remoteAddress || "unknown";
  const limit = checkLimit(ip);
  if (!limit.ok) return res.status(429).json({ error: limit.msg, remaining: 0 });

  try {
    const { messages, system, mode } = req.body;
    const body = { model: "claude-sonnet-4-20250514", max_tokens: mode === "search" ? 1000 : 2048, messages };
    if (system) body.system = system;
    if (mode === "search") body.tools = [{ type: "web_search_20250305", name: "web_search" }];

    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body),
    });

    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({ error: data.error?.message || "API error" });

    res.json({ content: data.content, remaining: limit.remaining });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
