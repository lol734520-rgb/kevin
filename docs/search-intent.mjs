const WEB_REQUEST = /(?:^|[^\p{L}])(?:(?:найди|поищи|проверь|посмотри|погугли|поищите|найдите)\s+(?:это\s+)?(?:в\s+интернете|в\s+сети|онлайн)|search\s+(?:the\s+)?web|look\s+(?:it\s+)?up\s+online)(?=$|[^\p{L}])/iu;

export function wantsWebSearch(text) {
  return WEB_REQUEST.test(text);
}

export function webQuery(text) {
  return text.replace(WEB_REQUEST, " ")
    .split(/\s+и\s+(?:расскажи|объясни|сравни|скажи|напиши)(?!\p{L})/iu, 1)[0]
    .replace(/[\s,:;?!]+/g, " ").trim().slice(0, 360);
}
