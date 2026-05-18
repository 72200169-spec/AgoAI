import os
import base64
from flask import Flask, request, jsonify
from flask_cors import CORS
from dotenv import load_dotenv

load_dotenv()

from services.screenshot_service import capture_url
from services.claude_service import ask_about_image
from services.rate_limiter import limiter

app = Flask(__name__)
CORS(app, origins=os.getenv("ALLOWED_ORIGINS", "*").split(","))
app.config["MAX_CONTENT_LENGTH"] = int(os.getenv("MAX_IMAGE_SIZE_MB", "10")) * 1024 * 1024


def get_ip():
    return request.headers.get("X-Forwarded-For", "").split(",")[0].strip() or request.remote_addr or "unknown"


def validate_question(q):
    if not q or not q.strip():
        return "La pregunta no puede estar vacía."
    if len(q.strip()) < 3:
        return "La pregunta es demasiado corta."
    if len(q) > 1000:
        return "Máximo 1000 caracteres."
    return None


@app.route("/api/health")
def health():
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    gemini_configured = bool(gemini_key and gemini_key != "AQUI_VA_TU_API_KEY")
    return jsonify({"status": "ok", "agent": "Ago - AgoAI Vision Agent", "gemini_configured": gemini_configured})


@app.route("/api/ask-url", methods=["POST"])
def ask_url():
    ok, info = limiter.is_allowed(get_ip())
    if not ok:
        return jsonify({"error": f"Límite alcanzado. Intenta en {info['reset_in_minutes']} min.", "limit_info": info}), 429
    data = request.get_json(silent=True) or {}
    url = data.get("url", "").strip()
    question = data.get("question", "").strip()
    if not url:
        return jsonify({"error": "El campo 'url' es requerido."}), 400
    err = validate_question(question)
    if err:
        return jsonify({"error": err}), 400
    shot = capture_url(url, int(os.getenv("SCREENSHOT_TIMEOUT", "30")))
    if not shot["success"]:
        return jsonify({"error": shot["error"]}), 422
    ai = ask_about_image(shot["image_base64"], question, context=url)
    if not ai["success"]:
        return jsonify({"error": ai["error"]}), 500
    return jsonify(
        {"answer": ai["answer"], "page_title": shot.get("page_title", ""), "url_analyzed": url, "limit_info": info}
    )


@app.route("/api/ask-image", methods=["POST"])
def ask_image():
    ok, info = limiter.is_allowed(get_ip())
    if not ok:
        return jsonify({"error": f"Límite alcanzado. Intenta en {info['reset_in_minutes']} min.", "limit_info": info}), 429
    if "image" not in request.files:
        return jsonify({"error": "No se encontró imagen."}), 400
    f = request.files["image"]
    question = request.form.get("question", "").strip()
    if f.content_type not in {"image/jpeg", "image/png", "image/webp", "image/gif"}:
        return jsonify({"error": "Formato no soportado. Usa JPG, PNG o WEBP."}), 400
    err = validate_question(question)
    if err:
        return jsonify({"error": err}), 400
    b64 = base64.standard_b64encode(f.read()).decode()
    ai = ask_about_image(b64, question)
    if not ai["success"]:
        return jsonify({"error": ai["error"]}), 500
    return jsonify({"answer": ai["answer"], "limit_info": info})


@app.errorhandler(413)
def too_large(e):
    return jsonify({"error": "Imagen demasiado grande. Máximo 10MB."}), 413


@app.errorhandler(404)
def not_found(e):
    return jsonify({"error": "Endpoint no encontrado."}), 404


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "5000")), debug=os.getenv("FLASK_ENV") == "development")
