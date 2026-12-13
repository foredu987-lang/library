/**
 * 飛沙國中「圖書館搬書大作戰」— 通關英雄榜 Google Apps Script 後端（雙模式版）
 *
 * 【安裝步驟（約 3 分鐘）】
 * 1. 建立一個新的 Google 試算表（例如命名：圖書館搬書大作戰_通關英雄榜）
 * 2. 點選上方選單「擴充功能」→「Apps Script」
 * 3. 將編輯器內原本的程式碼全部刪除，完整貼上本檔案的程式碼並按「儲存」
 * 4. 點右上角「部署」→「新增部署作業」
 * 5. 左側齒輪選取類型：「網頁應用程式」
 *    - 執行身分：「我」
 *    - 誰可以存取：「所有人」
 * 6. 按「部署」並完成授權後，複製產生的「網頁應用程式網址」（結尾為 /exec）
 * 7. 將該網址貼到 web/config.js 的 GOOGLE_SHEET_API_URL 欄位即可！
 */

const SHEET_NAME = "通關英雄榜";
const HEADERS = [
  "模式",
  "班級",
  "座號",
  "姓名",
  "總趟數",
  "評級",
  "嘗試次數",
  "安安次數",
  "通關時間",
  "時間戳記",
  "搬運計畫摘要"
];

function getOrCreateSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length)
      .setFontWeight("bold")
      .setBackground("#1f4868")
      .setFontColor("#ffffff");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function doGet(e) {
  try {
    const sheet = getOrCreateSheet_();
    const lastRow = sheet.getLastRow();
    const records = [];

    if (lastRow > 1) {
      const values = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
      for (let i = 0; i < values.length; i++) {
        const row = values[i];
        if (!row[3] || !row[4]) continue;
        const modeRaw = String(row[0] || "").trim();
        records.push({
          mode: modeRaw === "遊戲版" || modeRaw === "game" ? "game" : "verify",
          className: String(row[1] || "").trim(),
          seat: String(row[2] || "").trim(),
          name: String(row[3] || "").trim(),
          trips: Number(row[4]),
          grade: String(row[5] || ""),
          attempts: Number(row[6] || 1),
          anRides: Number(row[7] || 1),
          timeStr: String(row[8] || ""),
          timestamp: Number(row[9] || 0),
          planSummary: String(row[10] || "")
        });
      }
    }

    return ContentService
      .createTextOutput(JSON.stringify({ status: "ok", records: records }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ status: "error", message: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const body = e && e.postData && e.postData.contents ? JSON.parse(e.postData.contents) : {};

    if (!body.name || !body.trips) {
      throw new Error("缺少必要欄位（姓名或總趟數）");
    }

    const modeLabel = body.mode === "game" ? "遊戲版" : "驗證版";
    const sheet = getOrCreateSheet_();
    sheet.appendRow([
      modeLabel,
      String(body.className || "").trim(),
      String(body.seat || "").trim(),
      String(body.name || "").trim(),
      Number(body.trips),
      String(body.grade || (Number(body.trips) === 9 ? "滿分" : "基本分")),
      Number(body.attempts || 1),
      Number(body.anRides || 1),
      String(body.timeStr || ""),
      Number(body.timestamp || Date.now()),
      String(body.planSummary || "")
    ]);

    return ContentService
      .createTextOutput(JSON.stringify({ status: "ok" }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ status: "error", message: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}
