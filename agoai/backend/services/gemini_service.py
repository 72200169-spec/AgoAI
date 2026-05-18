import os
import base64
from PIL import Image
import io
import google.generativeai as genai

_client = None


def get_client():
    global _client
    if _client is None:
        key = os.getenv("GEMINI_API_KEY")
        if not key:
            raise ValueError("GEMINI_API_KEY no configurada en .env")
        genai.configure(api_key=key)
        _client = genai.GenerativeModel("gemini-2.0-flash")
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


def ask_about_image_gemini(image_base64, question, context=""):
    try:
        print("DEBUG: Intentando usar Gemini...")
        key = os.getenv("GEMINI_API_KEY", "").strip()
        if not key or key == "AQUI_VA_TU_API_KEY":
            print("DEBUG: GEMINI_API_KEY no configurada")
            return {"success": False, "error": "GEMINI_API_KEY no configurada"}
        
        model = get_client()
        opt = optimize_image(image_base64)
        
        system = """Eres Ago, el asistente visual inteligente de AgoAI.
Tu misión es analizar capturas de pantalla y páginas web para responder preguntas de forma clara y precisa.
- Responde SIEMPRE en el idioma del usuario
- Sé específico con los elementos que ves en la imagen
- Si no puedes ver algo con claridad, indícalo honestamente
- Mantén un tono amigable y profesional
- Cita texto de la imagen cuando sea relevante"""
        
        text = f"Contexto: captura de {context}\n\nPregunta: {question}" if context else question
        
        image_pil = Image.open(io.BytesIO(base64.b64decode(opt)))
        
        print("DEBUG: Enviando solicitud a Gemini...")
        resp = model.generate_content([system, image_pil, text])
        print("DEBUG: Respuesta recibida de Gemini!")
        
        return {
            "success": True,
            "answer": resp.text,
        }
    except Exception as e:
        print(f"DEBUG: Error en Gemini: {str(e)}")
        import traceback
        traceback.print_exc()
        return {"success": False, "error": str(e)}
