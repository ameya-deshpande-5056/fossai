// src/i18n/locales.ts — Multi-language localization matching all 23 Android locale splits + English
export interface LocaleInfo {
  code: string;
  name: string;
  nativeName: string;
  rtl?: boolean;
}

export const SUPPORTED_LOCALES: LocaleInfo[] = [
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', rtl: true },
  { code: 'de', name: 'German', nativeName: 'Deutsch' },
  { code: 'es', name: 'Spanish', nativeName: 'Español' },
  { code: 'et', name: 'Estonian', nativeName: 'Eesti' },
  { code: 'fi', name: 'Finnish', nativeName: 'Suomi' },
  { code: 'fr', name: 'French', nativeName: 'Français' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'hu', name: 'Hungarian', nativeName: 'Magyar' },
  { code: 'in', name: 'Indonesian', nativeName: 'Bahasa Indonesia' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語' },
  { code: 'ko', name: 'Korean', nativeName: '한국어' },
  { code: 'ms', name: 'Malay', nativeName: 'Bahasa Melayu' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands' },
  { code: 'pl', name: 'Polish', nativeName: 'Polski' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский' },
  { code: 'sv', name: 'Swedish', nativeName: 'Svenska' },
  { code: 'th', name: 'Thai', nativeName: 'ไทย' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe' },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt' },
  { code: 'zh', name: 'Chinese', nativeName: '中文' },
];

type TranslationDict = Record<string, string>;

const EN: TranslationDict = {
  newChat: 'New Chat',
  search: 'Search',
  settings: 'Settings',
  temporaryChat: 'Temporary',
  web: 'Web',
  focus: 'Focus',
  reasoning: 'Reasoning',
  length: 'Length',
  send: 'Send message',
  stop: 'Stop generating',
  voice: 'Voice dictation',
  composerPlaceholder: 'Ask anything, type / for skills, or drop a file…',
  images: 'Images',
  mail: 'Mail',
  recording: 'Recording',
  slides: 'Slides',
  recipes: 'Recipes',
  browser: 'Browser',
  calendar: 'Calendar',
  usage: 'Usage',
  bots: 'Bots',
  channels: 'Channels',
  privacyNote: '100% local-first · zero telemetry',
};

const TRANSLATIONS: Record<string, Partial<TranslationDict>> = {
  en: EN,
  es: { newChat: 'Nuevo chat', search: 'Buscar', settings: 'Ajustes', temporaryChat: 'Temporal', web: 'Web', send: 'Enviar', stop: 'Detener', voice: 'Dictado', recipes: 'Recetas', calendar: 'Calendario', usage: 'Uso' },
  fr: { newChat: 'Nouvelle discussion', search: 'Rechercher', settings: 'Paramètres', temporaryChat: 'Temporaire', web: 'Web', send: 'Envoyer', stop: 'Arrêter', voice: 'Dictée', recipes: 'Recettes', calendar: 'Calendrier', usage: 'Utilisation' },
  de: { newChat: 'Neuer Chat', search: 'Suchen', settings: 'Einstellungen', temporaryChat: 'Temporär', web: 'Web', send: 'Senden', stop: 'Stopp', voice: 'Diktat', recipes: 'Rezepte', calendar: 'Kalender', usage: 'Nutzung' },
  it: { newChat: 'Nuova chat', search: 'Cerca', settings: 'Impostazioni', temporaryChat: 'Temporanea', web: 'Web', send: 'Invia', stop: 'Ferma', voice: 'Dettatura', recipes: 'Ricette', calendar: 'Calendario', usage: 'Utilizzo' },
  pt: { newChat: 'Nova conversa', search: 'Pesquisar', settings: 'Configurações', temporaryChat: 'Temporária', web: 'Web', send: 'Enviar', stop: 'Parar', voice: 'Ditado', recipes: 'Receitas', calendar: 'Calendário', usage: 'Uso' },
  hi: { newChat: 'नई चैट', search: 'खोजें', settings: 'सेटिंग्स', temporaryChat: 'अस्थायी', web: 'वेब', send: 'भेजें', stop: 'रोकें', voice: 'आवाज़', recipes: 'व्यंजन', calendar: 'कैलेंडर', usage: 'उपयोग' },
  ja: { newChat: '新しいチャット', search: '検索', settings: '設定', temporaryChat: '一時チャット', web: 'ウェブ', send: '送信', stop: '停止', voice: '音声入力', recipes: 'レシピ', calendar: 'カレンダー', usage: '使用状況' },
  ko: { newChat: '새 채팅', search: '검색', settings: '설정', temporaryChat: '임시 채팅', web: '웹', send: '전송', stop: '중지', voice: '음성', recipes: '레시피', calendar: '캘린더', usage: '사용량' },
  zh: { newChat: '新对话', search: '搜索', settings: '设置', temporaryChat: '临时对话', web: '联网', send: '发送', stop: '停止', voice: '语音', recipes: '食谱', calendar: '日历', usage: '用量' },
  ar: { newChat: 'محادثة جديدة', search: 'بحث', settings: 'الإعدادات', temporaryChat: 'مؤقتة', web: 'ويب', send: 'إرسال', stop: 'إيقاف', voice: 'إملاء', recipes: 'وصفات', calendar: 'التقويم', usage: 'الاستخدام' },
  ru: { newChat: 'Новый чат', search: 'Поиск', settings: 'Настройки', temporaryChat: 'Временный', web: 'Сеть', send: 'Отправить', stop: 'Стоп', voice: 'Диктовка', recipes: 'Рецепты', calendar: 'Календарь', usage: 'Использование' },
  uk: { newChat: 'Новий чат', search: 'Пошук', settings: 'Налаштування', temporaryChat: 'Тимчасовий', web: 'Веб', send: 'Надіслати', stop: 'Зупинити', voice: 'Диктування', recipes: 'Рецепти', calendar: 'Календар', usage: 'Використання' },
  nl: { newChat: 'Nieuwe chat', search: 'Zoeken', settings: 'Instellingen', temporaryChat: 'Tijdelijk', web: 'Web', send: 'Versturen', stop: 'Stop', voice: 'Dicteren', recipes: 'Recepten', calendar: 'Agenda', usage: 'Gebruik' },
  pl: { newChat: 'Nowy czat', search: 'Szukaj', settings: 'Ustawienia', temporaryChat: 'Tymczasowy', web: 'Sieć', send: 'Wyślij', stop: 'Stop', voice: 'Dyktowanie', recipes: 'Przepisy', calendar: 'Kalendarz', usage: 'Zużycie' },
  tr: { newChat: 'Yeni Sohbet', search: 'Ara', settings: 'Ayarlar', temporaryChat: 'Geçici', web: 'Web', send: 'Gönder', stop: 'Durdur', voice: 'Dikte', recipes: 'Tarifler', calendar: 'Takvim', usage: 'Kullanım' },
  sv: { newChat: 'Ny chatt', search: 'Sök', settings: 'Inställningar', temporaryChat: 'Tillfällig', web: 'Webb', send: 'Skicka', stop: 'Stopp', voice: 'Diktering', recipes: 'Recept', calendar: 'Kalender', usage: 'Användning' },
  fi: { newChat: 'Uusi keskustelu', search: 'Hae', settings: 'Asetukset', temporaryChat: 'Tilapäinen', web: 'Verkko', send: 'Lähetä', stop: 'Pysäytä', voice: 'Sanelu', recipes: 'Reseptit', calendar: 'Kalenteri', usage: 'Käyttö' },
  et: { newChat: 'Uus vestlus', search: 'Otsi', settings: 'Seaded', temporaryChat: 'Ajutine', web: 'Veeb', send: 'Saada', stop: 'Peata', voice: 'Dikteerimine', recipes: 'Retseptid', calendar: 'Kalender', usage: 'Kasutus' },
  hu: { newChat: 'Új csevegés', search: 'Keresés', settings: 'Beállítások', temporaryChat: 'Ideiglenes', web: 'Web', send: 'Küldés', stop: 'Állj', voice: 'Diktálás', recipes: 'Receptek', calendar: 'Naptár', usage: 'Használat' },
  in: { newChat: 'Obrolan Baru', search: 'Cari', settings: 'Pengaturan', temporaryChat: 'Sementara', web: 'Web', send: 'Kirim', stop: 'Berhenti', voice: 'Dikte', recipes: 'Resep', calendar: 'Kalender', usage: 'Penggunaan' },
  ms: { newChat: 'Sembang Baharu', search: 'Cari', settings: 'Tetapan', temporaryChat: 'Sementara', web: 'Web', send: 'Hantar', stop: 'Henti', voice: 'Rencana', recipes: 'Resipi', calendar: 'Kalendar', usage: 'Penggunaan' },
  th: { newChat: 'แชทใหม่', search: 'ค้นหา', settings: 'การตั้งค่า', temporaryChat: 'ชั่วคราว', web: 'เว็บ', send: 'ส่ง', stop: 'หยุด', voice: 'เสียง', recipes: 'สูตรอาหาร', calendar: 'ปฏิทิน', usage: 'การใช้งาน' },
  vi: { newChat: 'Cuộc trò chuyện mới', search: 'Tìm kiếm', settings: 'Cài đặt', temporaryChat: 'Tạm thời', web: 'Web', send: 'Gửi', stop: 'Dừng', voice: 'Giọng nói', recipes: 'Công thức', calendar: 'Lịch', usage: 'Sử dụng' },
};

export function t(key: string, locale = 'en'): string {
  return TRANSLATIONS[locale]?.[key] || EN[key] || key;
}

export function applyLocaleDir(locale = 'en') {
  const info = SUPPORTED_LOCALES.find((l) => l.code === locale);
  document.documentElement.lang = locale;
  document.documentElement.dir = info?.rtl ? 'rtl' : 'ltr';
}
