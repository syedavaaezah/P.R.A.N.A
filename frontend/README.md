# PRANA Frontend (v3 Spec)

React + TypeScript + Vite + Tailwind CSS + Recharts + Leaflet + `qrcode.react` frontend for **PRANA**.

## Quick Start

### 1. Connected to FastAPI Backend (Default)
Make sure the FastAPI backend is running on `http://localhost:8000` (Vite proxies `/api` -> `http://localhost:8000`):

```bash
npm install
npm run dev
```

### 2. Standalone Frontend Preview (Synthetic Demo Mode)
To preview all screens and interactive flows with synthetic demo data (`Rohan Verma`, `Neha Kulkarni`, `Ananya Rao`) without starting the backend:

```bash
# PowerShell
$env:VITE_USE_MOCKS="true"; npm run dev
```

Or copy `.env.example` to `.env.local` and set `VITE_USE_MOCKS=true`.

## Build Check

```bash
npm run build
```
