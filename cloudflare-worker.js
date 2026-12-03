// Прокси для C++ РЕШАТЕЛЯ (Cloudflare Workers).
// Ключ провайдера лежит в секретах воркера, а не в коде и не в браузере.
// Переменные: ALLOWED_ORIGIN (https://ТВОЙ_НИК.github.io), UPSTREAM_KEY (секрет),
// необязательные: UPSTREAM_URL, MODEL, PER_MINUTE.
const hits = new Map();

export default {
  async fetch(req, env) {
    const cors = {
      "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type",
      "Vary": "Origin",
    };
    const json = (o, s = 200) =>
      new Response(JSON.stringify(o), { status: s, headers: { ...cors, "content-type": "application/json" } });

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST") return json({ error: "Только POST" }, 405);
    if (req.headers.get("Origin") !== env.ALLOWED_ORIGIN) return json({ error: "Запрещённый источник" }, 403);

    // Простой лимит: запросов в минуту с одного IP (на один экземпляр воркера)
    const ip = req.headers.get("CF-Connecting-IP") || "?";
    const now = Date.now();
    const limit = +env.PER_MINUTE || 10;
    const recent = (hits.get(ip) || []).filter((t) => now - t < 60000);
    if (recent.length >= limit) return json({ error: "Слишком много запросов, подожди минуту" }, 429);
    recent.push(now);
    hits.set(ip, recent);
    if (hits.size > 5000) hits.clear();

    let body;
    try { body = await req.json(); } catch { return json({ error: "Неверный JSON" }, 400); }
    const prompt = String(body.prompt || "").slice(0, 12000);
    if (!prompt.trim()) return json({ error: "Пустой запрос" }, 400);

    // Модель и лимиты задаёт воркер, а не клиент: прокси нельзя использовать как «открытый кран»
    const r = await fetch((env.UPSTREAM_URL || "https://api.groq.com/openai/v1") + "/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + env.UPSTREAM_KEY },
      body: JSON.stringify({
        model: env.MODEL || "llama-3.3-70b-versatile",
        max_completion_tokens: 3000,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return json({ error: (d.error && d.error.message) || "Ошибка провайдера" }, 502);
    return json({ text: d.choices[0].message.content });
  },
};
