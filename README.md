<div align="center">

# AnomaSense

**Visual Time-Series Signal Ingestion, Real-Time DSP, Anomaly Detection & Dual-Mode Edge/API Deployment Workbench**

[![React](https://img.shields.io/badge/React-19.0-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-SPA%20%2B%20SSR%20Middleware-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vite.dev/)
[![Express](https://img.shields.io/badge/Express-REST%20%26%20Inference%20API-000000?style=flat-square&logo=express&logoColor=white)](https://expressjs.com/)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle%20ORM-PostgreSQL%20%2F%20SQLite-C5F74F?style=flat-square&logo=drizzle&logoColor=black)](https://orm.drizzle.team/)
[![React Flow](https://img.shields.io/badge/%40xyflow%2Freact-Visual%20DSP%20DAG-FF0072?style=flat-square)](https://reactflow.dev/)
[![ESP32-S3](https://img.shields.io/badge/Target-ESP32%20%2F%20ESP32--S3%20C%2B%2B-E7352C?style=flat-square&logo=espressif&logoColor=white)](https://www.espressif.com/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)

</div>

---

## Overview

**AnomaSense** is a full-stack visual workbench for designing, calibrating, and deploying real-time time-series signal processing and anomaly detection pipelines—without synthetic mocks or hardcoded telemetry.

Engineers compose directed acyclic DSP graphs across **66 processing blocks** spanning 8 categories (sources, filtering, time-domain statistics, Radix-2 FFT / Welch PSD spectral metrics, Hilbert/wavelet transforms, anomaly detectors, ML classifiers, and sinks), train models directly on recorded hardware or wide/tall CSV windows, and deploy either:
1. **Authenticated REST / MQTT Inference API** (`POST /api/v1/predict/:slug` with Bearer token auth), or
2. **Downloadable ESP32 / ESP32-S3 C++ Firmware Library** (`.zip` with `esp-dsp` / quantized INT8 weights and Web Serial flashing).

---

## Application Screenshots

### 1. Projects Workspace (20 Domain-Calibrated Presets)
Browse, filter, search, duplicate, or import pipelines across all 8 supported domains (`Vibration`, `Power & Current`, `Biomedical / ECG`, `Acoustic & Ultrasonic`, `Thermal & Process`, `Aerospace & IMU`, `Structural & Seismic`, and `Hydraulic & Telemetry`). New projects automatically generate a domain-, ingestion-source-, and model-architecture-matched 7-node DSP DAG, and existing pipelines can be imported via `.json` file upload or pasted JSON.

![Projects Workspace](docs/01-projects.png)

### 2. Visual Experiment Canvas & Live Signal Inspector
Compose validated curved DAG pipelines from the 66-block library (with self-loop and duplicate-edge guards), configure `windowFn` / `speed` / DSP parameters in `Node Properties`, and stream real waveforms (such as 1,000-beat MIT-BIH ECG windows) with auto-scaled oscilloscope & spectral plots. Edits to `sliding_window` or `fft_radix2` parameters automatically synchronize project metadata and C++ firmware exports, while training or threshold changes immediately re-evaluate the active Inspector frame.

![Experiment Canvas](docs/02-experiment-canvas.png)

### 3. Data Sources & Encrypted Connection Manager
Configure Modbus TCP/RTU, MQTT (TLS), HTTP Webhooks, Web Serial UART streams, and wide/tall CSV dataset archives with protocol-aware defaults, AES-256-GCM encrypted secrets, live reachability probing, and inline CSV RMS/window previews.

![Data Sources](docs/03-data-sources.png)

### 4. Dual-Mode Deployment Workbench (REST API & ESP32-S3 Firmware)
Rotate SHA-256 hashed Bearer API tokens, test live or calibrated-synth inference payloads directly against `POST /api/v1/predict/:slug`, configure ESP32 / ESP32-S3 quantization & Flash/SRAM budgets, and export ready-to-compile C++ libraries with single-sided FFT scaling parity and stateful Schmitt-trigger `hysteresis_gate` support.

![Deployment Workbench](docs/04-deployment.png)

### 5. Telemetry & Anomaly Logging Dashboard
Monitor persisted inference throughput (`msg/s`), `p50`/`p95`/`p99` latency, anomaly event bars, multi-class prediction breakdown (isolated from non-inference UI log events), and searchable execution logs backed by PostgreSQL.

![Telemetry and Logging](docs/05-telemetry-logging.png)

---

## Key Capabilities

- **Zero-Mock Real Signal Execution**: Enforces genuine input streams (Web Serial UART, live Modbus TCP FC `0x03`, HTTP/MQTT push, CSV replay, or explicit `sine_synth` block)—returning HTTP `422 NO_LIVE_SIGNAL` / `MISSING_TRAINING_DATA` when unconfigured, with in-flight request and stale-project guards during live streaming.
- **66-Block Mathematical DSP Engine**: Real Radix-2 FFT, Welch PSD, Butterworth IIR (`lowpass` / `highpass` / `bandpass` / `notch`), Savitzky-Golay, Hilbert analytic envelope & envelope spectrum, Haar DWT (`D1`, `D2`, `A2`), Teager-Kaiser Energy Operator (TKEO), Hjorth parameters, Isolation Forest, Mahalanobis distance, AutoEncoder MSE, CUSUM/EWMA control charts, stateful Hysteresis Gate, and multi-class classifiers (`1D-CNN`, `Random Forest`, `k-NN`, `LDA`, `Linear SVM`) with sorted top-class probability cards.
- **RFC-4180 Wide-Row & Tall-Column CSV Parser**: Quote-aware and empty-delimiter-safe parser that detects labeled window datasets (e.g., `t_0..t_186, label_id, label_name` with 5 MIT-BIH ECG classes) as well as multi-column continuous waveform logs, automatically updating project `classes` (`trainedClasses`) from stratified CSV calibration.
- **Hardware & Firmware Interop**: Bounded-buffer browser Web Serial UART streaming (`src/lib/webSerialClient.ts`), real TCP Modbus holding-register polling, and standalone ESP32 / ESP32-S3 C++ project `.zip` export (`src/utils/cppExporter.ts`) matching TypeScript FFT DC/Nyquist scaling and Schmitt-trigger hysteresis latches.

---

## System Architecture

```mermaid
flowchart LR
  subgraph Sources["Real Signal Ingestion"]
    WS["Web Serial (UART)"]
    MB["Modbus TCP FC 0x03"]
    CSV["CSV Dataset Replay<br/>(Wide Windows / Column)"]
    HTTP["HTTP POST / MQTT Push"]
  end

  subgraph Frontend["React 19 + Vite SPA"]
    CANVAS["Experiment Canvas<br/>(@xyflow/react DAG)"]
    INSP["2-Tab Right Inspector<br/>(Signal Scope + Node Props)"]
    DEPLOY_UI["Deployment & C++ Export<br/>(JSZip Firmware Packager)"]
  end

  subgraph Backend["Express Server (server.ts)"]
    AUTH["Cookie / Bearer Auth<br/>(HMAC-SHA256 & Scrypt)"]
    DSP["Topological DSP Engine<br/>(src/shared/dspEngine.ts)"]
    API["Public Predict API<br/>POST /api/v1/predict/:slug"]
  end

  subgraph Storage["Persistent Database (Drizzle ORM)"]
    PG[("PostgreSQL / SQLite Fallback<br/>users, projects, data_sources,<br/>deployments, telemetry_logs")]
  end

  WS --> CANVAS
  CSV --> CANVAS
  CANVAS -->|"/api/projects/:id/run-frame & /train"| DSP
  MB --> DSP
  HTTP --> API --> DSP
  DSP --> PG
  AUTH --> Backend
  CANVAS --> INSP
  DSP --> DEPLOY_UI
```

### Request & Data Lifecycle
1. **Authentication & Session Isolation**: Users register/sign in via `/api/auth/*` (`scrypt` salted password hashing + HMAC-SHA256 HttpOnly cookie / Bearer token). Registering initializes 20 domain presets and 8 protocol templates scoped to that user.
2. **Graph Execution (`src/shared/dspEngine.ts`)**: Both browser preview and server endpoints run the same deterministic topological executor (`preprocessSignalStage` -> `extractSignalFeatures` -> anomaly detectors -> classifier -> hysteresis/sink).
3. **Persistence (`src/db/repository.ts`)**: Projects, node/edge graphs, trained centroids/baselines, AES-256-GCM encrypted data-source credentials, deployment tokens, and inference telemetry logs persist cleanly via Drizzle ORM (PostgreSQL primary via discrete `DB_*` vars, with local SQLite fallback when `DB_HOST` is omitted).

---

## Project Structure

```text
.
├── docs/                           # App UI screenshots used in documentation
│   ├── 01-projects.png
│   ├── 02-experiment-canvas.png
│   ├── 03-data-sources.png
│   ├── 04-deployment.png
│   └── 05-telemetry-logging.png
├── public/                         # Static public assets (aistudio uploads gitignored)
├── src/
│   ├── components/
│   │   ├── AppShell.tsx            # Top bar, 5-view navigation rail & settings modal
│   │   ├── AuthGate.tsx            # Registration & sign-in workspace provisioning gate
│   │   ├── CustomFlowNode.tsx      # Category-icon canvas nodes, sorted class bars & sparklines
│   │   ├── DataSourcesView.tsx     # Protocol grid, TCP/HTTP link prober & CSV preview
│   │   ├── DeploymentView.tsx      # Dual-mode HTTP/MQTT API & ESP32 C++ firmware export
│   │   ├── ExperimentView.tsx      # @xyflow/react DAG canvas, 2-tab inspector & log dock
│   │   ├── ProjectsView.tsx        # 20-preset project catalog, 8-domain filters & JSON import/export
│   │   ├── SparklinePreview.tsx    # Project card summary & baseline telemetry sparkline
│   │   └── TelemetryView.tsx       # Inference KPI cards, latency/anomaly charts & log filter
│   ├── db/
│   │   ├── drizzle.config.ts       # Drizzle Kit PostgreSQL configuration
│   │   ├── index.ts                # Dual PostgreSQL / SQLite connection & schema bootstrap
│   │   ├── repository.ts           # Typed CRUD, inference telemetry aggregation & preset sync
│   │   ├── schema.ts               # PostgreSQL Drizzle schema (sf_users, sf_projects, etc.)
│   │   └── schema.sqlite.ts        # Local SQLite fallback schema
│   ├── lib/
│   │   ├── apiClient.ts            # Authenticated fetch wrapper (cookies, CSRF header & Bearer)
│   │   └── webSerialClient.ts      # Bounded Web Serial API UART stream reader & packetizer
│   ├── server/
│   │   └── auth.ts                 # Password scrypt, HMAC session tokens & AES-256-GCM
│   ├── shared/
│   │   ├── blockCatalog.ts         # 66 DSP/ML block definitions across 8 categories
│   │   ├── dspEngine.ts            # Pure TS DSP math, feature extraction & model trainer
│   │   └── presetProjects.ts       # 20 preset domain graphs, 8 data sources & dynamic DAG builder
│   ├── types/
│   │   └── signalflow.ts           # Shared TypeScript domain interfaces
│   ├── utils/
│   │   ├── cppExporter.ts          # ESP32 / ESP32-S3 C++ DSP inference & .zip firmware generator
│   │   └── csvParser.ts            # RFC-4180 wide-row labeled window & tall-column CSV parser
│   ├── App.tsx                     # Root state orchestration, streaming guards & view routing
│   ├── index.css                   # Tailwind CSS v4 & @xyflow/react theme overrides
│   └── main.tsx                    # React 19 entry point
├── .env.example                    # Environment variable template
├── .gitignore                      # Ignores build artifacts, DB files & public/assets/aistudio/
├── index.html                      # SPA HTML shell
├── metadata.json                   # Applet metadata & capabilities
├── package.json                    # Scripts & dependencies
├── server.ts                       # Full-stack Express server, REST predict API & Vite SSR
├── tsconfig.json                   # TypeScript compiler options
└── vite.config.ts                  # Vite React + Tailwind CSS plugin configuration
```

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend UI** | React 19, TypeScript, Tailwind CSS v4, Lucide Icons | Responsive multi-view workbench & charts |
| **Visual DAG Editor** | `@xyflow/react` v13 | Interactive Bezier node canvas & drag-and-drop block library |
| **Backend API** | Node.js 22, Express 4, `tsx`, `cookie-parser` | Authenticated workspace API, Modbus TCP poller & `/api/v1/predict/:slug` |
| **Database & ORM** | PostgreSQL (`pg`) + Drizzle ORM (SQLite fallback) | Multi-user project storage, telemetry logs & encrypted credentials |
| **DSP & Edge Export** | Pure TypeScript DSP Engine + `jszip` + Web Serial API | Real FFT/DWT/filters, model calibration & ESP32 C++ `.zip` export |
| **Build Tooling** | Vite, TypeScript (`tsc --noEmit`), `esbuild` | Fast HMR-less dev middleware & production SPA bundle |

---

## How to Build

### 1. Prerequisites
- **Node.js** `>= 20` (tested on `v22.24.0`) and `npm`
- **PostgreSQL** instance (optional for quick local start; falls back to SQLite `./data/signalflow.db` if `DB_HOST` is unset)

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment
Copy `.env.example` to `.env` and populate your database and session settings:
```bash
cp .env.example .env
```
Key variables:
```env
PORT=3000
DB_HOST=127.0.0.1
DB_PORT=5432
DB_NAME=signalflow
DB_USER=postgres
DB_PASSWORD=your_password
DB_SSL=false
SESSION_SECRET=replace-with-random-64-char-hex
```

### 4. Type-Check & Build Frontend Bundle
```bash
# TypeScript static verification
npm run lint

# Build production SPA assets into ./dist
npm run build
```

### 5. Run Locally (Development)
```bash
npm run dev
```
The Express + Vite middleware server boots on `http://localhost:3000`.

---

## How to Deploy

### Production Full-Stack Server (Node.js + PostgreSQL)
1. Provision a PostgreSQL database and set `NODE_ENV=production`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL`, and a persistent `SESSION_SECRET`.
2. Build the frontend bundle and start the server:
   ```bash
   npm install
   npm run build
   NODE_ENV=production npm start
   ```
   On startup, `ensureDatabaseReady()` automatically initializes required PostgreSQL tables (`sf_users`, `sf_projects`, `sf_data_sources`, `sf_deployments`, `sf_telemetry_logs`).
3. Put a TLS reverse proxy (Nginx, Cloud Run, Caddy, or Cloudflare) in front of port `3000` (`app.set('trust proxy', 1)` is preconfigured for secure cookies behind HTTPS proxies).

### Calling the Deployed Inference API
Once a pipeline is trained and **API Service** is active in the **Deployment** tab, push real numeric sample arrays from any edge gateway or Python/Node collector:
```bash
curl -X POST https://your-domain.com/api/v1/predict/ecg-arrhythmia-monitor \
  -H "Authorization: Bearer <YOUR_API_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"samples": [0.98, 0.91, 0.42, 0.11, ...]}'
```

### Deploying to ESP32 / ESP32-S3 Edge Hardware
1. Open the **Deployment** view and select **ESP32** or **ESP32-S3** (`INT8 Quantized` or `FP16`/`FP32`).
2. Click **Download C++ Library .zip** to export the quantized centroids, feature scaling vectors, and C++ DSP inference header/source bundle for PlatformIO or Arduino IDE.
3. Connect the board over USB in Chromium and use **Connect Serial** / **Flash via Web Serial** for live UART telemetry verification.

---

> **Git Repository Note**: User-uploaded dataset & media artifacts under `public/assets/aistudio/` are excluded via `.gitignore`. If that folder was previously pushed to a remote repository, untrack it while keeping local files with:
> ```bash
> git rm -r --cached public/assets/aistudio && git commit -m "chore: untrack public/assets/aistudio"
> ```
