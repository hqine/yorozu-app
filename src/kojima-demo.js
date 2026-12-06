import { mailAdmin } from "./import-mail.js";
import { gmailReady } from "./mail.js";
import { hashToken, InputError, json } from "./shared.js";

export const demoDate = "2026-12-05";
const subject = "12/5(土) 服部、小島 手配分";

export function demoMember(member,env) {
  return Boolean(member && /^U[0-9a-f]{32}$/i.test(env.KOJIMA_DEMO_LINE_USER_ID ?? "") &&
    member.line_user_id === env.KOJIMA_DEMO_LINE_USER_ID && env.KOJIMA_DEMO_CASE);
}

export function requireDemo(member,env) {
  if (!member) throw new InputError("LINEで本人確認してください。",401);
  if (!demoMember(member,env)) throw new InputError("この事務デモを開く権限がありません。",403);
  if (member.verified_line_user_id !== member.line_user_id) throw new InputError("LINEで本人確認してください。",401);
}

export async function kojimaDemoApi(request,env,member,url) {
  requireDemo(member,env);
  if (request.method !== "GET") throw new InputError("事務デモは閲覧専用です。",405);
  const {mailId,site,location,start,end,members,timeNote,mailBody,pdfName,importStatus} = JSON.parse(env.KOJIMA_DEMO_CASE);
  if (!/^[a-z0-9_-]{1,120}$/i.test(mailId ?? "") || !Array.isArray(members)) {
    throw new InputError("事務デモの設定を確認してください。",503);
  }
  if (url.pathname === "/api/demo/source") {
    if (env.KOJIMA_DEMO_PDF && typeof mailBody === "string") {
      const attachment = url.searchParams.get("attachment");
      if (attachment !== null) {
        if (attachment !== "original") throw new InputError("添付PDFが見つかりません。",404);
        return new Response(env.KOJIMA_DEMO_PDF,{headers:{
          "Content-Type":"application/pdf","Cache-Control":"no-store","Content-Disposition":"attachment",
          "X-Content-Type-Options":"nosniff",
        }});
      }
      return json({title:subject,original:"https://mail.google.com/mail/u/0/#all/"+mailId,text:mailBody,
        pdfs:[{id:"original",name:pdfName,size:env.KOJIMA_DEMO_PDF.byteLength,binary:true}]});
    }
    const query = new URLSearchParams({id:mailId});
    if (url.searchParams.has("attachment")) query.set("attachment",url.searchParams.get("attachment"));
    const response = await mailAdmin(new Request(url.origin+"/?"+query),env,"mail");
    return json({title:subject,original:"https://mail.google.com/mail/u/0/#all/"+mailId,...await response.json()});
  }
  if (url.pathname !== "/api/demo/case") throw new InputError("ページが見つかりません。",404);
  const id = "demo-"+(await hashToken(mailId)).slice(0,24);
  const job = {
    id,site_name:site ?? "",work_date:demoDate,location:location ?? "",
    start_time:start ?? "",planned_end_time:end ?? "",instructions:timeNote ?? "",
    members:members.map((name,index) => ({id:id+"-"+index,name,seniority:index})),
  };
  return json({job,subject,candidate:{id,mailId,status:"取り込み済み"},
    saved:importStatus === "confirmed",sourceReady:Boolean(env.KOJIMA_DEMO_PDF && typeof mailBody === "string") || gmailReady(env,"READ")});
}
