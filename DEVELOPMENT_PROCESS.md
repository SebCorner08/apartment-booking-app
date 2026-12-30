---
type: booking-development-process
process_id: PROC-DEV-001
status: ACTIVE
owner: Repository Owner
coordinator: AGT-LEAD-001
---

# Booking App — Development and Release Process

## Purpose

GitHub is the canonical execution record for issues, branches, commits, PRs, reviews, merges, deployments and verification.

A chat instruction never silently skips scope, ownership, evidence or merge authorization. Evidence belongs to the exact issue, branch and head SHA being evaluated.

## Authority and scope

[AGENTS.md](AGENTS.md) controls startup and role assignments. This file is the authority for transitions, reviews, exceptions and release decisions. Keep evidence in GitHub. Reference the exact revision and preserve failed evidence.

Only the Repository Owner authorizes production changes, secret changes, destructive actions, exceptions and merges. No direct writes, force updates or bypass of main. Approval of a result is separate from permission to merge. “Go ahead” or “fix it” permits scoped branch work only. Never commit secrets, customer data or runtime databases.

Copilot is a reviewer only. Request review after RESULT_SUBMITTED on the exact candidate. Never assign Copilot implementation or accept a generated patch as a review. Route findings to the implementation owner. If unavailable, record an explicit Repository Owner waiver.

Raelvi gives final technical approval on application code after Copilot findings and required QA are resolved. Other code PRs follow the same rule unless the Repository Owner explicitly exempts the specific change. Record any exception on that PR. Never extend an exception to another change.

## Working sequence

| Phase | Exit evidence |
| --- | --- |
| Accept | Scoped existing work or a distinct technical issue, one owner, declared contributors and baseline |
| Implement | Isolated branch, minimal diff, exact-head results and limitations |
| Review | Copilot disposition, risk-based independent QA and final technical decision |
| Authorize | Lead readiness, owner acceptance and a separate explicit merge instruction |
| Release | Confirm merged revision, deployment decision, verification and closure |

Use the states below to describe the latest substantiated step. Do not create a separate ticket or comment for each state. If evidence is missing, stop at the transition it controls. A draft can remain open while checks run.

## Critical code review

After RESULT_SUBMITTED, the Lead assigns a fresh [AGT-CRIT-001](agents/AGT-CRIT-001-CRITICAL-REVIEWER.md) reviewer to each AI-authored code PR. Include the Lead's own work. Provide the task, complete diff and exact revision without prescribing an outcome. This is a manual assignment. The GitHub workflow does not launch a reviewer.

Record the reviewer's exact verdict, head, evidence, limitations and the owner's disposition of each finding on the PR. The Lead must surface disagreements to the Repository Owner and cannot silently overrule the reviewer. Pause readiness for CHANGES_REQUESTED or INCOMPLETE. After corrections request review of the new head. This review grants no QA certification, human approval or merge rights.

## Independent QA and evidence

Require independent QA for destructive data changes, payment semantics, materially changed authentication or security, broad architecture or CI changes, ambiguous results and requests from the Lead, Copilot, Raelvi or owner. Require QA for executable server modules, HTML under `public/`, JavaScript and TypeScript under `public/` and changes to `netlify.toml` or `render.yaml`. These files can control booking, payment or privacy regardless of their names. This includes copy-only edits to HTML. Plans covering any directory under `public/` or `server/` also require QA. PR validation checks the actual changed paths. Narrow plans for individual images, stylesheets or documentation may qualify for an exemption. For other work, record a risk rationale. QA may run before Copilot or after findings are addressed. Resolve all required reviews before final technical approval.

The reviewer must be independent of all contributors. A QA specialist implementing a change cannot certify it. Use a separate qualified reviewer. The reviewer records the exact SHA, checks, isolation, outcomes and remaining gaps. Only that reviewer can issue QA_CONFORM. A Lead may relay an attributed verdict verbatim. Passing CI, a partial test report and silence are insufficient.

Start the PR body with one unindented agent-run block for either human or AI work. Only blank lines may come first. Put all prose and the issue reference below the block. When updating an older PR, move the existing declaration to the top and remove any duplicate. This keeps Markdown examples and HTML comments from supplying the declaration. Use unique JSON keys throughout both the preflight plan and the PR record. Keep earlier results in the history or as ordinary prose outside the declaration. Replace the entire qa object when changing status.

| QA status | Allowed and required fields |
| --- | --- |
| required | status only while independent QA is pending or withheld |
| not_required | status and reason for a justified exemption |
| conform | status, verdict set to `QA_CONFORM`, reviewer, head and attributed evidence |

Use the [PR template](.github/PULL_REQUEST_TEMPLATE.md) for examples. A new head invalidates the record. Recheck the diff and repeat affected tests and reviews before renewing it. Keep rejections and the reasons for any exception visible.

The automated check validates declared evidence. Reviewers must inspect the original records and check the actual scope. It cannot grant approval, validate a person's identity or prevent an agent from starting early. Rule changes require independent inspection of the validator, workflow, tests and instructions together.

## Recording sessions

Use Node 24. The coordinator records events as they happen. Start with a new private directory outside the checkout. Use the trusted recorder from the base revision when available. For the first installation inspect the recorder before relying on it. If startup evidence is missing, report the gap and repeat the affected work. Never reconstruct timestamps from a later handoff.

```sh
log="$(mktemp -d)/events.jsonl"
recorder=scripts/agent-sessions.cjs
# After startup confirmation and before edits, repeat for each contributor.
node "$recorder" start "$log" lead contributor /root "$START_SHA"
# After publication and the contributor's submission, repeat for each contributor.
node "$recorder" finish "$log" lead RESULT_SUBMITTED "$HEAD_SHA"
# Launch separate reviewers only after all contributor results are recorded.
node "$recorder" start "$log" audit qa /root/audit "$HEAD_SHA"
node "$recorder" start "$log" critic critic /root/critic "$HEAD_SHA"
# Record only verdicts actually returned by the corresponding reviewers.
node "$recorder" finish "$log" audit QA_CONFORM "$HEAD_SHA"
node "$recorder" finish "$log" critic NO_BLOCKING_FINDINGS "$HEAD_SHA"
```

Replace the example IDs and paths with the actual assignments and runtime identifiers. START_SHA is the revision at startup. HEAD_SHA is the full candidate commit. Skip QA only for a documented exemption. Include a separate critic whenever any declared scope is a directory or a file other than Markdown. Use compact JSON Lines exactly as recorded. Runtime paths start at `/root` and use lowercase letters, digits and underscores for child names. If a reviewer withholds a verdict, leave the review pending and preserve the findings. Never include prompts, credentials, personal information or private conversation content.

Place the log in one unindented fenced agent-sessions block immediately after the agent-run block. Only blank lines may separate the blocks. Place the signature line, if present, immediately after the session block. Put issue references and prose below this evidence. Remove duplicate markers, including examples in quotes or lists. Human-only declarations must omit both sessions and signatures. Use LF line endings. A generated UUID identifies an assignment within the log. It does not authenticate a runtime. Compare the entries with the original orchestration events. A single operator can otherwise claim multiple identities.

### Coordinator signatures

For authenticated log integrity, an administrator pins an independently obtained Ed25519 public key in the GitHub Actions repository variable `AGENT_SESSION_PUBLIC_KEY` as multiline PEM. Keep the corresponding private key outside the repository, runners and agent workspaces in a trusted coordinator service. Never install a key supplied by a PR as a trust anchor. Sign only after checking the actual runtime assignments, event order and verdicts. The signed bytes are the JSON Lines joined by LF without a final newline. The coordinator can produce the signature line with this Node command in its own protected environment.

```sh
node -e 'const fs=require("node:fs"), c=require("node:crypto")
const data=fs.readFileSync(process.argv[1],"utf8").trimEnd()
console.log("Session-Signature: "+c.sign(null,Buffer.from(data),fs.readFileSync(process.argv[2])).toString("base64"))' "$log" "$PRIVATE_KEY_PATH"
```

Paste the output on its own line directly below the closing fence. With a pinned key, missing or invalid signatures fail validation. Without a trusted key the check can verify consistency only. A signature attests to the coordinator's record. It cannot prove that instructions were understood or that distinct runtime identifiers belong to different people. Check the workflow itself when reviewing changes to the verifier. A passing run never replaces the final technical review.

## State rules

### ISSUE_CREATED
Use an existing technical issue when possible. Apply .github/AI_ISSUE_GUARD.md before creating an issue. Record the problem, scope, acceptance criteria and relevant risk. For owner-requested governance notes alone, reference the request directly using the restricted owner-request declaration in AGENTS.md. Do not create a dummy issue.

### ISSUE_ACCEPTED
Lead confirms the issue is valid, scoped, non-duplicate and testable.

### IMPLEMENTATION_OWNER_ASSIGNED
Lead records one owner. Specialist exceptions must be explicit and recorded.

### BRANCH_CREATED
One accepted issue maps to one primary implementation branch. Record baseline SHA.

### IMPLEMENTATION_IN_PROGRESS
Implementation owner modifies only authorized scope, adds/updates tests and produces evidence.

### RESULT_SUBMITTED
Actor: identified implementation owner.

Required evidence:
- branch and exact head SHA;
- files changed;
- tests/checks actually run and results;
- known limitations;
- migration/rollback notes where applicable.

### QA_CONFORM — optional
Actor: qualified independent reviewer.

Use only when risk-based policy or an explicit reviewer/owner request requires independent QA. Record `QA_CONFORM` or concrete findings on the exact SHA.

### COPILOT_REVIEWED
Copilot reviews the exact submitted candidate as reviewer-only. Findings return to the implementation owner. Material fixes require fresh affected review and any required QA.

### RAELVI_APPROVED
Raelvi reviews the exact final head after Copilot findings and any required QA/fixes are resolved. Any material change afterward requires a new final review. An explicit exception is recorded as exempt, never as approval.

### LEAD_APPROVED
Lead confirms scope, owner evidence, relevant tests, required critical review, Copilot disposition, any required QA and final review or recorded exemption all refer to the same final head.

### OWNER_APPROVED
Repository Owner accepts the technical result for the exact PR/head. This is not merge permission.

### MERGE_AUTHORIZED
Actor: Repository Owner only.

Requires a separate explicit instruction identifying the exact PR/change, for example “Merge PR #33 to main.”

### MERGED
Only after explicit `MERGE_AUTHORIZED`. Confirm expected head SHA and correct base.

### DEPLOYMENT_DECIDED
Record `REQUIRED`, `NOT_REQUIRED` or `BLOCKED`.

### DEPLOYED
When required, record deployed SHA, target environment, result and migration/config result as applicable.

### VERIFIED
Runtime changes are verified against the deployed version. Repository-only changes are verified against merged state and relevant checks.

### CLOSED
Only after acceptance criteria and required verification are complete and follow-ups are tracked or unnecessary.

## Blocking conditions

Forward progress stops for:
- wrong issue/branch/SHA or implementation owner;
- unauthorized Copilot implementation activity;
- relevant test failures;
- unresolved security/payment/data/persistence risk;
- missing migration/rollback plan for stateful/destructive work;
- material code change after review without revalidation;
- unresolved review findings;
- missing risk-based QA when explicitly required;
- missing Copilot review or explicit Repository Owner waiver;
- missing applicable final technical approval or documented exception;
- merge conflicts/dependency conflicts;
- missing explicit Repository Owner merge authorization;
- unknown deployment outcome when deployment is required.

## Recovery

### QA or review failed
Return to `IMPLEMENTATION_IN_PROGRESS`, preserve failed evidence, fix on the issue branch and repeat affected checks/reviews.

### Missed initialization or invalid evidence
Stop the affected work. Identify the actual participants and changes. Preserve any valid test results separately. Reinitialize from the approved baseline and independently reassess the exact candidate before making a new certification. Flag inaccurate status entries in the original PR.

### Unauthorized Copilot implementation artifact
Stop. Do not adopt, copy, cherry-pick or merge it without an explicit Repository Owner exception naming the artifact and permitted use.

### Unauthorized merge
Stop immediately. Record the deviation. Do not write directly to `main` to repair it. Prepare a separate rollback/recovery PR and wait for owner disposition.

### Deployment outcome unknown
Do not redeploy blindly. Reconcile the deployment platform first.

## Canonical evidence format

```text
PROCESS_STATE
issue: #<number>
state: <STATE>
actor: <implementation owner | reviewer | owner>
branch: <branch>
head_sha: <sha>
evidence: <tests/reviews/checks>
qa: <NOT_REQUIRED | REQUIRED | QA_CONFORM | findings>
next_action: <action>
```

## Completion

A code task is complete only when the final implementation is owned, relevant tests/evidence are recorded, Copilot review is complete or explicitly waived by the Repository Owner, any required risk-based QA is complete, the required final review or scoped exemption is recorded, merge was explicitly authorized and post-merge/deployment verification is complete when applicable.
