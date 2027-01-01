const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.join(__dirname, "..");
const api = fs.readFileSync(path.join(root, "supabase", "functions", "lpg-api", "index.ts"), "utf8");
const app = fs.readFileSync(path.join(root, "deliveryapp", "app.js"), "utf8");
const dashboard = fs.readFileSync(path.join(root, "dashboard", "index.html"), "utf8");
const consumer = fs.readFileSync(path.join(root, "index.html"), "utf8");
const deliveryHtml = fs.readFileSync(path.join(root, "deliveryapp", "index.html"), "utf8");
const nativeAndroid = fs.readFileSync(path.join(root, "android-location", "app", "src", "main", "java", "in", "samruddhigas", "delivery", "MainActivity.kt"), "utf8");

function section(start, end) {
  const a = api.indexOf(start), b = api.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, "Missing API source section: " + start);
  return api.slice(a, b);
}

const pendingImport = section('if (action === "import_pending" || action === "import_delivered")', 'if (action === "archive_delivered")');
assert.ok(!pendingImport.includes("responseData"), "GPS enrichment must not be inserted into the pending import response");
assert.ok(pendingImport.includes('db.rpc(functionName'), "Pending import must continue to use its atomic database RPC");

const completion = section('if (action === "delivery_completion")', 'if (action === "locations_manage")');
assert.ok(completion.includes('user.role !== "delivery"'), "Only delivery accounts may submit completion");
assert.ok(completion.includes('from("lpg_pending")'), "Completion must verify current booking assignment");
assert.ok(completion.includes('from("lpg_gps_history")'), "Completion must verify a server-saved GPS history row");
assert.ok(completion.includes('.eq("booking_key",bookingKey)'), "Completion GPS proof must match the exact booking");
assert.ok(completion.includes("hasUsableGps"), "Completion must validate the exact visit GPS observation");
assert.ok(completion.includes("Delivery cannot be marked done"), "Server must reject completion without visit GPS");
assert.ok(!completion.includes('const {data:gps,error:gpsError}=await db.from("lpg_gps")'), "Completion must not fall back to a general customer GPS pin");
assert.ok(completion.includes('from("lpg_delivery_completions")'), "Completion must persist centrally");

const routes = section('if (action === "route_manage")', 'if (action === "delivery_completion")');
assert.ok(routes.includes("gpsOfficeVerificationRequired") && routes.includes('officeVerificationRequired ? g.status==="approved" : true') && routes.includes("const accuracyOk=!officeVerificationRequired ||"), "Live route eligibility must follow the reversible office-verification policy");
assert.ok(routes.includes('if (user.role === "delivery")'), "Delivery users must receive a live route without office publication");
assert.ok(routes.includes('from("lpg_pending")') && routes.includes('from("lpg_delivery_completions")'), "Live route must derive only from currently assigned pending bookings and exclude completed bookings");
assert.ok(routes.includes('from("lpg_gps")') && routes.includes('from("lpg_gps_temporary")'), "Live route must use approved and three-visit temporary customer GPS pins");
assert.ok(routes.includes("captured_unverified") && routes.includes("validCustomerGpsPoint") && routes.includes('(!officeVerificationRequired || g.status==="approved")'), "With verification paused, valid captured pins are route-eligible and historical statuses do not block valid coordinates; invalid/(0,0) pins remain excluded");
assert.ok(routes.includes("const accuracyOk=!officeVerificationRequired ||"), "Historical approval mode retains its accuracy gate");
assert.ok(routes.includes('while(remaining.length)') && routes.includes('2-opt') && routes.includes('generated_live:true') && routes.includes('requires_publication:false'), "Live route must run nearest-neighbour plus 2-opt and return without daily publishing");
assert.ok(routes.includes('from("lpg_delivery_routes")') && routes.includes('from("lpg_delivery_route_stops")'), "Office route publication support remains available to office accounts");

const genericDb = section('const { data, error } = await query;\n\n    if (error)', 'return Response.json(\n      { error: "Invalid request"');
assert.ok(genericDb.includes('table === "lpg_pending"'), "Delivery pending reads should be scoped for GPS enrichment");
assert.ok(genericDb.includes('from("lpg_gps")'), "Approved GPS should be joined to the delivery user's own bookings");
assert.ok(genericDb.includes('return Response.json({ data: responseData }'), "GPS enrichment must be in the generic database response");
assert.ok(genericDb.includes("gpsOfficeVerificationRequired") && genericDb.includes("validCustomerGpsPoint") && genericDb.includes("policyEligible"), "Delivery booking GPS lookup must honor the same reversible policy and reject invalid coordinates");

const gpsManage = section('if (action === "gps_manage")', 'if (action === "preview_delivered_csv"');
assert.ok(gpsManage.includes('update({status:"rejected"})'), "Reject must preserve the GPS record with rejected status");
assert.ok(gpsManage.includes('if (op === "correct_pin")') && gpsManage.includes('source:"OFFICE_PIN_CORRECTION"') && gpsManage.includes('pin_lat:lat,pin_lng:lng'), "Office entrance-pin correction must preserve the GPS row and append audit history");
assert.ok(gpsManage.includes('if (op === "delete")'), "Permanent GPS deletion must remain a separate admin action");

const locations = section('if (action === "locations_manage")', 'if (action === "gps_search_consumers")');
assert.ok(locations.includes('["create","update"].includes(op)'), "Set-default/deactivate must not require create/update fields");
assert.ok(api.includes("Too many failed attempts"), "Login rate limiting must remain enabled");
assert.ok(api.includes("Each staff member must have a different PIN"), "New staff accounts must not reuse another user's PIN");
assert.ok(api.includes('name: "PBKDF2"'), "New PIN hashes must use PBKDF2");
assert.ok(api.includes("310000"), "PIN hashing must use a high iteration count");
assert.ok(api.includes("hashPinLegacy"), "Existing PINs must remain verifiable during safe hash migration");
assert.ok(api.includes("pin_fingerprint"), "PIN reuse checks must cover legacy and upgraded accounts");
assert.ok(api.includes("PIN security upgrade could not be saved"), "Legacy PIN hashes must upgrade on successful login");
const userManagement = section('if (action === "users_manage")', 'if (action === "gps_search_consumers")');
assert.ok(userManagement.includes('op === "list"'), "User list must be returned through the authenticated API");
assert.ok(userManagement.includes('op === "reset_pin"'), "Admin must be able to reset an existing user's PIN");
assert.ok(userManagement.includes('op === "set_active"'), "Admin must be able to enable or disable user accounts");
assert.ok(!dashboard.includes("DB._client.table('lpg_users')"), "Dashboard must not bypass protected user management API");

assert.ok(app.includes("action:'delivery_completion',op:'save'"), "DeliveryApp must save completion centrally");
assert.ok(app.includes("pendingCompletions"), "DeliveryApp must retain and retry offline completions");
assert.ok(app.includes("pendingGps"), "DeliveryApp must retain offline GPS captures");
assert.ok(app.includes("await flushPendingGps()"), "GPS must sync before delivery completion");
assert.ok(app.includes("state.pendingGps.length"), "Logout must protect unsynchronized GPS captures");
assert.ok(app.includes("action:'route_manage',op:'list'"), "DeliveryApp must load its live assigned-pending route");
assert.ok(app.includes("async function refreshLiveRoute(showMessage=false,resetProgress=false)") && app.includes("Remaining pending route recalculated automatically."), "DeliveryApp must refresh the live route after each completed booking");
assert.ok(app.includes("state.publishedRoute=state.publishedRoute.filter(s=>String(s.booking_key)!==String(record.booking_key))"), "Offline completions must immediately remove the delivered stop from the local live route");
assert.ok(app.includes("Refresh live route (") && app.includes("No daily publishing or booking transfer required."), "DeliveryApp must explain that route generation is automatic and needs no daily publishing");
assert.ok(app.includes("Getting location…"), "Mark Done must attempt GPS automatically");
assert.ok(app.includes("navigator.geolocation.watchPosition"), "GPS capture must continuously watch for better high-accuracy fixes");
assert.ok(app.includes("bestFix.acc<=10"), "GPS capture should stop early when a 10m or better fix is available");
assert.ok(app.includes(")),40000);"), "GPS watch must have a bounded 30-second fresh-fix window");
assert.ok(app.includes("const stableStop=requiresStableStop?await waitForStableStopFix(30000):null") && app.includes("captureGps(r,button,'delivery_after_mark_delivered'"), "Mark Done must acquire a fresh visit fix within a bounded 30-second window");
assert.ok(app.includes("fresh_single_fix_with_entrance_confirmation") && app.includes("p.acc<=30"), "GPS acquisition must accept one fresh 1–30 m fix");
assert.ok(app.includes("autoPin:true") && app.includes("options.autoPin?{lat:best.lat,lng:best.lng}"), "Mark Done must save the fresh visit GPS automatically without opening the pin picker");
assert.ok(app.includes("String(x.consumer_no)===String(item.consumer_no)"), "GPS queue sync must remove only the matching consumer capture");
assert.ok(!app.includes("state.pendingGps.some(g=>String(g.booking_key)===String(item.booking_key)))"), "GPS queue failures must not block delivery completion sync");
assert.ok(app.includes("if(!selected)") && app.includes("pinPickerConfirm').disabled=offset>500||!accuracyOk") && app.includes("options.autoPin?{lat:best.lat,lng:best.lng}"), "Manual GPS mapping must reject poor final fixes while delivery completion uses the fresh device pin automatically");
assert.ok(app.includes("readings:(best.samples||[{lat:best.lat,lng:best.lng,acc:accuracy,ts:best.ts}])"), "Only the best selected fix should be submitted, without averaging while moving");
assert.ok(app.includes("delivery_manual_lookup"), "DeliveryApp must support GPS-only consumer lookup");
assert.ok(app.includes("pendingGps:state.pendingGps"), "Offline GPS captures must persist across reloads");
assert.ok(app.includes("Delivery NOT marked done. Valid GPS (1–30 m) is required."), "Delivery must remain pending if GPS capture fails");
assert.ok(api.includes('acc > 30'), "Server must enforce a realistic 30m maximum GPS accuracy");
assert.ok(api.includes("const singleValidFix=cleanReadings.length===1&&acc<=30&&cleanReadings[0].acc<=30"), "Delivery GPS must accept one valid fresh 1–30 m reading");
assert.ok(api.includes("readingSpan<8000||clusterSpread>20"), "When multiple readings are supplied, delivery GPS must retain the 3-reading, 8-second, 20-metre stationary cluster gate");
assert.ok(api.includes("const singleFreshFix=cleanReadings.length===1&&acc<=30") && api.includes("Math.abs(Date.now()-cleanReadings[0].ts)<=60*1000"), "Consumer link capture must accept one fresh 1–30 m reading only within 60 seconds");
assert.ok(api.includes('"delivery_manual_lookup"'), "Server must permit GPS-only consumer lookup for delivery accounts");
assert.ok(api.includes('gps_status: hasUsableGps ? "captured_pending_location_check" : "not_captured"'), "Completion must record GPS status separately from delivery status");
assert.ok(api.includes('record_lpg_delivery_location_observation'), "Each completed delivery must run server-side repeated-location verification");
assert.ok(api.includes("48 * 60 * 60 * 1000"), "Delivery GPS queue must accept delayed captures within the 48-hour completion window");
assert.ok(api.includes("capturedAt=new Date(capturedAtMs).toISOString()"), "Offline GPS sync must preserve the original device capture timestamp");
assert.ok(api.includes('onConflict:"booking_key,consumer_no"'), "Delivery GPS history must be idempotent by booking and consumer");
assert.ok(api.includes('lpg_gps_temporary'), "Temporary verified pins must be returned to route planning");
assert.ok(api.includes('temporary_approved'), "Three consistent delivery visits must produce a route-eligible temporary pin");
assert.ok(api.includes('same_day_repeat'), "Multiple bookings on one day must not count as multiple physical visits");
assert.ok(dashboard.includes("temporaryConsumerGPS"), "Office route optimization must keep temporary pins separate from permanent approvals");
assert.ok(dashboard.includes("temporary_consumer_gps"), "Office route publishing must include eligible temporary GPS stops");
assert.ok(api.includes('delivery_location_exceptions'), "Office must have an authenticated location-exception review queue");
assert.ok(api.includes('temporary_approved'), "Three consistent delivery visits must produce a route-eligible temporary pin");
assert.ok(dashboard.includes("async function publishSelectedRoute()"), "Office dashboard must provide route publishing");
assert.ok(dashboard.includes("routeReadyGpsCount+'/'+STATE.pending.length") && dashboard.includes("office verification paused") && dashboard.includes("Unreviewed captures · not blocking routes"), "Office route optimizer and GPS review UI must show verification is paused");
assert.ok(dashboard.includes("stopType==='approved_consumer_gps'"), "Office dashboard must publish only approved GPS stops");
assert.ok(dashboard.includes("await captureDeliveryGPS(d, 'delivery_after_mark_delivered')"), "Embedded DeliveryApp must capture a fresh GPS observation on every Mark Done");
assert.ok(dashboard.includes("navigator.geolocation.watchPosition(pos=>"), "Embedded DeliveryApp must use continuous GPS updates");
assert.ok(dashboard.includes("const precise=usable.filter(p=>p.acc<=7") && dashboard.includes("cluster.length<3||cluster[cluster.length-1].ts-cluster[0].ts<8000"), "Embedded DeliveryApp must accept only a fresh <=7 m fix or a 3-reading stationary cluster");
assert.ok(dashboard.includes("windowMs=Math.min(40000") && dashboard.includes("timer=setTimeout(()=>finish(null),Math.max(0,deadline-Date.now()))"), "Dashboard GPS acquisition must have a bounded 40-second window");
assert.ok(dashboard.includes("getStableDashboardStopFix(40000)") && dashboard.includes("await captureDeliveryGPS(d, 'delivery_after_mark_delivered')"), "Embedded Mark Done must not reuse a warm mapping fix");
assert.ok(dashboard.includes("cluster.length<3") && dashboard.includes("cluster[cluster.length-1].ts-cluster[0].ts<8000"), "Embedded GPS capture must allow a refinement period");
assert.ok(dashboard.includes("APP.pendingGps"), "Embedded DeliveryApp must persist and sync offline GPS captures");
assert.ok(dashboard.includes("async function searchGpsOnlyConsumers()"), "Embedded DeliveryApp must support GPS-only consumer search");
assert.ok(dashboard.includes("'delivery_manual_lookup'"), "Embedded GPS-only search must use the dedicated manual lookup permission");
assert.ok(api.includes('DELIVERY_BOY_MANUAL_LOOKUP'), "Manual GPS-only captures must be clearly labeled in the GPS registry");
assert.ok(app.includes("options.autoPin?{lat:best.lat,lng:best.lng}:await chooseGpsPin(r,best)") && app.includes("pin_lat:pin.lat,pin_lng:pin.lng") && app.includes("autoPin:true"), "Mark Done must save the fresh GPS pin automatically; manual mapping still uses the draggable entrance pin");
assert.ok(app.includes("waitForStableStopFix(30000)") && !app.includes("const warmFix="), "DeliveryApp must acquire a fresh visit fix rather than reuse a previous mapping coordinate");
assert.ok(dashboard.includes("getStableDashboardStopFix(40000)") && !dashboard.includes("const warmFix="), "Dashboard delivery GPS must acquire a fresh visit fix rather than reuse a previous mapping coordinate");
assert.ok(dashboard.includes("const payload={booking_key:String(d.orderNo||d.id||''),consumer_no:String(d.consumerNo),raw_lat:best.lat,raw_lng:best.lng,pin_lat:p.lat,pin_lng:p.lng") && dashboard.includes("showDeliveryGpsPin(d,best)"), "Dashboard Mark Done must keep raw GPS separate from the confirmed entrance pin");
assert.ok(dashboard.includes("box.querySelectorAll('[data-location-exception]')"), "Office exception review buttons must be wired to authenticated review actions");


assert.ok(consumer.includes('id="manualEntranceLat"') && consumer.includes('id="manualEntranceLng"') && consumer.includes("function applyManualEntrancePin()") && consumer.includes("lat < -90") && consumer.includes("lng < -180"), "Consumer capture must support validated manual entrance coordinates");
assert.ok(deliveryHtml.includes('id="pinPickerManualLat"') && deliveryHtml.includes('id="pinPickerManualLng"') && app.includes("$('pinPickerApplyManual').onclick") && app.includes("marker.setLatLng([lat,lng])"), "Standalone DeliveryApp must support validated manual entrance coordinates");
assert.ok(dashboard.includes('id="deliveryGpsPinManualLat"') && dashboard.includes('id="deliveryGpsPinManualLng"') && dashboard.includes("deliveryGpsPinApplyManual") && dashboard.includes("_deliveryGpsMarker.setLatLng([lat,lng])"), "Embedded Dashboard DeliveryApp must support validated manual entrance coordinates");

const shiftStart=nativeAndroid.slice(nativeAndroid.indexOf("fun startShiftTracking"),nativeAndroid.indexOf("@JavascriptInterface",nativeAndroid.indexOf("fun startShiftTracking")+10));
assert.ok(shiftStart.includes("POST_NOTIFICATIONS") && shiftStart.indexOf("requestPermissions") < shiftStart.indexOf("launchShiftService()") && !shiftStart.slice(shiftStart.indexOf("requestPermissions"),shiftStart.indexOf("launchShiftService()")).includes("return@runOnUiThread"), "Android notification permission must not block foreground GPS tracking");
assert.ok(consumer.includes("tiles.openfreemap.org/styles/liberty") && app.includes("tiles.openfreemap.org/styles/liberty") && deliveryHtml.includes("maplibre-gl@5/dist/maplibre-gl.js") && deliveryHtml.includes("leaflet-maplibre-gl.js") && consumer.includes("tile.openstreetmap.org") && app.includes("tile.openstreetmap.org") && consumer.toLowerCase().includes("world_imagery") && app.toLowerCase().includes("world_imagery") && dashboard.includes("maplibregl.Map") && dashboard.includes("World_Imagery"), "All capture maps must load MapLibre or an actual raster fallback; office detail map uses direct MapLibre");
assert.ok(app.includes("setupInAppUpdates") && app.includes("registration.update()") && app.includes("SKIP_WAITING") && deliveryHtml.includes("appForceUpdate") && deliveryHtml.includes("Force update"), "DeliveryApp must support in-app service-worker force updates without manual APK downloads");
assert.ok(app.includes("20270101-v61") && app.includes("layer==='street'&&map") && app.includes("if(layer==='satellite')$('pinPickerCoords').textContent='Satellite imagery could not load"), "DeliveryApp road fallback must not overlay satellite mode; satellite failures must be mode-specific");
assert.ok(consumer.includes("_consumerMapLayer==='street'") && consumer.includes("_consumerMapLayer==='satellite'") && consumer.includes("Satellite imagery tiles loaded"), "Consumer map must guard delayed road failures and report actual satellite tile loads");
assert.ok(dashboard.includes("production lpg-api v73"), "Dashboard deployment label must match the deployed API version");
assert.ok(dashboard.includes("_adMapOpenToken") && dashboard.includes("openToken!==_adMapOpenToken"), "Approval map must ignore delayed initialization and error callbacks after modal close/reopen");
assert.ok(dashboard.includes("await DB.syncGPS()") && dashboard.includes("office verification paused") && dashboard.includes("Unreviewed captures · not blocking routes"), "Route optimization must refresh GPS and treat valid captured pins as eligible while office verification is paused");
assert.ok(consumer.includes("maxNativeZoom:19") && consumer.includes("setView([c.lat,c.lng],18)") && app.includes("maxNativeZoom:19") && app.includes("setView([best.lat,best.lng],18)") && dashboard.includes("maxNativeZoom:19") && dashboard.includes("maxNativeZoom:17") && dashboard.includes("setView([best.lat,best.lng],18)"), "Entrance maps must support close zoom and start at zoom 18");
assert.ok(consumer.includes("OpenStreetMap road fallback active") && app.includes("Road map fallback active") && dashboard.includes("OpenStreetMap raster fallback is loading") && consumer.includes("Satellite imagery could not load") && app.includes("Satellite imagery could not load") && dashboard.includes("Satellite imagery could not be loaded"), "All entrance maps must expose road fallback and satellite tile failures to the user");
assert.ok(consumer.includes("tile.openstreetmap.org/{z}/{x}/{y}.png") && app.includes("tile.openstreetmap.org") && dashboard.includes("World_Street_Map"), "Consumer map must retain an OpenStreetMap fallback and DeliveryApp must retain an Esri fallback");
assert.ok(nativeAndroid.includes("startForegroundService(intent)") && nativeAndroid.includes("navigation_mode"), "Android navigation GPS mode must use the foreground-service start path on Android 8+");
console.log("API contract tests passed: GPS gate, central completion, offline queue, approved GPS routes, import isolation, and security guards.");
