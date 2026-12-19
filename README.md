# Aashray

> **Aashray** (आश्रय, "shelter") gets donated blankets and warm clothes to the shelters that need them most tonight, using trips volunteers are already making, without two volunteers ever claiming the same bundle.

Built for **Winter Hacks (WeMakeDevs × AWS Builder Center)** in `ap-south-1` (Mumbai).

## Architecture Overview

- **Frontend:** React + TypeScript PWA (Vite), hosted on AWS Amplify Hosting
- **Backend:** AWS SAM (`template.yaml`), API Gateway HTTP API + Python 3.12 Lambdas + Cedar (`cedarpy`) authorization
- **Data & Events:** Amazon DynamoDB (conditional transactions + Streams), EventBridge, SNS, CloudWatch
- **Location & AI:** Amazon Location Service (MapLibre tiles & `CalculateRouteMatrix`), Open-Meteo forecasts, Amazon Bedrock (`apac.amazon.nova-lite-v1:0`) via Strands Agents

## Local Setup

1. Copy `.env.example` to `.env` and fill in environment variables (never commit `.env`).
2. Activate the Python 3.12 virtual environment:
   - Windows (PowerShell): `.venv\Scripts\Activate.ps1`
   - Linux/macOS: `source .venv/bin/activate`
3. Install backend layer/dev dependencies and run tests (see `docs/Aashray_Implementation_Doc.md`).

## AI Tools

See [docs/AI_TOOLS.md](docs/AI_TOOLS.md).
