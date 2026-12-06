const base = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/";
let module;

export async function openBrowserPdf(encoded) {
  module ??= import(base + "legacy/build/pdf.mjs");
  const pdfjs = await module;
  pdfjs.GlobalWorkerOptions.workerSrc = base + "legacy/build/pdf.worker.mjs";
  const data = typeof encoded === "string"
    ? Uint8Array.from(atob(encoded.replaceAll("-","+").replaceAll("_","/")),c => c.charCodeAt(0))
    : encoded;
  return pdfjs.getDocument({data,isEvalSupported:false,useSystemFonts:true,cMapUrl:base+"cmaps/",
    cMapPacked:true,standardFontDataUrl:base+"standard_fonts/"}).promise;
}

export async function browserPdfText(doc,maxPages = 20) {
  const pages = [];
  for (let i = 1; i <= Math.min(doc.numPages,maxPages); i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push(content.items.map(({str,hasEOL}) => (str ?? "") + (hasEOL ? "\n" : " ")).join(""));
  }
  return pages.join("\n");
}
