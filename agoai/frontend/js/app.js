const API_BASE_URL = "http://localhost:5000";
const API_BASE_URL_FALLBACK = "http://127.0.0.1:5000";
const OLLAMA_BASE_URL = "http://127.0.0.1:11434";
const OLLAMA_BASE_URL_FALLBACK = "http://localhost:11434";

let currentMode = "url";
let selectedImageFile = null;
let queryHistory = [];

const MAX_QUESTION_CHARS = 1000;
const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const LOADING_MESSAGES = ["Ago está analizando...", "Procesando con visión IA...", "Preparando tu respuesta..."];

let loadingTimerId = null;
let loadingIndex = 0;
let currentPreviewUrl = null;
let activeApiBaseUrl = API_BASE_URL;
let activeOllamaBaseUrl = OLLAMA_BASE_URL;
let liveRegion = null;
const LIVE_REGION_STORAGE_KEY = "agoai_liveRegion_v1";

function stripDataUrlPrefix(dataUrl) {
  const s = String(dataUrl || "");
  const i = s.indexOf(",");
  return i >= 0 ? s.slice(i + 1) : s;
}

async function compressDataUrlToJpegBase64(dataUrl, maxWidth = 1280, quality = 0.75) {
  const blob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(blob);

  const scale = Math.min(1, maxWidth / Math.max(1, bitmap.width));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, w, h);
  const out = canvas.toDataURL("image/jpeg", quality);
  return stripDataUrlPrefix(out);
}

async function focusCropDataUrlToJpegBase64(dataUrl, maxWidth = 1600, quality = 0.85) {
  const blob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(blob);

  const sw = bitmap.width;
  const sh = bitmap.height;

  const sx = Math.floor(sw * 0.18);
  const sy = Math.floor(sh * 0.22);
  const cw = Math.max(1, Math.floor(sw * 0.8));
  const ch = Math.max(1, Math.floor(sh * 0.74));

  const crop = await createImageBitmap(bitmap, sx, sy, cw, ch);

  const scale = Math.min(1, maxWidth / Math.max(1, crop.width));
  const w = Math.max(1, Math.round(crop.width * scale));
  const h = Math.max(1, Math.round(crop.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(crop, 0, 0, w, h);
  const out = canvas.toDataURL("image/jpeg", quality);
  return stripDataUrlPrefix(out);
}

async function cropDataUrlRegionToJpegBase64(dataUrl, region, maxWidth = 1600, quality = 0.88) {
  const blob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(blob);

  const vw = Math.max(1, Number(region?.innerWidth || 0));
  const vh = Math.max(1, Number(region?.innerHeight || 0));
  const scaleX = bitmap.width / vw;
  const scaleY = bitmap.height / vh;
  const scale = (scaleX + scaleY) / 2;

  let sx = Math.round(Number(region?.x || 0) * scale);
  let sy = Math.round(Number(region?.y || 0) * scale);
  let sw = Math.round(Number(region?.width || 0) * scale);
  let sh = Math.round(Number(region?.height || 0) * scale);

  sx = Math.max(0, Math.min(bitmap.width - 1, sx));
  sy = Math.max(0, Math.min(bitmap.height - 1, sy));
  sw = Math.max(1, Math.min(bitmap.width - sx, sw));
  sh = Math.max(1, Math.min(bitmap.height - sy, sh));

  const cropped = await createImageBitmap(bitmap, sx, sy, sw, sh);

  const outScale = Math.min(1, maxWidth / Math.max(1, cropped.width));
  const w = Math.max(1, Math.round(cropped.width * outScale));
  const h = Math.max(1, Math.round(cropped.height * outScale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(cropped, 0, 0, w, h);
  const out = canvas.toDataURL("image/jpeg", quality);
  return stripDataUrlPrefix(out);
}

function el(id) {
  return document.getElementById(id);
}

function clampText(text, maxLen) {
  const s = String(text || "").trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(0, maxLen - 1))}…`;
}

function setFooterRemaining(limitInfo) {
  const node = el("footerRemaining");
  if (!node) return;
  const remaining = limitInfo?.remaining;
  if (typeof remaining === "number") node.textContent = `Consultas restantes: ${remaining}`;
}

function updateLiveRegionStatus() {
  const node = el("liveRegionStatus");
  if (!node) return;
  if (!liveRegion) {
    node.textContent = "Área: automática";
    return;
  }
  const w = Math.round(liveRegion.width);
  const h = Math.round(liveRegion.height);
  node.textContent = `Área: ${w}×${h} (seleccionada)`;
}

function setLiveRegion(region) {
  liveRegion = region || null;
  updateLiveRegionStatus();
  if (isRunningAsExtension() && globalThis.chrome?.storage?.local) {
    try {
      if (liveRegion) {
        chrome.storage.local.set({ [LIVE_REGION_STORAGE_KEY]: liveRegion });
      } else {
        chrome.storage.local.remove([LIVE_REGION_STORAGE_KEY]);
      }
    } catch {}
  }
}

async function loadLiveRegionFromStorage() {
  if (!isRunningAsExtension() || !globalThis.chrome?.storage?.local) return;
  try {
    const data = await chrome.storage.local.get([LIVE_REGION_STORAGE_KEY]);
    const stored = data?.[LIVE_REGION_STORAGE_KEY] || null;
    if (stored && typeof stored === "object") {
      liveRegion = stored;
      updateLiveRegionStatus();
    }
  } catch {}
}

function isNetworkFetchError(err) {
  if (!err) return false;
  if (err.name === "TypeError" && typeof err.message === "string" && err.message.toLowerCase().includes("failed to fetch")) {
    return true;
  }
  if (typeof err.message === "string" && err.message.toLowerCase().includes("networkerror")) return true;
  return false;
}

function isRunningAsExtension() {
  return !!globalThis.chrome?.runtime?.sendMessage;
}

function sendMessage(message) {
  return new Promise((resolve, reject) => {
    if (!globalThis.chrome?.runtime?.sendMessage) {
      reject(new Error("No se pudo comunicar con la extensión."));
      return;
    }
    chrome.runtime.sendMessage(message, (resp) => {
      const err = chrome.runtime?.lastError;
      if (err) {
        reject(new Error(err.message || "Error al comunicar con la extensión."));
        return;
      }
      resolve(resp);
    });
  });
}

async function apiFetch(path, options) {
  try {
    const res = await fetch(`${activeApiBaseUrl}${path}`, options);
    return res;
  } catch (e) {
    if (activeApiBaseUrl !== API_BASE_URL_FALLBACK && isNetworkFetchError(e)) {
      activeApiBaseUrl = API_BASE_URL_FALLBACK;
      const res = await fetch(`${activeApiBaseUrl}${path}`, options);
      return res;
    }
    throw e;
  }
}

async function ollamaFetch(path, options) {
  if (isRunningAsExtension()) {
    if (path === "/api/tags") {
      const resp = await sendMessage({ type: "OLLAMA_TAGS" });
      if (!resp?.ok) throw new Error(resp?.text || resp?.error || "Ollama no disponible.");
      return new Response(resp.text, { status: resp.status || 200, headers: { "Content-Type": "application/json" } });
    }

    if (path === "/api/generate") {
      const body = options?.body ? JSON.parse(options.body) : {};
      const resp = await sendMessage({ type: "OLLAMA_GENERATE", body });
      if (!resp?.ok) throw new Error(resp?.text || resp?.error || "Ollama no pudo generar respuesta.");
      return new Response(resp.text, { status: resp.status || 200, headers: { "Content-Type": "application/json" } });
    }
  }

  try {
    const res = await fetch(`${activeOllamaBaseUrl}${path}`, options);
    return res;
  } catch (e) {
    if (activeOllamaBaseUrl !== OLLAMA_BASE_URL_FALLBACK && isNetworkFetchError(e)) {
      activeOllamaBaseUrl = OLLAMA_BASE_URL_FALLBACK;
      const res = await fetch(`${activeOllamaBaseUrl}${path}`, options);
      return res;
    }
    throw e;
  }
}

function showError(msg) {
  const box = el("errorBox");
  const text = el("errorText");
  text.textContent = msg;
  box.classList.remove("error--hidden");
}

function hideError() {
  const box = el("errorBox");
  const text = el("errorText");
  text.textContent = "";
  box.classList.add("error--hidden");
}

function hideResponse() {
  el("responseBox").classList.add("response--hidden");
  el("responseText").textContent = "";
  el("responseMeta").textContent = "Respuesta";
}

function showResponse(payload) {
  const answer = payload?.answer ?? "";
  const title = payload?.page_title ? `· ${payload.page_title}` : "Respuesta";
  el("responseText").textContent = answer;
  el("responseMeta").textContent = title;
  el("responseBox").classList.remove("response--hidden");
}

function setLoading(on) {
  const wrap = el("loadingWrap");
  const btn = el("submitBtn");
  const clearBtn = el("clearBtn");
  const msg = el("loadingMsg");

  btn.disabled = on;
  clearBtn.disabled = on;
  wrap.classList.toggle("loading--hidden", !on);

  if (on) {
    loadingIndex = 0;
    msg.textContent = LOADING_MESSAGES[loadingIndex];
    clearInterval(loadingTimerId);
    loadingTimerId = setInterval(() => {
      loadingIndex = (loadingIndex + 1) % LOADING_MESSAGES.length;
      msg.textContent = LOADING_MESSAGES[loadingIndex];
    }, 3000);
  } else {
    clearInterval(loadingTimerId);
    loadingTimerId = null;
  }
}

function setMode(mode) {
  currentMode = mode;

  const isUrl = mode === "url";
  const isImage = mode === "image";
  const isLive = mode === "live";

  el("tabUrl").classList.toggle("tab--active", isUrl);
  el("tabImage").classList.toggle("tab--active", isImage);
  el("tabLive").classList.toggle("tab--active", isLive);
  el("tabUrl").setAttribute("aria-selected", String(isUrl));
  el("tabImage").setAttribute("aria-selected", String(isImage));
  el("tabLive").setAttribute("aria-selected", String(isLive));

  el("panelUrl").classList.toggle("panel--active", isUrl);
  el("panelImage").classList.toggle("panel--active", isImage);
  el("panelLive").classList.toggle("panel--active", isLive);

  hideError();
}

function updateCharCount() {
  const q = el("questionInput").value || "";
  el("charCount").textContent = `${q.length}/${MAX_QUESTION_CHARS}`;
}

function handleImageFile(file) {
  if (!file) return;

  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    showError("Formato no soportado. Usa PNG, JPG o WEBP.");
    return;
  }

  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    showError("La imagen es demasiado grande. Máximo 10MB.");
    return;
  }

  hideError();
  selectedImageFile = file;
  showImagePreview(file);
}

function showImagePreview(file) {
  const wrap = el("imagePreviewWrap");
  const img = el("imagePreview");
  const content = el("dropzoneContent");

  if (currentPreviewUrl) URL.revokeObjectURL(currentPreviewUrl);
  currentPreviewUrl = URL.createObjectURL(file);

  img.src = currentPreviewUrl;
  wrap.classList.add("dropzone__preview--visible");
  content.style.display = "none";
}

function clearImage() {
  selectedImageFile = null;
  if (currentPreviewUrl) URL.revokeObjectURL(currentPreviewUrl);
  currentPreviewUrl = null;

  el("imageInput").value = "";
  el("imagePreview").removeAttribute("src");
  el("imagePreviewWrap").classList.remove("dropzone__preview--visible");
  el("dropzoneContent").style.display = "grid";
}

function validateInputs() {
  const question = (el("questionInput").value || "").trim();
  if (!question) return { ok: false, error: "La pregunta no puede estar vacía." };
  if (question.length < 3) return { ok: false, error: "La pregunta es demasiado corta." };
  if (question.length > MAX_QUESTION_CHARS) return { ok: false, error: "Máximo 1000 caracteres." };

  if (currentMode === "url") {
    const raw = (el("urlInput").value || "").trim();
    if (!raw) return { ok: false, error: "Pega una URL para analizar." };
    try {
      const parsed = new URL(raw);
      if (!["http:", "https:"].includes(parsed.protocol)) {
        return { ok: false, error: "La URL debe comenzar con http:// o https://." };
      }
      return { ok: true, question, url: parsed.toString() };
    } catch {
      return { ok: false, error: "URL inválida. Revisa el formato e intenta de nuevo." };
    }
  }

  if (currentMode === "live") {
    return { ok: true, question };
  }

  if (!selectedImageFile) return { ok: false, error: "Selecciona una imagen para analizar." };
  return { ok: true, question, file: selectedImageFile };
}

async function analyzeUrl(url, question) {
  const res = await apiFetch(`/api/ask-url`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, question })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error || "No se pudo analizar la URL. Intenta nuevamente.";
    const err = new Error(msg);
    err.limitInfo = data?.limit_info;
    throw err;
  }
  return data;
}

async function analyzeImage(file, question) {
  if (isRunningAsExtension()) {
    return await backendAskImage(file, question, "Ollama Local");
  }

  const b64 = await fileToBase64(file);
  return await ollamaGenerateWithImage(b64, question);
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.onload = async () => {
      try {
        const b64 = await compressDataUrlToJpegBase64(reader.result, 1280, 0.75);
        resolve(b64);
      } catch {
        resolve(stripDataUrlPrefix(reader.result));
      }
    };
    reader.readAsDataURL(file);
  });
}

function base64ToBlob(base64, mimeType) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

async function backendAskImage(fileOrBlob, question, pageTitle = "Respuesta") {
  const fd = new FormData();
  if (fileOrBlob instanceof File) {
    fd.append("image", fileOrBlob, fileOrBlob.name || "image.jpg");
  } else {
    fd.append("image", fileOrBlob, "capture.jpg");
  }
  fd.append("question", question);

  const res = await apiFetch(`/api/ask-image`, { method: "POST", body: fd });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error || "No se pudo analizar la imagen. Asegúrate de que el backend esté corriendo en http://127.0.0.1:5000.";
    throw new Error(msg);
  }

  return { answer: data?.answer || "", page_title: pageTitle, limit_info: data?.limit_info };
}

async function getActiveTabViewportInfo() {
  if (!globalThis.chrome?.tabs?.query || !globalThis.chrome?.scripting?.executeScript) return null;
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs?.[0];
  if (!tab?.id) return null;
  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => ({
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio
    })
  });
  return results?.[0]?.result || null;
}

function captureVisibleTabDataUrlPng() {
  return new Promise((resolve, reject) => {
    if (!globalThis.chrome?.tabs?.captureVisibleTab) {
      reject(new Error("Captura solo funciona dentro de la extensión (Chrome/Brave)."));
      return;
    }
    chrome.tabs.captureVisibleTab(null, { format: "png" }, (dataUrl) => {
      const err = chrome.runtime?.lastError;
      if (err) {
        reject(new Error(err.message || "No se pudo capturar la pestaña."));
        return;
      }
      resolve(dataUrl);
    });
  });
}

async function startLiveRegionSelection() {
  if (!globalThis.chrome?.runtime?.sendMessage) {
    throw new Error("La selección de área requiere permisos de extensión.");
  }
  const resp = await sendMessage({ type: "LIVE_SELECT_REGION" });
  if (!resp?.ok) {
    throw new Error(resp?.error === "cancelled" ? "Selección cancelada." : "No se pudo seleccionar el área.");
  }
  setLiveRegion(resp.region || null);
}

async function extractTextFromActiveTab() {
  if (!globalThis.chrome?.tabs?.query || !globalThis.chrome?.scripting?.executeScript) {
    return "";
  }

  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs?.[0];
  if (!tab?.id) return "";

  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    func: () => {
      const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
      const uniq = (arr) => Array.from(new Set(arr.filter(Boolean)));

      const inViewport = (el) => {
        if (!el || !el.getBoundingClientRect) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return false;
        if (r.bottom < 0 || r.right < 0) return false;
        if (r.top > window.innerHeight || r.left > window.innerWidth) return false;
        return true;
      };

      const radios = Array.from(document.querySelectorAll('input[type="radio"]')).filter(inViewport);
      const options = [];
      for (const radio of radios) {
        const id = radio.getAttribute("id");
        const byFor = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
        const label = radio.closest("label") || byFor || radio.parentElement?.closest("label");
        const t = norm(label?.innerText || radio.parentElement?.innerText || "");
        if (t && t.length <= 140) options.push(t);
        if (options.join("\n").length > 900) break;
      }

      const optionList = uniq(options).slice(0, 8);

      const candidates = [];
      const candidatesEls = Array.from(document.querySelectorAll("h1,h2,h3,h4,p,div,span")).slice(0, 2500);
      for (const el of candidatesEls) {
        if (!inViewport(el)) continue;
        const t = norm(el.innerText);
        if (!t) continue;
        if (t.length < 10 || t.length > 260) continue;
        const lower = t.toLowerCase();
        const looksQuestion = t.includes("?") || t.includes("¿") || lower.startsWith("pregunta") || lower.includes("pregunta ");
        if (!looksQuestion) continue;
        candidates.push(t);
        if (candidates.length > 80) break;
      }

      const sorted = candidates.sort((a, b) => b.length - a.length);
      const question = sorted.find((t) => t.includes("?") || t.includes("¿")) || sorted[0] || "";

      const parts = [];
      if (question) parts.push(`Pregunta: ${question}`);
      if (optionList.length) {
        parts.push("Opciones:");
        for (const opt of optionList) parts.push(`- ${opt}`);
      }

      return parts.join("\n").slice(0, 900);
    }
  });

  const texts = (results || []).map((r) => String(r?.result || "").trim()).filter(Boolean);
  if (texts.length === 0) return "";
  const merged = Array.from(new Set(texts.join("\n").split("\n").map((t) => t.trim()).filter(Boolean))).join("\n");
  return merged.slice(0, 900);
}

function captureVisibleTabBase64() {
  return new Promise((resolve, reject) => {
    if (!globalThis.chrome?.tabs?.captureVisibleTab) {
      reject(new Error("Modo 'Pestaña Actual' solo funciona dentro de la extensión (Chrome/Brave)."));
      return;
    }

    chrome.tabs.captureVisibleTab(null, { format: "png" }, async (dataUrl) => {
      const err = chrome.runtime?.lastError;
      if (err) {
        reject(new Error(err.message || "No se pudo capturar la pestaña."));
        return;
      }
      try {
        const b64 = await focusCropDataUrlToJpegBase64(dataUrl, 1600, 0.85);
        resolve(b64);
      } catch {
        resolve(stripDataUrlPrefix(dataUrl));
      }
    });
  });
}

async function ollamaGenerateWithImage(imageBase64, question) {
  const payload = {
    model: "llava",
    prompt: question,
    images: [imageBase64],
    stream: false
  };

  const res = await ollamaFetch(`/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error || "Ollama no pudo generar una respuesta. Verifica que Ollama esté corriendo.";
    throw new Error(msg);
  }

  return { answer: data?.response || "", page_title: "Ollama Local" };
}

function buildLiveQuestion(userQuestion) {
  const q = String(userQuestion || "").trim();
  const base =
    "Responde el quiz que aparece en la captura.\n" +
    "- No inventes preguntas ni opciones.\n" +
    "- Si no puedes leer claramente el enunciado u opciones, dilo y pide zoom o seleccionar un área más pequeña.\n\n" +
    `Pregunta del usuario: ${q}`;
  return base.length > MAX_QUESTION_CHARS ? base.slice(0, MAX_QUESTION_CHARS - 1) + "…" : base;
}

async function addTextBannerToJpegBase64(imageBase64, rawText) {
  const text = String(rawText || "").trim();
  if (!text) return imageBase64;

  const clipped = text.length > 900 ? text.slice(0, 899) + "…" : text;

  const dataUrl = `data:image/jpeg;base64,${imageBase64}`;
  const blob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(blob);

  const width = bitmap.width;
  const maxBannerHeight = 260;
  const padding = 14;
  const fontSize = 16;
  const lineHeight = 20;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  canvas.width = width;
  canvas.height = bitmap.height + maxBannerHeight;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = "#111827";
  ctx.font = `${fontSize}px Inter, system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif`;

  const lines = [];
  const words = (`Texto detectado:\n${clipped}`).replace(/\r/g, "").split(/\s+/);
  let cur = "";

  const maxTextWidth = width - padding * 2;

  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxTextWidth) {
      cur = next;
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
    if (lines.length * lineHeight > maxBannerHeight - padding * 2) break;
  }
  if (cur && lines.length * lineHeight <= maxBannerHeight - padding * 2) lines.push(cur);

  let y = padding + fontSize;
  for (const line of lines) {
    ctx.fillText(line, padding, y);
    y += lineHeight;
    if (y > maxBannerHeight - padding) break;
  }

  ctx.strokeStyle = "rgba(91,78,219,0.25)";
  ctx.lineWidth = 2;
  ctx.strokeRect(6, 6, width - 12, maxBannerHeight - 12);

  ctx.drawImage(bitmap, 0, maxBannerHeight);

  const out = canvas.toDataURL("image/jpeg", 0.86);
  return stripDataUrlPrefix(out);
}

function addToHistory(item) {
  queryHistory.unshift(item);
  queryHistory = queryHistory.slice(0, 5);
  renderHistory();
}

function renderHistory() {
  const list = el("historyList");
  list.innerHTML = "";

  if (queryHistory.length === 0) {
    const empty = document.createElement("div");
    empty.className = "history__item";
    empty.style.cursor = "default";
    empty.innerHTML = `<p class="history__q">Aún no hay consultas</p><p class="history__a">Las últimas 5 preguntas se mostrarán aquí.</p>`;
    list.appendChild(empty);
    return;
  }

  for (const item of queryHistory) {
    const row = document.createElement("div");
    row.className = "history__item";
    row.innerHTML = `
      <p class="history__q">${escapeHtml(item.question)}</p>
      <p class="history__a">${escapeHtml(item.answerPreview)}</p>
    `;
    row.addEventListener("click", () => {
      hideError();
      el("questionInput").value = item.question;
      updateCharCount();
      showResponse({ answer: item.answer, page_title: item.meta });
    });
    list.appendChild(row);
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

async function copyAnswer() {
  const text = el("responseText").textContent || "";
  if (!text) return;

  const btn = el("copyBtn");
  const prev = btn.textContent;
  const feedback = (label) => {
    btn.textContent = label;
    btn.disabled = true;
    setTimeout(() => {
      btn.textContent = prev;
      btn.disabled = false;
    }, 1200);
  };

  try {
    await navigator.clipboard.writeText(text);
    feedback("✅ Copiado!");
  } catch {
    feedback("No se pudo copiar");
  }
}

async function checkApiHealth() {
  const dot = el("healthDot");
  const text = el("healthText");
  const footer = el("footerStatus");

  try {
    const res = await ollamaFetch(`/api/tags`);
    if (!res.ok) throw new Error("ollama_health_not_ok");
    dot.classList.remove("status-pill__dot--bad");
    dot.classList.add("status-pill__dot--ok");
    text.textContent = "Ollama Local";
    footer.textContent = "Ago está listo 🟢";
  } catch {
    dot.classList.remove("status-pill__dot--ok");
    dot.classList.add("status-pill__dot--bad");
    text.textContent = "Sin conexión";
    footer.textContent = "⚠️ Sin conexión";
  }
}

function wireDropzone() {
  const dz = el("dropzone");
  const input = el("imageInput");

  const stop = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  dz.addEventListener("dragover", (e) => {
    stop(e);
    dz.classList.add("dropzone--dragover");
  });

  dz.addEventListener("dragleave", (e) => {
    stop(e);
    dz.classList.remove("dropzone--dragover");
  });

  dz.addEventListener("drop", (e) => {
    stop(e);
    dz.classList.remove("dropzone--dragover");
    const f = e.dataTransfer?.files?.[0];
    if (f) handleImageFile(f);
  });

  input.addEventListener("change", () => {
    const f = input.files?.[0];
    if (f) handleImageFile(f);
  });

  dz.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      input.click();
    }
  });
}

async function handleSubmit() {
  hideError();
  hideResponse();

  const v = validateInputs();
  if (!v.ok) {
    showError(v.error);
    return;
  }

  try {
    setLoading(true);
    const data =
      currentMode === "url"
        ? await analyzeUrl(v.url, v.question)
        : currentMode === "live"
          ? await (async () => {
              if (!liveRegion) {
                throw new Error("Selecciona un área con ✂️ Seleccionar área para que Ago lea solo la pregunta y opciones.");
              }

              const vp = await getActiveTabViewportInfo();
              if (vp && (Math.abs((vp.innerWidth || 0) - (liveRegion.innerWidth || 0)) > 24 || Math.abs((vp.innerHeight || 0) - (liveRegion.innerHeight || 0)) > 24)) {
                setLiveRegion(null);
                throw new Error("El tamaño de la pestaña cambió. Vuelve a seleccionar el área con ✂️ Seleccionar área.");
              }

              if (liveRegion) {
                const extracted = await extractTextFromActiveTab();
                const dataUrl = await captureVisibleTabDataUrlPng();
                const b64 = await cropDataUrlRegionToJpegBase64(dataUrl, liveRegion, 1600, 0.9);
                const withText = await addTextBannerToJpegBase64(b64, extracted);
                return await backendAskImage(base64ToBlob(withText, "image/jpeg"), buildLiveQuestion(v.question), "Ollama Local");
              }
            })()
          : await analyzeImage(v.file, v.question);
    showResponse(data);
    setFooterRemaining(data?.limit_info);

    addToHistory({
      question: v.question,
      answer: data?.answer || "",
      meta: data?.page_title || "Respuesta",
      answerPreview: clampText(data?.answer || "", 140)
    });
  } catch (e) {
    if (e?.limitInfo) setFooterRemaining(e.limitInfo);
    if (isNetworkFetchError(e)) {
      if (isRunningAsExtension()) {
        if (currentMode === "url") {
          showError(
            "Failed to fetch. En modo URL la extensión llama al backend en http://127.0.0.1:5000. Confirma que está corriendo y luego recarga la extensión en brave://extensions."
          );
        } else {
          showError(
            "Failed to fetch. Confirma que Ollama esté corriendo en http://127.0.0.1:11434 y luego recarga la extensión en brave://extensions."
          );
        }
      } else {
        showError(
          "Failed to fetch. Revisa que el backend esté corriendo en http://127.0.0.1:5000 y que el frontend esté abierto desde http://127.0.0.1:5500 (no desde file://)."
        );
      }
    } else {
      showError(e?.message || "Error de red. Verifica tu conexión e inténtalo de nuevo.");
    }
  } finally {
    setLoading(false);
  }
}

function clearForm() {
  el("urlInput").value = "";
  el("questionInput").value = "";
  updateCharCount();
  clearImage();
  setLiveRegion(null);
  hideError();
  hideResponse();
}

function init() {
  if (isRunningAsExtension()) {
    try {
      console.log("[AgoAI] popup running as extension", chrome.runtime?.id || "(no id)");
    } catch {
      console.log("[AgoAI] popup running as extension");
    }
  } else {
    console.log("[AgoAI] popup running as web page");
  }

  el("tabUrl").addEventListener("click", () => setMode("url"));
  el("tabImage").addEventListener("click", () => setMode("image"));
  el("tabLive").addEventListener("click", () => setMode("live"));
  el("liveSelectBtn").addEventListener("click", async () => {
    hideError();
    try {
      await startLiveRegionSelection();
    } catch (e) {
      showError(e?.message || "No se pudo seleccionar un área.");
    }
  });
  el("submitBtn").addEventListener("click", handleSubmit);
  el("clearBtn").addEventListener("click", clearForm);
  el("copyBtn").addEventListener("click", copyAnswer);
  el("removeImageBtn").addEventListener("click", clearImage);
  el("urlClearBtn").addEventListener("click", () => {
    el("urlInput").value = "";
    hideError();
  });

  el("questionInput").addEventListener("input", updateCharCount);
  el("questionInput").addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") handleSubmit();
  });

  wireDropzone();
  renderHistory();
  updateCharCount();
  updateLiveRegionStatus();
  loadLiveRegionFromStorage();
  setMode("url");
  checkApiHealth();
}

document.addEventListener("DOMContentLoaded", init);
