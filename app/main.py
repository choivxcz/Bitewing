import json
import os
import re
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import db, ml, security
from .security import SESSION_COOKIE

STATIC = Path(__file__).resolve().parent.parent / "static"
SECURE_COOKIES = os.environ.get("BITEWING_INSECURE_COOKIES") != "1"  # browsers accept Secure cookies on http://localhost
PHONE_RE = r"^[0-9+()\- ]{7,20}$"

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)  # no public API explorer
db.init()

CSP = ("default-src 'self'; img-src 'self' blob:; style-src 'self'; script-src 'self'; font-src 'self'; "
       "connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")


@app.middleware("http")
async def guard(request: Request, call_next):
    # A custom header forces a CORS preflight, which this server never approves, so other sites
    # cannot send state-changing requests with a staff member's cookie (CSRF), on top of SameSite=Strict.
    if (request.method not in ("GET", "HEAD", "OPTIONS") and request.url.path.startswith("/api/")
            and request.headers.get("x-requested-with") != "bitewing"):
        return JSONResponse({"detail": "Missing request header."}, status_code=403)
    resp = await call_next(request)
    resp.headers["Content-Security-Policy"] = CSP
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "no-referrer"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Permissions-Policy"] = "camera=(self), microphone=(), geolocation=()"
    if request.url.path.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-store"  # patient data never sits in browser or proxy caches
    return resp


def client_ip(request: Request) -> str:
    # shortcut: direct connections only; behind a reverse proxy, read its forwarded-for header instead.
    return request.client.host if request.client else "unknown"


def staff(request: Request):
    user = security.session_user(request.cookies.get(SESSION_COOKIE))
    if not user:
        raise HTTPException(401, "Sign in to continue.")
    return user


Staff = Annotated[dict, Depends(staff)]


def bad_request(msg):
    return HTTPException(400, msg)


# ---------------------------------------------------------------- pages

@app.get("/")
def patient_page():
    return FileResponse(STATIC / "index.html")


@app.get("/staff")
def staff_page():
    return FileResponse(STATIC / "staff.html")


app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/api/health")
def health():
    return {"models": ml.models_status()}


# ---------------------------------------------------------------- auth

class Login(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


@app.post("/api/login")
def login(body: Login, request: Request, response: Response):
    keys = (f"ip:{client_ip(request)}", f"user:{body.username.lower()}")
    if any(security.login_failures.blocked(k) for k in keys):
        raise HTTPException(429, "Too many failed sign-in attempts. Try again in 15 minutes.")
    user = security.check_login(body.username, body.password)
    if not user:
        for k in keys:
            security.login_failures.hit(k)
        raise HTTPException(401, "The username or password is incorrect.")
    for k in keys:
        security.login_failures.reset(k)
    response.set_cookie(SESSION_COOKIE, security.create_session(user["id"]), max_age=security.SESSION_TTL,
                        httponly=True, secure=SECURE_COOKIES, samesite="strict", path="/")
    return {"display_name": user["display_name"]}


@app.post("/api/logout")
def logout(request: Request, response: Response):
    security.end_session(request.cookies.get(SESSION_COOKIE))
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True}


@app.get("/api/me")
def me(user: Staff):
    return user


# ---------------------------------------------------------------- images (staff only)

@app.get("/api/images/{name}")
def image(name: str, user: Staff):
    if not re.fullmatch(r"[0-9a-f]{32}\.(png|jpg)", name):  # also rules out path traversal
        raise HTTPException(404, "Image not found.")
    path = db.IMAGE_DIR / name
    if not path.exists():
        raise HTTPException(404, "Image not found.")
    return FileResponse(path, headers={"Cache-Control": "private, no-store"})


def read_upload(upload: UploadFile, keep_png: bool):
    raw = upload.file.read(security.MAX_UPLOAD_BYTES + 1)
    try:
        return security.clean_image(raw, keep_png)
    except security.BadImage as e:
        raise bad_request(str(e))


# ---------------------------------------------------------------- patients and X-rays

class NewPatient(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    birth_year: int | None = Field(default=None, ge=1900, le=2100)
    phone: str | None = Field(default=None, max_length=20, pattern=PHONE_RE)


@app.get("/api/patients")
def list_patients(user: Staff, q: str = ""):
    with db.connect() as c:
        rows = c.execute(
            "SELECT p.*, (SELECT COUNT(*) FROM studies s WHERE s.patient_id = p.id) AS study_count "
            "FROM patients p WHERE p.name LIKE ? ORDER BY p.name LIMIT 200",
            (f"%{q[:120]}%",),
        ).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/patients")
def add_patient(body: NewPatient, user: Staff):
    with db.connect() as c:
        cur = c.execute("INSERT INTO patients (name, birth_year, phone, created_at) VALUES (?, ?, ?, ?)",
                        (body.name.strip(), body.birth_year, body.phone, db.now()))
    return {"id": cur.lastrowid}


@app.get("/api/patients/{pid}")
def get_patient(pid: int, user: Staff):
    with db.connect() as c:
        p = c.execute("SELECT * FROM patients WHERE id = ?", (pid,)).fetchone()
        if not p:
            raise HTTPException(404, "Patient not found.")
        studies = c.execute("SELECT id, created_at FROM studies WHERE patient_id = ? ORDER BY created_at DESC",
                            (pid,)).fetchall()
    return {**dict(p), "studies": [dict(s) for s in studies]}


def load_study(c, sid):
    s = db.row(c.execute("SELECT * FROM studies WHERE id = ?", (sid,)).fetchone(), ("teeth_json", "findings_json"))
    if not s:
        raise HTTPException(404, "X-ray not found.")
    name = c.execute("SELECT name FROM patients WHERE id = ?", (s["patient_id"],)).fetchone()["name"]
    s["report"] = ml.patient_report(name, s["findings"])
    return s


@app.post("/api/patients/{pid}/studies")
def add_study(pid: int, user: Staff, xray: UploadFile = File(...)):
    with db.connect() as c:
        if not c.execute("SELECT 1 FROM patients WHERE id = ?", (pid,)).fetchone():
            raise HTTPException(404, "Patient not found.")
    img, data, ext = read_upload(xray, keep_png=True)
    try:
        teeth, findings = ml.analyze_xray(img)
    except ml.ModelMissing as e:
        raise HTTPException(503, str(e))
    name = security.store_image(data, ext)
    with db.connect() as c:
        cur = c.execute(
            "INSERT INTO studies (patient_id, image_file, width, height, teeth_json, findings_json, created_by, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (pid, name, img.width, img.height, json.dumps(teeth), json.dumps(findings), user["id"], db.now()),
        )
        return load_study(c, cur.lastrowid)


@app.get("/api/studies/{sid}")
def get_study(sid: int, user: Staff):
    with db.connect() as c:
        return load_study(c, sid)


class Review(BaseModel):
    status: Literal["pending", "confirmed", "rejected"]


@app.patch("/api/studies/{sid}/findings/{fid}")
def review_finding(sid: int, fid: int, body: Review, user: Staff):
    with db.connect() as c:
        s = load_study(c, sid)
        match = [f for f in s["findings"] if f["id"] == fid]
        if not match:
            raise HTTPException(404, "Finding not found.")
        match[0]["status"] = body.status
        c.execute("UPDATE studies SET findings_json = ? WHERE id = ?", (json.dumps(s["findings"]), sid))
        return load_study(c, sid)


@app.get("/api/summary")
def summary(user: Staff):
    """What the Today screen needs: open requests by urgency and recent X-rays with findings still to decide."""
    with db.connect() as c:
        by_urgency = c.execute("SELECT urgency, COUNT(*) AS n FROM triage WHERE status IN ('new', 'contacted') GROUP BY urgency").fetchall()
        new = c.execute("SELECT COUNT(*) FROM triage WHERE status = 'new'").fetchone()[0]
        rows = c.execute("SELECT s.id, s.patient_id, s.image_file, s.findings_json, s.created_at, p.name FROM studies s "
                         "JOIN patients p ON p.id = s.patient_id ORDER BY s.created_at DESC LIMIT 50").fetchall()
        # request times for the last 8 days; the browser groups them by its own local day
        recent = [r[0] for r in c.execute("SELECT created_at FROM triage WHERE created_at > ?", (db.now() - 8 * 86400,))]
        patients = c.execute("SELECT COUNT(*) FROM patients").fetchone()[0]
    studies, by_label = [], {}
    for r in rows:
        findings = json.loads(r["findings_json"])
        for f in findings:
            if f["status"] != "rejected":
                by_label[f["label"]] = by_label.get(f["label"], 0) + 1
        studies.append({"study_id": r["id"], "patient_id": r["patient_id"], "patient_name": r["name"], "created_at": r["created_at"],
                        "image_file": r["image_file"], "total": len(findings), "pending": sum(f["status"] == "pending" for f in findings),
                        "confirmed": sum(f["status"] == "confirmed" for f in findings)})
    return {"open_by_urgency": {r["urgency"]: r["n"] for r in by_urgency}, "new_requests": new, "studies": studies,
            "findings_by_label": by_label, "request_times": recent, "patient_count": patients}


@app.get("/api/model-report")
def model_report(user: Staff):
    """How each model scored on images it was not trained on (written by tools/report.py)."""
    path = ml.MODEL_DIR / "report.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"models": {}}


# ---------------------------------------------------------------- patient self-triage (public)

@app.post("/api/triage")
def submit_triage(
    request: Request,
    name: Annotated[str, Form(min_length=1, max_length=120)],
    phone: Annotated[str, Form(pattern=PHONE_RE)],
    consent: Annotated[bool, Form()],
    pain: Annotated[int, Form(ge=0, le=10)] = 0,
    swelling: Annotated[Literal["none", "gum", "face"], Form()] = "none",
    fever: Annotated[bool, Form()] = False,
    trauma: Annotated[bool, Form()] = False,
    bleeding: Annotated[bool, Form()] = False,
    breathing: Annotated[bool, Form()] = False,
    photo: UploadFile | None = File(default=None),
):
    if not consent:
        raise bad_request("We need your consent to store your details and photo.")
    ip = client_ip(request)
    if security.triage_submissions.blocked(ip):
        raise HTTPException(429, "Too many requests from this device. Call the clinic instead.")
    security.triage_submissions.hit(ip)  # counted before the expensive part, so failed uploads count too

    symptoms = {"pain": pain, "swelling": swelling, "fever": fever, "trauma": trauma,
                "bleeding": bleeding, "breathing": breathing}
    findings, image_file, photo_checked = [], None, False
    if photo is not None and photo.filename:
        img, data, ext = read_upload(photo, keep_png=False)
        try:
            findings, photo_checked = ml.analyze_photo(img), True
        except ml.ModelMissing:
            pass  # the request still reaches the clinic; staff look at the photo themselves
        image_file = security.store_image(data, ext)

    urgency, reasons = ml.triage(symptoms, findings)
    for f in findings:
        f["plain"] = ml.photo_label(f["label"])
    with db.connect() as c:
        cur = c.execute(
            "INSERT INTO triage (name, phone, image_file, symptoms_json, findings_json, urgency, reasons_json, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (name.strip(), phone, image_file, json.dumps(symptoms), json.dumps(findings), urgency,
             json.dumps(reasons), db.now()),
        )
    return {"ref": cur.lastrowid, "urgency": urgency, "reasons": reasons, "findings": findings,
            "photo_checked": photo_checked}


@app.get("/api/triage")
def list_triage(user: Staff, status: str = "open"):
    where = "WHERE status IN ('new', 'contacted')" if status == "open" else ""
    order = "CASE urgency WHEN 'emergency' THEN 0 WHEN 'urgent' THEN 1 WHEN 'soon' THEN 2 ELSE 3 END, created_at"
    with db.connect() as c:
        rows = c.execute(f"SELECT * FROM triage {where} ORDER BY {order} LIMIT 300").fetchall()
    return [db.row(r, ("symptoms_json", "findings_json", "reasons_json")) for r in rows]


class TriageUpdate(BaseModel):
    status: Literal["new", "contacted", "booked", "closed"]


@app.patch("/api/triage/{tid}")
def update_triage(tid: int, body: TriageUpdate, user: Staff):
    with db.connect() as c:
        cur = c.execute("UPDATE triage SET status = ? WHERE id = ?", (body.status, tid))
    if not cur.rowcount:
        raise HTTPException(404, "Request not found.")
    return {"ok": True}
