/** Without a region: voices and the microphone take that from the browser. */
export const languages = [
  { code: 'en', text: 'English', nativeText: 'English' },
  { code: 'ar', text: 'Arabic', nativeText: 'العربية' },
  { code: 'bn', text: 'Bengali', nativeText: 'বাংলা' },
  { code: 'zh-Hans', text: 'Chinese (Simplified)', nativeText: '简体中文' },
  { code: 'zh-Hant', text: 'Chinese (Traditional)', nativeText: '繁體中文' },
  { code: 'cs', text: 'Czech', nativeText: 'Čeština' },
  { code: 'da', text: 'Danish', nativeText: 'Dansk' },
  { code: 'nl', text: 'Dutch', nativeText: 'Nederlands' },
  { code: 'fil', text: 'Filipino', nativeText: 'Filipino' },
  { code: 'fi', text: 'Finnish', nativeText: 'Suomi' },
  { code: 'fr', text: 'French', nativeText: 'Français' },
  { code: 'de', text: 'German', nativeText: 'Deutsch' },
  { code: 'el', text: 'Greek', nativeText: 'Ελληνικά' },
  { code: 'gu', text: 'Gujarati', nativeText: 'ગુજરાતી' },
  { code: 'he', text: 'Hebrew', nativeText: 'עברית' },
  { code: 'hi', text: 'Hindi', nativeText: 'हिन्दी' },
  { code: 'hu', text: 'Hungarian', nativeText: 'Magyar' },
  { code: 'id', text: 'Indonesian', nativeText: 'Bahasa Indonesia' },
  { code: 'it', text: 'Italian', nativeText: 'Italiano' },
  { code: 'ja', text: 'Japanese', nativeText: '日本語' },
  { code: 'kn', text: 'Kannada', nativeText: 'ಕನ್ನಡ' },
  { code: 'ko', text: 'Korean', nativeText: '한국어' },
  { code: 'ms', text: 'Malay', nativeText: 'Bahasa Melayu' },
  { code: 'ml', text: 'Malayalam', nativeText: 'മലയാളം' },
  { code: 'mr', text: 'Marathi', nativeText: 'मराठी' },
  { code: 'nb', text: 'Norwegian', nativeText: 'Norsk' },
  { code: 'fa', text: 'Persian', nativeText: 'فارسی' },
  { code: 'pl', text: 'Polish', nativeText: 'Polski' },
  { code: 'pt', text: 'Portuguese', nativeText: 'Português' },
  { code: 'pa', text: 'Punjabi', nativeText: 'ਪੰਜਾਬੀ' },
  { code: 'ro', text: 'Romanian', nativeText: 'Română' },
  { code: 'ru', text: 'Russian', nativeText: 'Русский' },
  { code: 'es', text: 'Spanish', nativeText: 'Español' },
  { code: 'sw', text: 'Swahili', nativeText: 'Kiswahili' },
  { code: 'sv', text: 'Swedish', nativeText: 'Svenska' },
  { code: 'ta', text: 'Tamil', nativeText: 'தமிழ்' },
  { code: 'te', text: 'Telugu', nativeText: 'తెలుగు' },
  { code: 'th', text: 'Thai', nativeText: 'ไทย' },
  { code: 'tr', text: 'Turkish', nativeText: 'Türkçe' },
  { code: 'uk', text: 'Ukrainian', nativeText: 'Українська' },
  { code: 'ur', text: 'Urdu', nativeText: 'اردو' },
  { code: 'vi', text: 'Vietnamese', nativeText: 'Tiếng Việt' },
] as const;

export type LanguageCode = (typeof languages)[number]['code'];

/** The language of a code. Settings, backups and open tabs may still have one with a region, as `en-IN`. */
export const findLanguage = (code: string) =>
  languages.find((language) => language.code === code) ??
  languages.find((language) => language.code === code.split('-')[0]);
