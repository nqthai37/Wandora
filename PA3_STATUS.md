# PA#3 status — 12 December 2026

The integration branch combines the product in PR #10 with the seven tools, Gemini client, CLI and recorded dev-set run from feat/data-tools. The updated web planner calls the agent after candidate confirmation and retains a manual timetable option. In Gemini mode, the first screen uses get_profile, search_places and get_menu, then Gemini rates each place for each member and proposes a frame by time of day. The scheduling loop deducts the three calls and elapsed processing time from the trip limits. The group reviews the draft before Save.

The committed run re-scored PASS on all twelve requests. The Render Free deployment is live. Public checks covered Gemini candidate ranking and planning, pin/remove behavior, private drafts before Save, group visibility after Save, idempotent Save, own-cap permissions, search filters and backend rejection of malformed itinerary edits. The free instance lost its local SQLite database after spinning down, so the four demo accounts and group were recreated, and storage moved to Supabase PostgreSQL. That move broke the Group and Saved pages until the fixes in PR #14 and the documents PR. The recording is still pending. See [PA3.md](PA3.md) for the URL, demo handles, command, dataset version and run results. [SELF_ASSESSMENT_REPORT.md](SELF_ASSESSMENT_REPORT.md) claims 89/100, agreed by the team.

## Still required

- Record a screen demonstration of the full group flow and add its link to PA3.md. The demo accounts and password are in PA3.md.
- Verify the remaining backend attack cases for weather, and inspect the deployed planner's visible limit warnings.
- Repeat the group checks and one Save on the live site after the fixes are deployed.
- Obtain teammate review, agree the final submission commit, push the pa3 tag and create the ZIP including .git. Keep the public deployment running until PA#4 grading finishes.
