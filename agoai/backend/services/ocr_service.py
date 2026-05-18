import base64
import os
import re
from PIL import Image, ImageOps, ImageEnhance
import io


def _clean_ocr_text(text: str) -> str:
    t = text or ""
    t = t.replace("\r\n", "\n").replace("\r", "\n")
    t = re.sub(r"[ \t]+", " ", t)
    t = re.sub(r"\n{3,}", "\n\n", t)
    return t.strip()


def ocr_image_base64(image_base64: str, lang: str = "spa+eng", max_chars: int = 1800):
    try:
        import pytesseract
    except Exception:
        return {"success": False, "error": "pytesseract_no_installed", "text": ""}

    try:
        raw = base64.b64decode(image_base64)
        img = Image.open(io.BytesIO(raw))

        img = ImageOps.exif_transpose(img)
        img = img.convert("L")
        img = ImageOps.autocontrast(img)
        img = ImageEnhance.Contrast(img).enhance(1.6)

        scale = 2
        img = img.resize((img.width * scale, img.height * scale), Image.LANCZOS)

        tesseract_cmd = os.getenv("TESSERACT_CMD", "").strip()
        if tesseract_cmd:
            pytesseract.pytesseract.tesseract_cmd = tesseract_cmd

        config = os.getenv("TESSERACT_CONFIG", "--oem 1 --psm 6")
        text = pytesseract.image_to_string(img, lang=lang, config=config)
        cleaned = _clean_ocr_text(text)
        if max_chars and len(cleaned) > max_chars:
            cleaned = cleaned[: max_chars - 1] + "…"
        return {"success": True, "text": cleaned}
    except Exception as e:
        return {"success": False, "error": str(e), "text": ""}
