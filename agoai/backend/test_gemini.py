import os
import base64
from dotenv import load_dotenv

load_dotenv()

from services.gemini_service import ask_about_image_gemini

# Create a simple test image (red square)
from PIL import Image
import io

img = Image.new('RGB', (200, 200), color='red')
buf = io.BytesIO()
img.save(buf, format='JPEG')
b64_image = base64.b64encode(buf.getvalue()).decode()

print("Testing Gemini service...")
result = ask_about_image_gemini(b64_image, "¿De qué color es esta imagen?")
print(f"Result: {result}")
