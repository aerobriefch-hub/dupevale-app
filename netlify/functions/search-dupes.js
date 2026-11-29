// Netlify Function: Live Web Search + INCI & Review Dupe Engine for DupeVale (EUR €)
// Requires environment variable: GEMINI_API_KEY in Netlify Site Settings

const LANG_NAMES = {
  es: "Spanish (Español)",
  en: "English",
  it: "Italian (Italiano)",
  fr: "French (Français)",
  de: "German (Deutsch)"
};

function extractErrorDetails(errPayload, statusCode) {
  const apiMessage =
    errPayload?.error?.message ||
    errPayload?.message ||
    (typeof errPayload === "string" ? errPayload : "") ||
    `HTTP ${statusCode}`;
  return String(apiMessage).slice(0, 260);
}

exports.handler = async (event) => {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
  };

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers, body: "" };
  }

  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers, body: JSON.stringify({ error: "Method Not Allowed" }) };
  }

  try {
    const apiKey = String(process.env.GEMINI_API_KEY || "").trim();
    if (!apiKey) {
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ error: "Missing GEMINI_API_KEY environment variable in Netlify" })
      };
    }

    const body = JSON.parse(event.body || "{}");
    const query = String(body.query || "").trim();
    const lang = LANG_NAMES[body.lang] ? body.lang : "es";
    const targetLanguage = LANG_NAMES[lang];

    if (!query || query.length > 180) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: "Invalid product query" })
      };
    }

    const prompt = `
Find real current EUR (€) retail price and 4 real affordable dupes for: "${query}".
Reply STRICTLY in ${targetLanguage} for descriptive fields. Keep real brand & product names.
Return ONLY compact raw JSON (no markdown, concise 1-sentence values so response is fast):
{
  "name": "Official Product Name",
  "category": "Category",
  "originalPriceEUR": 120,
  "balancedIndex": 0,
  "balancedReason": "Short reason",
  "dupes": [
    {
      "brand": "Brand 1",
      "name": "Product 1",
      "priceEUR": 20,
      "match": 94,
      "inci": "Key shared active ingredients",
      "testing": "Short wear/performance summary",
      "reviews": "Short user review consensus",
      "verdict": "Why pick this dupe"
    }
  ]
}
`;

    const controller = new AbortController();
    const fetchTimeout = setTimeout(() => controller.abort(), 8500);
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;

    const apiResp = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 900
        }
      })
    });
    clearTimeout(fetchTimeout);

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;

    const apiResp = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: {
          temperature: 0.2
        }
      })
    });

    const apiJson = await apiResp.json().catch(() => ({}));
    if (!apiResp.ok) {
      const detail = extractErrorDetails(apiJson, apiResp.status);
      return {
        statusCode: apiResp.status >= 400 && apiResp.status < 600 ? apiResp.status : 502,
        headers,
        body: JSON.stringify({ error: "Gemini API error", details: detail })
      };
    }

    const parts = apiJson?.candidates?.[0]?.content?.parts || [];
    const rawText = parts.map((p) => p.text || "").join("\n").trim();
    const cleanedText = rawText.replace(/```json|```/gi, "").trim();
    const jsonMatch = cleanedText.match(/\{[\s\S]*\}/);

    if (!jsonMatch) {
      return {
        statusCode: 502,
        headers,
        body: JSON.stringify({ error: "Invalid JSON structure returned by model" })
      };
    }

    const parsed = JSON.parse(jsonMatch[0]);
    if (!parsed || !Array.isArray(parsed.dupes) || parsed.dupes.length < 4) {
      return {
        statusCode: 502,
        headers,
        body: JSON.stringify({ error: "Model did not return 4 alternatives" })
      };
    }

    const chunks = apiJson?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const sources = chunks
      .filter((c) => c.web && c.web.uri && c.web.title)
      .slice(0, 4)
      .map((c) => ({ title: c.web.title, url: c.web.uri }));

    const origEur = Math.max(5, Math.round(Number(parsed.originalPriceEUR ?? parsed.originalPriceUSD ?? 89)));

    const normalized = {
      id: "live-" + Date.now(),
      isLiveWeb: true,
      sources,
      name: String(parsed.name || query),
      category: { [lang]: String(parsed.category || "Beauty & Luxury") },
      originalPriceEUR: origEur,
      balancedIndex: Math.min(3, Math.max(0, Number(parsed.balancedIndex) || 0)),
      balancedReason: { [lang]: String(parsed.balancedReason || "") },
      dupes: parsed.dupes.slice(0, 4).map((d) => ({
        brand: String(d.brand || "Alternative"),
        name: String(d.name || "Formula Match"),
        priceEUR: Math.max(2, Math.round(Number(d.priceEUR ?? d.priceUSD ?? 19))),
        match: Math.min(99, Math.max(70, Math.round(Number(d.match) || 90))),
        inci: { [lang]: String(d.inci || "") },
        testing: { [lang]: String(d.testing || "") },
        reviews: { [lang]: String(d.reviews || "") },
        verdict: { [lang]: String(d.verdict || "") }
      }))
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(normalized)
    };
  } catch (err) {
    console.error("search-dupes live error:", err);
    return {
      statusCode: 502,
      headers,
      body: JSON.stringify({ error: "Live search unavailable", details: err.message })
    };
  }
};
