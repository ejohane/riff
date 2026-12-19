import type { PDFDocumentProxy } from 'pdfjs-dist'

/**
 * PDF.js, loaded the first time a board shows a PDF, so boards without one
 * never pay for it. One parsed document per asset, shared by every view.
 */
let lib: Promise<typeof import('pdfjs-dist')> | null = null

export const pdfjs = () =>
  (lib ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([m, worker]) => {
    m.GlobalWorkerOptions.workerSrc = worker.default
    return m
  }))

const docs = new Map<string, Promise<PDFDocumentProxy>>()

export const openPdf = (key: string, data: () => Uint8Array | undefined): Promise<PDFDocumentProxy> => {
  let p = docs.get(key)
  if (!p) {
    const bytes = data()
    if (!bytes) return Promise.reject(new Error('PDF bytes not here yet'))
    // PDF.js takes ownership of the buffer it is given: hand it a copy.
    p = pdfjs().then((m) => m.getDocument({ data: bytes.slice() }).promise)
    docs.set(key, p)
    p.catch(() => docs.delete(key))
  }
  return p
}

export interface PdfPageSize {
  w: number
  h: number
}

/** Page sizes in PDF points, at most `max` pages. */
export const pdfPageSizes = async (doc: PDFDocumentProxy, max = 500): Promise<PdfPageSize[]> => {
  const out: PdfPageSize[] = []
  for (let i = 1; i <= Math.min(doc.numPages, max); i++) {
    const vp = (await doc.getPage(i)).getViewport({ scale: 1 })
    out.push({ w: vp.width, h: vp.height })
  }
  return out
}

/** Space between pages, as a fraction of the page width. */
export const PDF_GAP = 0.03

/** Page boxes as fractions of the item: pages stacked top to bottom, each as wide as the item. */
export const pdfLayout = (pages: PdfPageSize[]) => {
  const rel = pages.map((p) => p.h / p.w)
  const total = rel.reduce((a, b) => a + b, 0) + PDF_GAP * Math.max(0, pages.length - 1)
  let y = 0
  const boxes = rel.map((r) => {
    const b = { top: y / total, height: r / total }
    y += r + PDF_GAP
    return b
  })
  /** Height of the whole stack for a width of 1. */
  return { boxes, aspect: total }
}
