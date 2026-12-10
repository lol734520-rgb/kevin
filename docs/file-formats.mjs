export const FILE_FORMATS = Object.freeze({docx: "Word", pptx: "PowerPoint", csv: "Таблица CSV", md: "Markdown", txt: "Текст"});

export function detectFileFormat(message) {
  if (!/(?:созда[йь]|сдела[йть]|подготов|собер|напиши|оформи|экспортир|сохрани|сгенерир|create|make|export|prepare|generate)/iu.test(message)) return "";
  if (/презентаци|пауэрпоинт|поверпоинт|\b(?:pptx|powerpoint|presentation)\b/iu.test(message)) return "pptx";
  if (/ворд|\b(?:docx|word)\b/iu.test(message)) return "docx";
  if (/\bcsv\b/iu.test(message)) return "csv";
  if (/\b(?:md|markdown)\b/iu.test(message)) return "md";
  if (/текстов[а-я]+\s+файл|\btxt\b/iu.test(message)) return "txt";
  return "";
}
