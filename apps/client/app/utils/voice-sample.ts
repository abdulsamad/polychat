const samples: Record<string, string> = {
  ar: 'مرحبا! هكذا سأقرأ لك الردود.',
  bn: 'হ্যালো! আপনার উত্তরগুলো এমন শোনাবে।',
  cs: 'Dobrý den! Takto budou znít vaše odpovědi.',
  da: 'Hej! Sådan kommer dine svar til at lyde.',
  de: 'Hallo! So werden deine Antworten klingen.',
  el: 'Γεια σας! Έτσι θα ακούγονται οι απαντήσεις σας.',
  en: 'Hello! This is how your replies will sound.',
  es: '¡Hola! Así sonarán tus respuestas.',
  fa: 'سلام! پاسخ‌های شما این‌طور شنیده می‌شوند.',
  fi: 'Hei! Tältä vastauksesi kuulostavat.',
  fil: 'Kumusta! Ganito ang magiging tunog ng mga sagot sa iyo.',
  fr: 'Bonjour ! Voici comment vos réponses seront lues.',
  gu: 'નમસ્તે! તમારા જવાબો આવા સંભળાશે.',
  he: 'שלום! כך יישמעו התשובות שלך.',
  hi: 'नमस्ते! आपके जवाब ऐसे सुनाई देंगे।',
  hu: 'Üdvözlöm! Így fognak hangzani a válaszai.',
  id: 'Halo! Seperti inilah jawaban Anda akan terdengar.',
  it: 'Ciao! Ecco come suoneranno le tue risposte.',
  ja: 'こんにちは。返答はこのように読み上げられます。',
  kn: 'ನಮಸ್ಕಾರ! ನಿಮ್ಮ ಉತ್ತರಗಳು ಹೀಗೆ ಕೇಳಿಸುತ್ತವೆ.',
  ko: '안녕하세요! 답변은 이렇게 들립니다.',
  ml: 'നമസ്കാരം! നിങ്ങളുടെ മറുപടികൾ ഇങ്ങനെയായിരിക്കും കേൾക്കുക.',
  mr: 'नमस्कार! तुमची उत्तरे अशी ऐकू येतील.',
  ms: 'Helo! Beginilah bunyi jawapan anda.',
  nb: 'Hei! Slik kommer svarene dine til å høres ut.',
  nl: 'Hallo! Zo zullen je antwoorden klinken.',
  pa: 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ! ਤੁਹਾਡੇ ਜਵਾਬ ਇਸ ਤਰ੍ਹਾਂ ਸੁਣਾਈ ਦੇਣਗੇ।',
  pl: 'Cześć! Tak będą brzmieć twoje odpowiedzi.',
  pt: 'Olá! É assim que as suas respostas vão soar.',
  ro: 'Bună! Așa vor suna răspunsurile tale.',
  ru: 'Здравствуйте! Так будут звучать ваши ответы.',
  sv: 'Hej! Så här kommer dina svar att låta.',
  sw: 'Habari! Hivi ndivyo majibu yako yatakavyosikika.',
  ta: 'வணக்கம்! உங்கள் பதில்கள் இப்படித்தான் ஒலிக்கும்.',
  te: 'నమస్తే! మీ సమాధానాలు ఇలా వినిపిస్తాయి.',
  th: 'สวัสดี! คำตอบของคุณจะมีเสียงแบบนี้',
  tr: 'Merhaba! Yanıtlarınız böyle duyulacak.',
  uk: 'Вітаю! Так звучатимуть ваші відповіді.',
  ur: 'السلام علیکم! آپ کے جوابات ایسے سنائی دیں گے۔',
  vi: 'Xin chào! Câu trả lời của bạn sẽ nghe như thế này.',
  zh: '你好！回复听起来就是这样。',
};

/** A tag's language and region, as "English (United States)", in English or in `shownIn`. */
export const getLanguageName = (tag: string, shownIn = 'en') => {
  try {
    const names = new Intl.DisplayNames([shownIn], {
      type: 'language',
      languageDisplay: 'standard',
    });
    // 001 is the whole world, which would be shown as a number.
    return names.of(tag.replace(/-001$/, '')) ?? tag;
  } catch {
    // Not a tag the browser can read.
    return tag;
  }
};

/** Something to say in a language: its own name where there is no sentence for it. */
export const getVoiceSample = (tag: string) =>
  samples[tag.toLowerCase().split('-')[0]] ?? getLanguageName(tag, tag);
