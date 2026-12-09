import {inlineSites} from "./search-options.mjs";

const WEB_REQUEST = /(?:^|[^\p{L}])(?:(?:найди|поищи|проверь|посмотри|погугли|поищите|найдите)\s+(?:это\s+)?(?:в\s+интернете|в\s+сети|онлайн)|search\s+(?:the\s+)?web|look\s+(?:it\s+)?up\s+online)(?=$|[^\p{L}])/iu;

export function wantsWebSearch(text) {
  return WEB_REQUEST.test(text) || inlineSites(text).length > 0
    || /(?:проверь|поищи|найди|ищи)\s+только\s+(?:(?:на|по)\s+)?(?:официальн[а-я]*\s+)?сайт[а-я]*/iu.test(text);
}

export function webQuery(text) {
  return text.replace(WEB_REQUEST, " ")
    .split(/\s+и\s+(?:расскажи|объясни|сравни|скажи|напиши)(?!\p{L})/iu, 1)[0]
    .replace(/[\s,:;?!]+/g, " ").trim().slice(0, 360);
}
