```agent-run
{
  "issue": 0,
  "branch": "replace-with-branch",
  "baseline": "full-merge-base-sha",
  "owner": "AGT-LEAD-001",
  "actors": [
    {"id":"lead","role":"AGT-LEAD-001","roleBlob":"baseline-role-file-sha","scope":["public/index.html"]}
  ],
  "head": "full-head-sha",
  "qa": {"status":"required"}
}
```

## Change and scope

Refs #REPLACE. For owner-requested governance notes alone, describe the request and use "owner-request" as the issue value instead of a numeric issue. Describe the observable outcome, acceptance criteria, risk and any cross-domain handoffs. Keep the issue open until verification.

## Initialization and revision

Keep the opening fence on the first nonblank line above all prose, headings and comments. For AI-assisted work replace the example above with the working initialization record and final head. Use one unindented agent-run block with unique JSON keys. Remove any older declaration, even if it is quoted or indented. For entirely human work replace its contents with {"mode":"human"} and obtain human confirmation. This declaration never waives reviews.

Record startup confirmations and specialist handoffs here. Replace the entire qa object when the status changes. Keep only the fields shown for that status. Use independent QA for executable server modules, public HTML and scripts, netlify.toml and render.yaml. Directory plans under public/ or server/ require QA. Use the following alternatives only when supported by evidence.

- Independent verdict — `{"status":"conform","verdict":"QA_CONFORM","reviewer":"reviewer-id","head":"full-head-sha","evidence":"specific checks, isolation, verdict and limitations"}`
- Low risk — `{"status":"not_required","reason":"explain why the risk criteria do not apply"}`

## Session evidence

Insert one unindented fenced block labeled agent-sessions immediately below the agent-run block, above the Change and scope heading. Paste the compact JSON Lines there. Put the coordinator signature directly after the closing fence when configured. Follow [Recording sessions](../DEVELOPMENT_PROCESS.md#recording-sessions). Identify the source of the runtime IDs and any gaps in authentication. Omit session markers and signatures for entirely human work.

## Verification

- Implementation owner, RESULT_SUBMITTED revision and changed files
- Commands, results, CI links and isolation from customer data
- Independent QA verdict or risk rationale
- Critical review for AI-authored code — reviewer, role revision, exact head, verdict, findings, disposition and gaps
- Failed, skipped or outstanding checks
- Impact on credentials, bookings, data, payments, authentication and infrastructure
- Migration and rollback instructions when relevant

## Handoff

- [ ] Scope and evidence match the current head. All relevant checks passed.
- [ ] Required independent QA completed or the low-risk decision is documented.
- [ ] Copilot review and disposition complete or owner waiver recorded.
- [ ] Applicable final technical review completed or explicit exception recorded.
- [ ] Lead readiness and owner acceptance recorded.
- [ ] Separate owner authorization for this exact merge received.

Record deployment decision, rollback readiness and verification before closure. Follow DEVELOPMENT_PROCESS.md. A green check never authorizes merge or deployment.
