import io
import os
import tempfile

os.environ["BITEWING_DATA"] = tempfile.mkdtemp(prefix="bitewing-test-")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402

from app import db, main, ml, security  # noqa: E402

H = {"X-Requested-With": "bitewing"}


def png(size=(400, 200), mode="L"):
    buf = io.BytesIO()
    Image.new(mode, size, 128).save(buf, "PNG")
    return buf.getvalue()


@pytest.fixture(scope="module")
def staff_client():
    with db.connect() as c:
        c.execute("INSERT OR IGNORE INTO users (username, display_name, pw_hash, created_at) VALUES (?, ?, ?, ?)",
                  ("ana", "Dr. Ana", security.hash_password("correct horse battery"), db.now()))
    client = TestClient(main.app, base_url="https://testserver")
    r = client.post("/api/login", json={"username": "ana", "password": "correct horse battery"}, headers=H)
    assert r.status_code == 200
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie and "secure" in cookie
    return client


# ---------------------------------------------------------------- pure logic

def test_password_hashing():
    h = security.hash_password("s3cret-password")
    assert security.verify_password("s3cret-password", h)
    assert not security.verify_password("wrong", h)
    assert not security.verify_password("x", "garbage")


def test_findings_get_the_tooth_they_sit_in():
    teeth = [{"fdi": 36, "box": [0.1, 0.5, 0.2, 0.8]}, {"fdi": 37, "box": [0.2, 0.5, 0.3, 0.8]}]
    fs = ml.assign_teeth([{"box": [0.12, 0.55, 0.18, 0.7]}, {"box": [0.8, 0.1, 0.9, 0.2]}], teeth)
    assert fs[0]["fdi"] == 36
    assert fs[1]["fdi"] is None  # nowhere near a tooth: stays unnumbered instead of guessing
    assert ml.tooth_name(36) == "lower left first molar"


def test_triage_rules():
    assert ml.triage({"breathing": True, "pain": 2}, [])[0] == "emergency"
    assert ml.triage({"swelling": "face"}, [])[0] == "urgent"
    assert ml.triage({"pain": 8}, [])[0] == "urgent"
    assert ml.triage({"pain": 5}, [])[0] == "soon"
    assert ml.triage({}, [{"label": "Caries"}])[0] == "soon"
    assert ml.triage({}, [{"label": "Filling"}]) == ("routine", ["No warning signs reported"])


def test_patient_report_only_uses_confirmed_findings():
    fs = [{"label": "Dental Caries", "fdi": 36, "status": "confirmed"},
          {"label": "Impacted Third Molar", "fdi": 48, "status": "pending"},
          {"label": "Tooth Fracture", "fdi": 11, "status": "rejected"},
          {"label": "Missing Tooth", "fdi": None, "status": "confirmed"},
          {"label": "Missing Tooth", "fdi": None, "status": "confirmed"}]
    lines = ml.patient_report("Maria Santos", fs)
    text = " ".join(lines)
    assert "lower left first molar" in text and "wisdom" not in text and "upper right central" not in text
    assert text.startswith("Hi Maria")
    assert sum("gap where a tooth is missing" in line for line in lines) == 1  # repeated gaps read as one sentence
    assert set(ml.EXPLAIN) == set(__import__("tools.prepare_data", fromlist=["x"]).FINDINGS_CLASSES)


def test_clean_image_strips_metadata_and_rejects_junk():
    buf = io.BytesIO()
    exif = Image.Exif()
    exif[0x010F] = "PhoneMaker"
    Image.new("RGB", (64, 64), "red").save(buf, "JPEG", exif=exif)
    _, data, ext = security.clean_image(buf.getvalue(), keep_png=False)
    assert ext == "jpg" and not Image.open(io.BytesIO(data)).getexif()
    with pytest.raises(security.BadImage):
        security.clean_image(b"<script>alert(1)</script>", keep_png=False)
    with pytest.raises(security.BadImage):
        security.clean_image(b"0" * (security.MAX_UPLOAD_BYTES + 1), keep_png=False)


def test_16_bit_xray_is_stretched_not_clipped():
    buf = io.BytesIO()
    Image.new("I;16", (32, 32), 40000).save(buf, "PNG")
    img, _, ext = security.clean_image(buf.getvalue(), keep_png=True)
    assert ext == "png" and img.mode == "L"


# ---------------------------------------------------------------- HTTP surface

def test_staff_routes_need_sign_in():
    c = TestClient(main.app, base_url="https://testserver")
    assert c.get("/api/patients").status_code == 401
    assert c.get("/api/triage").status_code == 401
    assert c.get("/api/model-report").status_code == 401
    assert c.get("/api/images/" + "a" * 32 + ".png").status_code == 401


def test_state_changes_need_the_csrf_header(staff_client):
    assert staff_client.post("/api/patients", json={"name": "X"}).status_code == 403


def test_security_headers_and_no_api_explorer():
    c = TestClient(main.app, base_url="https://testserver")
    r = c.get("/")
    assert "script-src 'self'" in r.headers["content-security-policy"]
    assert r.headers["x-frame-options"] == "DENY"
    assert c.get("/docs").status_code == 404
    assert c.get("/openapi.json").status_code == 404


def test_login_lockout():
    c = TestClient(main.app, base_url="https://testserver")
    for _ in range(5):
        assert c.post("/api/login", json={"username": "nobody", "password": "x"}, headers=H).status_code == 401
    assert c.post("/api/login", json={"username": "nobody", "password": "x"}, headers=H).status_code == 429
    security.login_failures.hits.clear()


def test_model_report_is_a_json_object(staff_client):
    assert "models" in staff_client.get("/api/model-report").json()


def test_image_names_are_validated(staff_client):
    assert staff_client.get("/api/images/..%2Fbitewing.db").status_code == 404
    assert staff_client.get("/api/images/notahexname.png").status_code == 404


def test_xray_flow_with_fake_models(staff_client, monkeypatch):
    def fake(img):
        teeth = [{"fdi": 36, "conf": 0.9, "box": [0.1, 0.5, 0.2, 0.8]}]
        return teeth, ml.assign_teeth([{"label": "Dental Caries", "conf": 0.8, "box": [0.12, 0.55, 0.18, 0.7],
                                        "id": 0, "status": "pending"}], teeth)
    monkeypatch.setattr(ml, "analyze_xray", fake)
    pid = staff_client.post("/api/patients", json={"name": "Maria Santos", "birth_year": 1990}, headers=H).json()["id"]
    r = staff_client.post(f"/api/patients/{pid}/studies", files={"xray": ("x.png", png(), "image/png")}, headers=H)
    assert r.status_code == 200, r.text
    study = r.json()
    assert study["findings"][0]["fdi"] == 36
    assert "did not confirm" in study["report"][0]  # nothing confirmed yet, so nothing reaches the patient
    r = staff_client.patch(f"/api/studies/{study['id']}/findings/0", json={"status": "confirmed"}, headers=H)
    assert "lower left first molar" in " ".join(r.json()["report"])
    assert staff_client.get(f"/api/images/{study['image_file']}").status_code == 200
    summary = staff_client.get("/api/summary").json()
    mine = next(s for s in summary["studies"] if s["study_id"] == study["id"])
    assert mine == {**mine, "patient_name": "Maria Santos", "total": 1, "pending": 0, "confirmed": 1, "image_file": study["image_file"]}
    assert summary["findings_by_label"]["Dental Caries"] >= 1 and summary["patient_count"] >= 1
    assert TestClient(main.app, base_url="https://testserver").get("/api/summary").status_code == 401


def test_xray_upload_without_model_says_what_to_do(staff_client, monkeypatch):
    monkeypatch.setattr(ml, "MODELS", {**ml.MODELS, "teeth": ml.MODEL_DIR / "missing.pt"})
    pid = staff_client.post("/api/patients", json={"name": "Juan"}, headers=H).json()["id"]
    r = staff_client.post(f"/api/patients/{pid}/studies", files={"xray": ("x.png", png(), "image/png")}, headers=H)
    assert r.status_code == 503 and "README" in r.json()["detail"]


def test_public_triage_and_queue(staff_client, monkeypatch):
    monkeypatch.setattr(ml, "analyze_photo", lambda img: [{"cls": 4, "label": "Caries", "conf": 0.7, "box": [0, 0, 1, 1]}])
    c = TestClient(main.app, base_url="https://testserver")
    form = {"name": "Liza", "phone": "0917 123 4567", "consent": "true", "pain": "3", "swelling": "none"}
    r = c.post("/api/triage", data=form, files={"photo": ("p.jpg", png(mode="RGB"), "image/jpeg")}, headers=H)
    assert r.status_code == 200, r.text
    assert r.json()["urgency"] == "soon" and r.json()["findings"][0]["plain"] == "Possible cavity"
    assert r.json()["photo_checked"] is True
    assert c.post("/api/triage", data={**form, "consent": "false"}, headers=H).status_code == 400
    assert c.post("/api/triage", data={**form, "phone": "<b>"}, headers=H).status_code == 422
    queue = staff_client.get("/api/triage").json()
    assert queue[0]["name"] == "Liza"
    assert staff_client.patch(f"/api/triage/{queue[0]['id']}", json={"status": "booked"}, headers=H).status_code == 200
    assert staff_client.patch(f"/api/triage/{queue[0]['id']}", json={"status": "hacked"}, headers=H).status_code == 422
    for _ in range(5):
        c.post("/api/triage", data=form, headers=H)
    assert c.post("/api/triage", data=form, headers=H).status_code == 429
