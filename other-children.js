/**
 * ==============================================================================
 * 檔案名稱：other-children.js
 * 專案名稱：其他子女資料審查結果線上即時查詢系統 - 前端互動邏輯腳本
 * 說明：
 *    本腳本負責接收使用者於 other-children.html 輸入之學生學號，透過瀏覽器
 *    Fetch API 發送非同步 HTTP GET 請求至「其他子女資料審查」專屬之
 *    Google Apps Script Web App API 端點（OtherChildrenCode.js），
 *    並將試算表「審查結果」分頁之 7 欄資料安全渲染於結果卡片中。
 *    同時支援自動偵測 Google Sites iframe 嵌入模式，優化視覺融合效果。
 * ==============================================================================
 */

/**
 * 【重要設定】其他子女資料審查 Google Apps Script 部署之 Web App 應用程式網址
 * 說明：
 *    對應「其他子女資料審查」Google 試算表 (149X4Iwgu2OJUMUPRn0-HCOiDA3M9Jh7G_rsYCPN6WjM)。
 *    請於該試算表部署 OtherChildrenCode.js 為網頁應用程式（執行身分：我、存取權限：所有人），
 *    並將產生的 /exec 網址貼入下方常數中。
 */
const OTHER_CHILDREN_GAS_URL = "https://script.google.com/macros/s/AKfycby-JbHcmkOellK-hUT2rlwC4rBjYWFfuHi6jDwUJgSm4bQh0RKC9gkUtdKcLSHcaxtu/exec";


/**
 * 函式名稱：initEmbedMode
 * 用途說明：
 *    偵測目前頁面是否以 iframe 方式嵌入（例如 Google Sites 就學貸款專區），
 *    或網址參數是否包含 ?embed=1。若符合條件則於 document.body 加上 "embed-mode" 類別，
 *    自動切換為透明背景與精簡邊距樣式。
 * 參數 (Parameters)：
 *    無
 * 回傳值 (Returns)：
 *    @returns {void} 無回傳值，依偵測結果調整 body 樣式類別。
 */
function initEmbedMode() {
  try {
    // 判斷 1：檢查是否處於跨層 iframe 框架內（使用 try/catch 防範嚴格沙盒跨網域存取限制）
    const inIframe = window.self !== window.top;
    // 判斷 2：檢查 URL 查詢字串是否明確帶入 ?embed=1
    const urlParams = new URLSearchParams(window.location.search);
    const hasEmbedParam = urlParams.get("embed") === "1";

    if ((inIframe || hasEmbedParam) && document.body) {
      document.body.classList.add("embed-mode");
    }
  } catch (e) {
    // 若跨網域讀取 window.top 被瀏覽器限制，代表頁面確定處於 iframe 內，直接套用嵌入樣式
    if (document.body) {
      document.body.classList.add("embed-mode");
    }
  }
}


/**
 * 函式名稱：classifyReviewStatus
 * 用途說明：
 *    因為「其他子女資料審查」為人工逐筆審核，試算表「審查結果」欄位可能出現多種文字寫法
 *    （例如：「通過」、「審查通過」、「合格」、「待補件」、「審查不通過」、「審查中」等）。
 *    本函式將多元審查字眼統一歸類為三態樣式代碼，以驅動前端徽章與意見框顏色顯示。
 * 參數 (Parameters)：
 *    @param {string} reviewText - 後端試算表回傳之原始「審查結果」文字。
 * 回傳值 (Returns)：
 *    @returns {"pass"|"fail"|"pending"}
 *        - "pass"：通過／合格（綠色）
 *        - "fail"：不通過／退件／補件（紅色）
 *        - "pending"：審查中／尚未登錄狀態或不明文字（橘黃色）
 */
function classifyReviewStatus(reviewText) {
  const text = String(reviewText || "").trim();
  const upper = text.toUpperCase();

  if (!text) {
    return "pending";
  }

  // 1. 優先檢查「審查中 / 待處理」關鍵字，避免誤觸後續規則
  const pendingKeywords = ["審查中", "審核中", "處理中", "待審", "尚未審查", "檢核中"];
  if (pendingKeywords.some((kw) => text.indexOf(kw) !== -1)) {
    return "pending";
  }

  // 2. 先於「通過」判斷否定與補正關鍵字（例如「審查不通過」亦包含「通過」二字，必須先檢查否定！）
  const failKeywords = ["不通過", "未通過", "不合格", "不符合", "不符", "退件", "補件", "補正", "駁回", "缺件", "異常", "失敗"];
  if (failKeywords.some((kw) => text.indexOf(kw) !== -1)) {
    return "fail";
  }

  // 3. 檢查正向通過關鍵字
  const passKeywords = ["通過", "合格", "符合", "完成", "OK", "PASS"];
  if (passKeywords.some((kw) => upper.indexOf(kw) !== -1)) {
    return "pass";
  }

  // 4. 若出現非預期自訂文字，保守歸類為 "pending" 以原文展示並提醒查看意見
  return "pending";
}


/**
 * 函式名稱：handleSearch
 * 用途說明：
 *    處理使用者提交學號查詢表單之事件處理器。
 *    依序執行：攔截換頁、檢查 API 網址是否已完成部署設定、清理大寫學號、
 *    切換按鈕 Loading 狀態防連點、發送 CORS GET 請求至 GAS API，
 *    並依回傳 status 呼叫 renderResult() 或 showError()。
 * 參數 (Parameters)：
 *    @param {Event} event - HTML Form onsubmit 觸發之表單送出事件物件。
 * 回傳值 (Returns)：
 *    @returns {Promise<void>} 非同步執行查詢任務，無直接回傳值。
 */
async function handleSearch(event) {
  // 1. 阻止瀏覽器預設的表單重新整理換頁行為
  event.preventDefault();

  // 2. 取得頁面 DOM 元件參照
  const studentIdInput = document.getElementById("studentIdInput");
  const searchBtn = document.getElementById("searchBtn");
  const btnText = searchBtn.querySelector(".btn-text");
  const btnLoader = searchBtn.querySelector(".btn-loader");
  const resultSection = document.getElementById("resultSection");
  const errorSection = document.getElementById("errorSection");

  // 3. 檢查管理者是否已填入實際的 GAS Web App 部署網址
  if (!OTHER_CHILDREN_GAS_URL || OTHER_CHILDREN_GAS_URL.indexOf("請替換") !== -1) {
    showError("系統尚未綁定「其他子女資料審查」後端 API 網址，請管理員部署 GAS Web App 後更新 other-children.js。");
    return;
  }

  // 4. 取得使用者輸入並執行標準化清理（移除前後空白字元並統一轉大寫）
  const studentId = String(studentIdInput.value || "").trim().toUpperCase();

  if (!studentId) {
    showError("請輸入有效的學生學號！");
    return;
  }

  // 5. 隱藏前次查詢殘留的結果卡片與錯誤提示框
  resultSection.style.display = "none";
  errorSection.style.display = "none";

  // 6. 切換查詢按鈕為載入中並鎖定，防止使用者連點造成多筆重複請求
  searchBtn.disabled = true;
  btnText.style.display = "none";
  btnLoader.style.display = "inline";

  try {
    // 7. 組合請求 API 網址，使用 encodeURIComponent() 安全編碼學號參數
    const apiUrl = `${OTHER_CHILDREN_GAS_URL}?action=query&student_id=${encodeURIComponent(studentId)}`;

    // 8. 發送非同步 HTTP GET 請求（GAS Web App 會透過 302 Redirect 與 CORS 標頭回傳 JSON）
    const response = await fetch(apiUrl, {
      method: "GET",
      mode: "cors"
    });

    if (!response.ok) {
      throw new Error(`伺服器連線異常 (HTTP ${response.status})`);
    }

    const resJson = await response.json();

    // 9. 依據後端回傳 status 分派渲染或警示顯示
    if (resJson.status === "success" && resJson.data) {
      renderResult(resJson.data);
    } else if (resJson.status === "not_found") {
      showError(resJson.message || "查無此學號之其他子女資料審查紀錄，請確認學號是否正確或資料尚未完成登錄。");
    } else {
      showError(resJson.message || "查詢過程發生異常，請稍後再試。");
    }
  } catch (error) {
    console.error("其他子女資料查詢請求失敗：", error);
    showError("無法連線至審查伺服器，請檢查網路連線或稍後再試。");
  } finally {
    // 10. 確保無論成功或失敗皆解除按鈕鎖定狀態
    searchBtn.disabled = false;
    btnText.style.display = "inline";
    btnLoader.style.display = "none";
  }
}


/**
 * 函式名稱：renderResult
 * 用途說明：
 *    將後端試算表「審查結果」分頁回傳之 7 欄資料安全渲染至結果卡片中。
 *    全程使用 .textContent 設值（不操作 .innerHTML），徹底防範 XSS 攻擊風險。
 * 參數 (Parameters)：
 *    @param {Object} data - 後端回傳之學生人工審查資料物件，包含 7 個欄位：
 *        @param {string} data.education_system - 學制（如："日間部四技"）
 *        @param {string} data.department - 科系（如："企業管理系"）
 *        @param {string} data.student_class - 班級（如："四技企管二甲"）
 *        @param {string} data.student_id - 學號
 *        @param {string} data.student_name - 去識別化遮罩後姓名（如："王○明"）
 *        @param {string} data.review_result - 人工填列之審查結果文字
 *        @param {string} data.opinion - 審查意見／補正說明文字
 * 回傳值 (Returns)：
 *    @returns {void} 無回傳值，直接更新頁面 DOM 並平滑捲動顯示結果卡片。
 */
function renderResult(data) {
  // 1. 取得結果卡片內部各對應顯示節點
  const resultSection = document.getElementById("resultSection");
  const resultBadge = document.getElementById("resultBadge");
  const resSystem = document.getElementById("resSystem");
  const resDept = document.getElementById("resDept");
  const resClass = document.getElementById("resClass");
  const resStudentId = document.getElementById("resStudentId");
  const resName = document.getElementById("resName");
  const resReviewStatus = document.getElementById("resReviewStatus");
  const resOpinion = document.getElementById("resOpinion");

  // 2. 安全填入試算表 7 欄位文字內容（空白欄位顯示 "-"）
  resSystem.textContent = data.education_system || "-";
  resDept.textContent = data.department || "-";
  resClass.textContent = data.student_class || "-";
  resStudentId.textContent = data.student_id || "-";
  resName.textContent = data.student_name || "-";

  const rawResult = String(data.review_result || "").trim();
  const rawOpinion = String(data.opinion || "").trim();
  resReviewStatus.textContent = rawResult || "審查中";

  // 3. 依人工審查結果字眼判斷狀態分類（pass / fail / pending）並切換徽章與意見框外觀
  const statusKind = classifyReviewStatus(rawResult);

  if (statusKind === "pass") {
    resultBadge.textContent = `✓ ${rawResult || "審查通過"}`;
    resultBadge.className = "status-badge pass";
    resOpinion.textContent = rawOpinion || "經人工審查符合資格，目前無需額外補件事項。";
    resOpinion.className = "detail-box pass";
  } else if (statusKind === "fail") {
    resultBadge.textContent = `✕ ${rawResult || "審查不通過"}`;
    resultBadge.className = "status-badge fail";
    resOpinion.textContent = rawOpinion || "資料尚有缺漏或需補正之處，請親洽學務處課外活動組 L101 辦公室確認。";
    resOpinion.className = "detail-box fail";
  } else {
    resultBadge.textContent = `⏳ ${rawResult || "審查中"}`;
    resultBadge.className = "status-badge pending";
    resOpinion.textContent = rawOpinion || "案件尚在人工審查或資料建檔作業中，請於作業期間後再行查詢。";
    resOpinion.className = "detail-box pending";
  }

  // 4. 展開結果卡片並平滑捲動至卡片頂部
  resultSection.style.display = "block";
  resultSection.scrollIntoView({ behavior: "smooth", block: "start" });
}


/**
 * 函式名稱：showError
 * 用途說明：
 *    顯示系統錯誤、網路異常或查無該學號資料之橘色警示訊息框。
 * 參數 (Parameters)：
 *    @param {string} msg - 欲展示給學生閱讀之錯誤或提示訊息純文字。
 * 回傳值 (Returns)：
 *    @returns {void} 無回傳值，直接更新 DOM 文字並顯示警示區塊。
 */
function showError(msg) {
  const errorSection = document.getElementById("errorSection");
  const errorMessage = document.getElementById("errorMessage");
  errorMessage.textContent = msg;
  errorSection.style.display = "block";
  errorSection.scrollIntoView({ behavior: "smooth", block: "start" });
}


// 頁面載入完成時自動偵測並啟用 Google Sites iframe 嵌入視覺優化模式
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initEmbedMode);
} else {
  initEmbedMode();
}
