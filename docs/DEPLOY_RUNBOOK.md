# Deploy and Verify Runbook (P2–P7)

Status: **written 20 Dec 2026, NOT YET RUN.** Every command below is untested against the live stack.
Mark each step done only after you have seen the expected result.

Account `960674781933`, region `ap-south-1`, stack `aashray`, AWS CLI profile `aashray`.

## 0. Before you start

- [ ] Tell your teammate (Sahil) you are about to deploy and reset the demo passwords. Do not deploy at the same time as them.
- [ ] Decide the alert email for `CoordinatorEmail`. That person must click the confirmation link AWS emails them (SNS).
- [ ] Choose three demo passwords. **Never paste them into chat or commit them.** Share them with your teammate privately.
- [ ] Sign in (valid about 12 hours): `aws login --profile aashray`
- [ ] Confirm: `aws sts get-caller-identity --profile aashray` shows account `960674781933`.

PowerShell: refresh PATH first in a new terminal if `aws` or `sam` is not found:
`$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")`

## 1. Run the local tests (no AWS needed)

```powershell
.\.venv\Scripts\python.exe -m pytest tests/unit -q
```
Expected: `106 passed`.

## 2. Build

Docker Desktop must be running.
```powershell
sam build --use-container
```
Expected: `Build Succeeded`.

## 3. Review the change, then deploy

`samconfig.toml` has `confirm_changeset = false`, which applies changes immediately. Override it so you can review first.
A `--parameter-overrides` on the command line replaces the one in samconfig, so pass BOTH values.

```powershell
sam deploy --profile aashray --confirm-changeset `
  --parameter-overrides "FrontendOrigin=https://aashray.amplify.app CoordinatorEmail=<ALERT_EMAIL>"
```
Read the change set. Expected: **Add** for the new tables, functions, topic and queue. Existing tables
(Users, Shelters, Bundles, Requests, CollectionPoints) must NOT show `Remove` or `Replacement: True`.
If any existing table shows Remove or replacement, answer `N` and stop.

Then confirm the stack: `aws cloudformation describe-stacks --stack-name aashray --profile aashray --query "Stacks[0].StackStatus"` should say `UPDATE_COMPLETE`.

The hosted frontend is `https://aashray.amplify.app`. The live API returns this exact CORS origin.

## 4. Reset the demo users and passwords

Run in Git Bash or WSL from the repo root, inside the project venv (needs boto3).
Set the passwords in your own terminal only:

```bash
export AWS_PROFILE=aashray AWS_DEFAULT_REGION=ap-south-1
export USER_POOL_ID=ap-south-1_lBMs4uEY9
export USERS_TABLE=aashray-Users-WOQPRLTYLI81
export SHELTERS_TABLE=aashray-Shelters-VCDJL93EVSB8
export DEMO_SHELTER_ID=sh_01
read -rs DEMO_VOLUNTEER_PASSWORD;   export DEMO_VOLUNTEER_PASSWORD
read -rs DEMO_SHELTER_PASSWORD;     export DEMO_SHELTER_PASSWORD
read -rs DEMO_COORDINATOR_PASSWORD; export DEMO_COORDINATOR_PASSWORD
bash scripts/create_demo_users.sh
```
Expected: three lines (`VOLUNTEER ...`, `SHELTER ...`, `COORDINATOR ...`). This also signs out existing sessions.
`read -rs` hides what you type. Check the Cognito password policy if a password is rejected.

## 5. Weather: one manual run

```powershell
$fn = aws cloudformation describe-stacks --stack-name aashray --profile aashray --query "Stacks[0].Outputs[?OutputKey=='WeatherFunctionName'].OutputValue" --output text
aws lambda invoke --function-name $fn --profile aashray out.json; Get-Content out.json
```
Expected: `updated` is 3 and `failed` is 0. Then delete `out.json`.
Known: the real Pune low is about 18 C, so every shelter gets the minimum urgency and ranking will not change with cold.

## 6. Verify live (sign in on the frontend)

Use `https://aashray.amplify.app` for checkpoint evidence. Local development uses `cd frontend; npm run dev` and requires the API URL and Cognito IDs in the Vite environment.

| # | Check | Expected |
|---|---|---|
| 1 | Volunteer signs in | Ranked matches with a reason and an estimate |
| 2 | Volunteer claims a match | Claim appears under My Deliveries |
| 3 | Same bundle claimed again | "Just taken" (409), not a second claim |
| 4 | Pickup, then wrong handoff code | Wrong code rejected; 5 wrong codes lock the claim |
| 5 | Shelter signs in (sh_01) | Incoming Deliveries shows the code; the correct code delivers |
| 6 | Coordinator: Break it at 50 | `double_bookings` = 0, one winner |
| 7 | Coordinator: Break it at 500 | `double_bookings` = 0 (this is the real race proof) |
| 8 | Reroute: lower stock so a request drops | Claim is released or moved; a notification appears |
| 9 | SNS | Alert email arrives only after the recipient confirmed the subscription |

If 6 or 7 shows double_bookings > 0, stop and do not demo. Send me the output.

## 7. Afterwards

- [ ] Update the Progress Tracker in `docs/Aashray_Implementation_Doc.md` row by row, only for what you saw working.
- [ ] Tag a phase (`pN-done`) only after its checks pass.
- [ ] Do not start P8 until checks 6 to 8 pass (Checkpoint B).

## Rollback

If the deploy fails, CloudFormation rolls back by itself. Check the Events tab in the console. Do not delete the stack.
