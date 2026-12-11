# NPB Fantasy Baseball — Starter Application

This is the first application foundation for the NPB Fantasy project.

## Confirmed league design
- 12 owners
- Auction draft
- $260 suggested starting auction budget per owner
- Both Head-to-Head and Rotisserie competition formats
- Traditional category scoring
- Suggested 22-player roster: C, 1B, 2B, 3B, SS, 3 OF, UTIL, 5 SP, 3 RP, 5 bench

## Run locally

Requirements: Node.js 20 or later.

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## What's included
- Responsive league dashboard
- Navigation for Overview, My Team, League, Auction Room, Players, Matchups, Standings, and Settings
- 12 placeholder manager slots
- Auction-room interface with a local-only bid preview
- Head-to-Head / Rotisserie format selector
- Category scoring and roster configuration overview

## Important: preview vs. production
This is a front-end foundation, not yet a live multi-user fantasy platform. The auction bid interaction is local browser state only. It does not persist, synchronize across managers, authenticate users, or make real draft selections. The manager names and player directory are placeholders; no player identities or statistics are fabricated.

## Next development milestones
1. Connect a persistent database and authentication (recommended: Supabase/Postgres).
2. Create leagues, invitations, commissioner permissions, and owner accounts.
3. Import and maintain a verified NPB player directory, team affiliations, positions, and historical/current statistics.
4. Implement server-authoritative auction bidding, nomination order, timers, budget validation, and roster validation.
5. Build category scoring rules for batting and pitching and calculate both H2H matchups and Rotisserie standings.
6. Add official schedule/stat feed ingestion, corrections, and season rollover tools.

## Suggested initial category set
Batting: R, HR, RBI, SB, AVG.
Pitching: W, SV, K, ERA, WHIP.

Commissioner settings should ultimately control category selection, innings minimums, roster eligibility, auction budget, nomination timing, and scoring-period rules.
