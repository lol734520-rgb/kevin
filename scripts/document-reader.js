import {unzipSync, strFromU8} from "fflate";

export const MAX_DOCUMENT_BYTES = 12 * 1024 * 1024;
const MAX_EXTRACTED = 16000;
const MAX_PAGES = 80;

function readParagraphs(xml, paragraph, text) {
  const root = new DOMParser().parseFromString(xml, "application/xml");
  if (root.querySelector("parsererror")) throw new Error("Структура файла повреждена.");
  return Array.from(root.getElementsByTagNameNS("*", paragraph), (p) =>
    Array.from(p.getElementsByTagNameNS("*", text), (node) => node.textContent).join("").trim()).filter(Boolean);
}

function office(bytes, format) {
  let total = 0;
  let partial = false;
  const wanted = format === "docx" ? /^word\/document\.xml$/ : /^ppt\/slides\/slide\d+\.xml$/;
  const files = unzipSync(bytes, {filter: ({name, originalSize}) => {
    if (!wanted.test(name)) return false;
    total += originalSize;
    if (total <= 12 * 1024 * 1024) return true;
    partial = true;
    return false;
  }});
  const paths = Object.keys(files).sort((a, b) => a.localeCompare(b, "en", {numeric: true}));
  const text = paths.slice(0, MAX_PAGES).map((path) => {
    const paragraphs = readParagraphs(strFromU8(files[path]), "p", "t");
    const prefix = format === "pptx" ? "Слайд " + path.match(/(\d+)\.xml$/)[1] + "\n" : "";
    return paragraphs.length ? prefix + paragraphs.join("\n") : "";
  }).filter(Boolean).join("\n\n");
  return {text, partial: partial || paths.length > MAX_PAGES};
}

async function pdf(bytes) {
  const {getDocument, GlobalWorkerOptions} = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const assets = new URL("./", import.meta.url);
  GlobalWorkerOptions.workerSrc = new URL("pdf.worker.mjs", assets).href;
  const task = getDocument({data: bytes, isEvalSupported: false,
    cMapUrl: new URL("cmaps/", assets).href, cMapPacked: true,
    standardFontDataUrl: new URL("standard_fonts/", assets).href,
    wasmUrl: new URL("wasm/", assets).href});
  try {
    const document = await task.promise;
    const sections = [];
    let length = 0;
    let page = 1;
    while (page <= Math.min(document.numPages, MAX_PAGES) && length < MAX_EXTRACTED) {
      const current = await document.getPage(page);
      const content = await current.getTextContent();
      const text = content.items.map((item) => typeof item.str === "string" ? item.str + (item.hasEOL ? "\n" : " ") : "").join("").trim();
      if (text) sections.push("Страница " + page + "\n" + text);
      length += text.length;
      current.cleanup();
      page++;
    }
    return {text: sections.join("\n\n"), partial: page <= document.numPages};
  } finally {
    await task.destroy().catch(() => {});
  }
}

export async function readDocument(file) {
  const format = file.name.split(".").at(-1)?.toLowerCase();
  if (!["pdf", "docx", "pptx"].includes(format)) throw new Error("Выбери PDF, DOCX или PPTX.");
  if (!file.size || file.size > MAX_DOCUMENT_BYTES) throw new Error("Выбери файл размером до 12 МБ.");
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const {text, partial} = format === "pdf" ? await pdf(bytes) : office(bytes, format);
    const clean = text.replace(/\u0000/g, "").trim();
    if (!clean) throw new Error(format === "pdf"
      ? "В PDF нет читаемого текста. Для скана отправь нужную страницу как фото."
      : "В документе нет читаемого текста.");
    return {name: file.name.slice(0, 170), text: clean.slice(0, MAX_EXTRACTED), partial: partial || clean.length > MAX_EXTRACTED};
  } catch (error) {
    if (error.message.startsWith("В ") || error.message === "Структура файла повреждена.") throw error;
    throw new Error("Не удалось прочитать файл. Проверь, открывается ли он без пароля.");
  }
}
