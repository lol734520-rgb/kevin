export const FILE_FORMATS = Object.freeze({docx: "Word", pptx: "PowerPoint", csv: "Таблица CSV", md: "Markdown", txt: "Текст"});

export function detectPhotoMode(message) {
  const picture = /(?:фото|картин|изображен|иллюстрац|\b(?:photo|image|picture)s?\b)/iu;
  if (!picture.test(message) || /без\s+(?:фото|картин|изображен|иллюстрац)|without\s+(?:photos?|images?|pictures?)/iu.test(message)) return "";
  if (/(?:к|для|у)\s+кажд[а-я]+\s+(?:тип|вид|пункт|категори|объект|пример)|кажд[а-я]+\s+(?:тип|вид|пункт|категори)[^.!?]{0,40}(?:фото|картин|изображен)|(?:each|every)\s+(?:type|item|category|example)/iu.test(message)) return "items";
  return /(?:добав|встав|подбер|найди|возьми|интернет|на\s+кажд|по\s+(?:одному|одной|фото)|(?:^|\s)с\s+(?:фото|картин|изображен|иллюстрац)|include|add|with|each|every)/iu.test(message) ? "slides" : "";
}

export function detectFileFormat(message) {
  if (!/(?:созда[йь]|сдела[йть]|подготов|собер|напиши|оформи|экспортир|сохрани|сгенерир|create|make|export|prepare|generate)/iu.test(message)) return "";
  if (/презентаци|пауэрпоинт|поверпоинт|\b(?:pptx|powerpoint|presentation)\b/iu.test(message)) return "pptx";
  if (/ворд|\b(?:docx|word)\b/iu.test(message)) return "docx";
  if (/\bcsv\b/iu.test(message)) return "csv";
  if (/\b(?:md|markdown)\b/iu.test(message)) return "md";
  if (/текстов[а-я]+\s+файл|\btxt\b/iu.test(message)) return "txt";
  return "";
}
