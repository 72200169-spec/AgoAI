import anthropic
import base64
import os
from PIL import Image
import io


_client = None


def get_client():
    global _client
    if _client is None:
        key = os.getenv("ANTHROPIC_API_KEY")
        if not key:
            raise ValueError("ANTHROPIC_API_KEY no configurada en .env")
        _client = anthropic.Anthropic(api_key=key)
    return _client


def optimize_image(b64, max_width=1280):
    img = Image.open(io.BytesIO(base64.b64decode(b64)))
    if img.width > max_width:
        img = img.resize((max_width, int(img.height * max_width / img.width)), Image.LANCZOS)
    if img.mode in ("RGBA", "P"):
        img = img.convert("RGB")
    out = io.BytesIO()
    img.save(out, format="JPEG", quality=85, optimize=True)
    return base64.standard_b64encode(out.getvalue()).decode()


def ask_about_image(image_base64, question, context=""):
    try:
        gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
        if gemini_key and gemini_key != "AQUI_VA_TU_API_KEY":
            from services.gemini_service import ask_about_image_gemini
            result = ask_about_image_gemini(image_base64, question, context=context)
            if result["success"]:
                return result
        
        key = os.getenv("ANTHROPIC_API_KEY", "").strip()
        if (not key) or (key == "AQUI_VA_TU_API_KEY"):
            from services.ollama_service import ask_about_image_ollama

            return ask_about_image_ollama(image_base64, question, context=context)

        client = get_client()
        opt = optimize_image(image_base64)
        system = """Eres Ago, el asistente visual inteligente de AgoAI.
Tu misión es analizar capturas de pantalla y páginas web para responder preguntas de forma clara y precisa.
- Responde SIEMPRE en el idioma del usuario
- Sé específico con los elementos que ves en la imagen
- Si no puedes ver algo con claridad, indícalo honestamente
- Mantén un tono amigable y profesional
- Cita texto de la imagen cuando sea relevante"""

        content = [{"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": opt}}]
        text = f"Contexto: captura de {context}\n\nPregunta: {question}" if context else question
        content.append({"type": "text", "text": text})

        resp = client.messages.create(
            model="claude-opus-4-5",
            max_tokens=1500,
            system=system,
            messages=[{"role": "user", "content": content}],
        )
        return {
            "success": True,
            "answer": resp.content[0].text,
            "tokens": {"input": resp.usage.input_tokens, "output": resp.usage.output_tokens},
        }
    except anthropic.AuthenticationError:
        try:
            from services.ollama_service import ask_about_image_ollama

            return ask_about_image_ollama(image_base64, question, context=context)
        except Exception:
            return {"success": False, "error": "API key inválida. Verifica tu ANTHROPIC_API_KEY."}
    except anthropic.RateLimitError:
        return {"success": False, "error": "Límite de API alcanzado. Intenta en unos minutos."}
    except Exception as e:
        return {"success": False, "error": str(e)}
