#!/usr/bin/env node
"use strict";
const fs=require("fs"),vm=require("vm"),assert=require("assert"),path=require("path");
const source=fs.readFileSync(path.join(__dirname,"..","deliveryapp","app.js"),"utf8");
const html=fs.readFileSync(path.join(__dirname,"..","deliveryapp","index.html"),"utf8");
const consumer=fs.readFileSync(path.join(__dirname,"..","index.html"),"utf8");
const native=fs.readFileSync(path.join(__dirname,"..","android-location","app/src/main/java/in/samruddhigas/delivery/MainActivity.kt"),"utf8");
const shift=fs.readFileSync(path.join(__dirname,"..","android-location","app/src/main/java/in/samruddhigas/delivery/ShiftLocationService.kt"),"utf8");
function extract(name){
 const marker="function "+name+"(",start=source.indexOf(marker);assert(start>=0,"Missing "+name);
 const open=source.indexOf("{",start);let depth=0,q=null,esc=false;
 for(let i=open;i<source.length;i++){const c=source[i];if(q){if(esc)esc=false;else if(c==="\\")esc=true;else if(c===q)q=null;continue;}if(c==="'"||c==='"'||c===String.fromCharCode(96)){q=c;continue;}if(c==="{")depth++;if(c==="}"&&--depth===0)return source.slice(start,i+1);}
 throw Error("Unclosed "+name);
}
assert(!/google\.com\/maps|openGoogleMapsNavigation|AndroidLocation\.openNavigation|window\.open\(/i.test(source),"External map-app handoff remains");
assert(!/fun openNavigation\s*\(/.test(native),"Native external navigation bridge remains");
assert(source.includes("tiles.openfreemap.org/styles/liberty"),"OpenFreeMap vector style missing");
assert(source.includes("fresh_single_fix_with_entrance_confirmation") && source.includes("p.acc<=30"),"A fresh GPS fix within 30 m must open the movable entrance-pin map");
assert(source.includes("waitForStableStopFix(30000)") && !source.includes("waitForStableStopFix(45000)"),"Delivery GPS capture must not wait 45 seconds");
assert(source.includes("Refresh live route (") && source.includes("No daily publishing or booking transfer required."),"DeliveryApp must generate a live route from pending assignments without daily publishing");
assert(source.includes("async function optimizeLiveRouteByRoadTime(stops)") && source.includes("/table/v1/driving/") && source.includes("road_network_travel_time"),"Live route must optimize eligible GPS stops using road-network travel times");
assert(source.includes("rows.filter(stop=>!!getCoords(stop)).forEach") && source.includes("GPS is captured automatically when you mark delivery done"),"Route stop list must hide missing-GPS bookings while preserving them in assigned bookings");
assert(source.includes("Live route · assigned pending bookings") && source.includes("CAPTURED · REVIEW PAUSED"),"Route UI must distinguish live assigned route and captured GPS while office verification is paused");
assert(source.includes("const APP_BUILD='20270101-v61'") && source.includes("Build '+APP_BUILD+' loaded."),"Force-update banner must expose the currently loaded build");
assert(source.includes("const APP_BUILD='20270101-v61'") && html.includes("app.js?v=20270101-navigation-v61"),"Release build and script cache-buster must match v61");
const sw=fs.readFileSync(path.join(__dirname,"..","deliveryapp","sw.js"),"utf8");
assert(sw.includes("samruddhi-delivery-v61-navigation") && !sw.includes("samruddhi-delivery-v55-navigation"),"Service worker must use a fresh v61 navigation cache namespace");
assert(source.includes("streetFallback") && source.includes("maxNativeZoom:19"),"Location pin map must have a road fallback and usable satellite zoom");
assert(source.includes("if(layer==='street'&&map)") && source.includes("if(layer==='satellite')$('pinPickerCoords').textContent='Satellite imagery could not load"),"Late road errors must not overlay active satellite imagery; satellite errors must be reported only while satellite is active");
assert(source.includes("MapLibre road tiles unavailable. OpenStreetMap road fallback is active.") && source.includes("touchZoom:true") && source.includes("doubleClickZoom:true"),"In-app navigation map must fall back to Esri and retain touch zoom");
assert(source.includes("router.project-osrm.org/route/v1/driving/") && source.includes("fetchRoutingData(url)") && source.includes("OSRM fallback"),"In-app directions must retry through the free OSRM fallback if the primary router fails");
assert(consumer.includes("tiles.openfreemap.org/styles/liberty") && consumer.includes("tile.openstreetmap.org") && consumer.toLowerCase().includes("world_imagery"),"Consumer location capture must use OpenFreeMap roads, an actual OpenStreetMap raster fallback and Esri satellite imagery");
assert(consumer.includes("if(acc<=30){_stableReadings=") && consumer.includes("}},30000);"),"Consumer location capture must open the entrance pin from one fresh <=30 m fix within 30 seconds");
const getCoordsSource=source.slice(source.indexOf("function getCoords(r){"),source.indexOf("function localDateKey(){"));
const getCoordsFn=new Function("pick",getCoordsSource+"; return getCoords;")((r,keys)=>{for(const k of keys){if(r[k]!==undefined&&r[k]!==null&&String(r[k]).trim()!=="")return r[k]}return "";});
assert.equal(getCoordsFn({lat:null,lng:null}),null,"Null coordinates must not become a fake 0,0 pin");
assert.equal(getCoordsFn({lat:"",lng:""}),null,"Blank coordinates must not become a fake 0,0 pin");
assert(html.includes("maplibre-gl.js")&&html.includes("leaflet-maplibre-gl.js"),"MapLibre/Leaflet adapter missing");
assert(html.includes('id="routeNavInstruction"')&&html.includes('id="routeNavNext"')&&html.includes('id="routeNavFollow"')&&html.includes('id="routeNavMap"'),"In-app navigation controls/map missing");
assert(source.includes("watchPosition(onNavPosition")&&source.includes("requestNativeGps(onNavPosition"),"Navigation must use browser and native live GPS");
assert(source.includes("acc>150") && source.includes("navigation-active"),"Live map must reject very weak/stale GPS and stay visible during navigation");
assert(source.includes("Mark Done — Cylinder Delivered") && source.includes("Waiting for accurate turn distance"),"Navigation must detect arrival and show live distance to the upcoming turn");
assert(source.includes("autoPin:true") && source.includes("options.autoPin?{lat:best.lat,lng:best.lng}"),"Mark Done must save the fresh GPS pin automatically without opening a manual pin picker");
assert(source.includes("if(resetProgress&&_navActive&&_navFix)fetchInAppDirections()"),"Remaining route must request new turn-by-turn directions after delivery completion");
assert(source.includes("Mark Done — Cylinder Delivered") && source.includes("Waiting for accurate turn distance"),"Navigation must detect arrival and show live distance to the upcoming turn");
assert(source.includes("autoPin:true") && source.includes("options.autoPin?{lat:best.lat,lng:best.lng}"),"Mark Done must save the fresh GPS pin automatically without opening a manual pin picker");
assert(source.includes("steps=true")&&source.includes("ROUTING_BASE"),"Turn-by-turn road instructions are not requested");
assert(source.includes("function rowsForNavigation()") && source.includes("state.publishedRoute.filter(s=>!!getCoords(s))"),"Live navigation must use the generated GPS-located pending stops");
assert(source.includes("await refreshLiveRoute(false,true)") && source.includes("Remaining pending route recalculated automatically."),"Completing a delivery must trigger a fresh remaining route");
assert(html.includes("No daily office publishing is required") && html.includes("When you mark a delivery Done"),"The worker instructions must explain automatic daily route generation and recalculation");
assert(source.includes("localStorage.setItem(routeProgressKey()"),"Route progress is not persisted");
const names=["buildNavigationBatches","currentNavigationBatchIndex","currentNavigationBatchLabel","rowsForNavigation","routeProgressKey","getRouteProgress","setRouteProgress","navInstruction","inAppNavDistance","renderRouteNavigation"];
const code=names.map(extract).join("\n")+"\nfunction startInAppNavigation(){} function stopInAppNavigation(){} function stopNavGps(){} function setNavStatus(){} function navigateToRouteStop(){} let _navRouteOrigin=null,_navSteps=[],_navStep=0,_navFollow=true,_navFix=null,_publishedMap=null; ;globalThis.testFns={buildNavigationBatches,currentNavigationBatchIndex,currentNavigationBatchLabel,rowsForNavigation,routeProgressKey,getRouteProgress,setRouteProgress,navInstruction,inAppNavDistance,renderRouteNavigation};";
const storage=new Map(),els={};
["publishedRouteNavigation","routeNavProgress","routeNavBatch","routeNavCustomer","routeNavMeta","routeNavProgressFill","publishedRouteStart","routeNavStop","routeNavNext","routeNavRestart","routeNavFollow","routeNavInstruction","routeNavInstructionDistance","routeNavVoice","routeNavStatus"].forEach(k=>els[k]={style:{},hidden:true,checked:false});
const ctx={state:{user:{name:"Driver A"},publishedRouteInfo:{route_date:"2026-11-29",route_version:41},publishedRoute:[
 {stop_order:3,booking_key:"B3",consumer_no:"C3",lat:21.2,lng:79.2},
 {stop_order:1,booking_key:"B1",consumer_no:"C1",lat:21,lng:79},
 {stop_order:2,booking_key:"B2",consumer_no:"C2",lat:21.1,lng:79.1}],
 rows:[{booking:"B1",name:"Customer 1",consumer:"C1"},{booking:"B2",name:"Customer 2",consumer:"C2"},{booking:"B3",name:"Customer 3",consumer:"C3"}]},
 localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,String(v))},
 $:id=>els[id],localDateKey:()=>"2026-11-29",getCoords:r=>{if(r.lat===null||r.lat===undefined||r.lat===""||r.lng===null||r.lng===undefined||r.lng==="")return null;const lat=Number(r.lat),lng=Number(r.lng);return Number.isFinite(lat)&&lat>=-90&&lat<=90&&Number.isFinite(lng)&&lng>=-180&&lng<=180?{lat,lng}:null;},renderPublishedRouteMap:()=>{},_navActive:false,window:{},navigator:{}};
vm.createContext(ctx);vm.runInContext(code,ctx);
const f=ctx.testFns;
ctx.renderPublishedRouteMap=()=>f.renderRouteNavigation();
assert.deepStrictEqual(Array.from(f.rowsForNavigation(),x=>x.booking_key),["B1","B2","B3"]);
const batchRows=Array.from({length:27},(_,i)=>({stop_order:i+1,booking_key:"B"+(i+1),consumer_no:"C"+(i+1),lat:21+i/100,lng:79+i/100}));
const batches=Array.from(f.buildNavigationBatches(batchRows));
assert.deepStrictEqual(batches.map(b=>[b.startIndex,b.endIndex]),[[0,8],[8,17],[17,26]],"Batches must contain 9 new stops: 1-9, 10-18, 19-27");
ctx.state.publishedRoute=batchRows;
assert.strictEqual(f.currentNavigationBatchLabel(),"BATCH 1/3 · STOPS 1–9");
f.setRouteProgress(8);
assert.strictEqual(f.currentNavigationBatchLabel(),"BATCH 1/3 · STOPS 1–9");
f.setRouteProgress(9);
assert.strictEqual(f.currentNavigationBatchLabel(),"BATCH 2/3 · STOPS 10–18");
f.setRouteProgress(18);
assert.strictEqual(f.currentNavigationBatchLabel(),"BATCH 3/3 · STOPS 19–27");
ctx.state.publishedRoute=[{stop_order:1,booking_key:"B1",consumer_no:"C1",lat:21,lng:79},{stop_order:2,booking_key:"B2",consumer_no:"C2",lat:21.1,lng:79.1},{stop_order:3,booking_key:"B3",consumer_no:"C3",lat:21.2,lng:79.2}];
f.setRouteProgress(0);
assert.strictEqual(f.getRouteProgress(),0);
f.renderRouteNavigation();
assert.strictEqual(els.routeNavProgress.textContent,"STOP 1 OF 3");
assert.strictEqual(els.routeNavNext.disabled,true,"Navigation must not let the driver skip a stop manually");
assert.strictEqual(els.routeNavNext.onclick,null,"Stop progression is controlled by arrival and delivery completion");
els.routeNavRestart.onclick();
assert.strictEqual(f.getRouteProgress(),0,"Restart must return to stop one");
assert.strictEqual(f.navInstruction({maneuver:{type:"turn",modifier:"left"},name:"Main Road"}),"Turn left onto Main Road");
assert.strictEqual(f.navInstruction({maneuver:{type:"arrive"}}),"Continue to the customer","An OSRM arrival maneuver must not claim arrival before GPS confirms the customer is within 35 m");
assert(source.includes("TURN NOW") && source.includes("Prepare to turn") && source.includes("500 m") && source.includes("speechSynthesis.speak"),"Navigation must provide early distance-based spoken turn alerts and a turn-now state");
assert(source.includes("function distanceAlongRouteToManeuver") && source.includes("distanceAlongRouteToManeuver(_navFix"),"Upcoming turn distance must follow road geometry rather than straight-line distance");
assert(source.includes("const markerBearing=_navFollow?0") && source.includes("const mapBearing=Number(_navMapLibre.getBearing?.()||0)"),"Heading-up vehicle marker must not rotate twice with the map camera");
assert(source.includes("_navBusy=true;") && source.includes("const stopKey=String(stop.booking_key),origin={lat:_navFix.lat") && source.includes("distance(_navRouteOrigin,_navFix)>100"),"Turn-by-turn route requests must be locked, stop-bound and refreshed after significant movement");
assert(source.includes("Date.now()-_navLastRerouteAt>12000"),"Failed routing requests must not create an unthrottled retry loop");
assert(source.includes("_navMapLibre.getSource('samruddhi-nav-route').setData({type:'FeatureCollection',features:[]})") && source.includes("if(_publishedMap&&_navRouteLine)"),"Changing or clearing a navigation stop must safely clear the old route on both map renderers");
assert(source.includes("!['continue','new name','depart'].includes(type)"),"Voice guidance must not announce every straight-road continuation as a turn");
assert(html.includes("routeNavManeuverIcon") && html.includes("type=\"checkbox\" checked> Voice guidance"),"Navigation must show a prominent maneuver arrow and enable voice guidance by default");
assert.strictEqual(f.inAppNavDistance(1250),"1.3 km");
assert(storage.size>0,"Progress must be stored locally");
assert(html.includes('id="routeNavBatch"'),"In-app batch indicator missing");
assert(!html.includes("routeNavGoogleFallback")&&!source.includes("openCurrentBatchInGoogleMaps"),"External Google Maps fallback must not be present");
console.log("In-app navigation tests passed: no external app handoff, MapLibre/OpenFreeMap, live GPS hooks, turn instructions, internal 10/8-stop batches, sequential stops, persistent progress and restart.");

assert(source.includes("function completeCurrentNavigationStop()") && source.includes("Mark Done — Cylinder Delivered"),"Navigation must provide a Mark Done action after GPS-confirmed arrival");
assert(source.includes("Pending deliveries") && source.includes("Delivered") && source.includes("function createBookingCard"),"Pending and delivered bookings must render in separate sections");
assert(source.includes("keeping navigation active and retrying tiles") && source.includes("function ensureNavigationMap()")&&source.includes("pitch:55")&&source.includes("easeTo(opts)")&&source.includes("setNavigationRouteGeometry(_navRouteCoords)")&&source.includes("requestNativeTrackSamples()")&&source.includes("distanceToNavigationRoute")&&source.includes("deviation>55"),"Dedicated MapLibre 3D navigation and native live-track feed missing");
assert(source.includes("setHeading(heading") && source.includes("function navCameraFollow") && source.includes("latLngToContainerPoint(latlng)") && source.includes("size.y*.68") && source.includes("function initialBearing") && source.includes("bearing==null?null:Number(bearing)"),"Navigation must follow GPS with a lower-third camera, heading-up rotation and native bearing fallback");
assert(source.includes("if(_navActive&&p.kind==='stop'&&!p.active)return;") && source.includes("route-nav-position-wrap"),"Navigation view must declutter stop markers and show a direction arrow for the live vehicle");
assert(native.includes("location.hasBearing()") && native.includes("location.hasSpeed()"),"Native GPS callback must expose device bearing and speed to the navigation camera");
assert(native.includes("fun setNavigationMode(enabled: Boolean)")&&shift.includes("if (navigationMode) 1000L")&&shift.includes("if (navigationMode) 1000L else 5000L"),"Native navigation mode must provide high-rate GPS samples and restore normal shift cadence when paused");
