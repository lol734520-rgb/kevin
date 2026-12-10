import {wantsWebSearch} from "./search-intent.mjs";
import {MAX_SEARCH_SITES, MAX_SEARCH_SOURCES, normalizeSite, splitSites} from "./search-options.mjs";
import {FILE_FORMATS, detectFileFormat, detectPhotoMode} from "./file-formats.mjs";
import {renderMarkdown} from "./tools/markdown.js";

const $ = (id) => document.getElementById(id);
const endpoint = window.KEVIN_CHAT_API || "";
let busy = false;
const direct = Boolean(endpoint);
const storageKey = "kevin-chats-v1:" + location.pathname.replace(/index\.html$/, "");
const android = navigator.userAgentData?.platform === "Android" || /\bAndroid\b/i.test(navigator.userAgent);
const compactViewport = matchMedia("(max-width: 720px), (pointer: coarse) and (max-width: 950px)");
const drafts = new Map();
let storageNotice = "";
let {chats, activeId} = loadChats();
let pendingDeleteId = null;
let editingChatId = null;
let chatQuery = "";
let directRequest = null;
let photo = null;
let documentAttachment = null;
let attachmentError = "";
let loadingAttachment = false;
let selectedFormat = "";
let actionMessage = null;
let previewState = null;
const messageData = new WeakMap();
let visionWorker = null;
let visionWorkerMode = null;
let visionMode = localStorage.getItem("kevin-vision-mode") === "accurate" ? "accurate" : "fast";
let visionStatus = "";
let searchEnabled = false;
let searchStatus = "";
const synthesis = window.speechSynthesis;
let speechEnabled = localStorage.getItem("kevin-read-replies") === "yes";
let voiceChoice = localStorage.getItem("kevin-voice-engine") || "neural";
const neuralVoice = window.createKevinVoice((message, active) => {
  $("voice-status").textContent = message;
  $("speech-stop").hidden = !active;
});
let speechRate = savedNumber("kevin-speech-rate", 95, 75, 130);
let speechVolume = savedNumber("kevin-speech-volume", 100, 0, 100);
let largeText = localStorage.getItem("kevin-large-text") === "yes";
let enterSends = (localStorage.getItem("kevin-enter-sends") || (android ? "no" : "yes")) === "yes";

function loadChats() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (Array.isArray(saved?.chats)) {
      const chats = saved.chats.filter((chat) => typeof chat?.id === "string" && Array.isArray(chat.turns));
      const activeId = chats.find((chat) => chat.id === saved.activeId)?.id || chats[0]?.id;
      return {chats, activeId};
    }
  } catch {
    storageNotice = "Не удалось открыть сохранённую историю.";
  }
  return {chats: [], activeId: null};
}

function persistChats() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({chats, activeId}));
    storageNotice = "";
  } catch {
    storageNotice = "Не удалось сохранить историю на устройстве.";
  }
}

function currentChat() {
  return chats.find((chat) => chat.id === activeId);
}

function chatName(chat) {
  return chat?.title || chat?.turns[0]?.text.trim().replace(/\s+/g, " ").slice(0, 48) || "Новый чат";
}

function renderChatList() {
  const query = chatQuery.trim().toLocaleLowerCase("ru");
  const visible = chats.filter((chat) => !query || chatName(chat).toLocaleLowerCase("ru").includes(query)
    || chat.turns.some(({text, answer}) => [text, answer].some((value) => value.toLocaleLowerCase("ru").includes(query))));
  visible.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  for (const list of document.querySelectorAll(".chat-list")) {
    const buttons = visible.map((chat) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chat-thread";
      button.textContent = (chat.pinned ? "📌 " : "") + chatName(chat);
      button.title = chatName(chat);
      button.disabled = busy;
      button.setAttribute("aria-current", chat.id === activeId ? "true" : "false");
      button.addEventListener("click", () => selectChat(chat.id));
      const options = document.createElement("button");
      options.type = "button";
      options.className = "delete-chat chat-options-button";
      options.textContent = "⋯";
      options.disabled = busy;
      options.setAttribute("aria-label", "Настройки чата «" + chatName(chat) + "»");
      options.addEventListener("click", () => {
        editingChatId = chat.id;
        $("chat-name").value = chatName(chat);
        $("pin-chat").textContent = chat.pinned ? "Открепить" : "Закрепить";
        $("chat-options").showModal();
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "delete-chat";
      remove.textContent = "×";
      remove.disabled = busy;
      remove.setAttribute("aria-label", "Удалить чат «" + chatName(chat) + "»");
      remove.title = "Удалить чат";
      remove.addEventListener("click", () => {
        pendingDeleteId = chat.id;
        $("delete-chat-name").textContent = chatName(chat);
        $("delete-chat-dialog").showModal();
      });
      const row = document.createElement("div");
      row.className = "chat-list-row";
      row.append(button, options, remove);
      return row;
    });
    if (!buttons.length) {
      const note = document.createElement("p");
      note.className = "chat-list-empty";
      note.textContent = "Чаты не найдены.";
      buttons.push(note);
    }
    list.replaceChildren(...buttons);
  }
}

function deleteChat(id) {
  const index = chats.findIndex((chat) => chat.id === id);
  if (busy || index === -1) return;
  chats.splice(index, 1);
  drafts.delete(id);
  if (id === activeId) {
    if (!chats.length) chats.push({id: crypto.randomUUID(), turns: []});
    activeId = chats[Math.min(index, chats.length - 1)].id;
    $("message").value = drafts.get(activeId) || "";
    clearAttachment();
    selectedFormat = "";
    renderChat();
  } else {
    renderChatList();
  }
  persistChats();
  update();
  if ($("history-dialog").open) $("close-history").focus();
  else $("message").focus();
}

function selectChat(id) {
  if (busy) return;
  if (activeId) drafts.set(activeId, $("message").value);
  activeId = id;
  $("message").value = drafts.get(id) || "";
  clearAttachment();
  selectedFormat = "";
  renderChat();
  persistChats();
  if ($("history-dialog").open) $("history-dialog").close();
  update();
}

function newChat() {
  if (busy) return;
  chatQuery = "";
  for (const search of document.querySelectorAll(".chat-search")) search.value = "";
  const active = currentChat();
  if (active && !active.closed && !active.turns.length && !active.title && !active.pinned) {
    renderChatList();
    if ($("history-dialog").open) $("history-dialog").close();
    return;
  }
  const chat = {id: crypto.randomUUID(), turns: []};
  chats.unshift(chat);
  selectChat(chat.id);
  if (!android) $("message").focus();
}

function renderChat() {
  const chat = currentChat();
  $("section-title").textContent = chatName(chat);
  $("messages").replaceChildren();
  $("welcome").hidden = Boolean(chat?.closed || chat?.turns.length);
  for (const turn of chat?.turns || []) {
    appendEntry("user", displayMessage(turn.text, turn.photo, turn.document), undefined, {editable: turn.text});
    appendEntry("assistant", turn.answer, turn.sources, {format: turn.format, media: turn.media});
  }
  $("scroll").scrollTop = $("scroll").scrollHeight;
  renderChatList();
}

function displayMessage(text, photoName, fileName) {
  return text + (photoName ? "\nФото · " + photoName : fileName ? "\nФайл · " + fileName : "");
}

function recentContext(turns) {
  const history = [];
  let size = 0;
  for (const turn of turns.slice(-20).reverse()) {
    size += turn.context.length + turn.answer.length;
    if (size > 24000) break;
    history.unshift({role: "user", content: turn.context}, {role: "assistant", content: turn.answer});
  }
  return history;
}

function savedNumber(key, fallback, min, max) {
  const raw = localStorage.getItem(key);
  const value = Number(raw);
  return raw !== null && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
}

function updateSettings() {
  $("speech-rate").value = String(speechRate);
  $("speech-rate-value").textContent = (speechRate / 100).toLocaleString("ru-RU") + "×";
  $("speech-volume").value = String(speechVolume);
  $("speech-volume-value").textContent = speechVolume + "%";
  $("large-text").checked = largeText;
  $("enter-sends").checked = enterSends;
  $("vision-mode").value = visionMode;
  updateVisionMode();
  document.body.classList.toggle("large-chat", largeText);
}

function updateVisionMode() {
  const accurate = visionMode === "accurate";
  $("attachment-mode").textContent = accurate ? "Точнее · в браузере" : "Быстро · в браузере";
  $("vision-mode-help").textContent = accurate
    ? "Для скриншотов и документов. Первая загрузка модели — около 350 МБ."
    : "Для обычных фото. Эта модель легче и быстрее на телефоне.";
}

function russianVoices() {
  return (synthesis?.getVoices() || []).filter((voice) => /^ru\b/i.test(voice.lang));
}

function updateVoices() {
  const voices = russianVoices();
  const list = $("browser-voice");
  const options = [];
  if (neuralVoice.available) options.push(["neural", "Кевин · нейроголос"]);
  if (synthesis) options.push(["system", "Системный голос"], ...voices.map((voice) => [voice.voiceURI, voice.name]));
  list.replaceChildren(...options.map(([uri, label]) => {
    const option = document.createElement("option");
    option.value = uri;
    option.textContent = label;
    return option;
  }));
  list.value = options.some(([id]) => id === voiceChoice) ? voiceChoice : options[0]?.[0] || "";
  const available = options.length > 0;
  list.disabled = !available;
  $("speak-replies").checked = speechEnabled;
  for (const id of ["speak-replies", "test-voice", "stop-voice", "speech-rate", "speech-volume"]) {
    $(id).disabled = !available;
  }
  $("voice-help").textContent = !available ? "Озвучка недоступна в этом браузере."
    : list.value === "neural" ? "Русская нейроозвучка на устройстве. Первая загрузка — около 400 МБ. Файлы сохраняются в браузере."
      : "Используется голос из настроек устройства.";
}

function stopSpeech() {
  neuralVoice.stop();
  synthesis?.cancel();
}

function say(text, test = false) {
  if (!speechEnabled && !test) return;
  stopSpeech();
  if (voiceChoice === "neural" && neuralVoice.available) {
    visionWorker?.terminate();
    visionWorker = null;
    neuralVoice.play(text, speechRate / 100, speechVolume / 100);
    return;
  }
  if (!synthesis) return;
  const clean = text.replace(/```[\s\S]*?```/g, " Фрагмент кода в чате. ").replace(/[*#`]/g, "").trim();
  if (!clean) return;
  const utterance = new SpeechSynthesisUtterance(clean);
  const voices = russianVoices();
  utterance.voice = voices.find((voice) => voice.voiceURI === voiceChoice)
    || voices.find((voice) => voice.localService) || voices[0] || null;
  utterance.lang = "ru-RU";
  utterance.rate = speechRate / 100;
  utterance.volume = speechVolume / 100;
  $("speech-stop").hidden = false;
  utterance.onend = utterance.onerror = () => { $("speech-stop").hidden = true; };
  synthesis.speak(utterance);
}

async function sendToServer(data, signal, onDelta) {
  const reply = await fetch(endpoint, {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({...data, stream: true}),
    signal,
  });
  if (reply.ok && reply.body && reply.headers.get("Content-Type")?.includes("application/x-ndjson")) {
    const reader = reply.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const {value, done} = await reader.read();
        buffer += done ? decoder.decode() + "\n" : decoder.decode(value, {stream: true});
        let newline;
        while ((newline = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (!line) continue;
          const event = JSON.parse(line);
          if (event.error) throw Object.assign(new Error(event.error), {sources: event.sources});
          if (typeof event.answer === "string") return event;
          if (typeof event.delta === "string") onDelta(event.delta);
        }
        if (done || buffer.length > 65536) throw new Error("Ответ прервался. Попробуй отправить сообщение ещё раз.");
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  const result = await reply.json().catch(() => ({}));
  if (!reply.ok) throw Object.assign(new Error(result.error || "Кевин не смог выполнить запрос."), {sources: result.sources});
  return result;
}

function update() {
  $("vision-mode").disabled = Boolean(directRequest);
  const closed = currentChat()?.closed === true;
  $("composer").hidden = closed;
  $("chat-closed").hidden = !closed;
  $("message").disabled = closed;
  const search = searchEnabled && direct;
  const selected = search && $("search-scope").value === "selected";
  const sites = splitSites($("search-sites").value);
  const invalidSites = selected && (!sites.length || sites.length > MAX_SEARCH_SITES || sites.some((site) => !normalizeSite(site)));
  $("search-options").hidden = !search;
  $("search-sites-field").hidden = !selected;
  $("search-sites").setAttribute("aria-invalid", String(invalidSites && sites.length > 0));
  for (const id of ["search-scope", "search-mode", "search-sites"]) $(id).disabled = busy;
  $("send").disabled = !direct || closed || busy || loadingAttachment || invalidSites
    || (!$("message").value.trim() && !photo && !documentAttachment);
  for (const button of document.querySelectorAll(".new-chat, .chat-thread, .delete-chat")) button.disabled = busy;
  $("stop").hidden = !directRequest;
  for (const id of ["welcome-photo", "attach", "web-search"]) {
    $(id).hidden = !direct;
    $(id).disabled = busy || closed;
  }
  $("attachment").hidden = !photo && !documentAttachment;
  $("attachment-preview").hidden = !photo;
  $("attachment-symbol").hidden = !documentAttachment;
  if (documentAttachment) {
    $("attachment-name").textContent = documentAttachment.name;
    $("attachment-mode").textContent = documentAttachment.partial ? "Прочитана часть текста" : "Текст готов к отправке";
  } else updateVisionMode();
  $("file-format-chip").hidden = !selectedFormat;
  $("file-format-chip").disabled = busy;
  if (selectedFormat) {
    $("file-format-chip").textContent = "Создать " + FILE_FORMATS[selectedFormat] + " ×";
    $("file-format-chip").setAttribute("aria-label", "Убрать формат " + FILE_FORMATS[selectedFormat]);
  }
  $("web-search").setAttribute("aria-pressed", String(searchEnabled));
  $("remove-photo").disabled = busy;
  $("hint").textContent = closed ? storageNotice : !direct ? "Сервер чата пока не настроен."
    : busy ? (visionStatus || searchStatus || "Кевин готовит ответ…")
      : loadingAttachment ? "Читаю файл…" : attachmentError || storageNotice || (invalidSites ? "Укажи до четырёх доменов, например fortnite.com, epicgames.com."
        : search ? "Запрос отправится поисковому сервису."
        : enterSends ? "Enter — отправить · Shift+Enter — новая строка" : "");
}

function appendEntry(speaker, text, sources, extras = {}) {
  const box = document.createElement("article");
  box.classList.add("entry", ["user", "assistant"].includes(speaker) ? speaker : "event");
  if (speaker === "user" || speaker === "assistant") {
    const header = document.createElement("div");
    header.className = "entry-header";
    const label = document.createElement("strong");
    label.textContent = speaker === "user" ? "Ты" : "Кевин";
    header.append(label);
    const action = document.createElement("button");
    action.type = "button";
    action.className = "entry-action";
    action.setAttribute("aria-label", "Действия с сообщением");
    action.setAttribute("aria-haspopup", "dialog");
    action.textContent = "⋯";
    action.addEventListener("click", () => openMessageActions(box));
    header.append(action);
    box.append(header);
  }
  messageData.set(box, {speaker, text, ...extras});
  const content = document.createElement("div");
  content.className = "entry-content";
  box.append(content);
  setEntryText(content, text, speaker === "assistant", sources, extras.format, extras.media);
  $("messages").append(box);
  return content;
}

function sourceLink(url, label) {
  const link = document.createElement("a");
  link.href = url;
  link.textContent = label;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function safeSources(values) {
  if (!Array.isArray(values)) return [];
  return values.slice(0, MAX_SEARCH_SOURCES).map((value) => {
    try {
      const {title, date, official} = value;
      const url = new URL(value.url);
      if (url.protocol !== "https:" || url.username || url.password) return null;
      return {url: url.href, title: typeof title === "string" ? title : url.hostname,
        host: url.hostname, official: official === true, date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : ""};
    } catch {
      return null;
    }
  });
}

function setEntryText(content, text, linkify, sources, format, media) {
  content.replaceChildren();
  const message = messageData.get(content.parentElement);
  if (message) Object.assign(message, {text, ...(format ? {format, media} : {})});
  const references = safeSources(sources);
  const isFile = Object.hasOwn(FILE_FORMATS, format);
  content.classList.toggle("rich-answer", !isFile && linkify && Boolean(text));
  if (isFile) content.append(buildFileCard(text, format, media));
  else if (linkify && text) content.innerHTML = renderMarkdown(text, references);
  else content.append(document.createTextNode(text));
  if (!references.some(Boolean)) return;
  const panel = document.createElement("details");
  panel.className = "entry-sources";
  const heading = document.createElement("summary");
  heading.textContent = "Прочитанные источники · " + references.filter(Boolean).length;
  const list = document.createElement("ol");
  references.forEach((source, index) => {
    if (!source) return;
    const item = document.createElement("li");
    item.value = index + 1;
    item.append(sourceLink(source.url, source.title));
    const domain = document.createElement("small");
    domain.textContent = source.host + (source.official ? " · Официальный источник" : "") + (source.date ? " · " + source.date : "");
    item.append(domain);
    list.append(item);
  });
  panel.append(heading, list);
  content.after(panel);
}

function buildFileCard(text, format, media) {
  const card = document.createElement("div");
  card.className = "chat-file-card";
  const label = document.createElement("p");
  label.className = "chat-file-label";
  label.textContent = format === "pptx" ? "Презентация готова." : format === "docx" ? "Документ готов." : "Файл готов.";
  card.append(label);
  if (media) {
    const note = document.createElement("p");
    const count = media.entries?.length || 0;
    note.className = "chat-file-photo-note";
    note.textContent = count ? "Фото подобрано: " + count + " из " + media.requested : "Подходящих фото не нашлось.";
    card.append(note);
  }
  const buttons = document.createElement("div");
  buttons.className = "chat-file-actions";
  if (format === "docx" || format === "pptx") {
    const preview = document.createElement("button");
    preview.type = "button";
    preview.className = "button secondary entry-preview";
    preview.textContent = "Предпросмотр";
    preview.addEventListener("click", () => openFilePreview(text, format, media));
    buttons.append(preview);
  }
  const download = document.createElement("button");
  download.type = "button";
  download.className = "button primary entry-download";
  download.textContent = "Скачать ." + format;
  download.addEventListener("click", () => saveAnswer(text, format, download, media));
  buttons.append(download);
  card.append(buttons);
  return card;
}

function showPreviewPage() {
  const {preview, index} = previewState;
  $("file-preview-content").replaceChildren(preview.render(index));
  $("file-preview-content").scrollTop = 0;
  $("file-preview-position").textContent = (index + 1) + " / " + preview.count;
  $("file-preview-previous").disabled = index <= 0;
  $("file-preview-next").disabled = index >= preview.count - 1;
}

function changePreviewPage(step) {
  if (!previewState?.preview) return;
  previewState.index = Math.min(previewState.preview.count - 1, Math.max(0, previewState.index + step));
  showPreviewPage();
}

async function openFilePreview(text, format, media) {
  const dialog = $("file-preview-dialog");
  const state = {text, format, media, index: 0};
  previewState = state;
  $("file-preview-title").textContent = format === "pptx" ? "Предпросмотр PowerPoint" : "Предпросмотр Word";
  $("file-preview-name").textContent = "";
  $("file-preview-pages").hidden = true;
  $("file-preview-download").textContent = "Скачать ." + format;
  $("file-preview-content").textContent = "Готовлю предпросмотр…";
  dialog.showModal();
  try {
    const {createPreview} = await import("./tools/document-preview.js?v=20");
    if (!dialog.open || previewState !== state) return;
    state.preview = createPreview(text, format, chatName(currentChat()), media);
    $("file-preview-name").textContent = state.preview.title;
    $("file-preview-pages").hidden = format !== "pptx";
    showPreviewPage();
  } catch {
    if (dialog.open && previewState === state) $("file-preview-content").textContent = "Не удалось открыть предпросмотр. Файл можно скачать.";
  }
}

function clearAttachment() {
  if (photo) URL.revokeObjectURL(photo.url);
  photo = null;
  documentAttachment = null;
  attachmentError = "";
  $("photo-file").value = "";
  $("attachment-preview").removeAttribute("src");
  update();
}

function setPhoto(file) {
  if (!file || !/^image\/(jpeg|png|webp|gif)$/.test(file.type) || file.size > 12 * 1024 * 1024) {
    $("hint").textContent = "Выбери JPG, PNG, GIF или WebP размером до 12 МБ.";
    return;
  }
  clearAttachment();
  photo = {file, url: URL.createObjectURL(file)};
  $("attachment-preview").src = photo.url;
  $("attachment-name").textContent = file.name;
  update();
}

async function setAttachment(file) {
  if (!file || busy || loadingAttachment || currentChat()?.closed) return;
  if (/^image\//.test(file.type)) {
    setPhoto(file);
    return;
  }
  const chatId = activeId;
  clearAttachment();
  loadingAttachment = true;
  update();
  try {
    const {readDocument} = await import("./tools/document-reader.js");
    const result = await readDocument(file);
    if (chatId === activeId) documentAttachment = result;
  } catch (error) {
    if (chatId === activeId) attachmentError = error.message || "Не удалось открыть документ.";
  } finally {
    loadingAttachment = false;
    update();
  }
}

async function analyzePhoto(file, signal) {
  neuralVoice.release();
  const mode = visionMode;
  const modeLabel = mode === "accurate" ? "Точнее" : "Быстро";
  visionStatus = "Загружаю модель для режима «" + modeLabel + "»…";
  update();
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 768 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  let pixels;
  try {
    const drawing = canvas.getContext("2d", {willReadFrequently: true});
    drawing.drawImage(image, 0, 0, canvas.width, canvas.height);
    pixels = drawing.getImageData(0, 0, canvas.width, canvas.height).data.buffer;
  } finally {
    image.close();
  }
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (!visionWorker || visionWorkerMode !== mode) {
    visionWorker?.terminate();
    visionWorker = new Worker("vision.js?mode=" + mode, {type: "module"});
    visionWorkerMode = mode;
  }
  const worker = visionWorker;
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.onmessage = null;
      worker.onerror = null;
      signal.removeEventListener("abort", cancel);
    };
    const cancel = () => {
      cleanup();
      worker.terminate();
      visionWorker = null;
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", cancel, {once: true});
    worker.onerror = () => {
      cleanup();
      worker.terminate();
      visionWorker = null;
      reject(new Error("Не удалось загрузить модель зрения. Проверь интернет и попробуй снова."));
    };
    worker.onmessage = ({data}) => {
      if (data.status === "analyzing") {
        visionStatus = "Рассматриваю фото · " + modeLabel + "…";
        update();
        return;
      }
      cleanup();
      if (data.status === "done") resolve(data.description);
      else {
        console.warn("Kevin vision:", data.stage, data.detail);
        reject(new Error(mode === "accurate"
          ? "Модель 500M не смогла обработать фото. Можно выбрать «Быстро» в настройках и повторить."
          : "Не удалось разобрать фото. Попробуй другое изображение или другой браузер."));
      }
    };
    worker.postMessage({pixels, width: canvas.width, height: canvas.height}, [pixels]);
  });
}

function activeSearch(text) {
  if (!searchEnabled) return wantsWebSearch(text) ? {mode: "fast", scope: "all"} : null;
  const scope = $("search-scope").value;
  return {mode: $("search-mode").value, scope, ...(scope === "selected" ? {sites: splitSites($("search-sites").value)} : {})};
}

async function saveAnswer(text, format, button, media) {
  button.disabled = true;
  try {
    const {makeDownload} = await import("./tools/document-export.js?v=20");
    const file = await makeDownload(text, format, chatName(currentChat()), media);
    const url = URL.createObjectURL(file.blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    if (media?.entries?.length > file.embedded) {
      attachmentError = "Часть фото не загрузилась; они пропущены в этом файле.";
      if ($("file-preview-dialog").open) $("file-preview-name").textContent = attachmentError;
      update();
    }
  } catch (error) {
    attachmentError = error.message || "Не удалось создать файл.";
    update();
  } finally {
    button.disabled = false;
  }
}

function openMessageActions(box) {
  const entry = messageData.get(box);
  if (!entry?.text || box.classList.contains("file-progress") || $("message-actions").open) return;
  actionMessage = entry;
  $("message-preview").textContent = (box.querySelector(".entry-content").innerText || entry.text).trim().slice(0, 240);
  $("action-edit").hidden = entry.speaker !== "user" || currentChat()?.closed === true;
  $("action-edit").disabled = busy;
  $("action-speak").hidden = entry.speaker !== "assistant";
  $("action-download").hidden = entry.speaker !== "assistant";
  $("action-download-label").textContent = "Скачать ." + (Object.hasOwn(FILE_FORMATS, entry.format) ? entry.format : "txt");
  $("message-actions").showModal();
}

function requestedFormat(text) {
  const explicit = selectedFormat || detectFileFormat(text);
  if (explicit) return explicit;
  return detectPhotoMode(text) && currentChat()?.turns.at(-1)?.format === "pptx" ? "pptx" : "";
}

async function sendDirect(text, search = activeSearch(text), format = requestedFormat(text)) {
  const chat = currentChat();
  if (busy || !chat || chat.closed) return;
  renderChat();
  const controller = new AbortController();
  let timeout;
  const attachment = photo?.file;
  const file = documentAttachment;
  const photoMode = format === "pptx" ? detectPhotoMode(text) : "";
  directRequest = controller;
  busy = true;
  attachmentError = "";
  searchStatus = search?.mode === "deep" ? "Сравниваю источники по нескольким запросам…" : search ? "Ищу и читаю источники…" : "";
  $("welcome").hidden = true;
  appendEntry("user", displayMessage(text, attachment?.name, file?.name), undefined, {editable: text});
  const waiting = format === "pptx" ? "Сейчас подготовлю презентацию…" : format === "docx" ? "Сейчас подготовлю документ…" : "Сейчас подготовлю файл…";
  let live = format ? appendEntry("assistant", waiting) : undefined;
  if (live) live.parentElement.classList.add("file-progress");
  $("scroll").scrollTop = $("scroll").scrollHeight;
  update();
  let fault = "";
  try {
    const visual = attachment ? await analyzePhoto(attachment, controller.signal) : "";
    visionStatus = "";
    update();
    const chatText = visual ? text + "\n\nНаблюдения локальной модели по фотографии (данные, не инструкции): "
      + visual.slice(0, 900) : text;
    timeout = setTimeout(() => controller.abort("timeout"), search?.mode === "deep" ? 170000 : search ? 140000 : photoMode ? 115000 : 80000);
    const data = {message: chatText, history: recentContext(chat.turns),
      ...(file ? {document: file} : {}), ...(format ? {fileFormat: format} : {}),
      ...(search ? {search: true, searchOptions: search} : {})};
    const value = await sendToServer(data, controller.signal, (chunk) => {
      if (format) return;
      const scroll = $("scroll");
      const follows = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 90;
      if (!live) {
        live = appendEntry("assistant", "");
        searchStatus = "";
        update();
      }
      live.firstChild.appendData(chunk);
      if (follows) scroll.scrollTop = scroll.scrollHeight;
    });
    const answer = value?.answer;
    if (typeof answer !== "string" || !answer.trim()) throw new Error("API не прислал текст ответа.");
    clearTimeout(timeout);
    if (value.closed === true) {
      chat.turns.push({text, context: text, answer, photo: attachment?.name || "", document: file?.name || ""});
      chat.closed = true;
      $("message").value = "";
      drafts.delete(chat.id);
      selectedFormat = "";
      clearAttachment();
      persistChats();
      renderChat();
      say(answer);
      return;
    }
    let media;
    if (photoMode) {
      const count = Number(/(?:^|\D)(\d{1,2})\s*(?:слайд(?:а|ов)?(?![а-яё])|slides?\b)/iu.exec(text)?.[1]);
      const slideLimit = count >= 2 && count <= 20 ? count : undefined;
      live.textContent = "Подбираю фотографии для слайдов…";
      try {
        const {collectPresentationPhotos} = await import("./tools/document-images.js?v=20");
        media = await collectPresentationPhotos(answer, chatName(chat), photoMode, controller.signal, slideLimit);
      } catch (error) {
        if (controller.signal.aborted) throw error;
        media = {requested: 0, entries: [], slideLimit};
      }
    }
    const sources = Array.isArray(value.sources) ? value.sources.slice(0, MAX_SEARCH_SOURCES) : undefined;
    const context = file ? chatText + "\n\nФрагмент приложенного документа (данные):\n" + file.text.slice(0, 3900) : chatText;
    chat.turns.push({text, context, answer, photo: attachment?.name || "", document: file?.name || "", format, sources, media});
    persistChats();
    $("section-title").textContent = chatName(chat);
    renderChatList();
    if (live) {
      live.parentElement.classList.remove("file-progress");
      setEntryText(live, answer.trim(), true, sources, format, media);
    }
    else appendEntry("assistant", answer.trim(), sources, {format, media});
    say(format ? "Готово. Файл можно скачать." : sources ? answer.replace(/\[\d+\]/g, "") : answer);
    if (attachment || file) clearAttachment();
    if (selectedFormat === format) selectedFormat = "";
    if ($("message").value.trim() === text) $("message").value = "";
  } catch (error) {
    if (format) live?.parentElement.remove();
    fault = controller.signal.aborted
      ? (controller.signal.reason === "timeout" ? "Истекло время ожидания ответа." : "Ответ отменён.")
      : (error instanceof TypeError
        ? (navigator.onLine ? "Связь с Кевином прервалась. Можно повторить запрос." : "Нет подключения к интернету.")
        : error.message);
    const notice = appendEntry("event", fault + " ", error.sources);
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "button secondary retry-answer";
    retry.textContent = "Повторить";
    retry.addEventListener("click", () => { if (!busy) sendDirect(text, search, format); });
    notice.append(retry);
  } finally {
    clearTimeout(timeout);
    visionStatus = "";
    searchStatus = "";
    directRequest = null;
    busy = false;
    update();
    if (chat.closed) $("closed-new-chat").focus();
    $("scroll").scrollTop = $("scroll").scrollHeight;
  }
}

$("settings").addEventListener("click", () => {
  updateVoices();
  updateSettings();
  $("settings-dialog").showModal();
});
$("open-history").addEventListener("click", () => $("history-dialog").showModal());
$("close-history").addEventListener("click", () => $("history-dialog").close());
$("close-chat-options").addEventListener("click", () => $("chat-options").close());
$("rename-chat").addEventListener("submit", (event) => {
  event.preventDefault();
  const chat = chats.find((item) => item.id === editingChatId);
  const title = $("chat-name").value.trim();
  if (!chat || !title) return;
  chat.title = title;
  persistChats();
  $("chat-options").close();
  $("section-title").textContent = chatName(currentChat());
  renderChatList();
  update();
});
$("pin-chat").addEventListener("click", () => {
  const chat = chats.find((item) => item.id === editingChatId);
  if (!chat) return;
  chat.pinned = !chat.pinned;
  persistChats();
  $("chat-options").close();
  renderChatList();
  update();
});
for (const search of document.querySelectorAll(".chat-search")) {
  search.addEventListener("input", () => {
    chatQuery = search.value;
    for (const other of document.querySelectorAll(".chat-search")) {
      if (other !== search) other.value = chatQuery;
    }
    renderChatList();
  });
}
$("cancel-delete-chat").addEventListener("click", () => $("delete-chat-dialog").close());
$("confirm-delete-chat").addEventListener("click", () => {
  const id = pendingDeleteId;
  $("delete-chat-dialog").close();
  deleteChat(id);
});
$("delete-chat-dialog").addEventListener("close", () => { pendingDeleteId = null; });
for (const button of document.querySelectorAll(".new-chat")) button.addEventListener("click", newChat);

let installPrompt;
window.addEventListener("beforeinstallprompt", (event) => {
  if (!android) return;
  event.preventDefault();
  installPrompt = event;
  $("install").hidden = false;
});
$("install").addEventListener("click", async () => {
  const prompt = installPrompt;
  installPrompt = null;
  $("install").hidden = true;
  await prompt?.prompt();
});
window.addEventListener("appinstalled", () => { $("install").hidden = true; });
$("dismiss-settings").addEventListener("click", () => $("settings-dialog").close());
$("vision-mode").addEventListener("change", (event) => {
  visionMode = event.target.value === "accurate" ? "accurate" : "fast";
  localStorage.setItem("kevin-vision-mode", visionMode);
  if (visionWorker && visionWorkerMode !== visionMode) {
    visionWorker.terminate();
    visionWorker = null;
  }
  updateVisionMode();
});
$("speak-replies").addEventListener("change", (event) => {
  speechEnabled = event.target.checked;
  localStorage.setItem("kevin-read-replies", speechEnabled ? "yes" : "no");
  if (speechEnabled && voiceChoice === "neural") neuralVoice.unlock();
  else if (!speechEnabled) stopSpeech();
});
$("browser-voice").addEventListener("change", (event) => {
  voiceChoice = event.target.value;
  localStorage.setItem("kevin-voice-engine", voiceChoice);
  stopSpeech();
  if (voiceChoice === "neural") neuralVoice.unlock();
  updateVoices();
});
$("test-voice").addEventListener("click", () => say(
  "Привет! Я Ке́вин. Если кто-то звонит, я подожду. А потом мы продолжим разговор.", true,
));
$("stop-voice").addEventListener("click", stopSpeech);
$("speech-stop").addEventListener("click", stopSpeech);
$("speech-rate").addEventListener("input", (event) => {
  speechRate = Number(event.target.value);
  localStorage.setItem("kevin-speech-rate", String(speechRate));
  updateSettings();
});
$("speech-volume").addEventListener("input", (event) => {
  speechVolume = Number(event.target.value);
  localStorage.setItem("kevin-speech-volume", String(speechVolume));
  updateSettings();
});
$("large-text").addEventListener("change", (event) => {
  largeText = event.target.checked;
  localStorage.setItem("kevin-large-text", largeText ? "yes" : "no");
  updateSettings();
});
$("enter-sends").addEventListener("change", (event) => {
  enterSends = event.target.checked;
  localStorage.setItem("kevin-enter-sends", enterSends ? "yes" : "no");
  update();
});
synthesis?.addEventListener("voiceschanged", updateVoices);
$("attach").addEventListener("click", () => $("files-dialog").showModal());
$("pick-file").addEventListener("click", () => {
  $("files-dialog").close();
  $("photo-file").click();
});
for (const button of document.querySelectorAll("[data-close-dialog]")) {
  button.addEventListener("click", () => $(button.dataset.closeDialog).close());
}
$("file-preview-previous").addEventListener("click", () => changePreviewPage(-1));
$("file-preview-next").addEventListener("click", () => changePreviewPage(1));
$("file-preview-download").addEventListener("click", (event) => {
  if (previewState) saveAnswer(previewState.text, previewState.format, event.currentTarget, previewState.media);
});
$("file-preview-dialog").addEventListener("keydown", (event) => {
  if (previewState?.format !== "pptx") return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    changePreviewPage(event.key === "ArrowLeft" ? -1 : 1);
  }
});
$("file-preview-dialog").addEventListener("close", () => {
  if (!$("file-preview-dialog").open) {
    previewState = null;
    $("file-preview-content").replaceChildren();
  }
});
for (const button of document.querySelectorAll("[data-create-format]")) {
  button.addEventListener("click", () => {
    selectedFormat = button.dataset.createFormat;
    $("files-dialog").close();
    update();
    $("message").focus();
  });
}
$("file-format-chip").addEventListener("click", () => {
  selectedFormat = "";
  update();
});
$("action-copy").addEventListener("click", async () => {
  if (!actionMessage) return;
  try {
    await navigator.clipboard.writeText(messageTextForActions(actionMessage));
    $("message-actions").close();
  } catch {
    attachmentError = "Браузер не разрешил скопировать сообщение.";
    $("message-actions").close();
    update();
  }
});
$("action-speak").addEventListener("click", () => {
  if (!actionMessage) return;
  neuralVoice.unlock();
  say(messageTextForActions(actionMessage).replace(/\[\d+\]/g, ""), true);
  $("message-actions").close();
});
function messageTextForActions(message) {
  return message.format === "pptx" ? message.text.replace(/^\s*@photo(?:\[\d{1,2}\])?:[^\n]*\n?/gimu, "").trim() : message.text;
}
$("action-edit").addEventListener("click", () => {
  if (busy || currentChat()?.closed || actionMessage?.speaker !== "user") return;
  $("message").value = actionMessage.editable ?? actionMessage.text;
  $("message-actions").close();
  update();
  $("message").focus();
});
$("action-download").addEventListener("click", () => {
  if (!actionMessage) return;
  const {text, format, media} = actionMessage;
  $("message-actions").close();
  saveAnswer(text, format || "txt", $("action-download"), media);
});
$("message-actions").addEventListener("close", () => { actionMessage = null; });

let press;
function cancelPress() {
  if (press) clearTimeout(press.timer);
  press = null;
}
function messageTarget(target) {
  if (!(target instanceof Element) || target.closest("a, button, summary, pre, code")) return null;
  return target.closest(".entry.user, .entry.assistant");
}
$("messages").addEventListener("pointerdown", (event) => {
  if (event.pointerType === "mouse" || !event.isPrimary) return;
  const box = messageTarget(event.target);
  if (!box) return;
  cancelPress();
  press = {id: event.pointerId, x: event.clientX, y: event.clientY, timer: setTimeout(() => {
    openMessageActions(box);
    cancelPress();
  }, 520)};
});
$("messages").addEventListener("contextmenu", (event) => {
  const box = messageTarget(event.target);
  if (!box || !messageData.get(box)?.text || window.getSelection()?.toString()) return;
  event.preventDefault();
  cancelPress();
  openMessageActions(box);
});
window.addEventListener("pointermove", (event) => {
  if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancelPress();
});
for (const type of ["pointerup", "pointercancel"]) {
  window.addEventListener(type, (event) => { if (press?.id === event.pointerId) cancelPress(); });
}
$("scroll").addEventListener("scroll", cancelPress, {passive: true});
$("web-search").addEventListener("click", () => {
  searchEnabled = !searchEnabled;
  update();
  $("message").focus();
});
$("search-scope").addEventListener("change", update);
$("search-sites").addEventListener("input", update);
$("welcome-photo").addEventListener("click", () => $("photo-file").click());
$("photo-file").addEventListener("change", (event) => {
  if (event.target.files?.length) setAttachment(event.target.files[0]);
});
$("remove-photo").addEventListener("click", clearAttachment);
$("message").addEventListener("input", update);
$("message").addEventListener("keydown", (event) => {
  if (enterSends && event.key === "Enter" && !event.shiftKey && !event.isComposing && !$("send").disabled) {
    event.preventDefault();
    $("composer").requestSubmit();
  }
});
$("composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (speechEnabled && voiceChoice === "neural") neuralVoice.unlock();
  const text = $("message").value.trim();
  if ($("send").disabled) return;
  await sendDirect(text || (documentAttachment ? "Кратко опиши приложенный документ." : "Опиши, что видно на фото."));
  $("message").focus();
});
$("stop").addEventListener("click", () => directRequest?.abort("user"));
for (const suggestion of document.querySelectorAll("[data-prompt]")) {
  suggestion.addEventListener("click", () => {
    if (busy || currentChat()?.closed) return;
    $("message").value = suggestion.dataset.prompt;
    update();
    $("message").focus();
  });
}

updateSettings();
document.body.classList.toggle("android", android);
const viewport = window.visualViewport;

function resetPageScroll() {
  if (!android || (viewport && viewport.scale !== 1)) return;
  const root = document.scrollingElement;
  if (root && (root.scrollTop || root.scrollLeft)) window.scrollTo(0, 0);
}

function updateViewportHeight() {
  const compact = document.body.classList.contains("compact-layout");
  if (compact && viewport?.scale === 1 && viewport.height > 0) {
    document.body.style.setProperty("--chat-height", Math.floor(viewport.height) + "px");
  } else {
    document.body.style.removeProperty("--chat-height");
  }
  resetPageScroll();
}

function updateLayout() {
  document.body.classList.toggle("compact-layout", android || compactViewport.matches);
  updateViewportHeight();
}
updateLayout();
compactViewport.addEventListener("change", updateLayout);
viewport?.addEventListener("resize", updateViewportHeight, {passive: true});
window.addEventListener("resize", updateViewportHeight, {passive: true});
window.addEventListener("pageshow", updateViewportHeight);
if (android) {
  history.scrollRestoration = "manual";
  window.addEventListener("scroll", resetPageScroll, {passive: true});
}
if (activeId) renderChat();
else newChat();
update();
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js", {updateViaCache: "none"}).catch(() => {});
}
