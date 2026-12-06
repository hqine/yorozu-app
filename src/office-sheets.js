import { InputError } from "./shared.js";

const columns = ["案件ID","メールID","件名","作業日","PDF原本参照","抽出値","修正値","確認状態","更新日時"];
export const sheetsReady = (env) => /^[\w-]+$/.test(env.OFFICE_TEST_SHEET_ID ?? "") &&
  Boolean(env.OFFICE_SHEETS_CLIENT_ID && env.OFFICE_SHEETS_CLIENT_SECRET && env.OFFICE_SHEETS_REFRESH_TOKEN);

export async function officeGoogleToken(env) {
  if (!sheetsReady(env)) throw new InputError("非公開テスト用Sheetsが未接続です。",503);
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token",{
    method:"POST",redirect:"manual",body:new URLSearchParams({
      client_id:env.OFFICE_SHEETS_CLIENT_ID,client_secret:env.OFFICE_SHEETS_CLIENT_SECRET,
      refresh_token:env.OFFICE_SHEETS_REFRESH_TOKEN,grant_type:"refresh_token",
    }),
  });
  if (!tokenResponse.ok) throw new InputError("テスト用Sheetsの認可を確認してください。",503);
  const {access_token} = await tokenResponse.json();
  if (!access_token) throw new InputError("テスト用Sheetsの認可を確認してください。",503);
  return access_token;
}

export async function officeSheet(env, access_token) {
  access_token ??= await officeGoogleToken(env);
  const endpoint = "https://sheets.googleapis.com/v4/spreadsheets/" + env.OFFICE_TEST_SHEET_ID + "/values/";
  async function request(range,values) {
    const response = await fetch(endpoint + encodeURIComponent("案件!" + range) + (values ? "?valueInputOption=RAW" : ""),{
      method:values ? "PUT" : "GET",redirect:"manual",headers:{Authorization:"Bearer " + access_token,"Content-Type":"application/json"},
      body:values ? JSON.stringify({values:[values]}) : undefined,
    });
    if (!response.ok) throw new InputError("非公開テスト用Sheetsの共有権限と「案件」タブを確認してください。",503);
    return response.json();
  }
  const {values=[]} = await request("A1:I2");
  if (JSON.stringify(values[0]) !== JSON.stringify(columns)) throw new InputError("テスト用Sheetsの見出しを設定してください。",503);
  const row = values[1];
  if (row?.some(Boolean) && row[1] !== env.OFFICE_GMAIL_MESSAGE_ID) throw new InputError("テスト用シートに別案件があります。",409);
  return { row, write:(next) => request("A2:I2",next) };
}
