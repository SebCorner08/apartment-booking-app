# Booking app agent entry point

Stop before delegating, reading application code or editing files. Read [BUILD_VERIFICATION.md](BUILD_VERIFICATION.md) first, then return here. This applies to every actor, including an agent resuming work under a new assignment.

## Initialize the team

1. Read [DEVELOPMENT_PROCESS.md](DEVELOPMENT_PROCESS.md). Before any issue creation apply [.github/AI_ISSUE_GUARD.md](.github/AI_ISSUE_GUARD.md). Reuse accepted work. Never create an issue just to document authorization, status or governance.
2. Read your role file below. The Lead also reads each proposed specialist's file before assigning work. Use the same trusted baseline for the entire team.
3. Verify the issue, scope, repository, branch and base commit against GitHub. Identify the owner, contributors, risk and independent reviewer if needed. For a review, obtain the exact candidate SHA too.
4. The Lead prepares the initialization record below before dispatch. Run local preflight when a checkout is available. If working through a connector, compare the same fields with GitHub and record the manual check explicitly. Never claim a CLI pass without running it.
5. Give each actor its assignment ID, role file, baseline, issue, allowed paths and verification task. Require its own startup confirmation before work. The Lead waits for confirmation before accepting any work. Keep an independent reviewer separate from every contributor.
6. If any step was missed, stop. Record the gap, initialize properly and reassess the affected changes. Do not retroactively label work as compliant.

## Role directory

| Role | Assignment |
| --- | --- |
| [AGT-LEAD-001](agents/AGT-LEAD-001-LEAD-INTEGRATOR.md) | Principal assistant, integration, frontend, browser and web security |
| [AGT-DATA-001](agents/AGT-DATA-001-DATABASE-PAYMENTS.md) | Database, payments, pricing and persistence |
| [AGT-QA-001](agents/AGT-QA-001-TESTING-ARCHITECTURE.md) | Tests, CI, architecture or independent verification |
| [AGT-CRIT-001](agents/AGT-CRIT-001-CRITICAL-REVIEWER.md) | Independent read-only critic of the complete change, including the Lead’s work |

One implementation owner is responsible for the complete candidate. Assign distinct files to named contributors. Coordinate shared-file changes through one responsible editor. A task label such as “routing” does not create another specialist role. Never silently substitute for a specialist or reclassify prior work. Escalate scope changes and record explicit owner exceptions before proceeding.

## Session tracking

The coordinator opens a fresh private log outside the checkout for each revision. After each actor confirms startup and before allowing work, run the session recorder described in [DEVELOPMENT_PROCESS.md](DEVELOPMENT_PROCESS.md#recording-sessions). Take the runtime identifier from the active orchestration session. Never assign aliases to let a contributor review their own work. Record completion only after observing the result for the exact published head. Keep failed attempts separately and start fresh after changes.

## Initialization record

Keep the working JSON outside the repository. Start the PR body with one unindented fenced agent-run block as shown in the [template](.github/PULL_REQUEST_TEMPLATE.md). For both human and AI work only blank lines may precede the opening fence. Put the issue reference, headings, comments and examples below the closing fence. The record travels with the PR so updating a SHA does not itself produce a new commit.

- Use the numeric technical issue, actual branch, full baseline SHA and one registered owner role.
- List every contributor in actors with a unique lowercase id, registered role, roleBlob and scope of exact repository paths or directories ending in /. Keep scope as narrow as possible. Exclude both independent QA and the critical reviewer from contributors. Record critical review separately in the PR prose.
- Before implementation choose required or not_required with a written risk rationale for the latter. Never pre-certify a future commit.
- For roleBlob use the baseline file SHA returned by GitHub or run `git rev-parse BASELINE:agents/ROLE-FILE.md` with the actual SHA and path. This identifies the instructions assigned, even when the PR changes the role file.
- For technical work include the matching issue reference in the PR prose (for example, Refs #96). At submission add head and the actual QA outcome per the development process. Refresh the record and affected reviews after changes. Keep failed or incomplete evidence in the PR history.

The record is a declaration. It cannot prove who read a file, who wrote each line or whether two identities are independent. Compare the original startup confirmations, specialist handoffs, Git history and test results. Never use a human-only declaration for AI-assisted work.

Release authority and review order live in DEVELOPMENT_PROCESS.md. No direct writes to main. Only the Repository Owner can explicitly authorize a specific merge.

For owner-requested governance notes alone use `"issue":"owner-request"` and summarize the request in the PR. This narrow exception covers only the three root instruction files, the four role definitions, the issue guard, Copilot instructions and PR template. It does not cover executable checks or workflows. Never manufacture an issue for a status update.
