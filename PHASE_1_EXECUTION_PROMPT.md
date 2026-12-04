# PHASE 1 — GPS FOUNDATION: EXECUTION PROMPT

**Project:** Samruddhi Gas Agency LPG Distribution System  
**Canonical repository:** https://github.com/samruddhigas/locate (main)  
**Production Supabase project:** `uggqsvgxjhvdfkddqzyh` ONLY  
**Objective:** Complete reliable GPS capture, map rendering and coordinate eligibility before starting Phase 2 route-engine work.

## Mandatory rules
1. Read the latest `PROJECT_HANDOVER.md`, inspect current main source, current Pages deployment, Android build configuration and active Supabase Edge Function source before changing anything. Do not rely on stale summaries/builds.
2. Use only Supabase project `uggqsvgxjhvdfkddqzyh`. Never modify or deploy to an older project.
3. Preserve every consumer, booking, delivery, GPS history, allocation, user, PIN and login record. No destructive SQL, bulk status rewrite, guessed coordinate, automatic reassignment or booking transfer.
4. Office Dashboard is office/admin only. Delivery boys use the separate Android-first DeliveryApp.
5. Preserve fixed delivery-person allocations and office authority. No daily route publishing.
6. Complete all safe investigation, code, tests, documentation and deployment work without asking the owner to run commands or repeat known information. Ask only for a real-world test that cannot be done remotely.
7. Separate automated checks, hosted deployment, APK compilation and physical-device acceptance. Never claim a fix from static checks alone.
8. Do not add paid map services, API keys, billing dependencies or external navigation-app dependencies. Prefer the existing free MapLibre/OpenFreeMap approach and independently tested free fallbacks. Verify provider availability, attribution, zoom limits and terms.
9. Keep scope to Phase 1. Do not silently start Phase 2 or Phase 3.

## A. Diagnose the blank GPS approval map
- Trace modal open/close, hidden-container sizing, map creation/re-entry, tile/style requests, browser console/network errors, coordinate parsing, marker creation and drag events.
- Owner screenshots show blank/placeholder tiles after switching Road, Esri road and Satellite, while the DeliveryApp route map on the same office PC displayed roads. Treat the approval map defect as unresolved.
- Compare the approval map's MapLibre/OpenFreeMap integration with the known-working DeliveryApp implementation. Reuse the working renderer pattern where appropriate. Avoid duplicate competing map libraries and scripts inserted inside HTML/JavaScript template strings.
- Identify the actual cause: provider request, CSP, script order/loading, style JSON, sprite/glyph/source request, WebGL/browser support, mixed content, modal sizing or network restriction. Implement a deterministic fix and visible failure/retry state.
- Never silently show a blank map as usable.

## B. Make map interaction reliable in all capture surfaces
For office GPS approval, DeliveryApp capture and consumer location-link capture:
- Road map and satellite imagery where the selected free provider actually supports it.
- Zoom in/out, wheel/touch zoom and pan.
- Movable entrance pin whose position exactly matches displayed latitude/longitude.
- Preserve pin position when changing layer, zooming, resizing, reopening modal and saving.
- Correct map sizing after panel/modal becomes visible and after viewport/orientation changes.
- Clear loading, tile/style failure and retry status.
- Do not label a layer Satellite unless actual imagery is rendered. Do not create a misleading faded road overlay. If satellite imagery is unavailable in the test area, say so honestly while keeping a working road map.

## C. Improve GPS capture speed and accuracy handling
- Audit Android/browser geolocation options, permissions, high-accuracy behavior, timeout, retry, watch/one-shot flow.
- No indefinite “waiting for GPS”. Use bounded acquisition with useful status, last measured accuracy, retry and manual pin adjustment.
- Keep the map responsive and retain pin after timeout.
- Preserve supported capture source, timestamp, accuracy, user/device context and history. Do not fabricate accuracy or overwrite a better confirmed point with a worse fix.
- Manual pin movement must be explicit; persist final chosen coordinates only on save.
- Test precise vs approximate Android location permissions and clearly explain settings that prevent a usable fix.

## D. Pause office GPS verification as explicitly instructed
Implement a controlled, reversible eligibility policy across Supabase API and every client filter:
- Every valid saved customer GPS capture becomes immediately eligible for route optimization after successful save/sync, without office Approve/Reject.
- “Valid captured location” means a real, saved customer entrance coordinate with valid latitude/longitude and acceptable capture metadata; never include missing, zero, malformed, out-of-range or guessed coordinates.
- Preserve all historical approved/rejected/capturing states, GPS history and audit metadata. Do not delete or bulk-rewrite old records.
- Keep the office review/history UI available but indicate that approval is paused/not required for current route eligibility.
- Keep future reactivation possible using one explicit policy/config switch, not scattered hard-coded conditions.
- Audit every backend and client eligibility filter. A UI-only change is insufficient.
- Define/test how existing approved, rejected, capturing and temporary/repeated-delivery states behave while verification is paused.
- Do not weaken delivery-completion proof or treat GPS-only capture as an official HPCL delivery.
- Ensure policy is applied consistently to Dashboard, DeliveryApp and route API responses.

## E. Keep capture workflows consistent
- Consumer link and DeliveryApp capture should use the same entrance-pin interaction and coordinate validation approach where technically possible.
- Consumer lookup by consumer number/name must continue to work.
- Capture without a booking remains location-only and must not create/complete a delivery.
- GPS capture remains available for customers not in today's pending list.
- Do not create a separate “consumers without location” navigation list. Pending Deliveries remains the source of delivery work.

## Required automated tests
1. Map first open, close/reopen and repeated open.
2. Resize/invalidate after container becomes visible.
3. Road, satellite and fallback layer selection.
4. Tile/style failure, offline network and retry/error message.
5. Zoom, pan and marker drag.
6. Marker coordinate ↔ displayed latitude/longitude consistency.
7. Pin persistence across layer changes, zoom, modal reopen and save.
8. GPS good accuracy, weak accuracy, timeout, permission denied and approximate-only permission.
9. Manual pin correction after timeout.
10. Valid captured coordinate eligibility while verification is paused.
11. Null/zero/out-of-range/malformed coordinates excluded.
12. Existing approved, rejected, capturing and temporary GPS history preserved.
13. API/client agreement: valid saved capture becomes eligible without approval; invalid/missing coordinates never become route stops.
14. No booking allocation, delivery, user, PIN or history mutation from the policy change.
15. Consumer lookup and capture-without-booking regression.
Use deterministic mocked tile/geolocation/API responses. Add browser-level tests where available; static string checks alone are insufficient.

## Deployment and release
- Run all existing validators plus relevant GPS/API/navigation tests; fix failures, do not weaken assertions.
- If backend changes, deploy only to `uggqsvgxjhvdfkddqzyh`, read back the deployed function/version and verify it matches committed source.
- Deploy GitHub Pages and verify published Dashboard build identifier.
- Build and upload Android debug APK. Update Force update/cache-busting IDs so staff can refresh without uninstalling.
- Synchronize canonical standalone DeliveryApp files to private mirror if still required by current handover; verify Git blob hashes.
- Update `PROJECT_HANDOVER.md` with files, commits, policy/migration details, tests, deployment IDs, APK artifact ID and remaining physical acceptance items.
- Synchronize Library handover only after refreshing current metadata/version; never overwrite using stale version data.

## Phase 1 acceptance criteria
Do not mark complete until:
- GPS approval map displays real road tiles on office PC and clearly reports provider failure rather than a misleading blank panel.
- Satellite mode displays real imagery in the tested area, or clearly reports imagery unavailable; zoom works in both modes.
- Entrance pin drags correctly and saved/displayed coordinates match its final position.
- Android capture returns a usable fix or clear bounded failure; manual entrance correction remains possible.
- Valid saved coordinates are immediately route-eligible while verification is paused, without deleting historical review data.
- Invalid/missing/zero coordinates never become navigable locations.
- Automated tests, backend deployment read-back (if changed), Pages deployment and APK build pass.
- Physical tests are recorded honestly. If an office PC or Android device cannot be operated remotely, leave those acceptance items explicitly pending.

## Final report
Report root causes; exact files/functions changed; database/API policy changes or explicitly none; test counts; Supabase/Pages/APK deployment results; APK artifact link/ID; private mirror and handover sync status; remaining physical-device tests; and confirmation that existing data, bookings and fixed allocations were preserved.

**Begin now and complete Phase 1 end-to-end. Do not ask the owner to repeat known requirements or perform avoidable technical work.**
