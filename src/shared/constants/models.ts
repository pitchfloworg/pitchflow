import type { ModelCatalogEntry } from '../types/model'

export const TINYASR_HF_BASE_URL =
  'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models'

export const SILERO_VAD_ID = 'silero_vad'
export const TINYPAR_ID = 'tinypar'
export const TINYLID_ID = 'tinylid'
export const DEFAULT_ASR_PACK_ID = 'en'

export const CORE_AUX_MODELS: readonly ModelCatalogEntry[] = [
  {
    id: SILERO_VAD_ID,
    kind: 'aux',
    gzFile: 'silero_vad.onnx.gz',
    rawFile: 'silero_vad.onnx',
    label: 'Silero VAD',
    description: 'Voice Activity Detection for real-time speech and silence boundaries',
    languages: [],
    gzipBytes: 1936861,
    sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
    required: true
  },
  {
    id: TINYPAR_ID,
    kind: 'aux',
    gzFile: 'tinypar.tpar.gz',
    rawFile: 'tinypar.tpar',
    label: 'TinyPar',
    description: 'Smart paragraph and line break formatting for completed transcripts',
    languages: [],
    gzipBytes: 714826,
    sha256: 'cc84c450dd4e4fd84932e09f1e4154cced22ce2026a2e949d26ceeca072a4d50',
    required: true
  },
  {
    id: TINYLID_ID,
    kind: 'aux',
    gzFile: 'tinylid.bin.gz',
    rawFile: 'tinylid.bin',
    label: 'TinyLID',
    description: '78-language spoken language identification for automatic language switching',
    languages: [],
    gzipBytes: 3877996,
    sha256: '40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876',
    required: true
  }
]

export const ASR_LANGUAGE_PACKS: readonly ModelCatalogEntry[] = [
  {
    id: DEFAULT_ASR_PACK_ID,
    kind: 'asr',
    gzFile: 'en.tzf.gz',
    rawFile: 'en.tzf',
    label: 'English (High Accuracy)',
    description:
      'Dedicated English v11 Zapformer model (~25% fewer errors, embedded punctuation & US/GB/CA/AU accents)',
    languages: ['en', 'en-US', 'en-GB', 'en-CA', 'en-AU'],
    gzipBytes: 35370459,
    sha256: '90099a89382206519d84202a902d818cac6779187932e2b1f4571c48ba314574',
    featured: true,
    isDefaultPack: true
  },
  {
    id: 'en-es-it-pt',
    kind: 'asr',
    gzFile: 'en-es-it-pt.tzf.gz',
    rawFile: 'en-es-it-pt.tzf',
    label: 'Spanish, Italian, Portuguese & English',
    description: 'Multilingual pack covering Spanish, Italian, Portuguese, and English',
    languages: ['es', 'it', 'pt', 'en'],
    gzipBytes: 32201841,
    sha256: '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20',
    featured: true
  },
  {
    id: 'en-ru-uk',
    kind: 'asr',
    gzFile: 'en-ru-uk.tzf.gz',
    rawFile: 'en-ru-uk.tzf',
    label: 'English, Russian & Ukrainian',
    description: 'Multilingual pack for English, Russian, and Ukrainian speech recognition',
    languages: ['en', 'ru', 'uk'],
    gzipBytes: 33400935,
    sha256: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53',
    featured: true
  },
  {
    id: 'hi-mr-ur',
    kind: 'asr',
    gzFile: 'hi-mr-ur.tzf.gz',
    rawFile: 'hi-mr-ur.tzf',
    label: 'Hindi, Marathi & Urdu',
    description:
      'South Asian pack supporting Hindi (Devanagari + inline English), pure Devanagari, Marathi, and Urdu',
    languages: ['hi', 'hi-Deva', 'mr', 'mr-Deva', 'ur'],
    gzipBytes: 31845582,
    sha256: 'e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed',
    featured: true
  },
  {
    id: 'fr-de',
    kind: 'asr',
    gzFile: 'fr-de.tzf.gz',
    rawFile: 'fr-de.tzf',
    label: 'French & German',
    description: 'Bilingual pack for French and German dictation',
    languages: ['fr', 'de'],
    gzipBytes: 32274593,
    sha256: 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226',
    featured: true
  },
  {
    id: 'ja',
    kind: 'asr',
    gzFile: 'ja.tzf.gz',
    rawFile: 'ja.tzf',
    label: 'Japanese',
    description: 'Dedicated Japanese speech recognition pack',
    languages: ['ja'],
    gzipBytes: 38764152,
    sha256: 'a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7',
    featured: true
  },
  {
    id: 'ko',
    kind: 'asr',
    gzFile: 'ko.tzf.gz',
    rawFile: 'ko.tzf',
    label: 'Korean',
    description: 'Dedicated Korean speech recognition pack',
    languages: ['ko'],
    gzipBytes: 37771646,
    sha256: '90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0',
    featured: true
  },
  {
    id: 'zh',
    kind: 'asr',
    gzFile: 'zh.tzf.gz',
    rawFile: 'zh.tzf',
    label: 'Chinese (Mandarin)',
    description: 'Dedicated Mandarin Chinese speech recognition pack',
    languages: ['zh'],
    gzipBytes: 37248428,
    sha256: '533cd1ccf30fc6f4e0308dfa81f80f0323bacc51a927c1850a24e7a8e176bb59',
    featured: true
  },
  {
    id: 'yue',
    kind: 'asr',
    gzFile: 'yue.tzf.gz',
    rawFile: 'yue.tzf',
    label: 'Cantonese',
    description: 'Dedicated Cantonese (Yue) speech recognition pack',
    languages: ['yue'],
    gzipBytes: 39728127,
    sha256: '8e7cce5aed5c546930259bb7f0eb5073b72194c2a403775b5b30e00c32fec29e'
  },
  {
    id: 'ar',
    kind: 'asr',
    gzFile: 'ar.tzf.gz',
    rawFile: 'ar.tzf',
    label: 'Arabic',
    description: 'Dedicated Arabic speech recognition pack',
    languages: ['ar'],
    gzipBytes: 31288180,
    sha256: 'ab77dcb6a17fd2b4b0d0ecf1534f6b1147ab28dbabcd6e5a4c4340bdd5eeb4e3',
    featured: true
  },
  {
    id: 'nl-sv-no-da-is-af',
    kind: 'asr',
    gzFile: 'nl-sv-no-da-is-af.tzf.gz',
    rawFile: 'nl-sv-no-da-is-af.tzf',
    label: 'Dutch, Nordic & Afrikaans',
    description: 'Germanic pack for Dutch, Swedish, Norwegian, Danish, Icelandic, and Afrikaans',
    languages: ['nl', 'sv', 'no', 'da', 'is', 'af'],
    gzipBytes: 38278216,
    sha256: 'f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234'
  },
  {
    id: 'pl-cs-sk',
    kind: 'asr',
    gzFile: 'pl-cs-sk.tzf.gz',
    rawFile: 'pl-cs-sk.tzf',
    label: 'Polish, Czech & Slovak',
    description: 'West Slavic pack covering Polish, Czech, and Slovak',
    languages: ['pl', 'cs', 'sk'],
    gzipBytes: 31813763,
    sha256: '66ecf9a7b787e9dc77e8b1eb56357e38f309101ea8c531825b34961f8da891fd'
  },
  {
    id: 'tr-az',
    kind: 'asr',
    gzFile: 'tr-az.tzf.gz',
    rawFile: 'tr-az.tzf',
    label: 'Turkish & Azerbaijani',
    description: 'Bilingual pack for Turkish and Azerbaijani speech recognition',
    languages: ['tr', 'az'],
    gzipBytes: 31313496,
    sha256: '8c24de3262e4615cb0734a32be7ebf9e48eaddf60d9a9bfd4f95d16bb0691a78'
  },
  {
    id: 'id-ms',
    kind: 'asr',
    gzFile: 'id-ms.tzf.gz',
    rawFile: 'id-ms.tzf',
    label: 'Indonesian & Malay',
    description: 'Bilingual pack for Indonesian and Malay dictation',
    languages: ['id', 'ms'],
    gzipBytes: 31307736,
    sha256: '5f4dc3a9a59b4ffbac3dfcef3cbd487c1859cb3967f38c1400e7a85230ae7eac'
  },
  {
    id: 'vi',
    kind: 'asr',
    gzFile: 'vi.tzf.gz',
    rawFile: 'vi.tzf',
    label: 'Vietnamese',
    description: 'Dedicated Vietnamese speech recognition pack',
    languages: ['vi'],
    gzipBytes: 36794068,
    sha256: '57435cb0ccc03aabd571b15fe550dcb5474f7abc75d4e7f541aaa7d5cf6d25fe'
  },
  {
    id: 'ta-te-kn-ml',
    kind: 'asr',
    gzFile: 'ta-te-kn-ml.tzf.gz',
    rawFile: 'ta-te-kn-ml.tzf',
    label: 'Tamil, Telugu, Kannada & Malayalam',
    description: 'Dravidian language pack covering Tamil, Telugu, Kannada, and Malayalam',
    languages: ['ta', 'te', 'kn', 'ml'],
    gzipBytes: 38749394,
    sha256: '650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853'
  },
  {
    id: 'gu-bn-pa-si-or-as',
    kind: 'asr',
    gzFile: 'gu-bn-pa-si-or-as.tzf.gz',
    rawFile: 'gu-bn-pa-si-or-as.tzf',
    label: 'Gujarati, Bengali, Punjabi, Sinhala, Odia & Assamese',
    description: 'Indic pack covering Gujarati, Bengali, Punjabi, Sinhala, Odia, and Assamese',
    languages: ['gu', 'bn', 'pa', 'si', 'or', 'as'],
    gzipBytes: 38290793,
    sha256: '5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d'
  },
  {
    id: 'bn',
    kind: 'asr',
    gzFile: 'bn.tzf.gz',
    rawFile: 'bn.tzf',
    label: 'Bengali',
    description: 'Dedicated Bengali speech recognition pack',
    languages: ['bn'],
    gzipBytes: 35834382,
    sha256: 'acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791'
  },
  {
    id: 'bg-sr-hr-bs-sl-mk',
    kind: 'asr',
    gzFile: 'bg-sr-hr-bs-sl-mk.tzf.gz',
    rawFile: 'bg-sr-hr-bs-sl-mk.tzf',
    label: 'South Slavic Languages',
    description: 'Covers Bulgarian, Serbian, Croatian, Bosnian, Slovenian, and Macedonian',
    languages: ['bg', 'sr', 'hr', 'bs', 'sl', 'mk'],
    gzipBytes: 36792910,
    sha256: '5a0818f88129b4ca15a6e5684901329a056661d9b8b8025d69ac8bb242d9d189'
  },
  {
    id: 'hu-fi-et',
    kind: 'asr',
    gzFile: 'hu-fi-et.tzf.gz',
    rawFile: 'hu-fi-et.tzf',
    label: 'Hungarian, Finnish & Estonian',
    description: 'Uralic pack covering Hungarian, Finnish, and Estonian',
    languages: ['hu', 'fi', 'et'],
    gzipBytes: 37774766,
    sha256: '1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353'
  },
  {
    id: 'ro-sq',
    kind: 'asr',
    gzFile: 'ro-sq.tzf.gz',
    rawFile: 'ro-sq.tzf',
    label: 'Romanian & Albanian',
    description: 'Bilingual pack for Romanian and Albanian speech recognition',
    languages: ['ro', 'sq'],
    gzipBytes: 36809390,
    sha256: '3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91'
  },
  {
    id: 'el',
    kind: 'asr',
    gzFile: 'el.tzf.gz',
    rawFile: 'el.tzf',
    label: 'Greek',
    description: 'Dedicated Greek speech recognition pack',
    languages: ['el'],
    gzipBytes: 35845004,
    sha256: 'd3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361'
  },
  {
    id: 'he',
    kind: 'asr',
    gzFile: 'he.tzf.gz',
    rawFile: 'he.tzf',
    label: 'Hebrew',
    description: 'Dedicated Hebrew speech recognition pack',
    languages: ['he'],
    gzipBytes: 37799563,
    sha256: 'dcda824d137c690816796803af6dfccaab82beb3a1d9387e446803b12aa2d365'
  },
  {
    id: 'fa',
    kind: 'asr',
    gzFile: 'fa.tzf.gz',
    rawFile: 'fa.tzf',
    label: 'Persian (Farsi)',
    description: 'Dedicated Persian (Farsi) speech recognition pack',
    languages: ['fa'],
    gzipBytes: 35815690,
    sha256: '88dce8f9af55e337f325834222808017fe5764a35e5a8ac52375b4779808e71f'
  },
  {
    id: 'en-fa',
    kind: 'asr',
    gzFile: 'en-fa.tzf.gz',
    rawFile: 'en-fa.tzf',
    label: 'English & Persian',
    description: 'Bilingual pack for English and Persian (Farsi) speech recognition',
    languages: ['en', 'fa'],
    gzipBytes: 30111631,
    sha256: '026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411'
  },
  {
    id: 'en-km',
    kind: 'asr',
    gzFile: 'en-km.tzf.gz',
    rawFile: 'en-km.tzf',
    label: 'English & Khmer',
    description: 'Bilingual pack for English and Khmer speech recognition',
    languages: ['en', 'km'],
    gzipBytes: 30127841,
    sha256: '3c967ecf85208ef859f8610084df306b844f01a82f072aeda1413f960774d590'
  },
  {
    id: 'th-lo',
    kind: 'asr',
    gzFile: 'th-lo.tzf.gz',
    rawFile: 'th-lo.tzf',
    label: 'Thai & Lao',
    description: 'Bilingual pack for Thai and Lao speech recognition',
    languages: ['th', 'lo'],
    gzipBytes: 36804870,
    sha256: '0293cfe94a3a344c308365e348570427d6436f7bcc737da961d69eedc4c2b7d8'
  },
  {
    id: 'am',
    kind: 'asr',
    gzFile: 'am.tzf.gz',
    rawFile: 'am.tzf',
    label: 'Amharic',
    description: 'Dedicated Amharic speech recognition pack',
    languages: ['am'],
    gzipBytes: 36730123,
    sha256: '51a75b6df8bdc1b1d220015c5a9849499dfe63b8e1c59b7e9d4fa5777f6bb827'
  },
  {
    id: 'be',
    kind: 'asr',
    gzFile: 'be.tzf.gz',
    rawFile: 'be.tzf',
    label: 'Belarusian',
    description: 'Dedicated Belarusian speech recognition pack',
    languages: ['be'],
    gzipBytes: 36771925,
    sha256: '550c75a2e67f7d9a8f9a294a30d174ea3d4e6823035ce7905581f034c406f744'
  },
  {
    id: 'ka-hy',
    kind: 'asr',
    gzFile: 'ka-hy.tzf.gz',
    rawFile: 'ka-hy.tzf',
    label: 'Georgian & Armenian',
    description: 'Bilingual pack for Georgian and Armenian speech recognition',
    languages: ['ka', 'hy'],
    gzipBytes: 36813389,
    sha256: '28977ea8f4dae34968e1bc8f717dc8c34773fdbad97e5991c4fa369e22e5d73b'
  },
  {
    id: 'kk-ky',
    kind: 'asr',
    gzFile: 'kk-ky.tzf.gz',
    rawFile: 'kk-ky.tzf',
    label: 'Kazakh & Kyrgyz',
    description: 'Bilingual pack for Kazakh and Kyrgyz speech recognition',
    languages: ['kk', 'ky'],
    gzipBytes: 37766858,
    sha256: '9af0bc3bb49824d7c5e02a9f81118b19d5d8984af75479a8ab18e8e0ccc7bd12'
  },
  {
    id: 'ku',
    kind: 'asr',
    gzFile: 'ku.tzf.gz',
    rawFile: 'ku.tzf',
    label: 'Kurdish',
    description: 'Dedicated Kurdish speech recognition pack',
    languages: ['ku'],
    gzipBytes: 36787158,
    sha256: '142e1985f19571e75761fecd7d40d27d67f6c21090e4245cdebbb28205b08ae8'
  },
  {
    id: 'lt-lv',
    kind: 'asr',
    gzFile: 'lt-lv.tzf.gz',
    rawFile: 'lt-lv.tzf',
    label: 'Lithuanian & Latvian',
    description: 'Baltic pack covering Lithuanian and Latvian speech recognition',
    languages: ['lt', 'lv'],
    gzipBytes: 36807639,
    sha256: '908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991'
  },
  {
    id: 'mn',
    kind: 'asr',
    gzFile: 'mn.tzf.gz',
    rawFile: 'mn.tzf',
    label: 'Mongolian',
    description: 'Dedicated Mongolian speech recognition pack',
    languages: ['mn'],
    gzipBytes: 36715471,
    sha256: '4ad0c074a4996f2e7de27a96504b5967fb53dc218b1c701c7c7b34d87f50f295'
  },
  {
    id: 'my',
    kind: 'asr',
    gzFile: 'my.tzf.gz',
    rawFile: 'my.tzf',
    label: 'Burmese',
    description: 'Dedicated Burmese (Myanmar) speech recognition pack',
    languages: ['my'],
    gzipBytes: 35838550,
    sha256: 'd0deec7b8c745e5f66424c3b98e745d300b0c5f881372a040216dfcbdffda7ce'
  },
  {
    id: 'tg',
    kind: 'asr',
    gzFile: 'tg.tzf.gz',
    rawFile: 'tg.tzf',
    label: 'Tajik',
    description: 'Dedicated Tajik speech recognition pack',
    languages: ['tg'],
    gzipBytes: 36742394,
    sha256: '362f72d70df36b7c7dfeb78b440165d2c3035468dcb39eed0997aa371ebe2f69'
  },
  {
    id: 'tk',
    kind: 'asr',
    gzFile: 'tk.tzf.gz',
    rawFile: 'tk.tzf',
    label: 'Turkmen',
    description: 'Dedicated Turkmen speech recognition pack',
    languages: ['tk'],
    gzipBytes: 36778359,
    sha256: '17c8a03f92f6a80f3d20536fea81b685b8fe801f7b2226c767cf0f27fb27c967'
  },
  {
    id: 'tt-ba',
    kind: 'asr',
    gzFile: 'tt-ba.tzf.gz',
    rawFile: 'tt-ba.tzf',
    label: 'Tatar & Bashkir',
    description: 'Bilingual pack for Tatar and Bashkir speech recognition',
    languages: ['tt', 'ba'],
    gzipBytes: 37754681,
    sha256: '3417ec872ce7cd9fff0935534a01d788d05b66d5c3e1b6c84f2b46d020442052'
  },
  {
    id: 'uz',
    kind: 'asr',
    gzFile: 'uz.tzf.gz',
    rawFile: 'uz.tzf',
    label: 'Uzbek',
    description: 'Dedicated Uzbek speech recognition pack',
    languages: ['uz'],
    gzipBytes: 34192838,
    sha256: '28593eb4d94907077162a508c3953913e25ee1ae7e1c49888812e86e4a955546'
  }
]

export const TINYASR_MODEL_CATALOG: readonly ModelCatalogEntry[] = [
  ...CORE_AUX_MODELS,
  ...ASR_LANGUAGE_PACKS
]

const MODEL_BY_ID: ReadonlyMap<string, ModelCatalogEntry> = new Map(
  TINYASR_MODEL_CATALOG.map((entry) => [entry.id, entry])
)

export const getModelById = (id: string): ModelCatalogEntry | undefined => MODEL_BY_ID.get(id)

const normalizeLangCode = (langCode: string): { exact: string; base: string } | null => {
  const cleaned = langCode.trim().replace(/_/g, '-')
  if (!cleaned) return null
  const exact = cleaned.toLowerCase()
  const base = exact.split('-')[0] ?? exact
  return { exact, base }
}

const packSupportsLanguage = (
  entry: ModelCatalogEntry,
  normalized: { exact: string; base: string }
): boolean =>
  entry.languages.some((lang) => {
    const lower = lang.toLowerCase()
    const base = lower.split('-')[0] ?? lower
    return lower === normalized.exact || lower === normalized.base || base === normalized.base
  })

const pickPreferredPack = (
  candidates: readonly ModelCatalogEntry[]
): ModelCatalogEntry | undefined => {
  if (candidates.length === 0) return undefined
  return candidates.find((entry) => entry.id === DEFAULT_ASR_PACK_ID) ?? candidates[0]
}

export const findPackForLanguage = (
  langCode: string,
  installedIds?: readonly string[]
): ModelCatalogEntry | undefined => {
  const normalized = normalizeLangCode(langCode)
  if (!normalized) return undefined

  const matchingPacks = ASR_LANGUAGE_PACKS.filter((entry) =>
    packSupportsLanguage(entry, normalized)
  )
  if (matchingPacks.length === 0) return undefined

  if (installedIds && installedIds.length > 0) {
    const installedSet = new Set(installedIds)
    const installedMatches = matchingPacks.filter((entry) => installedSet.has(entry.id))
    if (installedMatches.length > 0) {
      return pickPreferredPack(installedMatches)
    }
  }

  return pickPreferredPack(matchingPacks)
}

export const getRequiredCoreIds = (): readonly string[] => [
  SILERO_VAD_ID,
  TINYPAR_ID,
  TINYLID_ID
]

export const getDownloadUrl = (
  entry: ModelCatalogEntry,
  baseUrl = TINYASR_HF_BASE_URL
): string => `${baseUrl.replace(/\/$/, '')}/${entry.gzFile}`

export interface SupportedLanguageOption {
  code: string
  name: string
  featured?: boolean
}

const LANGUAGE_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  en: 'English',
  hi: 'Hindi',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  ja: 'Japanese',
  ko: 'Korean',
  zh: 'Mandarin Chinese',
  ar: 'Arabic',
  pt: 'Portuguese',
  it: 'Italian',
  ru: 'Russian',
  uk: 'Ukrainian',
  mr: 'Marathi',
  ur: 'Urdu',
  ta: 'Tamil',
  te: 'Telugu',
  kn: 'Kannada',
  ml: 'Malayalam',
  gu: 'Gujarati',
  bn: 'Bengali',
  pa: 'Punjabi',
  si: 'Sinhala',
  or: 'Odia',
  as: 'Assamese',
  yue: 'Cantonese',
  nl: 'Dutch',
  sv: 'Swedish',
  no: 'Norwegian',
  da: 'Danish',
  is: 'Icelandic',
  af: 'Afrikaans',
  pl: 'Polish',
  cs: 'Czech',
  sk: 'Slovak',
  tr: 'Turkish',
  az: 'Azerbaijani',
  id: 'Indonesian',
  ms: 'Malay',
  vi: 'Vietnamese',
  bg: 'Bulgarian',
  sr: 'Serbian',
  hr: 'Croatian',
  bs: 'Bosnian',
  sl: 'Slovenian',
  mk: 'Macedonian',
  hu: 'Hungarian',
  fi: 'Finnish',
  et: 'Estonian',
  ro: 'Romanian',
  sq: 'Albanian',
  el: 'Greek',
  he: 'Hebrew',
  fa: 'Persian (Farsi)',
  km: 'Khmer',
  th: 'Thai',
  lo: 'Lao',
  am: 'Amharic',
  be: 'Belarusian',
  ka: 'Georgian',
  hy: 'Armenian',
  kk: 'Kazakh',
  ky: 'Kyrgyz',
  ku: 'Kurdish',
  lt: 'Lithuanian',
  lv: 'Latvian',
  mn: 'Mongolian',
  my: 'Burmese',
  tg: 'Tajik',
  tk: 'Turkmen',
  tt: 'Tatar',
  ba: 'Bashkir',
  uz: 'Uzbek'
}

const FEATURED_LANGUAGE_CODES: readonly string[] = [
  'en',
  'hi',
  'es',
  'fr',
  'de',
  'pt',
  'it',
  'ja',
  'ko',
  'zh',
  'ar',
  'ru'
]

export const getLanguageName = (code: string): string => {
  const normalized = normalizeLangCode(code)
  if (!normalized) return code
  return (
    LANGUAGE_DISPLAY_NAMES[normalized.exact] ??
    LANGUAGE_DISPLAY_NAMES[normalized.base] ??
    code.toUpperCase()
  )
}

export const SUPPORTED_LANGUAGES: readonly SupportedLanguageOption[] = (() => {
  const seen = new Set<string>()
  const featured: SupportedLanguageOption[] = []
  const others: SupportedLanguageOption[] = []

  for (const code of FEATURED_LANGUAGE_CODES) {
    if (findPackForLanguage(code)) {
      seen.add(code)
      featured.push({ code, name: getLanguageName(code), featured: true })
    }
  }

  for (const pack of ASR_LANGUAGE_PACKS) {
    for (const rawCode of pack.languages) {
      const normalized = normalizeLangCode(rawCode)
      if (!normalized) continue
      const base = normalized.base
      if (seen.has(base)) continue
      seen.add(base)
      others.push({ code: base, name: getLanguageName(base) })
    }
  }

  others.sort((a, b) => a.name.localeCompare(b.name))
  return [...featured, ...others]
})()

export const getPacksForLanguages = (
  primaryLang: string,
  secondaryLang: string | null | undefined,
  installedIds?: readonly string[]
): ModelCatalogEntry[] => {
  const packs: ModelCatalogEntry[] = []
  const seenPackIds = new Set<string>()

  const addForLang = (lang: string | null | undefined): void => {
    if (!lang) return
    const pack = findPackForLanguage(lang, installedIds)
    if (pack && !seenPackIds.has(pack.id)) {
      seenPackIds.add(pack.id)
      packs.push(pack)
    }
  }

  addForLang(primaryLang)
  addForLang(secondaryLang)
  return packs
}
