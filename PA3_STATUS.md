# PA#3 status — 12 December 2026

The integration branch combines the product in PR #10 with the seven tools, Gemini client, CLI and recorded dev-set run from feat/data-tools. The updated web planner calls the agent after candidate confirmation and retains a manual timetable option. Candidate scores before that confirmation still use the deterministic ranking. The group reviews the draft before Save.

The committed run re-scored PASS on all twelve requests. See [PA3.md](PA3.md) for the command, dataset version, results and Docker deployment instructions. [SELF_ASSESSMENT_REPORT.md](SELF_ASSESSMENT_REPORT.md) is a provisional PA#3 assessment.

## Still required

- Provision a public Docker host with persistent SQLite storage and configure Gemini credentials in its secret manager.
- Verify model-backed planning with four public demo accounts. Check access from the second member before and after Save, and confirm limits and warnings on the deployed application.
- Complete the public URL, accounts and recording in PA3.md. Review the provisional marks against deployed evidence.
- Obtain teammate review, agree the final submission commit, push the pa3 tag and create the ZIP including .git. Keep the public deployment running until PA#4 grading finishes.
