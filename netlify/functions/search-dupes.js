// Netlify Function: Live Web Search + INCI & Review Dupe Engine for DupeVale
// Requires environment variable: GEMINI_API_KEY in Netlify Site Settings

const { GoogleGenAI } = require("@google/genai");

const LANG_NAMES = {
  es: "Spanish (Español)",
  en: "English",
  it: "Italian (Italiano)",
  fr: "French (Français)",
  de: "German (Deutsch)"
};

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
    const apiKey = process.env.GEMINI_API_KEY;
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

    const ai = new GoogleGenAI({ apiKey });

    const prompt = `
You are DupeVale's expert cosmetic chemist, fragrance evaluator, and fashion material analyst with live Google Search access.
Search the web right now for the product: "${query}".

Find:
1. Its exact official product name, brand, category, and real current retail price (convert to approximate USD number as "originalPriceUSD" so the frontend converts to EUR cleanly, e.g., if it costs 92 EUR put 100).
2. The 4 best real-world affordable alternatives ("dupes") available on the market right now.
3. For each of the 4 dupes, provide:
   - "brand": real brand name
   - "name": exact real product name
   - "priceUSD": numeric retail price in USD (e.g., 16)
   - "match": integer 80-98 representing INCI/note/material similarity percentage
   - "inci": detailed active ingredients INCI, fragrance notes, or fabric composition comparison
   - "testing": wear time, longevity, texture, or clinical/user performance test summary
   - "reviews": verified customer rating & review consensus from real retailers/communities
   - "verdict": concise 1-sentence reason to pick this specific alternative
4. Select "balancedIndex" (0, 1, 2, or 3) pointing to the single most balanced choice between formula accuracy, verified reviews, and price savings, and explain why in "balancedReason".

CRITICAL RULES:
- Respond STRICTLY in ${targetLanguage} for all descriptive text fields ("category", "balancedReason", "inci", "testing", "reviews", "verdict").
- Keep "brand" and "name" as their authentic commercial product names.
- Return ONLY valid raw JSON matching this exact schema (no markdown fences, no commentary):
{
  "name": "Official Product Name",
  "category": "Category in ${targetLanguage}",
  "originalPriceUSD": 120,
  "balancedIndex": 0,
  "balancedReason": "Explanation in ${targetLanguage}",
  "dupes": [
    {
      "brand": "Brand 1",
      "name": "Product 1",
      "priceUSD": 22,
      "match": 94,
      "inci": "...",
      "testing": "...",
      "reviews": "...",
      "verdict": "..."
    }
  ]
}
`;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        temperature: 0.25
      }
    });

    const rawText = (response.text || "").trim();
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("Model did not return valid JSON");
    }

    const parsed = JSON.parse(jsonMatch[0]);
    if (!parsed || !Array.isArray(parsed.dupes) || parsed.dupes.length < 4) {
      throw new Error("Incomplete dupes array");
    }

    // Extract live web sources if returned by Google Search grounding
    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const sources = chunks
      .filter((c) => c.web && c.web.uri && c.web.title)
      .slice(0, 4)
      .map((c) => ({ title: c.web.title, url: c.web.uri }));

    const normalized = {
      id: "live-" + Date.now(),
      isLiveWeb: true,
      sources,
      name: String(parsed.name || query),
      category: { [lang]: String(parsed.category || "Beauty & Luxury") },
      originalPriceUSD: Math.max(10, Number(parsed.originalPriceUSD) || 120),
      balancedIndex: Math.min(3, Math.max(0, Number(parsed.balancedIndex) || 0)),
      balancedReason: { [lang]: String(parsed.balancedReason || "") },
      dupes: parsed.dupes.slice(0, 4).map((d) => ({
        brand: String(d.brand || "Alternative"),
        name: String(d.name || "Formula Match"),
        priceUSD: Math.max(2, Number(d.priceUSD) || 20),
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
