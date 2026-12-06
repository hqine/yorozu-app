export function reportContent(fields, {demo = false} = {}) {
  const [, month, day] = fields.workDate.split("-").map(Number);
  const subject = [`${month}/${day}`, fields.siteName, "完了報告"].filter(Boolean).join(" ");
  const yesNo = (flag) => demo && flag === undefined ? "" : Number(flag) ? "あり" : "なし";
  const body = [
    `現場名：${fields.siteName}`,
    `開始時間：${fields.startTime}`,
    `昼休憩時間：${fields.lunchBreak}`,
    `天板乗せ待機：${yesNo(fields.countertopWait)}`,
    `終了時間：${fields.endTime}`,
    "",
    "追加作業",
    `開梱・施工補助：${yesNo(fields.unpackingAssistance)}`,
    `天板乗せ：${yesNo(fields.countertopAssistance)}`,
    `浴槽（洗い場乗せ）：${yesNo(fields.bathtubAssistance)}`,
    "",
    "報告",
    ...(demo ? [] : ["無事納品作業が完了しました"]),
    ...(fields.craftsman ? [fields.craftsman] : []),
    "",
    "その他：",
    fields.notes,
    "",
    "住設搬入よろず",
    ...fields.memberNames,
  ].join("\n");
  return { subject, body };
}
