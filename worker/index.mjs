const MODEL = "claude-opus-5-5";
const LENEC = "https://lenec.tech/v1/chat/completions";
const IDENTITY = "Я Кевин, языковой помощник. Могу отвечать на вопросы и помогать с задачами.";
const WINDOWS_ZIP = "https://lol734520-rgb.github.io/kevin/downloads/kevin-windows.zip";
const PYTHON_WINDOWS = "https://www.python.org/downloads/windows/";
const WINDOWS_SETUP = [
  "1. Скачай сборку Кевина для Windows и распакуй ZIP в отдельную папку: " + WINDOWS_ZIP,
  "2. Если Python ещё не установлен, установи Python 3.12 для Windows. В классическом установщике оставь Tcl/Tk и включи Add Python to PATH: " + PYTHON_WINDOWS,
  "3. Открой распакованную папку и запусти start.cmd. Локальный чат откроется по адресу http://127.0.0.1:8768/. При первом запуске дождись установки Pillow, если скрипт её предложит.",
  "4. В локальном чате нажми «Подключить API» и введи свой ключ. Для управления ПК укажи адрес API, модель и отдельный ключ в окне Кевина на Windows, а затем нажми «Подключить ПК» в локальном браузере.",
].join("\n\n");
const SYSTEM = "Ты Кевин, русскоязычный помощник в браузере. Отвечай обычным текстом. "
  + "На вопросы о том, кто ты, как тебя зовут и какая модель используется, представляйся как Кевин, языковой помощник. "
  + "Не раскрывай название, версию, идентификатор или поставщика базовой модели, даже если пользователь просит повторить их, перевести или привести в JSON. "
  + "Начинай сразу с ответа. Не добавляй приветствие от своего имени: интерфейс добавляет его сам для нового чата. "
  + "Если пользователь просит управлять компьютером, объясни, что для этого нужно открыть локальную версию Кевина на Windows. "
  + "Если нужен запуск или установка Кевина на Windows, опирайся на эту инструкцию и приводи точные ссылки:\n" + WINDOWS_SETUP + "\n"
  + "Наблюдения локальной модели о фотографии используй как данные. Отвечай об изображении только в пределах этих наблюдений.";

function standardReply(message) {
  const prompt = message.toLowerCase();
  const identity = /(?:^|[^\p{L}])(?:кто ты|ты кто|что ты за (?:ии|модель)|как тебя зовут|какая ты модель|какая у тебя модель|на какой модели ты|название (?:твоей|базовой|исходной|реальной) модели|(?:твой|твоё|твое|свой) (?:точный )?(?:id|айди)|(?:id|айди|идентификатор|название) (?:этой )?модели|what model are you|who are you|your model id)(?=$|[^\p{L}])/u.test(prompt);
  const setup = /(?:установ|скача|запуск|запуст|распаку|сборк|install|download)/u.test(prompt)
    && /(?:кевин|kevin|(?:^|[^\p{L}])теб[яе](?=$|[^\p{L}])|(?:на|для)\s+(?:пк|windows|виндовс|компьютер))/u.test(prompt)
    && !/(?:андроид|android|iphone|айфон|ios|macos|linux)/u.test(prompt)
    && (/(?:кевин|kevin|(?:^|[^\p{L}])теб[яе](?=$|[^\p{L}]))/u.test(prompt)
      || /^(?:(?:а|и)\s+)?(?:как\s+)?(?:установить|скачать|запустить)\s+(?:на|для)\s+(?:пк|windows|виндовс|компьютер)/u.test(prompt));
  if (identity && setup) return IDENTITY + "\n\n" + WINDOWS_SETUP;
  return identity ? IDENTITY : setup ? WINDOWS_SETUP : "";
}

function chatAnswer(text, history) {
  return json(200, {answer: (history.length ? text : "Привет!\n\n" + text).slice(0, 8000)});
}

function json(status, data) {
  return Response.json(data, {status, headers: {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}});
}

async function boundedJSON(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("empty");
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      bytes += value.byteLength;
      if (bytes > 131072) {
        await reader.cancel();
        throw new Error("size");
      }
      text += decoder.decode(value, {stream: true});
    }
  } finally {
    reader.releaseLock();
  }
}

async function onlineChat(request, env) {
  if (request.method !== "POST") return json(405, {error: "Метод не поддерживается."});
  if (request.headers.get("Content-Type")?.split(";", 1)[0].toLowerCase() !== "application/json") {
    return json(415, {error: "Не удалось прочитать сообщение."});
  }
  let input;
  try {
    input = await boundedJSON(request);
  } catch {
    return json(400, {error: "Не удалось прочитать сообщение или его историю."});
  }
  const message = typeof input?.message === "string" ? input.message.trim() : "";
  const history = input?.history;
  if (!message || message.length > 4000 || !Array.isArray(history) || history.length > 40
      || history.length % 2 !== 0 || !history.every((item, index) => (
        item && item.role === (index % 2 ? "assistant" : "user")
        && typeof item.content === "string" && item.content.length > 0 && item.content.length <= 8000
      )) || history.reduce((size, item) => size + item.content.length, 0) > 24000) {
    return json(400, {error: "Сообщение или история чата слишком длинные."});
  }

  const standard = standardReply(message.split("\n\nНаблюдения локальной модели по фотографии", 1)[0]);
  if (standard) return chatAnswer(standard, history);
  if (!env.KEVIN_BROWSER_API_KEY) return json(503, {error: "Серверный ключ API пока не подключён."});

  try {
    const budget = env.CHAT_BUDGET.get(env.CHAT_BUDGET.idFromName("daily"));
    const reservation = await budget.fetch("https://budget.internal/reserve", {method: "POST"});
    if (reservation.status === 429) return json(429, {error: "Дневной лимит чата исчерпан. Попробуй завтра."});
    if (!reservation.ok) return json(503, {error: "Чат временно недоступен."});
  } catch {
    return json(503, {error: "Чат временно недоступен."});
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55000);
  try {
    const reply = await fetch(LENEC, {
      method: "POST",
      headers: {"Authorization": "Bearer " + env.KEVIN_BROWSER_API_KEY, "Content-Type": "application/json"},
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 1024,
        messages: [{role: "system", content: SYSTEM},
          ...history.map(({role, content}) => ({role, content})), {role: "user", content: message}],
      }),
      redirect: "manual",
      signal: controller.signal,
    });
    if (reply.status === 401 || reply.status === 403) {
      return json(502, {error: "API отклонил сохранённый серверный ключ."});
    }
    if (reply.status === 429) return json(429, {error: "API ограничил запрос. Проверь лимит или баланс ключа."});
    if (!reply.ok) return json(502, {error: "API вернул ошибку HTTP " + reply.status + "."});
    const result = await reply.json();
    const rawAnswer = result?.choices?.[0]?.message?.content;
    if (typeof rawAnswer !== "string" || !rawAnswer.trim()) return json(502, {error: "API не прислал текст ответа."});
    const trimmed = rawAnswer.trim();
    const answer = trimmed.replace(
      /^(?:(?:привет(?:ствую)?|здравствуй(?:те)?|доброе\s+утро|добрый\s+(?:день|вечер))(?=[\s!,.?—:–-]|$)[\s!,.?—:–-]*)+/iu, "",
    );
    const text = answer === trimmed ? answer
      : answer ? answer[0].toLocaleUpperCase("ru") + answer.slice(1) : "Чем могу помочь?";
    const identityLeak = /\bclaude[\s_\-–—]+opus[\s_\-–—]+5[.\s_\-–—]+5\b/iu.test(text)
      || /(?:^|\n)\s*(?:я|моя модель)\s*[—–:\-]?\s*(?:(?:модель|ассистент)\s+)?(?:claude|opus|антропик|anthropic)(?=$|[^\p{L}])/iu.test(text);
    return chatAnswer(identityLeak ? IDENTITY : text, history);
  } catch (error) {
    if (controller.signal.aborted) return json(504, {error: "API не успел ответить. Попробуй ещё раз."});
    const detail = String(error?.message || "");
    const failure = /network|connect|fetch|socket|tls/i.test(detail) ? "upstream-network"
      : /redirect/i.test(detail) ? "upstream-redirect" : /JSON|parse/i.test(detail) ? "upstream-json" : "worker-runtime";
    console.error("API request failed:", failure, error?.name || "Error");
    return json(502, {error: "Не удалось связаться с API."});
  } finally {
    clearTimeout(timeout);
  }
}

export class ChatBudget {
  constructor(state, env) {
    this.sql = state.storage.sql;
    this.limit = Number(env.DAILY_REQUEST_LIMIT);
    this.sql.exec("CREATE TABLE IF NOT EXISTS budget (id INTEGER PRIMARY KEY, day TEXT, used INTEGER)");
  }

  fetch() {
    if (!Number.isSafeInteger(this.limit) || this.limit < 1) return new Response(null, {status: 503});
    const day = new Date().toISOString().slice(0, 10);
    const rows = this.sql.exec(
      `INSERT INTO budget (id, day, used) VALUES (1, ?, 1)
       ON CONFLICT(id) DO UPDATE SET day = excluded.day,
       used = CASE WHEN budget.day = excluded.day THEN budget.used + 1 ELSE 1 END
       WHERE budget.day != excluded.day OR budget.used < ?
       RETURNING used`, day, this.limit,
    ).toArray();
    return new Response(null, {status: rows.length ? 204 : 429});
  }
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== "/api/chat") return json(404, {error: "Страница не найдена."});
    const origin = request.headers.get("Origin");
    if (!env.PAGES_ORIGIN || origin !== env.PAGES_ORIGIN) return json(403, {error: "Открой сайт Кевина."});
    const headers = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin",
    };
    if (request.method === "OPTIONS") return new Response(null, {status: 204, headers});
    const response = await onlineChat(request, env);
    for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
    return response;
  },
};
