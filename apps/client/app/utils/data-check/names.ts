/* What a column's heading says about its numbers. Headings come in any language. */

const lastWords = new Set(
  (
    'id ids uuid guid key code zip zipcode postcode postal pincode pin ' +
    'sku barcode ean upc gtin isbn issn iban account acct ssn serial ref reference hash token number no nr ' +
    'plz postleitzahl kennung nummer siret siren codigo ' +
    'folio matricula dni nif cep cpf cnpj codice \u043d\u043e\u043c\u0435\u0440 \u043a\u043e\u0434 ' +
    '\u0438\u043d\u0434\u0435\u043a\u0441 ' +
    '\u0430\u0440\u0442\u0438\u043a\u0443\u043b \u0438\u043d\u043d'
  ).split(' ')
);
/** On their own these name an amount as often as an ID, so they need a word before them. */
const weakWords = /^(?:number|no|nr|ref|key)$/;
/** Written as one word, as in Kundennummer. The others are number and code in East Asia. */
const endings =
  /.(?:nummer|nr)$|(?:\u756a\u53f7|\u7f16\u53f7|\u7de8\u865f|\u53f7\u7801|\u865f\u78bc|\u90ae\u7f16|\ubc88\ud638|\ucf54\ub4dc)$/;

const getWords = (name: string) =>
  name
    // Without accents, so telefono matches either way.
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .normalize('NFC')
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\d]+/u)
    .filter(Boolean);

/** Whether a column's name says its numbers are labels, such as an ID or a postcode. */
export const isCodeName = (name: string) => {
  const words = getWords(name);
  while (words.length > 1 && /^\d+$/.test(words[words.length - 1])) words.pop();
  const last = words.at(-1)?.replace(/(?<=\D)\d+$/, '') ?? '';
  if (
    /^(?:id|zip|postal|pin)$/.test(words[words.length - 2] ?? '') &&
    /^(?:number|no|code|num)$/.test(last)
  )
    return true;
  if (endings.test(last)) return true;
  if (!lastWords.has(last)) return false;
  return (
    !weakWords.test(last) ||
    (words.length > 1 && !/^(?:total|avg|average|the|max|min)$/.test(words[words.length - 2]))
  );
};

const createTest = (words: string) => {
  const known = new Set(words.split(' '));
  return (name: string) => getWords(name).some((word) => known.has(word));
};

/** Counts by device have these headings too, so the numbers have to look the part. */
export const isPhoneName = createTest(
  'phone tel telephone mobile cell fax whatsapp telefon handy telefoon telefono telefone celular movil ' +
    '\u0442\u0435\u043b\u0435\u0444\u043e\u043d \u7535\u8bdd \u96fb\u8a71'
);
export const isYearName = createTest('year yr yrs fy jahr annee ano anno');
export const isPlaceName = createTest('lat latitude lng lon long longitude');
/** Large numbers of one length are amounts under one of these, and labels otherwise. */
export const isAmountName = createTest(
  'amount amounts revenue sales total price cost costs balance budget income salary profit value worth population ' +
    'turnover gdp capital assets debt volume views visits bytes size area distance count sum paid due ' +
    'umsatz betrag summe preis kosten gehalt wert einwohner bevolkerung montant prix cout valeur importe monto ' +
    'ingresos valor precio costo importo prezzo costi ricavi bedrag omzet prijs'
);
/** Counting up in these is a measure, not a row's number. */
export const isScaleName = createTest(
  'year yr yrs fy quarter month week day days age hour hours minute minutes min sec second seconds time step ' +
    'epoch depth distance level score rank size qty quantity count temperature degree degrees percent jahr monat ' +
    'woche tag alter annee mois semaine jour ano mes semana dia edad'
);
export const isPeriodName = createTest('period month yyyymm yearmonth ym date monat mois mes');
