const pdfLimit = 5 * 1024 * 1024;
const pageLimit = 20;

export async function extractPdf(data) {
  const {extractText,getResolvedPDFJS} = await import("unpdf");
  const bytes = Uint8Array.from(atob(data.replaceAll("-","+").replaceAll("_","/")), c => c.charCodeAt(0));
  if (bytes.length > pdfLimit) throw new Error("PDF exceeds limit");
  const {getDocument} = await getResolvedPDFJS();
  const task = getDocument({data:bytes,disableFontFace:true,isEvalSupported:false,useWasm:false,useSystemFonts:false});
  try {
    const pdf = await task.promise;
    if (pdf.numPages > pageLimit) throw new Error("PDF exceeds page limit");
    const {text} = await extractText(pdf);
    return text.map((page) => page.replace(/\u0000/g,"")).join("\n").trim();
  } finally {
    await task.destroy();
  }
}

