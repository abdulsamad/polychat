const samples: Record<string, string> = {
  ar: 'مرحبا! هكذا سأقرأ لك الردود.',
  en: 'Hello! This is how your replies will sound.',
  hi: 'नमस्ते! आपके जवाब ऐसे सुनाई देंगे।',
  tr: 'Merhaba! Yanıtlarınız böyle duyulacak.',
  ur: 'السلام علیکم! آپ کے جوابات ایسے سنائی دیں گے۔',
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
