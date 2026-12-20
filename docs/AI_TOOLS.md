# AI Tools Used in Aashray

Per Winter Hacks submission requirements, this file tracks all AI coding assistants and models used during the design, implementation, testing, and documentation of Aashray.

| Tool / Model | Purpose | Phases Used |
|---|---|---|
| **Antigravity (Google DeepMind)** | Architecture planning, full-stack implementation, SAM/CloudFormation infrastructure, live AWS verification scripting, hardening, and documentation | P0–P16 |
| **OpenAI Codex** | Initial repository scaffold, Phase 0–1 implementation verification, builds, and early health/auth checks | P0–P1 |
| **Claude Code (Anthropic)** | Early handover review, P0–P3 plan verification, environment setup, and progress tracking | P0–P3 |
| **Amazon Bedrock (`apac.amazon.nova-lite-v1:0`) via Strands Agents** | Designed for optional plain-language Tonight's Plan summary and Hindi/Marathi voice parsing; runtime account returned `NOT_AUTHORIZED`, so Tonight's Plan uses deterministic template summaries and P13 voice requests remain deferred | P0, P10 (fallback), P13 (deferred) |
