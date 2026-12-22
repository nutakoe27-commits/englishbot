"""Loopback-only public demo. No production database or provider endpoints.

Build miniapp with VITE_API_BASE=http://127.0.0.1:4187 and blank VITE_MYTRACKER_ID.
Run with the backend environment. Do not include this script in a deployed image.
"""
from pathlib import Path
import os
import sys

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware
import uvicorn

ROOT = Path(__file__).resolve().parents[1]
SITE = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "miniapp/dist").resolve()
ORIGIN = "http://127.0.0.1:4187"
sys.path.insert(0, str(ROOT / "backend"))
os.environ["DATABASE_URL"] = ""
from app import level_test as quiz  # noqa: E402

if quiz.settings.DATABASE_URL or not any(ORIGIN in s.read_text() for s in (SITE / "assets").glob("index-*.js")):
    raise RuntimeError("Build an isolated preview first, as described in docs/public-site.md")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1"])


@app.middleware("http")
async def isolate(request, call_next):
    if request.method != "GET" and request.headers.get("origin", ORIGIN) != ORIGIN:
        return HTMLResponse("", status_code=403)
    response = await call_next(request)
    response.headers.update({"Cache-Control": "no-store", "X-Robots-Tag": "noindex",
                             "Content-Security-Policy": "connect-src 'self'; script-src 'self' 'unsafe-inline'; frame-ancestors 'self'; form-action 'none'"})
    return response


@app.get("/_preview")
def guide():
    return HTMLResponse("""<!doctype html><html lang="ru"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Демонстрация English Tutor</title>
<style>body{margin:10vh auto;max-width:660px;padding:0 24px;background:#fffcf0;color:#27231e;font:18px/1.55 system-ui}h1{font:700 46px/1.08 Georgia}a{color:#435d39}button{padding:14px 20px;background:#435d39;color:white;border:0;border-radius:22px;font:inherit;margin:5px 6px 5px 0;cursor:pointer}</style>
<h1>English Tutor</h1>
<p>Локальная демонстрация. Работают упражнения, запись на устройстве и 26 заданий теста. Профиль ученика вымышленный. Оплата, вход через провайдеров и живой ИИ отключены. Не вводи настоящие данные.</p>
<button onclick="demo(false, '/')">Открыть как гость</button><button onclick="demo(true, '/app')">Войти как ученик</button>
<p><a href="/dialogues/shop">Магазин</a> · <a href="/speaking/interview">Интервью</a> · <a href="/level">Тест</a> · <a href="/podcasts">Подкасты</a> · <a href="/schools">Школы</a></p>
<button onclick="demo(false, '/?app=1')">Проверить первый запуск Android</button>
<script>function demo(member,path){
 sessionStorage.removeItem("et_app_mode");sessionStorage.removeItem("et_level_result");
 if(member)localStorage.setItem('englishbot_jwt','local-preview');else localStorage.removeItem('englishbot_jwt');
 location.assign(path)
}</script></html>""")


@app.post("/api/level-test/start")
async def start(request: Request, body: quiz._StartIn):
    if body.mode != "short" or body.init_data:
        raise HTTPException(403)
    return await quiz.start_test(request, body, authorization=None)


@app.post("/api/level-test/answer")
async def answer(request: Request, body: quiz._AnswerIn):
    payload = await quiz.answer_question(body, authorization=None)
    if payload.get("done") and request.headers.get("authorization") == "Bearer local-preview":
        payload["result"] = quiz._TESTS[body.test_id]["result"]
    return payload


@app.post("/api/level-test/report")
async def report():
    return {"report": "В локальной демонстрации ИИ отключён. Баллы выше рассчитаны по ответам из банка заданий."}


@app.get("/api/auth/me")
async def member(request: Request):
    if request.headers.get("authorization") != "Bearer local-preview":
        raise HTTPException(401)
    return {"id": 1, "first_name": "Алекс", "has_subscription": True, "tutorial_done": True}


@app.get("/api/me/progress")
def progress():
    return {"streak": {"current": 1, "best": 1}, "total_minutes": 2, "total_words": 3,
            "achievements_earned": 0, "achievements_total": 0}


@app.get("/api/me/level")
def level():
    return {"level": 1, "lifetime_points": 0, "into_level": 0, "level_span": 25, "progress_pct": 0}


@app.get("/{path:path}")
def static(path: str):
    if path.startswith("api/"):
        raise HTTPException(503)
    route = path.rstrip("/") or "index"
    for filename in (route + ".html", route):
        target = (SITE / filename).resolve()
        if SITE in target.parents and target.is_file():
            return FileResponse(target)
    return FileResponse(SITE / "404.html", status_code=404)


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=4187, access_log=False)
