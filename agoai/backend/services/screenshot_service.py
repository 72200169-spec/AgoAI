import asyncio
import base64
from playwright.async_api import async_playwright, TimeoutError as PWTimeout


BLOCKED = ["localhost", "127.0.0.1", "0.0.0.0", "192.168.", "10.0.", "172.16.", "169.254.", "::1"]


def is_url_safe(url):
    u = url.lower()
    if not (u.startswith("http://") or u.startswith("https://")):
        return False
    return not any(b in u for b in BLOCKED)


async def _capture(url, timeout):
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            headless=True,
            args=[
                "--no-sandbox",
                "--disable-setuid-sandbox",
                "--disable-dev-shm-usage",
                "--disable-gpu",
                "--no-zygote",
            ],
        )
        ctx = await browser.new_context(
            viewport={"width": 1280, "height": 800},
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
        )
        page = await ctx.new_page()
        try:
            await page.goto(url, wait_until="networkidle", timeout=timeout * 1000)
            await page.wait_for_timeout(2000)
            title = await page.title()
            shot = await page.screenshot(full_page=True, type="png")
            return {
                "success": True,
                "image_base64": base64.standard_b64encode(shot).decode(),
                "page_title": title,
                "url": url,
            }
        except PWTimeout:
            return {"success": False, "error": f"La página tardó más de {timeout}s en cargar."}
        except Exception as e:
            return {"success": False, "error": str(e)}
        finally:
            await browser.close()


def capture_url(url, timeout_seconds=30):
    if not is_url_safe(url):
        return {"success": False, "error": "URL no permitida. Solo se aceptan URLs públicas con http:// o https://"}
    return asyncio.run(_capture(url, timeout_seconds))
