# P.R.A.N.A

Medical records and emergency assistance web application.

## Local development

### Backend

```powershell
cd backend
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python -m alembic upgrade head
python scripts/seed_demo.py
python -m uvicorn app.main:app --reload
```

The API is available at `http://localhost:8000`; interactive API documentation is available at `/docs`.

Replace the example secrets in `backend/.env` before using authentication or file storage. A valid Fernet `FILE_ENCRYPTION_KEY` is required for document encryption.

### Production integrations

For the initial production release, supply credentials for all three integrations:

1. **SMTP email:** Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, and the matching `SMTP_USE_TLS`/`SMTP_USE_SSL` flags. Gmail or a transactional provider is required for OTP, emergency alerts and test alerts.
2. **Web Push:** Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT`. Generate one key pair and keep the private key on the server only. The frontend continues to call `/api/push/vapid-public-key`, `/api/push/subscribe`, `/api/push/subscribe`, and `/api/push/test`.
3. **Google Cloud Vision:** Set `ENABLE_HANDWRITING=true`, `GOOGLE_APPLICATION_CREDENTIALS` to a mounted service-account JSON path, and optionally adjust `HANDWRITING_DAILY_LIMIT`. Enable the Cloud Vision API in Google Cloud and grant the service account Vision API access.

In `ENVIRONMENT=production`, startup configuration validates the required SMTP, VAPID and handwriting credentials. No secrets are committed. Real delivery tests require external accounts and remain blocked until credentials are supplied.

### Frontend

```powershell
cd frontend
npm install
Copy-Item .env.example .env.local
npm run dev
```

The frontend is available at `http://localhost:5173`. Keep `VITE_USE_MOCKS=false` for backend integration; use `true` only for standalone synthetic previews.

## Verification

```powershell
cd backend
python -m pytest -q
python -m ruff check app tests
python -m alembic current

cd ../frontend
npm run build
```

### Web Push scheduler

Apply migrations before starting the API. The scheduler checks due reminders once per minute and uses a database delivery claim to prevent overlapping workers and recover stale claims after restart.

See [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md) for the verified implementation state, unverified external integrations and deployment blockers.
