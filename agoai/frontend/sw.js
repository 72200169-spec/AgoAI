const PRIMARY_OLLAMA_BASE_URL = "http://127.0.0.1:11434";
const FALLBACK_OLLAMA_BASE_URL = "http://localhost:11434";
const LIVE_REGION_STORAGE_KEY = "agoai_liveRegion_v1";

console.log("[AgoAI] service worker started");

async function ollamaRequest(path, options) {
  try {
    const res = await fetch(`${PRIMARY_OLLAMA_BASE_URL}${path}`, options);
    return res;
  } catch (e) {
    const res = await fetch(`${FALLBACK_OLLAMA_BASE_URL}${path}`, options);
    return res;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (!message || typeof message !== "object") {
      console.warn("[AgoAI] invalid message", message);
      sendResponse({ ok: false, error: "invalid_message" });
      return;
    }

    if (message.type === "OLLAMA_TAGS") {
      console.log("[AgoAI] OLLAMA_TAGS");
      const res = await ollamaRequest("/api/tags", { method: "GET" });
      const text = await res.text();
      console.log("[AgoAI] OLLAMA_TAGS status", res.status);
      sendResponse({ ok: res.ok, status: res.status, text });
      return;
    }

    if (message.type === "OLLAMA_GENERATE") {
      console.log("[AgoAI] OLLAMA_GENERATE");
      const body = message.body;
      try {
        const approx = JSON.stringify(body || {}).length;
        console.log("[AgoAI] OLLAMA_GENERATE payload bytes (approx)", approx);
      } catch {
        console.log("[AgoAI] OLLAMA_GENERATE payload bytes (approx) unavailable");
      }
      const res = await ollamaRequest("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const text = await res.text();
      console.log("[AgoAI] OLLAMA_GENERATE status", res.status);
      sendResponse({ ok: res.ok, status: res.status, text });
      return;
    }

    if (message.type === "LIVE_SELECT_REGION") {
      console.log("[AgoAI] LIVE_SELECT_REGION");
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs?.[0];
      if (!tab?.id) {
        sendResponse({ ok: false, error: "no_active_tab" });
        return;
      }

      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          return new Promise((resolve) => {
            const cleanup = (overlay, onKeyDown) => {
              try {
                document.removeEventListener("keydown", onKeyDown, true);
              } catch {}
              try {
                overlay.remove();
              } catch {}
            };

            const overlay = document.createElement("div");
            overlay.style.position = "fixed";
            overlay.style.inset = "0";
            overlay.style.zIndex = "2147483647";
            overlay.style.cursor = "crosshair";
            overlay.style.background = "rgba(0,0,0,0.25)";
            overlay.style.userSelect = "none";
            overlay.style.webkitUserSelect = "none";
            overlay.style.touchAction = "none";

            const box = document.createElement("div");
            box.style.position = "absolute";
            box.style.border = "2px solid #5B4EDB";
            box.style.background = "rgba(91,78,219,0.18)";
            box.style.borderRadius = "10px";
            box.style.boxShadow = "0 10px 30px rgba(0,0,0,0.25)";
            box.style.display = "none";
            overlay.appendChild(box);

            const label = document.createElement("div");
            label.style.position = "absolute";
            label.style.left = "12px";
            label.style.top = "12px";
            label.style.padding = "10px 12px";
            label.style.borderRadius = "12px";
            label.style.background = "rgba(26,26,46,0.85)";
            label.style.color = "#fff";
            label.style.fontFamily = "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif";
            label.style.fontSize = "13px";
            label.style.fontWeight = "700";
            label.textContent = "Arrastra para seleccionar un área · Suelta para confirmar · Esc cancela";
            overlay.appendChild(label);

            let startX = 0;
            let startY = 0;
            let cur = null;
            let dragging = false;

            const onKeyDown = (e) => {
              if (e.key === "Escape") {
                cleanup(overlay, onKeyDown);
                resolve(null);
                return;
              }
              if (e.key === "Enter") {
                if (cur && cur.width >= 20 && cur.height >= 20) {
                  const out = {
                    x: cur.x,
                    y: cur.y,
                    width: cur.width,
                    height: cur.height,
                    innerWidth: window.innerWidth,
                    innerHeight: window.innerHeight,
                    devicePixelRatio: window.devicePixelRatio
                  };
                  cleanup(overlay, onKeyDown);
                  resolve(out);
                }
              }
            };

            const updateBox = (x, y, w, h) => {
              box.style.display = "block";
              box.style.left = `${x}px`;
              box.style.top = `${y}px`;
              box.style.width = `${w}px`;
              box.style.height = `${h}px`;
            };

            overlay.addEventListener("mousedown", (e) => {
              dragging = true;
              startX = e.clientX;
              startY = e.clientY;
              cur = { x: startX, y: startY, width: 0, height: 0 };
              updateBox(startX, startY, 1, 1);
            });

            overlay.addEventListener("mousemove", (e) => {
              if (!dragging) return;
              const x1 = Math.min(startX, e.clientX);
              const y1 = Math.min(startY, e.clientY);
              const x2 = Math.max(startX, e.clientX);
              const y2 = Math.max(startY, e.clientY);
              const w = Math.max(1, x2 - x1);
              const h = Math.max(1, y2 - y1);
              cur = { x: x1, y: y1, width: w, height: h };
              updateBox(x1, y1, w, h);
            });

            overlay.addEventListener("mouseup", () => {
              dragging = false;
              if (cur && cur.width >= 20 && cur.height >= 20) {
                const out = {
                  x: cur.x,
                  y: cur.y,
                  width: cur.width,
                  height: cur.height,
                  innerWidth: window.innerWidth,
                  innerHeight: window.innerHeight,
                  devicePixelRatio: window.devicePixelRatio
                };
                cleanup(overlay, onKeyDown);
                resolve(out);
              }
            });

            document.addEventListener("keydown", onKeyDown, true);
            document.documentElement.appendChild(overlay);
          });
        }
      });

      const region = results?.[0]?.result || null;
      if (!region) {
        sendResponse({ ok: false, error: "cancelled" });
        return;
      }

      try {
        await chrome.storage.local.set({ [LIVE_REGION_STORAGE_KEY]: region });
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message ? e.message : e) });
        return;
      }

      sendResponse({ ok: true, region });
      return;
    }

    if (message.type === "LIVE_CLEAR_REGION") {
      console.log("[AgoAI] LIVE_CLEAR_REGION");
      try {
        await chrome.storage.local.remove([LIVE_REGION_STORAGE_KEY]);
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message ? e.message : e) });
        return;
      }
      sendResponse({ ok: true });
      return;
    }

    console.warn("[AgoAI] unknown message type", message.type);
    sendResponse({ ok: false, error: "unknown_type" });
  })().catch((e) => {
    console.error("[AgoAI] handler error", e);
    sendResponse({ ok: false, error: String(e && e.message ? e.message : e) });
  });

  return true;
});
