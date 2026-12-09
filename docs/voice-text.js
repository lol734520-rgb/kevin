const COMMON_STRESS = {
  кевин: "ке́вин", кевина: "ке́вина", кевину: "ке́вину", кевином: "ке́вином", кевине: "ке́вине",
  звонит: "звони́т", позвонит: "позвони́т", звонят: "звоня́т",
  торты: "то́рты", тортов: "то́ртов", красивее: "краси́вее",
  договор: "догово́р", договоры: "догово́ры", каталог: "катало́г",
  квартал: "кварта́л", баловать: "балова́ть", облегчить: "облегчи́ть",
};

function accent(phrase, [stress = {}, yo = {}, ambiguousStress = {}, ambiguousYo = {}]) {
  return phrase.replace(/[а-яё][а-яё\u0301]*/giu, (word) => {
    if (word.includes("\u0301")) return word;
    const key = word.toLocaleLowerCase("ru");
    const withYo = !Object.hasOwn(ambiguousYo, key) && Object.hasOwn(yo, key) ? yo[key] : key;
    const variant = COMMON_STRESS[key] || (
      !Object.hasOwn(ambiguousStress, key) && Object.hasOwn(stress, withYo)
        ? stress[withYo].replace(/\+([аеёиоуыэюя])/giu, "$1\u0301") : withYo
    );
    if (word === word.toLocaleUpperCase("ru")) return variant.toLocaleUpperCase("ru");
    if (word[0] === word[0].toLocaleUpperCase("ru")) return variant[0].toLocaleUpperCase("ru") + variant.slice(1);
    return variant;
  });
}

export function speechPhrases(source, dictionaries = []) {
  const text = source.normalize("NFC")
    .replace(/```[\s\S]*?```/g, "\nФрагмент кода в чате.\n")
    .replace(/\[([^\]\n]+)\]\(https?:\/\/[^\s)]+\)/g, "$1")
    .replace(/https?:\/\/[^\s<>()]+/g, "ссылка")
    .replace(/^[\t ]*(?:[-•–]|\d{1,2}[.)])\s+/gm, "")
    .replace(/[*#_`]/g, "")
    .replace(/\bAPI\b/gi, "эй-пи-ай")
    .trim();
  const segments = new Intl.Segmenter("ru", {granularity: "sentence"});
  const groups = [];
  for (const paragraph of text.split(/\n+/)) {
    const pieces = [];
    for (const {segment} of segments.segment(paragraph)) {
      let phrase = segment.trim();
      while (phrase.length > 200) {
        const cut = phrase.lastIndexOf(" ", 200);
        const end = cut > 40 ? cut : 200;
        pieces.push({text: accent(phrase.slice(0, end), dictionaries), pause: 130});
        phrase = phrase.slice(end).trimStart();
      }
      if (phrase) pieces.push({text: accent(phrase, dictionaries), pause: 230});
    }
    if (pieces.length) {
      pieces.at(-1).pause = 400;
      groups.push(...pieces);
    }
  }
  if (groups.length) groups.at(-1).pause = 0;
  return groups;
}
