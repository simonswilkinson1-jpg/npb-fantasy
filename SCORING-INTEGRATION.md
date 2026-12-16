# Clark Street League Japan — website scoring integration

This update is based on the uploaded repository snapshot 06ca6f1475ca4fbc42cb996c274337ac6b1021b4. It updates the active Next.js App Router files. The older root-level page.tsx, layout.tsx and globals.css are not changed.

## Install

1. Extract the ZIP locally. Merge the extracted files into the root of the existing npb-fantasy repository, preserving directory paths. Replace the matching files, but do not delete unrelated files or replace the existing repository with an empty folder.
2. Confirm the following files are at these exact paths in GitHub:
   - app/page.tsx (replacement)
   - app/globals.css (replacement)
   - app/scoring-views.tsx (new)
   - app/scoring-model.ts (new)
   - app/api/scoring/route.ts (new)
   - env.example (replacement; example only)
   - tests/scoring-model.test.mjs and tests/scoring-api.test.mjs (new, optional local tests)
3. Open the npb-fantasy project in Vercel. In its Environment Variables settings, retain the existing NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Add SUPABASE_SERVICE_ROLE_KEY if not already configured. Use the Supabase project's server-only service_role key, with the exact name shown. Mark the value sensitive if offered. Do not put it in GitHub, a browser variable, a screenshot, or chat. Scope it to the deployment environments you trust (Production at minimum).
4. Commit the files to the existing deployment branch (main), and let Vercel deploy. If the environment variable was added after deployment, redeploy once it is configured.

No migration, new grants, SQL execution, Edge Function changes, external statistics-provider calls, or writes to Supabase are required.

## Verify the deployed website

Open https://npb-fantasy.vercel.app/ after Vercel reports a successful deployment.

- As a guest, select Matchups or Standings: "League members only" should appear.
- Sign in as a member of Clark Street League Japan. In **Matchups**, the expected empty state is "Scoring calendar not set" while the real 2027 scoring periods are still empty.
- In **Standings → Head-to-Head**, the expected empty-season table contains the registered team(s) with zero wins/losses/ties and no rank or percentage. It should also say no finalized matchups have been scored.
- In **Standings → Rotisserie**, expect "No rotisserie results" until data is stored.
- If the site says "Scoring service is not configured", verify the server-only variable is named SUPABASE_SERVICE_ROLE_KEY and that the deployment was rebuilt with it.
- Check the original banners, player directory, watchlist, past champions, navigation, and other tabs are still present.

The real season has no stored scoring periods, matchups or roto results as of the last verified cleanup. No fixtures should be inserted to make the website look populated.

## How it works

The read-only GET /api/scoring endpoint verifies the caller's Supabase access token, checks membership for the requested league through the user's existing RLS-protected access, and only then reads the protected scoring tables using the server-side service role. All scoring-table queries are scoped to both league and season, and league-member queries are scoped to the league. Membership is checked again before returning results. Responses are private/no-store and do not include account identities or credentials. The browser never calls the test scoring Edge Function.

The UI shows the currently configured category variants (OBP/AVG and SVH/SV), selects real scoring periods rather than assuming Monday starts, displays provisional vs. finalized results, and uses the stored rotisserie rank and points. H2H ranks use category winning percentage, calculated only from final matchups; equal percentages share a rank and unplayed teams are unranked. Rotisserie totals are not labeled final because the stored roto table has no such status in the verified schema. No fake data is substituted. The UI targets the site's existing 2027 season and includes a manual Refresh results button. No unattended ingestion or scoring job is added.

## Development verification

- TypeScript: npx tsc --noEmit — passed.
- Next.js production build with placeholder local configuration — passed. Existing CSS autoprefixer warnings remain.
- Nine model tests (Node 22.18+ with native TypeScript type stripping): node --test tests/scoring-model.test.mjs — passed.
- Four local API test groups: member/nonmember and invalid-token checks, empty-season read, populated season read, membership revocation during read — passed. For reproduction, build with:
  NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=local-build-placeholder npm run build
  node tests/scoring-api.test.mjs

The API tests use a mock Supabase server on port 54321 and a local Next server on port 3141, not the live project. A real Vercel deployment and authenticated live read have not been verified yet.
