import {fetchText} from "./research.mjs";

const CURRENCIES = [
  {code: "USD", name: "доллара США", pattern: /доллар[а-я]*|\busd\b|\$/iu},
  {code: "EUR", name: "евро", pattern: /евро(?![а-я])|\beur\b|€/iu},
  {code: "CNY", name: "китайского юаня", pattern: /юан[ьяеюи]|\bcny\b/iu},
];
const MOSCOW_DATE = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric",
});
const NUMBER = new Intl.NumberFormat("ru-RU", {minimumFractionDigits: 2, maximumFractionDigits: 6});
const BANK = "https://www.cbr.ru";

export function rateRequest(message, now = new Date()) {
  if (!/(?:^|[^\p{L}])курс[а-я]*(?![а-я])|exchange rate/iu.test(message)
      || /https?:|прогноз|ожида|будет|бирж|неофициальн|черн[ыо]|покупк|продаж|в банк[еаи](?![а-я])|обменник|динамик|средн|максим|миним|график|измен|упал|вырос|сравни|за период|в конце|на конец|в начале|помесяч|по месяц|завтра|вчера|в прошлом|прошл(?:ом|ый)|\b(?:forecast|prediction|average|history|chart)\b/iu.test(message)) return null;
  const currencies = CURRENCIES.filter(({pattern}) => pattern.test(message));
  if (currencies.length !== 1) return null;
  const today = MOSCOW_DATE.format(now);
  const [day, month, year] = today.split(".").map(Number);
  const date = message.match(/(?<!\d)(\d{1,2})[./](\d{1,2})[./](20\d{2})(?!\d)/u);
  const years = [...message.matchAll(/\b20\d{2}\b/g)].map(([value]) => Number(value));
  if (years.length > 1 || /январ|феврал|март|апрел|\sма[йяе](?![а-я])|июн|июл|август|сентябр|октябр|ноябр|декабр/iu.test(message)) return null;
  const askedYear = years[0] ?? year;
  const parts = date ? [Number(date[1]), Number(date[2]), askedYear]
    : askedYear < year ? [31, 12, askedYear] : [day, month, year];
  const [requestedDay, requestedMonth, requestedYear] = parts;
  const requested = new Date(Date.UTC(requestedYear, requestedMonth - 1, requestedDay));
  const todayUtc = new Date(Date.UTC(year, month - 1, day));
  if (askedYear > year || requested > todayUtc
      || requested.getUTCMonth() !== requestedMonth - 1 || requested.getUTCDate() !== requestedDay) return null;
  return {
    currency: currencies[0],
    date: parts.map((part) => String(part).padStart(2, "0")).join("."),
    yearEnd: !date && askedYear < year ? askedYear : null,
  };
}

export async function exchangeRate({currency, date, yearEnd}) {
  const endpoint = new URL("/scripts/XML_daily.asp", BANK);
  endpoint.searchParams.set("date_req", date.replaceAll(".", "/"));
  const xml = await fetchText(endpoint, {headers: {Accept: "application/xml, text/xml"}, timeout: 8500, limit: 98304});
  const effective = xml.match(/<ValCurs\b[^>]*\bDate="(\d{2}\.\d{2}\.\d{4})"/i)?.[1];
  // The XML uses a legacy encoding, but the date, currency codes and values are ASCII.
  const record = [...xml.matchAll(/<Valute\b[^>]*>([\s\S]*?)<\/Valute>/gi)]
    .map(([, body]) => body).find((body) => body.includes("<CharCode>" + currency.code + "</CharCode>"));
  const nominal = Number(record?.match(/<Nominal>(\d+)<\/Nominal>/)?.[1]);
  const amount = Number(record?.match(/<Value>(\d+(?:,\d+)?)<\/Value>/)?.[1]?.replace(",", "."));
  const chronological = (value) => value.split(".").reverse().join("");
  if (!effective || chronological(effective) > chronological(date)
      || !Number.isSafeInteger(nominal) || nominal < 1 || !Number.isFinite(amount) || amount <= 0) {
    throw new Error("Missing exchange rate");
  }
  const source = new URL("/currency_base/daily/", BANK);
  source.search = new URLSearchParams({"UniDbQuery.Posted": "True", "UniDbQuery.To": effective});
  const heading = yearEnd ? "Официальный курс " + currency.name + " на конец " + yearEnd + " года"
    : "Официальный курс " + currency.name + " на " + date;
  const since = effective !== date ? " Курс действует с " + effective + "." : "";
  return {
    answer: heading + " — 1 " + currency.code + " = " + NUMBER.format(amount / nominal) + " ₽ [1]." + since
      + "\n\nЭто курс Банка России. В обменниках и банках цена может отличаться.",
    sources: [{title: "Банк России — официальные курсы валют", url: source.href, date: effective.split(".").reverse().join("-"), official: true}],
  };
}
