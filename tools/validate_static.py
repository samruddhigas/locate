#!/usr/bin/env python3
"""Static validation for the Samruddhi Locate pages and DeliveryApp mirror."""
from html.parser import HTMLParser
from pathlib import Path
import json
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PAGES = [
    ROOT / "dashboard" / "index.html",
    ROOT / "consumer-location" / "index.html",
    ROOT / "deliveryapp" / "index.html",
]

class PageParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = []
        self.scripts = []
        self.current_script = None
        self.assets = []
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids.append(attrs["id"])
        if tag == "script":
            typ = (attrs.get("type") or "").lower()
            if "src" not in attrs and (not typ or typ in ("text/javascript", "application/javascript", "module")):
                self.current_script = {"type": typ, "text": ""}
                self.scripts.append(self.current_script)
            else:
                self.current_script = None
        if tag in ("script", "link", "img"):
            attr = "src" if tag in ("script", "img") else "href"
            value = attrs.get(attr, "")
            if value:
                self.assets.append(value)
    def handle_data(self, data):
        if self.current_script is not None:
            self.current_script["text"] += data
    def handle_endtag(self, tag):
        if tag == "script":
            self.current_script = None

def local_asset(page, value):
    value = value.strip()
    if not value or value.startswith(("#", "data:", "mailto:", "tel:")):
        return None
    if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", value) or value.startswith("//"):
        return None
    value = value.split("?", 1)[0].split("#", 1)[0]
    if not value:
        return None
    return (page.parent / value).resolve()

failures = []
checked_scripts = 0
checked_pages = 0
with tempfile.TemporaryDirectory() as td:
    temp = Path(td)
    for page in PAGES:
        if not page.exists():
            failures.append(f"Missing page: {page.relative_to(ROOT)}")
            continue
        checked_pages += 1
        parser = PageParser()
        parser.feed(page.read_text(encoding="utf-8"))
        duplicates = sorted({x for x in parser.ids if parser.ids.count(x) > 1})
        if duplicates:
            failures.append(f"{page.relative_to(ROOT)} duplicate IDs: {duplicates}")
        for asset in parser.assets:
            resolved = local_asset(page, asset)
            if resolved is not None and not resolved.exists():
                failures.append(f"{page.relative_to(ROOT)} missing local asset: {asset}")
        for i, script in enumerate(parser.scripts, 1):
            jsfile = temp / f"{page.stem}_{checked_scripts+1}_{i}.js"
            jsfile.write_text(script["text"], encoding="utf-8")
            result = subprocess.run(["node", "--check", str(jsfile)], capture_output=True, text=True)
            checked_scripts += 1
            if result.returncode:
                failures.append(f"{page.relative_to(ROOT)} inline script {i} syntax error: {result.stderr.strip()}")

for js in (ROOT / "deliveryapp" / "app.js", ROOT / "deliveryapp" / "sw.js"):
    if not js.exists():
        failures.append(f"Missing JS file: {js.relative_to(ROOT)}")
    else:
        result = subprocess.run(["node", "--check", str(js)], capture_output=True, text=True)
        if result.returncode:
            failures.append(f"{js.relative_to(ROOT)} syntax error: {result.stderr.strip()}")

manifest = ROOT / "deliveryapp" / "manifest.json"
try:
    json.loads(manifest.read_text(encoding="utf-8"))
except Exception as exc:
    failures.append(f"Invalid DeliveryApp manifest: {exc}")

# Guard against accidental truncation of the single-file Dashboard.
dashboard_path = PAGES[0]
if dashboard_path.exists():
    dashboard_size = dashboard_path.stat().st_size
    if dashboard_size < 100_000:
        failures.append(f"Dashboard unexpectedly small ({dashboard_size} bytes); possible partial overwrite")
    dashboard_source = dashboard_path.read_text(encoding="utf-8")
    for marker in ("<!DOCTYPE html>", "const DELIVERY_APP_HTML = ", "function getMergedConsumers()", "function showHistory(consumerNo)", "</html>"):
        if marker not in dashboard_source:
            failures.append("Dashboard missing required structure: " + marker)

# Extract the generated DeliveryApp template without evaluating any active interpolation.
template_marker = "const DELIVERY_APP_HTML = "
template_pos = dashboard_source.find(template_marker)
if template_pos < 0:
    failures.append("Could not locate generated DeliveryApp template")
else:
    template_pos += len(template_marker)
    while template_pos < len(dashboard_source) and dashboard_source[template_pos].isspace():
        template_pos += 1
    if template_pos >= len(dashboard_source) or dashboard_source[template_pos] != "`":
        failures.append("Generated DeliveryApp template opening delimiter missing")
    else:
        template_pos += 1
        template_end = -1
        for i in range(template_pos, len(dashboard_source)):
            if dashboard_source[i] == "`":
                slash_count = 0
                j = i - 1
                while j >= 0 and dashboard_source[j] == "\\":
                    slash_count += 1
                    j -= 1
                if slash_count % 2 == 0:
                    template_end = i
                    break
        if template_end < 0:
            failures.append("Generated DeliveryApp template closing delimiter missing")
        else:
            raw_template = dashboard_source[template_pos:template_end]
            active_interpolations = []
            for i in range(len(raw_template) - 1):
                if raw_template[i:i+2] == "${":
                    slash_count = 0
                    j = i - 1
                    while j >= 0 and raw_template[j] == "\\":
                        slash_count += 1
                        j -= 1
                    if slash_count % 2 == 0:
                        active_interpolations.append(i)
            if active_interpolations:
                failures.append("Generated DeliveryApp template has active interpolation; safe extraction needs updating")
            else:
                node_script = "const generated = `" + raw_template + "\n`; process.stdout.write(generated);"
                decoded = subprocess.run(["node", "-e", node_script], capture_output=True, text=True)
                if decoded.returncode:
                    failures.append("Generated DeliveryApp template decoding failed: " + decoded.stderr.strip())
                else:
                    generated_parser = PageParser()
                    generated_parser.feed(decoded.stdout)
                    duplicate_ids = sorted({x for x in generated_parser.ids if generated_parser.ids.count(x) > 1})
                    if duplicate_ids:
                        failures.append("Generated DeliveryApp duplicate IDs: " + str(duplicate_ids))
                    with tempfile.TemporaryDirectory() as generated_td:
                        generated_temp = Path(generated_td)
                        for i, script in enumerate(generated_parser.scripts, 1):
                            jsfile = generated_temp / f"generated_deliveryapp_{i}.js"
                            jsfile.write_text(script["text"], encoding="utf-8")
                            result = subprocess.run(["node", "--check", str(jsfile)], capture_output=True, text=True)
                            if result.returncode:
                                failures.append(f"Generated DeliveryApp inline script {i} syntax error: {result.stderr.strip()}")
                    print(f"Generated DeliveryApp template: checked {len(generated_parser.ids)} IDs and {len(generated_parser.scripts)} inline scripts.")

# Keep the WhatsApp customer links on the canonical root location page.
legacy_capture_page = ROOT / "consumer-location" / "index.html"
if legacy_capture_page.exists():
    legacy_source = legacy_capture_page.read_text(encoding="utf-8")
    if "window.location.search" not in legacy_source or "window.location.hash" not in legacy_source or "window.location.replace" not in legacy_source:
        failures.append("Legacy consumer-location page must redirect to the canonical page while preserving token query and hash")
dashboard_source_for_links = dashboard_path.read_text(encoding="utf-8") if dashboard_path.exists() else ""
if "function consumerCapturePageUrl() {\n  return getBaseUrl() + '/';\n}" not in dashboard_source_for_links:
    failures.append("Dashboard WhatsApp GPS links must use the canonical root customer location page")
customer_page = ROOT / "index.html"
if customer_page.exists():
    customer_source = customer_page.read_text(encoding="utf-8")
    if "function setConsumerMapLayer(which)" not in customer_source or "setConsumerMapLayer('satellite')" not in customer_source:
        failures.append("Canonical customer location page is missing road/satellite map controls")

# GPS end-to-end source-contract checks. These catch regressions where a mirror
# or embedded app silently reintroduces weak/zero GPS or bypasses visit verification.
consumer_source = customer_source
delivery_js_path = ROOT / "deliveryapp" / "app.js"
delivery_js_source = delivery_js_path.read_text(encoding="utf-8") if delivery_js_path.exists() else ""
delivery_html_path = ROOT / "deliveryapp" / "index.html"
delivery_html_source = delivery_html_path.read_text(encoding="utf-8") if delivery_html_path.exists() else ""
api_path = ROOT / "supabase" / "functions" / "lpg-api" / "index.ts"
api_source = api_path.read_text(encoding="utf-8") if api_path.exists() else ""
native_android_path = ROOT / "android-location" / "app" / "src" / "main" / "java" / "in" / "samruddhigas" / "delivery" / "MainActivity.kt"
native_android_source = native_android_path.read_text(encoding="utf-8") if native_android_path.exists() else ""
native_service_path = ROOT / "android-location" / "app" / "src" / "main" / "java" / "in" / "samruddhigas" / "delivery" / "ShiftLocationService.kt"
native_service_source = native_service_path.read_text(encoding="utf-8") if native_service_path.exists() else ""
native_gradle_path = ROOT / "android-location" / "app" / "build.gradle.kts"
native_gradle_source = native_gradle_path.read_text(encoding="utf-8") if native_gradle_path.exists() else ""
gps_migration = ROOT / "supabase" / "migrations" / "20261126061457_gps_capture_integrity_and_required_delivery_visit_fix.sql"
gps_checks = [
    ("Dashboard shares the canonical standalone DeliveryApp link instead of exporting customer-data HTML", "https://samruddhigas.github.io/locate/deliveryapp/" in dashboard_source and "function generateDeliveryApp(dmName)" in dashboard_source and "const finalHtml = DELIVERY_APP_HTML.replace" not in dashboard_source[dashboard_source.index("function generateDeliveryApp(dmName) {"):dashboard_source.index("\nfunction copyWhatsAppText(dmName)", dashboard_source.index("function generateDeliveryApp(dmName) {"))] and "new Blob" not in dashboard_source[dashboard_source.index("function generateDeliveryApp(dmName) {"):dashboard_source.index("\nfunction copyWhatsAppText(dmName)", dashboard_source.index("function generateDeliveryApp(dmName) {"))]),
    ("consumer GPS watch uses fresh high-accuracy readings", "timeout:45000,maximumAge:0" in consumer_source),
    ("consumer capture has a 30-second bounded window", "},30000);" in consumer_source),
    ("consumer map can display weak fixes without allowing weak submission", "function showEntranceMap(c,allowWeakFix=false)" in consumer_source and "GPS accuracy is ±" in consumer_source),
    ("consumer permission denial is distinguished from transient GPS errors", "if(err&&err.code===1)" in consumer_source),
    ("consumer GPS uses a parallel one-shot high-accuracy fallback", "getCurrentPosition(onGPSReading,onGPSError" in consumer_source),
    ("consumer GPS can run with native provider when browser geolocation is absent", "const nativeGps=!!(window.AndroidLocation" in consumer_source and "if(!browserGps&&!nativeGps)" in consumer_source),
    ("consumer transient browser denial does not cancel a live native request", "waiting for Android native location" in consumer_source),
    ("consumer requests a network-assisted coarse candidate", "enableHighAccuracy:false,timeout:15000,maximumAge:0" in consumer_source),
    ("consumer sends its retained GPS sample series to the server", "readings:_stableReadings.slice(-20)" in consumer_source),
    ("consumer weak-fix map has an in-map GPS refresh action", "function retryConsumerGps()" in consumer_source),
    ("delivery completion uses a bounded automatic fresh-fix capture", "const stableStop=requiresStableStop?await waitForStableStopFix(30000):null" in delivery_js_source and "captureGps(r,button,'delivery_after_mark_delivered'" in delivery_js_source and "autoPin:true" in delivery_js_source),
    ("delivery GPS accepts one fresh 1–30 m fix for automatic entrance capture", "fresh_single_fix_with_entrance_confirmation" in delivery_js_source and "p.acc<=30" in delivery_js_source and "options.autoPin?{lat:best.lat,lng:best.lng}" in delivery_js_source),
    ("delivery GPS has a 40-second acquisition window", ")),40000);" in delivery_js_source),
    ("standalone GPS can run with native provider when browser geolocation is absent", "const nativeGps=!!(window.AndroidLocation" in delivery_js_source and "if(!browserGps&&!nativeGps)" in delivery_js_source),
    ("standalone native GPS is started before browser calls", delivery_js_source.find("nativeRequested=requestNativeGps") < delivery_js_source.find("navigator.geolocation.watchPosition(acceptPosition")), 
    ("standalone GPS requests a network-assisted coarse candidate", "enableHighAccuracy:false,timeout:15000,maximumAge:0" in delivery_js_source),
    ("standalone DeliveryApp can consume native Android fused GPS", "requestNativeGps(acceptPosition,err=>" in delivery_js_source),
    ("native Android wrapper uses Fused Location Provider", "getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY" in native_android_source),
    ("native Android wrapper falls back to platform GPS and network providers", "LocationManager.GPS_PROVIDER" in native_android_source and "LocationManager.NETWORK_PROVIDER" in native_android_source),
    ("native Android wrapper validates callback IDs", 'Regex("[A-Za-z0-9_-]{1,100}")' in native_android_source),
    ("native Android callback IDs are sanitized", "Regex(\"[A-Za-z0-9_-]{1,100}\")" in native_android_source),
    ("standalone manual GPS capture retains the draggable pin map while Mark Done auto-saves", "const selected=options.autoPin?{lat:best.lat,lng:best.lng}:await chooseGpsPin(r,best);" in delivery_js_source),
    ("standalone pin confirmation is disabled above 30 m accuracy", "pinPickerConfirm').disabled=offset>500||!accuracyOk" in delivery_js_source),
    ("standalone delivery app uses a one-shot GPS fallback", "getCurrentPosition(acceptPosition,acceptError" in delivery_js_source),
    ("standalone entrance map can refresh GPS without leaving the map flow", "pinPickerRetry').onclick=()=>finish({retry:true})" in delivery_js_source),
    ("delivery completion timestamp starts after fresh GPS capture", "record.completed_at=new Date().toISOString();" in delivery_js_source and "const gpsResult=await captureGps(r,button,'delivery_after_mark_delivered',{silent:true,autoPin:true});" in delivery_js_source),
    ("embedded dashboard delivery capture uses fresh GPS", "getStableDashboardStopFix(40000)" in dashboard_source and "await captureDeliveryGPS(d, 'delivery_after_mark_delivered')" in dashboard_source),
    ("embedded dashboard delivery capture refines GPS before stopping", "cluster.length<3" in dashboard_source and "cluster[cluster.length-1].ts-cluster[0].ts<8000" in dashboard_source),
    ("embedded dashboard delivery capture has a 40-second window", "windowMs=Math.min(40000" in dashboard_source and "timer=setTimeout(()=>finish(null),Math.max(0,deadline-Date.now()))" in dashboard_source),
    ("embedded delivery can run native-only when browser geolocation is absent", "nativeGps=!!(window.AndroidLocation" in dashboard_source and "if((!browserGps&&!nativeGps)||!d?.consumerNo)" in dashboard_source),
    ("embedded native GPS is started before browser calls", dashboard_source.find("nativeRequested=requestDeliveryNativeGps") < dashboard_source.find("navigator.geolocation.watchPosition(pos=>addPosition(pos,browserSamples)")),
    ("embedded delivery requests a network-assisted coarse candidate", "enableHighAccuracy:false,maximumAge:0,timeout:15000" in dashboard_source),
    ("embedded delivery app opens the map for every capture", "const pinConfirmed=await new Promise" in dashboard_source and "showDeliveryGpsPin(d,best)" in dashboard_source),
    ("embedded delivery map blocks weak accuracy", "deliveryGpsPinSave').disabled=offset>500||!accuracyOk" in dashboard_source),
    ("embedded delivery app uses one-shot GPS fallback", "getCurrentPosition(pos=>addPosition(pos,browserSamples)" in dashboard_source),
    ("embedded entrance map can refresh GPS in place", "function retryDeliveryGpsPin()" in dashboard_source and "pinConfirmed==='retry'" in dashboard_source),
    ("offline delivery sync sends GPS before completion", "await flushPendingDeliveryGps();await flushPendingDeliveryCompletions();" in dashboard_source),
    ("office approval map plots all pending and approved GPS pins", "Object.entries(STATE.gpsApprovals).forEach" in dashboard_source and "Object.entries(STATE.consumerGPS).forEach" in dashboard_source),
    ("office route map plots every optimized stop pin", "route.optimized.forEach((stop, si)" in dashboard_source and "L.marker([stop.coords.lat, stop.coords.lng]" in dashboard_source),
    ("route optimizer requests road-network travel-time matrix", "fetchRoadTravelMatrix(depot,stops)" in dashboard_source and "annotations=distance,duration" in dashboard_source),
    ("route optimizer has straight-line fallback", "straight_line_estimate" in dashboard_source and "straight-line fallback" in dashboard_source),
    ("office manual entrance pins are not reported as GPS accuracy", "office-manual pins" in dashboard_source or "Office-placed manual pin" in dashboard_source),
    ("server rejects zero accuracy", "!Number.isFinite(acc) || acc <= 0 || acc > 30" in api_source),
    ("server requires the exact booking GPS history row", '.eq("booking_key",bookingKey).eq("consumer_no",consumerNo).eq("captured_by",user.name)' in api_source),
    ("server blocks completion without a valid visit GPS row", "Delivery cannot be marked done: a fresh GPS reading for this exact booking" in api_source),
    ("delivery completion validates the exact visit GPS history and never reads the general customer GPS table", 'from("lpg_gps_history")' in api_source[api_source.index('if (action === "delivery_completion")'):api_source.index('if (action === "locations_manage")')] and 'from("lpg_gps")' not in api_source[api_source.index('if (action === "delivery_completion")'):api_source.index('if (action === "locations_manage")')]),
    ("database GPS integrity migration is committed", gps_migration.exists()),
    ("Android Kotlin packages and Gradle namespace use a valid non-keyword package", "package com.samruddhigas.delivery" in native_android_source and "package com.samruddhigas.delivery" in native_service_source and 'namespace = "com.samruddhigas.delivery"' in native_gradle_source and 'applicationId = "com.samruddhigas.delivery"' in native_gradle_source),
    ("Android shift service persists bounded foreground GPS samples", "class ShiftLocationService" in native_service_source and "startForeground" in native_service_source and "MAX_POINTS=5000" in native_service_source and "MAX_RECENT=60" in native_service_source),
    ("Android 13 notification denial does not block foreground GPS tracking", "Android allows a location foreground service without drawer notification permission" in native_android_source and "requestPermissions(this@MainActivity, arrayOf(Manifest.permission.POST_NOTIFICATIONS)" in native_android_source and "launchShiftService()" in native_android_source),
    ("delivery and consumer APIs accept one validated 1–30 m fix while retaining multi-reading cluster checks", "const singleValidFix=cleanReadings.length===1&&acc<=30&&cleanReadings[0].acc<=30" in api_source and "const singleFreshFix=cleanReadings.length===1&&acc<=30" in api_source and "readingSpan<8000||clusterSpread>20" in api_source and "acc > 30" in api_source),
    ("consumer capture validates manual entrance latitude and longitude", 'id="manualEntranceLat"' in consumer_source and 'id="manualEntranceLng"' in consumer_source and "function applyManualEntrancePin()" in consumer_source and "lat < -90" in consumer_source and "lng < -180" in consumer_source),
    ("standalone DeliveryApp validates and applies manual entrance coordinates", 'id="pinPickerManualLat"' in delivery_html_source and 'id="pinPickerManualLng"' in delivery_html_source and "$('pinPickerApplyManual').onclick" in delivery_js_source and "marker.setLatLng([lat,lng])" in delivery_js_source),
    ("embedded Dashboard DeliveryApp validates and applies manual entrance coordinates", 'id="deliveryGpsPinManualLat"' in dashboard_source and 'id="deliveryGpsPinManualLng"' in dashboard_source and "deliveryGpsPinApplyManual" in dashboard_source and "_deliveryGpsMarker.setLatLng([lat,lng])" in dashboard_source),
    ("consumer and standalone DeliveryApp maps use OpenFreeMap roads and Esri satellite, with an Esri road fallback", "tiles.openfreemap.org/styles/liberty" in consumer_source and "tiles.openfreemap.org/styles/liberty" in delivery_js_source and "tile.openstreetmap.org" in consumer_source and "tile.openstreetmap.org" in delivery_js_source and "world_imagery" in consumer_source.lower() and "world_imagery" in delivery_js_source.lower() and "tile.openstreetmap.org" in dashboard_source and "world_imagery" in dashboard_source.lower() and "carto" not in consumer_source.lower() and "carto" not in delivery_js_source.lower() and "carto" not in dashboard_source.lower()),
    ("entrance maps support close zoom with native imagery and a lower initial zoom", "maxNativeZoom:19" in consumer_source and "setView([c.lat,c.lng],18)" in consumer_source and "maxNativeZoom:19" in delivery_js_source and "setView([best.lat,best.lng],18)" in delivery_js_source and "maxNativeZoom:19" in dashboard_source and "maxNativeZoom:17" in dashboard_source and "setView([best.lat,best.lng],18)" in dashboard_source),
    ("entrance map tile failures show a usable warning instead of silently appearing blank", "OpenStreetMap road fallback active" in consumer_source and "Satellite imagery could not load" in consumer_source and "Road map fallback active" in delivery_js_source and "Satellite imagery could not load" in delivery_js_source and "OpenStreetMap raster fallback is loading" in dashboard_source and "Satellite imagery could not be loaded" in dashboard_source),
]
gps_checks.extend([
    ("DeliveryApp has in-app live GPS navigation and road instructions", "function startInAppNavigation(" in delivery_js_source and "watchPosition(onNavPosition" in delivery_js_source and "steps=true" in delivery_js_source and "function fetchInAppDirections()" in delivery_js_source),
    ("DeliveryApp route progress persists by driver, date and published route version", "function routeProgressKey()" in delivery_js_source and "localStorage.getItem(routeProgressKey())" in delivery_js_source and "localStorage.setItem(routeProgressKey()" in delivery_js_source),
    ("DeliveryApp provides arrival-led navigation with in-panel Mark Done", 'id="routeNavNext"' in delivery_html_source and 'id="routeNavRestart"' in delivery_html_source and "function navigateToRouteStop(index)" in delivery_js_source and "function completeCurrentNavigationStop()" in delivery_js_source and "Mark Done — Cylinder Delivered" in delivery_js_source),
    ("DeliveryApp separates Pending deliveries and Delivered lists", "Pending deliveries" in delivery_js_source and "Delivered" in delivery_js_source and "function createBookingCard" in delivery_js_source),
     ("DeliveryApp navigation uses a lower-third live camera and heading-up rotation", "function navCameraFollow" in delivery_js_source and "latLngToContainerPoint(latlng)" in delivery_js_source and "size.y*.68" in delivery_js_source and "setHeading(heading" in delivery_js_source and "leaflet-rotate@0.2.4" in delivery_html_source and "location.hasBearing()" in native_android_source),
     ("DeliveryApp highlights GPS-ready stops and keeps missing-GPS bookings in the assigned list", "route-stop-active" in delivery_js_source and "String(stop.booking_key)===String(activeStop?.booking_key)" in delivery_js_source and "rows.filter(stop=>!!getCoords(stop)).forEach" in delivery_js_source and "if(!allStops.some(s=>!!getCoords(s))){panel.hidden=true;return;}" in delivery_js_source),
    ("DeliveryApp uses road-network travel-time optimization with a safe fallback", "async function optimizeLiveRouteByRoadTime(stops)" in delivery_js_source and "/table/v1/driving/" in delivery_js_source and "road_network_travel_time" in delivery_js_source and "server_straight_line_fallback" in delivery_js_source),
    ("Android native app has no external navigation handoff", "fun openNavigation(" not in native_android_source and "fun getCurrentLocation(" in native_android_source),
])
# Dashboard-specific regression checks for the December 3 office UI corrections.
dashboard_ui_checks = [
    ("disabled Security, Backup and Restore panels are removed from the Dashboard", 'id="securitySection"' not in dashboard_source and 'id="backupSection"' not in dashboard_source and 'id="restoreSection"' not in dashboard_source),
    ("office GPS approval map is initialized on every visit and resized after reveal", "if(name==='approvals')" in dashboard_source and "initApprovalsTab();" in dashboard_source and "_apprvMap.invalidateSize(true)" in dashboard_source),
    ("office GPS approval map supports road and satellite layers", "function setApprovalMapLayer(mode)" in dashboard_source and "_apprvSatelliteLayer" in dashboard_source),
    ("GPS approval detail map uses the same OpenFreeMap renderer as DeliveryApp and exposes independent OSM, Esri road and satellite backups", "maplibregl.Map" in dashboard_source and "tiles.openfreemap.org/styles/liberty" in dashboard_source and "OpenStreetMap raster fallback is loading" in dashboard_source and "World_Imagery" in dashboard_source),
    ("route planning does not wait for slow approximate area geocoding", "Finding approximate locations for unpinned areas" not in dashboard_source and "Exact-location-only planning" in dashboard_source),
    ("route tables do not duplicate unlocated consumers or area warnings", "Areas not geocoded (no map pin)" not in dashboard_source and "noCoords.map(escHtml)" not in dashboard_source),
    ("Dashboard sidebar supports separate tabs by Ctrl/Cmd-click, middle-click and context menu", "enableDashboardOpenInNewTab" in dashboard_source and "auxclick" in dashboard_source and "contextmenu" in dashboard_source and "searchParams.set('tab',name)" in dashboard_source),
]
for label, passed in dashboard_ui_checks:
    if not passed:
        failures.append("Dashboard UI contract: " + label)
print(f"Dashboard UI contracts: {sum(1 for _, passed in dashboard_ui_checks if passed)}/{len(dashboard_ui_checks)} passed.")

for label, passed in gps_checks:
    if not passed:
        failures.append("GPS contract: " + label)
print(f"GPS source contracts: {sum(1 for _, passed in gps_checks if passed)}/{len(gps_checks)} passed.")

navigation_test = subprocess.run(["node", str(ROOT / "tools" / "test_delivery_navigation.js")], capture_output=True, text=True)
if navigation_test.returncode:
    failures.append("Sequential delivery navigation tests failed: " + navigation_test.stderr.strip())
else:
    print(navigation_test.stdout.strip())

api_test = subprocess.run(["node", str(ROOT / "tools" / "test_api_contract.js")], capture_output=True, text=True)
if api_test.returncode:
    failures.append("API contract tests failed: " + api_test.stderr.strip())
else:
    print(api_test.stdout.strip())

route_test = subprocess.run(["node", str(ROOT / "tools" / "test_route_optimizer.js")], capture_output=True, text=True)
if route_test.returncode:
    failures.append("Route optimizer tests failed: " + route_test.stderr.strip())
else:
    print(route_test.stdout.strip())

print(f"Checked {checked_pages} HTML pages and {checked_scripts} inline scripts.")
if failures:
    print("\n".join(f"FAIL: {x}" for x in failures))
    raise SystemExit(1)
print("Static validation passed.")
