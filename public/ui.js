export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
    else if (key === "class") node.className = value;
    else if (key === "value") node.value = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child != null && child !== false) node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

export async function api(path, data, options = {}) {
  const headers = {};
  if (data !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    method: data === undefined ? "GET" : "POST", headers, signal: options.signal,
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (response.ok && options.blob) return response.blob();
  const body = await response.json();
  if (!response.ok) {
    const error = new Error(body.error || "処理に失敗しました。");
    error.status = response.status;
    throw error;
  }
  return body;
}

export function message(node, value = "", error = false) {
  node.className = error ? "error" : "muted";
  node.textContent = value;
}

export function label(title, input) { return el("label", {}, title, input); }
export function control(name, value = "", type = "text", attrs = {}) {
  return el(type === "textarea" ? "textarea" : "input", { name, type, value: value ?? "", ...attrs });
}

export function select(name, options, selected, attrs = {}) {
  const node = el("select", { name, ...attrs }, options.map(([value, text]) => el("option", { value }, text)));
  if (selected !== null && selected !== undefined) node.value = String(selected);
  return node;
}

export function action(text, callback, attrs = {}) {
  return el("button", { type: "button", onclick: callback, ...attrs }, text);
}

export async function run(button, status, task) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  message(status);
  try { await task(); } catch (error) { message(status, error.message, true); }
  finally { if (button) button.disabled = false; }
}

export function tokyoToday() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());
}

export function jobQuery(from, through = from) {
  return "/api/jobs?" + new URLSearchParams({ from, through });
}

export const yesNo = [[0,"なし"],[1,"あり"]];
export const unknownYesNo = [["","不明"],...yesNo];
export const feeOptions = [["","不明"],["free","無料"],["paid","有料"]];
