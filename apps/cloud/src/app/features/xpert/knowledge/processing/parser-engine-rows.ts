export interface ParserEngineRow {
  key: string
  labelKey: string
  extensions: string[]
  icon: string
  hasHeaderToggle?: boolean
}

export const RESERVED_PARSER_ROWS: ParserEngineRow[] = [
  {
    key: 'word',
    labelKey: 'Parser.FileTypes.Word',
    extensions: ['.docx', '.doc'],
    icon: 'huge-file-doc'
  },
  {
    key: 'presentation',
    labelKey: 'Parser.FileTypes.Presentation',
    extensions: ['.pptx', '.ppt'],
    icon: 'huge-file-presentation'
  },
  {
    key: 'excel',
    labelKey: 'Parser.FileTypes.Excel',
    extensions: ['.xlsx', '.xls'],
    icon: 'huge-file-spreadsheet',
    hasHeaderToggle: true
  },
  {
    key: 'epub',
    labelKey: 'Parser.FileTypes.Ebook',
    extensions: ['.epub'],
    icon: 'huge-book'
  },
  {
    key: 'mhtml',
    labelKey: 'Parser.FileTypes.WebArchive',
    extensions: ['.mhtml'],
    icon: 'huge-file-code'
  },
  {
    key: 'csv',
    labelKey: 'Parser.FileTypes.Csv',
    extensions: ['.csv'],
    icon: 'huge-file-spreadsheet'
  },
  {
    key: 'markdown',
    labelKey: 'Parser.FileTypes.Markdown',
    extensions: ['.md', '.markdown', '.mdx'],
    icon: 'huge-markdown'
  },
  {
    key: 'text',
    labelKey: 'Parser.FileTypes.PlainText',
    extensions: ['.txt'],
    icon: 'huge-file-text'
  },
  {
    key: 'json',
    labelKey: 'Parser.FileTypes.Json',
    extensions: ['.json'],
    icon: 'huge-variable'
  },
  {
    key: 'image',
    labelKey: 'Parser.FileTypes.Image',
    extensions: [
      '.jpg',
      '.jpeg',
      '.png',
      '.gif',
      '.bmp',
      '.tif',
      '.tiff',
      '.webp',
      '.apng',
      '.avif',
      '.heic',
      '.heif',
      '.svg'
    ],
    icon: 'huge-image'
  },
  {
    key: 'audio',
    labelKey: 'Parser.FileTypes.Audio',
    extensions: ['.mp3', '.wav', '.m4a', '.flac', '.ogg'],
    icon: 'huge-volume'
  },
  {
    key: 'docm',
    labelKey: 'Parser.FileTypes.Docm',
    extensions: ['.docm'],
    icon: 'huge-file-doc'
  },
  {
    key: 'htm',
    labelKey: 'Parser.FileTypes.Htm',
    extensions: ['.htm'],
    icon: 'huge-file-code'
  },
  {
    key: 'html',
    labelKey: 'Parser.FileTypes.Html',
    extensions: ['.html'],
    icon: 'huge-file-code'
  },
  {
    key: 'odp',
    labelKey: 'Parser.FileTypes.Odp',
    extensions: ['.odp'],
    icon: 'huge-file-presentation'
  },
  {
    key: 'ods',
    labelKey: 'Parser.FileTypes.Ods',
    extensions: ['.ods'],
    icon: 'huge-file-spreadsheet'
  },
  {
    key: 'odt',
    labelKey: 'Parser.FileTypes.Odt',
    extensions: ['.odt'],
    icon: 'huge-file-text'
  },
  {
    key: 'pptm',
    labelKey: 'Parser.FileTypes.Pptm',
    extensions: ['.pptm'],
    icon: 'huge-file-presentation'
  },
  {
    key: 'rtf',
    labelKey: 'Parser.FileTypes.Rtf',
    extensions: ['.rtf'],
    icon: 'huge-file-text'
  },
  {
    key: 'xlsm',
    labelKey: 'Parser.FileTypes.Xlsm',
    extensions: ['.xlsm'],
    icon: 'huge-file-spreadsheet'
  },
  {
    key: 'xmind',
    labelKey: 'Parser.FileTypes.Xmind',
    extensions: ['.xmind'],
    icon: 'huge-mind-map'
  }
]
