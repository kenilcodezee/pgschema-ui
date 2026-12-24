# pgschema UI

Visual PostgreSQL 14–18+ Schema Compare & Declarative Migration Workbench built around [`pgplex/pgschema`](https://github.com/pgplex/pgschema) (`v2.0.2`).

## Features

- **Live DB ↔ Live DB** or **SQL File ↔ Live DB** schema comparison
- **Multi-schema** discovery and batch compare/apply
- **Side-by-Side DDL Diff** for tables, indexes, constraints, enums, views, materialized views, functions, procedures, triggers, sequences, and RLS policies
- **Safety Guardrails:** destructive operation hazard detection (`DROP TABLE`, `DROP COLUMN`, `TRUNCATE`, `ALTER TYPE`), lock timeout (`--lock-timeout`), schema fingerprint locking via `--plan plan.json`, and confirmation modal requiring typing the target database name when high-risk drops exist
- **Zero-secret persistence:** passwords are never stored in connection profiles or passed in CLI arguments (only passed in-memory via `PGPASSWORD`)
- **Cross-platform Runners:** Native (macOS / Linux), WSL2 (Windows), and Docker

## Prerequisites

- **Node.js 20+** (tested on Node `v24.20.0`)
- **`pgschema` CLI (`v2.0.2+`)**:
  - **macOS:** `brew tap pgplex/pgschema && brew install pgschema`
  - **Windows:** Install `pgschema` inside **WSL2 (Ubuntu)** (or use Docker Desktop with `pgplex/pgschema:latest`) and select **WSL2 (Windows)** or **Docker** in the UI Runner dropdown.

## Quick Start

```bash
npm install
npm run dev
```

- Frontend dev UI: `http://localhost:5173`
- Backend API: `http://127.0.0.1:4310`

### Production Single-Port Mode

```bash
npm run build
npm start
```

Serves both the built React UI and API on `http://127.0.0.1:4310` (override with `PORT=8080 npm start`).

### Sharing on Your Local Network (LAN)

```bash
npm run start:lan
# Or with Basic Auth passcode protection (macOS/Linux):
PGSCHEMA_UI_PASSCODE=my-team-pass npm run start:lan
# Or on Windows PowerShell:
$env:PGSCHEMA_UI_PASSCODE="my-team-pass"; npm run start:lan
```

### Windows Setup Options

1. **Recommended (Fastest & Cleanest on Windows): Run inside WSL2 Ubuntu**
   - Install WSL2 (`wsl --install`), Node.js 20+, and `pgschema` (`.deb` from GitHub Releases) inside Ubuntu.
   - Run `npm install && npm run build && npm start` inside WSL2, then open `http://127.0.0.1:4310` in Chrome/Edge on Windows.
2. **Or run natively in Windows PowerShell / `cmd.exe`**
   - Install Node.js 20+ on Windows plus either **WSL2** with `pgschema` installed in `/usr/local/bin` (`.deb` package) **or Docker Desktop** (`docker pull pgplex/pgschema:latest`).
   - Run `npm install && npm run build && npm start`, and select **WSL2 (Windows)** or **Docker** in the UI's **Runner** dropdown.

## Tests

```bash
npm test
```
