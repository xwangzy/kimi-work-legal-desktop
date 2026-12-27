/** ONLYOFFICE 引擎的格式编号（只列本产品会用到的）。 */
export const FORMAT = {
  docx: 65,
  doc: 66,
  odt: 67,
  rtf: 68,
  txt: 69,
  html: 70,
  ott: 79,
  pptx: 129,
  ppt: 130,
  odp: 131,
  xlsx: 257,
  xls: 258,
  ods: 259,
  csv: 260,
  pdf: 513,
  pdfa: 521,
  /** 编辑器内部格式（Editor.bin），x2t 按来源文种自动区分文档、表格与演示。 */
  editor: 8192,
} as const;

export type FormatName = keyof typeof FORMAT;

/** 能在编辑器里打开的来源扩展名 → 编辑器种类与存回的格式。旧格式、WPS 与版式文件先转成新格式再编。 */
export const EDITABLE: Readonly<Record<string, { kind: "word" | "cell" | "slide" | "pdf"; saveAs: "docx" | "xlsx" | "pptx" | "pdf" }>> = {
  docx: { kind: "word", saveAs: "docx" },
  doc: { kind: "word", saveAs: "docx" },
  wps: { kind: "word", saveAs: "docx" },
  rtf: { kind: "word", saveAs: "docx" },
  odt: { kind: "word", saveAs: "docx" },
  xlsx: { kind: "cell", saveAs: "xlsx" },
  xls: { kind: "cell", saveAs: "xlsx" },
  et: { kind: "cell", saveAs: "xlsx" },
  ods: { kind: "cell", saveAs: "xlsx" },
  csv: { kind: "cell", saveAs: "xlsx" },
  pptx: { kind: "slide", saveAs: "pptx" },
  ppt: { kind: "slide", saveAs: "pptx" },
  dps: { kind: "slide", saveAs: "pptx" },
  odp: { kind: "slide", saveAs: "pptx" },
  // PDF 直接看原件，不经转换；只加批注，不改原文
  pdf: { kind: "pdf", saveAs: "pdf" },
};
