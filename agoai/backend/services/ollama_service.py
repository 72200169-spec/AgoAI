import os
import requests


def ask_about_image_ollama(image_base64, question, context=""):
    model = os.getenv("OLLAMA_MODEL", "llava")
    base_url = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/")

    system = """Eres Ago, el asistente visual inteligente de AgoAI.
Tu misión es analizar capturas de pantalla y páginas web para responder preguntas de forma clara y precisa.
- Responde SIEMPRE en el idioma del usuario
- Sé específico con los elementos que ves en la imagen
- Si no puedes ver algo con claridad, indícalo honestamente
- Mantén un tono amigable y profesional
- Cita texto de la imagen cuando sea relevante"""

    ocr_lang = os.getenv("OCR_LANG", "spa+eng")
    ocr_text = ""
    try:
        from services.ocr_service import ocr_image_base64

        ocr = ocr_image_base64(image_base64, lang=ocr_lang, max_chars=1800)
        if ocr.get("success") and ocr.get("text"):
            ocr_text = ocr["text"]
    except Exception:
        ocr_text = ""

    text = f"Contexto: captura de {context}\n\nPregunta: {question}" if context else question
    if ocr_text:
        text = (
            "Texto OCR extraído (puede contener la pregunta y opciones):\n"
            + ocr_text
            + "\n\n"
            + "Instrucción: usa el texto OCR para responder. Si el OCR es incompleto, apóyate en la imagen.\n\n"
            + text
        )

    payload = {
        "model": model,
        "stream": False,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": text, "images": [image_base64]},
        ],
    }

    try:
        r = requests.post(f"{base_url}/api/chat", json=payload, timeout=120)
        r.raise_for_status()
        data = r.json()
        content = (data.get("message") or {}).get("content") or ""
        return {"success": True, "answer": content}
    except requests.exceptions.ConnectionError:
        return {
            "success": False,
            "error": "Ollama no está disponible. Inicia Ollama y asegúrate que esté escuchando en http://127.0.0.1:11434",
        }
    except requests.exceptions.Timeout:
        return {"success": False, "error": "Ollama tardó demasiado en responder. Intenta de nuevo."}
    except Exception as e:
        return {"success": False, "error": str(e)}
