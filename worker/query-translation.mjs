import {fetchText} from "./research.mjs";

export async function translateSearchQuery(query, language, {endpoint, key, model}) {
  if (!key || !query.trim()) return "";
  const target = language === "ru" ? "Russian" : "English";
  try {
    const body = await fetchText(endpoint, {
      headers: {Authorization: "Bearer " + key, "Content-Type": "application/json"},
      body: JSON.stringify({
        model, max_tokens: 100,
        messages: [{role: "system", content: "Rewrite the user’s search query in " + target
          + ". Output a single short search query in plain text. Preserve intent, years, numbers, acronyms and code. "
          + "Use the known official spelling of titles and names in the target language. "
          + "Do not answer the question, add claims, URLs or domain restrictions."},
        {role: "user", content: query.slice(0, 360)}],
      }),
      limit: 32768,
      timeout: 7500,
    });
    const content = JSON.parse(body)?.choices?.[0]?.message?.content;
    if (typeof content !== "string") return "";
    const translated = content.trim().replace(/^["“«'`]+|["”»'`]+$/g, "").trim();
    if (!translated || translated.length > 300 || /[\r\n]|https?:|site\s*:/iu.test(translated)) return "";
    if (language === "en" && !/[a-z]/i.test(translated) || language === "ru" && !/[а-яё]/i.test(translated)) return "";
    return translated;
  } catch {
    return "";
  }
}
