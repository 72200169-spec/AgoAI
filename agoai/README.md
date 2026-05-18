# AgoAI — Asistente Visual con IA

Agente de IA con visión de pantalla. Analiza páginas web e imágenes y responde preguntas en lenguaje natural.

## Setup rápido

### Backend

```bash
cd backend
python -m venv venv
source venv/bin/activate  # Windows: venv\Scripts\activate
pip install -r requirements.txt
playwright install chromium
cp .env.example .env
# Edita .env y agrega tu ANTHROPIC_API_KEY
python app.py
```

### Frontend

```bash
cd frontend
# Abre index.html en el navegador o usa Live Server
```

## Despliegue

- Backend: Railway o Render (ver documentación)
- Frontend: InfinityFree (subir carpeta frontend/ vía FTP)
- Cambiar API_BASE_URL en frontend/js/app.js por la URL real del backend

## Stack

- Backend: Python 3.10+, Flask, Playwright, Anthropic Claude API
- Frontend: HTML5, CSS3, JavaScript vanilla
- IA: Claude claude-opus-4-5 con visión de imágenes
