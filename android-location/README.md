# Samruddhi Native Android DeliveryApp

This is the Android WebView shell for the canonical DeliveryApp. It keeps the authenticated web workflow and adds native, shift-scoped GPS collection.

## Delivery shift GPS

- Continuous tracking starts after a delivery user signs in and stops after successful logout.
- Tracking runs in an Android location foreground service with a persistent notification. It is not intended to track staff outside their signed-in delivery shift.
- Uses Google Play services Fused Location at a 5-second interval with high-accuracy priority; samples are buffered locally (up to 5,000) for poor-network/offline operation.
- DeliveryApp synchronizes buffered samples through the authenticated `lpg-api` `delivery_track` action. The backend binds the employee identity to the signed session; client-supplied employee names are not trusted.
- Shift samples are telemetry only. They are not customer GPS pins, are not route stops, and cannot overwrite approved customer locations. Server retention is limited to 30 days.
- At a delivery stop, the app looks for at least three recent low-speed GPS samples spanning at least eight seconds and clustering within 20 metres. If the cluster is good (reported accuracy <=30 m), its best sample is used as GPS evidence; otherwise a fresh GPS request is made.
- Every delivery and GPS-only mapping flow retains the movable entrance-pin map. The raw device GPS and the final entrance pin remain separate; the server continues to validate the GPS accuracy and pin offset.
- If a worker uses the web app in a normal browser rather than the native Android app, browser GPS is foreground-only and cannot guarantee continuous tracking when the page is suspended.

## Permissions and privacy

- Requires precise Android location permission for best results.
- Declares Android location foreground-service permissions and a visible ongoing notification.
- Notification permission is requested on Android 13+ where applicable.
- Tracking begins only after delivery login and ends on logout. The app does not request all-day/background location permission. The service is stopped and both local buffers are cleared on successful logout.
- If precise location is denied or only approximate location is granted, the system cannot promise 7 m or 30 m accuracy.

## Build and release

- Android version: 1.0.2 (versionCode 3).
- GitHub Actions workflow: `.github/workflows/build-native-delivery-android.yml`.
- The workflow builds a debug APK and uploads it as an Actions artifact.
- A successful cloud build is necessary but not sufficient: install and test on a physical Android phone before treating the feature as field-verified.

## Verification status

- Source files committed: yes.
- Supabase production tracking table and authenticated batch endpoint deployed: yes.
- JavaScript syntax and Kotlin compilation: pending automated build validation.
- Physical Android background tracking, battery use, permission prompts, offline queue, stop-cluster accuracy and logout cleanup: not yet tested on a handset.
