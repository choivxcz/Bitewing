# Bitewing

AI support for a dental clinic, in two parts:

- **Clinic side (staff only):** upload a panoramic X-ray. One model numbers every tooth (FDI system), a second
  finds caries, periapical lesions, fractures, retained roots, impacted wisdom teeth, root canal treated
  teeth and missing teeth. Each finding is placed on the tooth chart. The dentist confirms or rejects every
  finding, and only confirmed ones go into the plain-language summary for the patient.
- **Patient side (public page):** the patient sends a phone photo plus a few symptom answers. A segmentation
  model outlines possible cavities, and clear rules decide how soon they should be seen (emergency, today,
  this week or routine), always with the reasons. The request lands in the staff queue, most urgent first.

The AI suggests and the dentist decides. Nothing the models produce reaches a patient without a dentist's review,
except the urgency advice on the public page, which comes from fixed rules, not from a model.

## Run it

Needs Python 3.11 or newer. A GPU is only needed for training.

```powershell
python -m venv .venv
# PyTorch with CUDA (NVIDIA GPU). For CPU only, drop the --index-url part.
.venv\Scripts\python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu130
.venv\Scripts\python -m pip install -r requirements.txt

.venv\Scripts\python tools\create_staff.py ana "Dr. Ana Reyes"   # asks for a password, at least 12 characters
.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

- Patient page: http://localhost:8000/
- Staff app: http://localhost:8000/staff

Before going live, put the clinic's real name and phone number in `static/index.html`.

## Frontend (React + TypeScript)

The interface lives in `frontend/` (React 19, TypeScript, Vite, Motion for animation, Lucide icons).
`npm run build` compiles it into `static/`, which the Python server serves, so running the app
does not need Node. Only changing the interface does:

```powershell
cd frontend
npm install
npm run dev      # live-reloading interface on http://localhost:5173 (talks to the server on port 8010)
npm run build    # type-checks, then writes the finished files into ../static
```

## Models

The app runs without models: patient requests still arrive, and X-ray upload says which model is missing.
You train all three yourself, so you own the results.

```powershell
.venv\Scripts\python tools\prepare_data.py          # downloads and converts all three datasets (about 5 GB)
.venv\Scripts\python tools\train.py teeth           # each run prints its validation score (mAP50) per epoch
.venv\Scripts\python tools\train.py findings        # and the score on PanoraDent's held-out test set at the end
.venv\Scripts\python tools\train.py photo
.venv\Scripts\python tools\report.py                # scores all three on unseen images -> models/report.json (the "AI report" page)
```

| File in `models/` | What it does | Trained on | Model |
|---|---|---|---|
| `teeth.pt` | Numbers 32 teeth on a panoramic X-ray | UFBA-425, 425 X-rays | Faster R-CNN |
| `findings.pt` | Finds 7 findings on a panoramic X-ray | PanoraDent, 1,295 X-rays, plus DENTEX's 705 for root infections and impacted wisdom teeth | Faster R-CNN |
| `photo.pt` | Outlines abrasion, fillings, crowns and caries in phone photos | AlphaDent, 1,320 photos | Mask R-CNN |

On an RTX 4050 (6 GB), expect roughly 1 to 3 hours per model. If you run out of GPU memory, lower `--batch`.
To try the whole pipeline in a minute first, add `--limit 8 --epochs 1`.

Model files are loaded with `weights_only=True`, so a `.pt` file can only contain numbers, not code.

## Security

- **Staff sign-in:**
  - Passwords are hashed with scrypt.
  - Sessions are random tokens in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie, and only a hash of each token is stored.
  - Sessions expire after 8 hours.
  - 5 failed sign-ins lock that username and IP address for 15 minutes.
  - There's no sign-up page: staff accounts are created with `tools/create_staff.py` on the server.
- **CSRF:** every request that changes something must carry a custom header, which other websites can't send.
- **Uploads:**
  - Every upload is decoded and re-encoded, which strips EXIF data (including the GPS location in phone photos) and any hidden payload.
  - Size and pixel limits block oversized files and decompression bombs.
  - Files are stored under random names and only signed-in staff can fetch them.
- **Public form:** rate-limited to 5 requests per hour per device, needs consent, and every field is validated.
- **Browser:** a strict Content Security Policy (no inline scripts or styles), no framing, no referrer, and no
  caching of API responses. The frontend never uses `innerHTML`, so patient-entered text can't inject markup.
- **No public API explorer:** the `/docs` and `/openapi.json` pages are turned off.

Run `.venv\Scripts\python -m pytest tests` to check all of the above.

Before using real patient data:
- Serve over HTTPS behind a reverse proxy, and read the client IP from the proxy header (see `client_ip` in `app/main.py`).
- Turn on disk encryption (BitLocker) on the server, and back up the `data/` folder.
- Check your local data-privacy law (in the Philippines, for example, the Data Privacy Act of 2012).
- Note that diagnostic software can count as a medical device. See the regulator's rules (for example, FDA Philippines).

## Licenses

Everything Bitewing uses allows commercial use. Some licenses ask you to give credit; none ask you to pay.

| Part | License | What it asks of you |
|---|---|---|
| Bitewing code (this repo) | yours | |
| PanoraDent dataset ([Mendeley](https://data.mendeley.com/datasets/2w8ppb94s4)) | CC BY 4.0 | Credit the authors (Data in Brief article) |
| DENTEX dataset ([Zenodo](https://zenodo.org/records/7812323)) | CC BY 4.0 | Credit Hamamci et al. (DENTEX, arXiv 2305.19112) |
| UFBA-425 dataset ([Figshare](https://figshare.com/articles/dataset/UFBA-425/29827475)) | CC BY 4.0 | Credit the authors (OralBBNet, arXiv 2406.03747) |
| AlphaDent dataset ([Zenodo](https://zenodo.org/records/16582489)) | CC BY 4.0 | Credit Sosnin et al., 2025 |
| PyTorch, torchvision | BSD-3-Clause | Keep their license notice |
| FastAPI, Uvicorn, Pillow, NumPy, OpenCV, huggingface_hub | MIT / BSD / HPND / Apache-2.0 | Keep their license notices |
| Atkinson Hyperlegible Next font | SIL Open Font License | Don't sell the font file on its own |

Credit line to put on an "About" page or in your report:

> Trained on PanoraDent, DENTEX, UFBA-425 and AlphaDent (all CC BY 4.0). Built with PyTorch and torchvision.

Two things to know:
- **Starting weights:** training starts from torchvision's COCO-pretrained detectors. torchvision's code is
  BSD, and its pretrained weights are widely used in commercial products. If you want no outside weights at
  all, train with `--scratch`, but expect clearly lower accuracy with datasets this size.
- **UFBA-425's images** are a subset of the older UFBA-UESC dataset. The UFBA-425 authors publish them under
  CC BY 4.0. If you sell the system, ask them to confirm that in writing.
