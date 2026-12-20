# Shivam's Work Log and Handover (20 Dec 2026)

Written for: Sahil and anyone picking up Aashray. It records what was done after Sahil handed over, what is live on AWS, and what to know before touching the shared stack.

**Do not put passwords, access keys or tokens in this file or anywhere in this repo. The repo is public.**

## 1. What was done

| Area | Result |
|---|---|
| Review of P0 to P3 | Read all docs, checked the live stack. P1 to P3 were real. P2/P3 had been recorded only as "done" without proof. |
| P4 Claims and Break it | Built: race-proof claims with DynamoDB transactions, idempotency keys, coordinator stress endpoint. Deployed and tested by Shivam on localhost against the live API. |
| P5 Delivery | Built: pickup, 4-digit handoff code, wrong-code lockout (5 tries), release. Deployed and tested. |
| P6 Weather and matching | Built: ranked matches, Open-Meteo forecast refresh every 3 hours. Deployed; weather invoked once (3 updated, 0 failed). |
| P7 Reroute and alerts | Built: DynamoDB-stream reroute, dead-letter queue, SNS alert email, in-app notifications. Deployed; SNS email subscription confirmed. |
| Docs | Progress tracker added to `docs/Aashray_Implementation_Doc.md`; `docs/DEPLOY_RUNBOOK.md` written; `docs/AI_TOOLS.md` updated. |
| Tests | 106 unit tests pass (`.venv\Scripts\python.exe -m pytest tests/unit -q`). |

Commits `43b9a5b`, `0ad0c35` and `3ba9c65` are on `main`, authored by Shivam-1812.

## 2. What is live on AWS (account 960674781933, ap-south-1)

- Stack `aashray` is `UPDATE_COMPLETE`. API URL is unchanged: `https://lpeaemqf22.execute-api.ap-south-1.amazonaws.com`.
- New: tables Claims and Notifications, functions Claims, Demo, Matches, Weather, Reroute, Notifications, an SNS alert topic, a reroute dead-letter queue.
- Existing tables (Users, Shelters, Bundles, Requests, CollectionPoints) were not touched. Seed data is intact: 3 shelters (`sh_01` to `sh_03`), 2 collection points, 8 bundles, 4 requests.
- Cognito pool `ap-south-1_lBMs4uEY9`, app client `20or6lgv7lq2q7ab6qe050mtjk`.
- Alert email goes to Shivam's address and is confirmed.

## 3. Demo logins

| Role | Email | Shelter |
|---|---|---|
| Coordinator | `coordinator@aashray.example.invalid` | none |
| Volunteer | `volunteer@aashray.example.invalid` | none |
| Shelter | `shelter@aashray.example.invalid` | `sh_01` |

**The password for all three was reset on 20 Dec 2026. Ask Shivam for it directly (private message), not through GitHub or a group channel.** Reason: this repo is public, and the coordinator account can run the stress test against the live tables.

To set your own password instead, run `scripts/create_demo_users.sh` (see `docs/DEPLOY_RUNBOOK.md`, step 4). Passwords must include a symbol. Resetting signs out the existing sessions.

## 4. Connecting to AWS from a terminal

1. Both of us are members of the AWS Builder Center project "Aashray". Open the project, then "AWS Console".
2. In a terminal: `aws login --region ap-south-1 --profile aashray` (opens a browser; sign in as yourself).
3. Check: `aws sts get-caller-identity --profile aashray` must show account `960674781933`.
4. Credentials last about 12 hours.
5. For Python scripts that use these credentials, the venv needs `pip install "botocore[crt]"` (not added to requirements files).

The role is a full-access role. Take care with deploys and deletes.

## 5. Rules for the shared stack

- Tell the other person before running `sam deploy`. Do not deploy at the same time.
- Use `sam deploy --confirm-changeset` and read it. If an existing table shows Remove or Replacement, answer no.
- `samconfig.toml` has `confirm_changeset = false` and a placeholder `FrontendOrigin`. A command-line `--parameter-overrides` replaces the whole value, so pass both `FrontendOrigin` and `CoordinatorEmail`.
- Run `git pull` before working: three commits are new on `main`.

## 6. Run it locally

- Backend tests: `.venv\Scripts\python.exe -m pytest tests/unit -q`
- Frontend: `cd frontend; npm install; npm run dev`, then open `http://localhost:5173/`. It needs `frontend/.env.local` with `VITE_API_URL`, `VITE_USER_POOL_ID` and `VITE_USER_POOL_CLIENT_ID` (the values match `frontend/.env.production`; the file is gitignored).
- Build: Docker Desktop must be running, then `sam build --use-container`.

## 7. Known gaps and open items

- **Break it numbers not recorded.** Shivam reported the live test working, but the 50 and 500 results (`double_bookings` = 0) were not captured. Record them before tagging any phase.
- **Two-phone test (Checkpoint A) not done**; no phase tags exist yet.
- **Cold priority will not show in the demo.** Real forecast lows were 16.8 to 17.6 C, so every shelter is at the minimum urgency. Be honest about this in the demo.
- **Reroute:** the stream trigger is deployed, but the four reroute cases were not itemised in testing.
- **Amplify is not created.** `FrontendOrigin` is still the placeholder `https://aashray.amplify.app`; set the real URL and redeploy.
- **Cleanup:** remove `ALLOW_ADMIN_USER_PASSWORD_AUTH` from the app client (not needed).
- **Bedrock** is still blocked (`NOT_AUTHORIZED`).
- **Security:** the Google account password that was pasted in an earlier chat should be changed and MFA turned on. Never use root-user access keys.
- Next after the above: P8 (station inventory), only after Checkpoint B.
