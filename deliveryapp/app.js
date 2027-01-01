'use strict';
const APP_BUILD='20270101-v61';
const API_URL='https://uggqsvgxjhvdfkddqzyh.supabase.co/functions/v1/lpg-api';
const PUBLISHABLE_KEY='sb_publishable_gvys5Rb8ugEbQrBk2unNQQ_6ZmJSV4q';
const $=id=>document.getElementById(id);
const state={token:null,user:null,tokenExpires:0,rows:[],done:new Set(),gpsCaptured:new Set(),pendingCompletions:[],pendingGps:[],sortMode:'assigned',depot:null,publishedRoute:[],publishedRouteInfo:null,selected:null,pinPickerCancel:null};
let _gpsFix=null,_gpsWatchId=null,_trackSyncTimer=null,_trackSyncBusy=false;
const trackSessionKey='samruddhi_delivery_track_session_v1';
const trackOwnerKey='samruddhi_delivery_track_owner_v1';
const browserTrackQueueKey='samruddhi_delivery_browser_track_queue_v1';
let _trackSessionId=localStorage.getItem(trackSessionKey)||'';
let _browserTrackSamples=(()=>{try{return JSON.parse(localStorage.getItem(browserTrackQueueKey)||'[]').filter(p=>p&&Number.isFinite(Number(p.lat))&&Number.isFinite(Number(p.lng))&&Number.isFinite(Number(p.accuracy_m))&&Number.isFinite(Number(p.captured_at)));}catch(_){return [];}})();
let _browserLastTrackAt=0;
function getTrackSessionId(){
 const owner=state.user?.name||'';
 if(!_trackSessionId||localStorage.getItem(trackOwnerKey)!==owner){
  _trackSessionId=(crypto.randomUUID?crypto.randomUUID():('xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return(c==='x'?r:(r&3|8)).toString(16)})));
  localStorage.setItem(trackSessionKey,_trackSessionId);
  localStorage.setItem(trackOwnerKey,owner);
 }
 return _trackSessionId;
}
function requestNativeTrackSamples(){
 return new Promise(resolve=>{
  if(!window.AndroidLocation||typeof window.AndroidLocation.getTrackSamples!=='function'){resolve([]);return;}
  const id='track_'+Date.now()+'_'+Math.random().toString(36).slice(2,8);
  window.__nativeTrackCallbacks=window.__nativeTrackCallbacks||{};
  window.__nativeTrackCallbacks[id]=raw=>{delete window.__nativeTrackCallbacks[id];try{resolve(JSON.parse(raw||'[]'));}catch(_){resolve([]);}};
  try{window.AndroidLocation.getTrackSamples(id);setTimeout(()=>{if(window.__nativeTrackCallbacks[id]){delete window.__nativeTrackCallbacks[id];resolve([]);}},2500);}catch(_){delete window.__nativeTrackCallbacks[id];resolve([]);}
 });
}
function requestNativePendingSamples(){
 return new Promise(resolve=>{
  if(!window.AndroidLocation||typeof window.AndroidLocation.getPendingTrackSamples!=='function'){resolve([]);return;}
  const id='pending_'+Date.now()+'_'+Math.random().toString(36).slice(2,8);
  window.__nativeTrackCallbacks=window.__nativeTrackCallbacks||{};
  window.__nativeTrackCallbacks[id]=raw=>{delete window.__nativeTrackCallbacks[id];try{resolve(JSON.parse(raw||'[]'));}catch(_){resolve([]);}};
  try{window.AndroidLocation.getPendingTrackSamples(id);setTimeout(()=>{if(window.__nativeTrackCallbacks[id]){delete window.__nativeTrackCallbacks[id];resolve([]);}},2500);}catch(_){delete window.__nativeTrackCallbacks[id];resolve([]);}
 });
}
async function syncNativeTrackSamples(){
 if(_trackSyncBusy||!state.token)return;
 _trackSyncBusy=true;
 try{
  const sessionId=getTrackSessionId(),owner=state.user?.name||'';
  const nativeAvailable=!!(window.AndroidLocation&&typeof window.AndroidLocation.getPendingTrackSamples==='function');
  const nativeSamples=nativeAvailable?(await requestNativePendingSamples()).slice(0,80):[];
  if(nativeSamples.length){
   const points=nativeSamples.map(p=>({lat:Number(p.lat),lng:Number(p.lng),accuracy_m:Number(p.accuracy_m),captured_at:new Date(Number(p.captured_at)).toISOString(),
    speed_mps:p.speed_mps==null?null:Number(p.speed_mps),bearing_deg:p.bearing_deg==null?null:Number(p.bearing_deg),provider:String(p.provider||'fused')}));
   const result=await api({action:'delivery_track',op:'append',track_session_id:sessionId,source:'android_foreground',points});
   if(result.success&&typeof window.AndroidLocation.ackTrackSamples==='function')window.AndroidLocation.ackTrackSamples(nativeSamples.length);
  }
  const browserSamples=_browserTrackSamples.filter(p=>p.owner===owner&&p.track_session_id===sessionId).slice(0,100);
  if(browserSamples.length){
   const points=browserSamples.map(p=>({lat:Number(p.lat),lng:Number(p.lng),accuracy_m:Number(p.accuracy_m),captured_at:new Date(Number(p.captured_at)).toISOString(),
    speed_mps:p.speed_mps==null?null:Number(p.speed_mps),bearing_deg:p.bearing_deg==null?null:Number(p.bearing_deg),provider:String(p.provider||'browser_geolocation')}));
   const result=await api({action:'delivery_track',op:'append',track_session_id:sessionId,source:'browser_watch',points});
   if(result.success){
    const sent=new Set(browserSamples.map(p=>String(p.captured_at)));
    _browserTrackSamples=_browserTrackSamples.filter(p=>!(p.owner===owner&&p.track_session_id===sessionId&&sent.has(String(p.captured_at))));
    try{localStorage.setItem(browserTrackQueueKey,JSON.stringify(_browserTrackSamples));}catch(_){}
   }
  }
 }catch(err){console.warn('Shift GPS sync will retry:',err.message||err);}
 finally{_trackSyncBusy=false;}
}
const storeKey='samruddhi_delivery_v2';
const sessionKey='samruddhi_delivery_session_v1';
function today(){return new Intl.DateTimeFormat('en-IN',{weekday:'long',day:'2-digit',month:'short',year:'numeric'}).format(new Date())}
function setNetwork(){const el=$('network');if(navigator.onLine){el.textContent='Online';el.className='net-pill online'}else{el.textContent='Offline';el.className='net-pill offline'}}
window.addEventListener('online',()=>{setNetwork();flushPendingCompletions()});window.addEventListener('offline',setNetwork);setNetwork();$('todayText').textContent=today();
function restore(){
 try{
  const saved=JSON.parse(localStorage.getItem(storeKey)||'{}');
  if(Array.isArray(saved.done))state.done=new Set(saved.done);if(Array.isArray(saved.gpsCaptured))state.gpsCaptured=new Set(saved.gpsCaptured);if(Array.isArray(saved.pendingCompletions))state.pendingCompletions=saved.pendingCompletions;if(Array.isArray(saved.pendingGps))state.pendingGps=saved.pendingGps;state.pendingGps.forEach(x=>{if(x.booking_key)state.gpsCaptured.add('booking:'+String(x.booking_key))});
  // Keep the signed session token in sessionStorage only, not long-lived localStorage.
  const session=JSON.parse(sessionStorage.getItem(sessionKey)||'{}');
  localStorage.setItem(storeKey,JSON.stringify({done:[...state.done],gpsCaptured:[...state.gpsCaptured],pendingCompletions:state.pendingCompletions,pendingGps:state.pendingGps}));
  if(session.user&&session.token&&Number(session.expires)>Date.now()&&session.user.role==='delivery'){
   state.user=session.user;state.token=session.token;state.tokenExpires=Number(session.expires);showHome();startGPSWatch();loadBookings(false);
  }else{sessionStorage.removeItem(sessionKey)}
 }catch{sessionStorage.removeItem(sessionKey)}
}
function persist(){
 localStorage.setItem(storeKey,JSON.stringify({done:[...state.done],gpsCaptured:[...state.gpsCaptured],pendingCompletions:state.pendingCompletions,pendingGps:state.pendingGps}));
 if(state.token&&state.user&&state.tokenExpires>Date.now())sessionStorage.setItem(sessionKey,JSON.stringify({token:state.token,user:state.user,expires:state.tokenExpires}));
 else sessionStorage.removeItem(sessionKey);
}
async function api(body,token=state.token){const headers={'Content-Type':'application/json','apikey':PUBLISHABLE_KEY};if(token)headers['x-session-token']=token;const response=await fetch(API_URL,{method:'POST',headers,body:JSON.stringify(body)});let data;try{data=await response.json()}catch{throw new Error(`Server returned HTTP ${response.status}`)}if(!response.ok)throw new Error(data.error||`HTTP ${response.status}`);if(data.error)throw new Error(data.error);return data}
$('loginForm').addEventListener('submit',async e=>{e.preventDefault();$('loginError').textContent='';const btn=e.submitter;btn.disabled=true;btn.textContent='Signing in…';try{const result=await api({action:'login',name:$('username').value.trim(),pin:$('pin').value},null);if(!result.token||!result.user)throw new Error('Login response was incomplete');if(result.user.role!=='delivery')throw new Error('This app is only for delivery accounts. Office accounts should use the Dashboard.');state.token=result.token;state.user=result.user;state.tokenExpires=Date.now()+Number(result.expiresIn||28800)*1000;getTrackSessionId();persist();showHome();startGPSWatch();await loadBookings(true)}catch(err){$('loginError').textContent=err.message||'Login failed'}finally{btn.disabled=false;btn.textContent='Sign in'}});
function showHome(){$('loginView').hidden=true;$('homeView').hidden=false;$('welcome').textContent=`Hello, ${state.user.name}`;startGPSWatch()}
$('logoutBtn').onclick=async()=>{if(state.token&&window.AndroidLocation&&typeof window.AndroidLocation.getPendingTrackSamples==='function'){for(let i=0;i<50;i++){const before=await requestNativePendingSamples();if(!before.length)break;await syncNativeTrackSamples();const after=await requestNativePendingSamples();if(after.length>=before.length)break;}const waiting=await requestNativePendingSamples();if(waiting.length){alert('Shift GPS points are still waiting to sync. Reconnect to the internet before ending the shift so the location history is not lost.');return;}}const activeBrowserCount=_browserTrackSamples.filter(p=>p.owner===(state.user?.name||'')&&p.track_session_id===getTrackSessionId()).length;if(activeBrowserCount){if(!navigator.onLine){alert('Shift GPS points are waiting to sync. Reconnect before ending the shift.');return;}for(let i=0;i<50&&_browserTrackSamples.some(p=>p.owner===(state.user?.name||'')&&p.track_session_id===getTrackSessionId());i++)await syncNativeTrackSamples();if(_browserTrackSamples.some(p=>p.owner===(state.user?.name||'')&&p.track_session_id===getTrackSessionId())){alert('Shift GPS points are still waiting to sync. Keep the app signed in and reconnect before ending the shift.');return;}}if(state.pendingCompletions.length||state.pendingGps.length){if(!navigator.onLine){alert('There are GPS or delivery updates waiting to sync. Reconnect to the internet before logging out.');return}await flushPendingCompletions();if(state.pendingCompletions.length||state.pendingGps.length){alert('Some GPS or delivery updates could not sync. Keep this app signed in and contact the office before logging out.');return}}stopGPSWatch();if(window.AndroidLocation&&typeof window.AndroidLocation.clearTrackSamples==='function'){try{window.AndroidLocation.clearTrackSamples();}catch(_){}}_browserTrackSamples=_browserTrackSamples.filter(p=>!(p.owner===(state.user?.name||'')&&p.track_session_id===getTrackSessionId()));try{localStorage.setItem(browserTrackQueueKey,JSON.stringify(_browserTrackSamples));}catch(_){}if(window.AndroidLocation&&typeof window.AndroidLocation.stopShiftTracking==='function'){try{window.AndroidLocation.stopShiftTracking();}catch(_){}}state.token=null;state.user=null;state.tokenExpires=0;_trackSessionId='';localStorage.removeItem(trackSessionKey);localStorage.removeItem(trackOwnerKey);state.rows=[];state.done.clear();state.gpsCaptured.clear();state.publishedRoute=[];state.publishedRouteInfo=null;state.depot=null;state.sortMode='assigned';state.pendingCompletions=[];state.pendingGps=[];sessionStorage.removeItem(sessionKey);localStorage.removeItem(storeKey);$('homeView').hidden=true;$('loginView').hidden=false;$('pin').value=''};
$('refreshBtn').onclick=()=>loadBookings(true);$('sortBtn').disabled=true;$('sortBtn').textContent='Loading office route…';$('sortBtn').onclick=()=>refreshLiveRoute(true,true);$('search').addEventListener('input',render);
$('gpsSearchBtn').onclick=searchGpsConsumers;
$('gpsSearch').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();searchGpsConsumers()}});
async function searchGpsConsumers(){
 const q=$('gpsSearch').value.trim(),box=$('gpsSearchResults');
 if(!q){box.textContent='Enter consumer number or customer name.';return}
 $('gpsSearchBtn').disabled=true;$('gpsSearchBtn').textContent='Searching…';box.textContent='Searching consumer master…';
 try{
  const result=await api({action:'gps_search_consumers',q});
  const rows=Array.isArray(result.data)?result.data:[];
  box.replaceChildren();
  if(!rows.length){box.textContent='No consumer found. Check the number or spelling.';return}
  rows.forEach(c=>{
   const card=document.createElement('div');card.className='gps-search-result';
   const title=document.createElement('b');title.textContent=c.consumer_name||'Consumer';
   const sub=document.createElement('span');sub.textContent='Consumer '+c.consumer_no+' · '+(c.area||'Area unavailable');
   const addr=document.createElement('small');addr.textContent=c.address||'Address unavailable';
   const btn=document.createElement('button');btn.className='secondary';btn.textContent='Capture GPS only';
   btn.onclick=()=>{const r={consumer:String(c.consumer_no),name:String(c.consumer_name||'Consumer'),area:String(c.area||''),address:String(c.address||''),phone:String(c.mobile||''),booking:'',qty:'',raw:{},manualGpsLookup:true};openDetail(r)};
   card.append(title,sub,addr,btn);box.append(card);
  });
 }catch(err){box.textContent=err.message||'Consumer search failed.'}
 finally{$('gpsSearchBtn').disabled=false;$('gpsSearchBtn').textContent='Search consumer'}
}
function pick(row,keys){for(const k of keys){if(row[k]!==undefined&&row[k]!==null&&String(row[k]).trim()!=='')return row[k]}return ''}
function rowNormalize(r){const consumer=pick(r,['consumer_no','consumer_number','consumerNo','consumer']);const name=pick(r,['consumer_name','name','customer_name']);const area=pick(r,['area','delivery_area','deliveryArea']);const address=pick(r,['address','consumer_address','consumerAddress']);const phone=pick(r,['mobile','mobile_no','phone','mobile_number']);const booking=pick(r,['booking_no','booking_number','bookingNo','order_no','order_number','id']);const qty=pick(r,['qty','quantity','order_quantity','cylinder_qty']);return {raw:r,consumer:String(consumer||''),name:String(name||'Customer'),area:String(area||''),address:String(address||''),phone:String(phone||''),booking:String(booking||''),qty:String(qty||'')}}
async function loadBookings(showMessage=true){if(!state.token)return;const btn=$('refreshBtn');btn.disabled=true;btn.textContent='Loading…';$('message').textContent='Fetching your assigned bookings from server…';try{let rows=[],offset=0;for(let page=0;page<15;page++){const result=await api({action:'db',table:'lpg_pending',op:'select',limit:1000,offset,orderBy:'consumer_no'});const chunk=Array.isArray(result.data)?result.data:[];rows.push(...chunk);if(chunk.length<1000)break;offset+=chunk.length}const normalized=rows.map(rowNormalize);state.rows=normalized;normalized.forEach((r,i)=>{if(r.raw.lat!=null&&r.raw.lng!=null&&Number.isFinite(Number(r.raw.lat))&&Number.isFinite(Number(r.raw.lng)))state.gpsCaptured.add(completionKey(r,i))});sessionStorage.setItem('samruddhi_delivery_bookings_v1',JSON.stringify(rows));try{const completed=await api({action:'delivery_completion',op:'list'});const serverKeys=new Set((completed.data||[]).map(x=>'booking:'+String(x.booking_key)));for(const r of normalized){const key=completionKey(r,state.rows.indexOf(r));if(serverKeys.has(key))state.done.add(key)} }catch(syncErr){$('message').textContent='Bookings loaded; central completion status could not be refreshed: '+syncErr.message}try{const savedLocations=await api({action:'locations_manage',op:'list'});state.depot=(savedLocations.locations||[]).find(x=>x.is_default)|| (savedLocations.locations||[]).find(x=>x.kind==='depot')||null}catch(_){state.depot=null}try{await refreshLiveRoute(false,false);}catch(routeErr){state.publishedRoute=[];state.publishedRouteInfo=null;state.sortMode='assigned';console.warn('Could not generate live route from assigned pending bookings',routeErr)}updateRouteControl();await flushPendingCompletions();persist();$('message').textContent=showMessage?`Updated ${state.rows.length} assigned booking(s). Live route: ${state.publishedRouteInfo?.gps_stop_count||0} GPS stops; ${state.publishedRouteInfo?.missing_gps_count||0} need GPS.`:`${state.rows.length} booking(s) loaded.`;render()}catch(err){$('message').textContent=err.message;if(!state.rows.length){try{const cached=JSON.parse(sessionStorage.getItem('samruddhi_delivery_bookings_v1')||'[]');if(Array.isArray(cached)&&cached.length){state.rows=cached.map(rowNormalize);$('message').textContent='Offline mode · showing the last bookings loaded in this app session. New changes will sync when online.';render()}else $('bookingList').innerHTML='<div class="empty error-card">Could not load assigned bookings. Connect to the internet and refresh. Any queued delivery updates remain saved on this phone.</div>'}catch(_){$('bookingList').innerHTML='<div class="empty error-card">Could not load assigned bookings. Connect to the internet and refresh.</div>'}}if(/Session expired|invalid|expired/i.test(err.message)){$('message').textContent='Session expired. Please log in again.';state.token=null;state.user=null;state.tokenExpires=0;sessionStorage.removeItem(sessionKey);localStorage.setItem(storeKey,JSON.stringify({done:[...state.done],gpsCaptured:[...state.gpsCaptured]}));$('homeView').hidden=true;$('loginView').hidden=false;$('loginError').textContent='Your session expired. Please sign in again.'}}finally{btn.disabled=false;btn.textContent='↻ Refresh bookings'}}
function startGPSWatch(){
 if(window.AndroidLocation&&typeof window.AndroidLocation.startShiftTracking==='function'){try{window.AndroidLocation.startShiftTracking(state.user.name,getTrackSessionId());}catch(e){console.warn('Native shift tracking unavailable',e);}}
 if(!_trackSyncTimer)_trackSyncTimer=setInterval(syncNativeTrackSamples,20000);
 if(!navigator.geolocation||_gpsWatchId!==null)return;
 try{
  _gpsWatchId=navigator.geolocation.watchPosition(pos=>{
   const c=pos.coords,acc=Number(c.accuracy),ts=Number(pos.timestamp)||Date.now();
   if(!Number.isFinite(acc)||acc<=0||acc>1000||Date.now()-ts>15000)return;
   const fix={lat:Number(c.latitude),lng:Number(c.longitude),acc,ts};
   if(!Number.isFinite(fix.lat)||fix.lat < -90||fix.lat>90||!Number.isFinite(fix.lng)||fix.lng < -180||fix.lng>180||ts>Date.now()+5000||Date.now()-ts>10000)return;
   if(!_gpsFix||fix.acc<=_gpsFix.acc||Date.now()-_gpsFix.ts>10000)_gpsFix=fix;
   // Browser-only fallback: maintain a bounded, offline-safe shift trail.
   if(ts-_browserLastTrackAt>=5000){
    const sample={lat:fix.lat,lng:fix.lng,accuracy_m:acc,captured_at:ts,speed_mps:c.speed==null?null:Number(c.speed),bearing_deg:c.heading==null?null:Number(c.heading),provider:'browser_geolocation',owner:state.user?.name||'',track_session_id:getTrackSessionId()};
    _browserTrackSamples.push(sample);if(_browserTrackSamples.length>3000)_browserTrackSamples=_browserTrackSamples.slice(-3000);
    _browserLastTrackAt=ts;try{localStorage.setItem(browserTrackQueueKey,JSON.stringify(_browserTrackSamples));}catch(_){}
   }
  },()=>{}, {enableHighAccuracy:true,maximumAge:3000,timeout:12000});
 }catch(_){_gpsWatchId=null;}
}
function stopGPSWatch(){if(_gpsWatchId!==null&&navigator.geolocation){navigator.geolocation.clearWatch(_gpsWatchId);_gpsWatchId=null;}if(_trackSyncTimer){clearInterval(_trackSyncTimer);_trackSyncTimer=null;}_gpsFix=null;}
async function getStableStopFix(){
 const nativeSamples=await requestNativeTrackSamples();
 const now=Date.now(),owner=state.user?.name||'',session=getTrackSessionId();
 const browserSamples=_browserTrackSamples.filter(p=>p.owner===owner&&p.track_session_id===session);
 for(const samples of [nativeSamples,browserSamples]){
  const usable=samples.map(p=>({lat:Number(p.lat),lng:Number(p.lng),acc:Number(p.accuracy_m),ts:Number(p.captured_at),speed:p.speed_mps==null?null:Number(p.speed_mps)}))
   .filter(p=>Number.isFinite(p.lat)&&p.lat>=-90&&p.lat<=90&&Number.isFinite(p.lng)&&p.lng>=-180&&p.lng<=180&&p.acc>0&&p.acc<=30&&p.ts<=now+5000&&now-p.ts<=90000&&(p.speed===null||p.speed<=2.5))
   .sort((a,b)=>a.ts-b.ts).slice(-12);
  if(usable.length<3||usable[usable.length-1].ts-usable[0].ts<8000)continue;
  const anchor=usable[usable.length-1],cluster=usable.filter(p=>distance(anchor,p)<=20&&anchor.ts-p.ts<=30000);
  if(cluster.length<3||cluster[cluster.length-1].ts-cluster[0].ts<8000)continue;
  const best=cluster.reduce((a,b)=>b.acc<a.acc?b:a);
  return {lat:best.lat,lng:best.lng,acc:best.acc,ts:best.ts,source:'stationary_shift_cluster',sampleCount:cluster.length,samples:cluster.map(p=>({lat:p.lat,lng:p.lng,acc:p.acc,ts:p.ts}))};
 }
 return null;
}
async function waitForStableStopFix(timeoutMs=45000){
 // Foreground capture must work in ordinary Android browsers as well as the native wrapper.
 const deadline=Date.now()+timeoutMs,readings=[];
 const diag={browserAvailable:!!navigator.geolocation,nativeAvailable:!!(window.AndroidLocation&&typeof window.AndroidLocation.getCurrentLocation==='function'),
  permission:'unknown',callbacks:0,eligible:0,bestAccuracy:null,lastError:'',rejectedAccuracy:0,rejectedSpeed:0};
 window.__lastSamruddhiGpsDiagnostics=diag;
 try{if(navigator.permissions?.query){const p=await navigator.permissions.query({name:'geolocation'});diag.permission=p.state;}}catch(_){}
 let watchId=null,nativeTimer=null,poll=null,timeout=null,finished=false;
 const addPosition=pos=>{
  if(finished||!pos||!pos.coords)return;
  diag.callbacks++;
  const c=pos.coords,acc=Number(c.accuracy),ts=Number(pos.timestamp)||Date.now();
  const lat=Number(c.latitude),lng=Number(c.longitude),speed=c.speed==null?null:Number(c.speed);
  if(Number.isFinite(acc)&&acc>0)diag.bestAccuracy=diag.bestAccuracy===null?acc:Math.min(diag.bestAccuracy,acc);
  if(!Number.isFinite(lat)||lat < -90||lat>90||!Number.isFinite(lng)||lng < -180||lng>180||
     !Number.isFinite(acc)||acc<=0||!Number.isFinite(ts)||ts>Date.now()+5000||Date.now()-ts>10000)return;
  if(acc>30){diag.rejectedAccuracy++;return;}
  if(speed!==null&&(!Number.isFinite(speed)||speed>2.5)){diag.rejectedSpeed++;return;}
  if(readings.some(p=>Math.abs(p.ts-ts)<700))return;
  readings.push({lat,lng,acc,ts,speed});readings.sort((a,b)=>a.ts-b.ts);diag.eligible=readings.length;
  while(readings.length>24)readings.shift();
 };
 const inspect=()=>{
  const now=Date.now(),fresh=readings.filter(p=>now-p.ts<=15000).slice(-12);
  // A fresh device fix within the server's 30 m acceptance limit is enough to open
  // the entrance-pin map. The user confirms the actual doorway on the movable pin;
  // this avoids making every visit wait for an artificial multi-reading cluster.
  const eligible=fresh.filter(p=>p.acc>0&&p.acc<=30).sort((a,b)=>a.acc-b.acc);
  if(!eligible.length)return null;
  const best=eligible[0];
  return {lat:best.lat,lng:best.lng,acc:best.acc,ts:best.ts,
   source:best.acc<=7?'high_accuracy_single_fix':'fresh_single_fix_with_entrance_confirmation',
   sampleCount:1,samples:[{lat:best.lat,lng:best.lng,acc:best.acc,ts:best.ts}]};
 };
 // Reuse the live foreground fix and cached browser samples. Do not wait for a
 // second native history query before starting the current-location request.
 if(_gpsFix)addPosition({coords:{latitude:_gpsFix.lat,longitude:_gpsFix.lng,accuracy:_gpsFix.acc},timestamp:_gpsFix.ts});
 _browserTrackSamples.filter(p=>p.owner===(state.user?.name||'')&&p.track_session_id===getTrackSessionId())
  .forEach(p=>addPosition({coords:{latitude:p.lat,longitude:p.lng,accuracy:p.accuracy_m,speed:p.speed_mps},timestamp:p.captured_at}));
 return await new Promise(resolve=>{
  const finish=value=>{
   if(finished)return;finished=true;
   if(watchId!==null&&navigator.geolocation)navigator.geolocation.clearWatch(watchId);
   if(nativeTimer!==null)clearInterval(nativeTimer);if(poll!==null)clearInterval(poll);if(timeout!==null)clearTimeout(timeout);
   resolve(value);
  };
  const check=()=>{const fix=inspect();if(fix)finish(fix);else if(Date.now()>=deadline)finish(null);};
  const geoError=e=>{diag.lastError='Browser location error '+(e?.code??'?')+': '+(e?.message||'no details');};
  if(navigator.geolocation){
   try{watchId=navigator.geolocation.watchPosition(pos=>{addPosition(pos);check();},geoError,{enableHighAccuracy:true,maximumAge:0,timeout:15000});}
   catch(e){diag.lastError='Browser watch failed: '+(e.message||e);}
   try{navigator.geolocation.getCurrentPosition(pos=>{addPosition(pos);check();},geoError,{enableHighAccuracy:true,maximumAge:0,timeout:15000});}
   catch(e){diag.lastError='Browser one-shot failed: '+(e.message||e);}
  }else diag.lastError='This browser does not expose geolocation.';
  const requestNative=()=>{if(window.AndroidLocation&&typeof window.AndroidLocation.getCurrentLocation==='function')
   requestNativeGps(pos=>{addPosition(pos);check();},e=>{diag.lastError='Android location: '+(e?.message||'unavailable');});};
  requestNative();nativeTimer=setInterval(requestNative,5000);
  poll=setInterval(check,500);timeout=setTimeout(()=>finish(inspect()),Math.max(0,timeoutMs));check();
 });
}
function distance(a,b){const rad=x=>x*Math.PI/180;const R=6371000;const dLat=rad(b.lat-a.lat),dLon=rad(b.lng-a.lng);const x=Math.sin(dLat/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dLon/2)**2;return 2*R*Math.atan2(Math.sqrt(x),Math.sqrt(1-x))}
function getCoords(r){const rawLat=pick(r,['lat','latitude','gps_lat','location_lat']),rawLng=pick(r,['lng','longitude','gps_lng','location_lng']);if(rawLat===''||rawLng==='')return null;const lat=Number(rawLat),lng=Number(rawLng);if(Number.isFinite(lat)&&lat>=-90&&lat<=90&&Number.isFinite(lng)&&lng>=-180&&lng<=180&&!(lat===0&&lng===0))return {lat,lng};return null}
function localDateKey(){const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}

let _publishedMap=null,_publishedMarkers=null,_publishedRoadLine=null,_publishedMapToken=0,_publishedTileLayer=null;
// Internal navigation batches derive from the single office-published sequence.
// The delivery worker never selects or manages a batch; adjacent segments share a boundary stop.
function buildNavigationBatches(rows){
 const batches=[];if(!Array.isArray(rows)||!rows.length)return batches;
 // Each segment has nine new customer stops. The previous segment's final stop
 // is repeated as the next segment's start/anchor, but is never counted twice.
 let firstNewIndex=0,startIndex=0;
 while(firstNewIndex<rows.length){
  const endIndex=Math.min(rows.length-1,firstNewIndex+8);
  batches.push({number:batches.length+1,startIndex,firstNewIndex,endIndex});
  startIndex=endIndex;
  firstNewIndex=endIndex+1;
 }
 return batches;
}
function currentNavigationBatchIndex(){
 const batches=buildNavigationBatches(rowsForNavigation()),progress=getRouteProgress();
 for(let i=0;i<batches.length;i++)if(progress<=batches[i].endIndex)return i;
 return Math.max(0,batches.length-1);
}
function currentNavigationBatchLabel(){
 const rows=rowsForNavigation(),batches=buildNavigationBatches(rows);
 if(!batches.length)return 'NO ROUTE BATCH';
 const b=batches[currentNavigationBatchIndex()];
 return 'BATCH '+b.number+'/'+batches.length+' · STOPS '+(b.firstNewIndex+1)+'–'+(b.endIndex+1);
}
function rowsForNavigation(){
 return state.publishedRoute.filter(s=>!!getCoords(s))
  .slice().sort((a,b)=>Number(a.stop_order)-Number(b.stop_order));
}
function routeProgressKey(){
 const route=state.publishedRouteInfo||{};
 const date=String(route.route_date||localDateKey());
 const version=String(route.id||route.route_id||route.route_version||route.published_at||'published');
 return 'samruddhi_route_progress_v2:'+String(state.user?.name||'delivery')+':'+date+':'+version;
}
function getRouteProgress(){
 const rows=rowsForNavigation();
 if(!rows.length)return 0;
 let value=0;
 try{value=Number(localStorage.getItem(routeProgressKey())||0)}catch(_){}
 return Number.isFinite(value)?Math.max(0,Math.min(rows.length-1,Math.floor(value))):0;
}
function setRouteProgress(index){
 const rows=rowsForNavigation(),value=Math.max(0,Math.min(Math.max(0,rows.length-1),Math.floor(Number(index)||0)));
 try{localStorage.setItem(routeProgressKey(),String(value));}catch(_){}
 return value;
}
function inAppNavDistance(m){return m>=1000?(m/1000).toFixed(1)+' km':Math.round(m)+' m';}
let _navCompleting=false,_navActive=false,_navWatchId=null,_navNativeTimer=null,_navTrackTimer=null,_navTrackBusy=false,_navLastNativeTrackTs=0,_navFix=null,_navMarker=null,_navAccuracy=null,_navRouteLine=null,_navSteps=[],_navStep=0,_navRouteOrigin=null,_navRouteAt=0,_navBusy=false,_navFollow=true,_navSpoken=-1,_navMapLibre=null,_navMapMarker=null,_navMapReady=false,_navMapRouteSet=false,_navMapLastCameraAt=0,_navCameraBearing=null,_navRouteCoords=[],_navLastRerouteAt=0;
let _routeOverviewKey='',_routeOverviewAt=0;
let _navFallbackMap=null,_navFallbackMarker=null,_navFallbackRoute=null;
const ROUTING_BASE='https://routing.openstreetmap.de/routed-car/route/v1/driving/';
async function fetchRoutingData(url){
 const suffix=url.startsWith(ROUTING_BASE)?url.slice(ROUTING_BASE.length):url;
 const candidates=[url,'https://router.project-osrm.org/route/v1/driving/'+suffix];
 let lastError=null;
 for(let i=0;i<candidates.length;i++){
  let controller=null,timer=null;
  try{
   const options={headers:{Accept:'application/json'}};
   if(typeof AbortController==='function'){controller=new AbortController();options.signal=controller.signal;timer=setTimeout(()=>controller.abort(),10000);}
   const response=await fetch(candidates[i],options);
   if(!response.ok)throw new Error('Routing service '+response.status);
   const data=await response.json();
   if(!Array.isArray(data.routes)||!data.routes.length)throw new Error(data.message||'No road route returned');
   data._provider=i===0?'routing.openstreetmap.de':'OSRM fallback';
   return data;
  }catch(e){lastError=e;}
  finally{if(timer!==null)clearTimeout(timer);}
 }
 throw lastError||new Error('Routing unavailable');
}
async function optimizeLiveRouteByRoadTime(stops){
 if(!Array.isArray(stops)||stops.length<2||stops.length>40||!navigator.onLine)return null;
 const validDepot=state.depot&&Number.isFinite(Number(state.depot.lat))&&Number.isFinite(Number(state.depot.lng));
 const points=validDepot?[{lat:Number(state.depot.lat),lng:Number(state.depot.lng)},...stops]:stops.map(s=>({lat:Number(s.lat),lng:Number(s.lng)}));
 const hasDepot=!!validDepot,n=stops.length,coordinates=points.map(p=>p.lng+','+p.lat).join(';');
 let timer=null,controller=null;
 try{
  const options={headers:{Accept:'application/json'}};
  if(typeof AbortController==='function'){controller=new AbortController();options.signal=controller.signal;timer=setTimeout(()=>controller.abort(),10000);}
  const response=await fetch('https://router.project-osrm.org/table/v1/driving/'+coordinates+'?annotations=distance,duration',options);
  if(!response.ok)return null;
  const matrix=await response.json(),size=points.length;
  if(matrix.code!=='Ok'||!Array.isArray(matrix.durations)||!Array.isArray(matrix.distances)||
     matrix.durations.length!==size||matrix.distances.length!==size||
     matrix.durations.some(row=>!Array.isArray(row)||row.length!==size)||
     matrix.distances.some(row=>!Array.isArray(row)||row.length!==size))return null;
  const duration=(a,b)=>matrix.durations[a]?.[b]==null?Infinity:Number(matrix.durations[a][b]);
  const distanceM=(a,b)=>matrix.distances[a]?.[b]==null?Infinity:Number(matrix.distances[a][b]);
  let route=hasDepot?[]:[0],remaining=new Set(Array.from({length:n},(_,i)=>hasDepot?i+1:i).filter(i=>hasDepot||i!==0));
  let current=0;
  while(remaining.size){
   let best=null,cost=Infinity;
   for(const idx of remaining){const d=duration(current,idx);if(d<cost){cost=d;best=idx;}}
   if(best===null||!Number.isFinite(cost))return null;
   route.push(best);remaining.delete(best);current=best;
  }
  const pathCost=sequence=>{let total=0,prev=0;for(const idx of sequence){const d=duration(prev,idx);if(!Number.isFinite(d))return Infinity;total+=d;prev=idx;}if(hasDepot){const back=duration(prev,0);if(!Number.isFinite(back))return Infinity;total+=back;}return total;};
  let improved=true,passes=0;
  while(improved&&passes++<10){
   improved=false;
   for(let i=hasDepot?0:1;i<route.length-1&&!improved;i++){
    for(let j=i+1;j<route.length;j++){
     const candidate=route.slice(0,i).concat(route.slice(i,j+1).reverse(),route.slice(j+1));
     if(pathCost(candidate)+1<pathCost(route)){route=candidate;improved=true;break;}
    }
   }
  }
  let previous=0,totalDistance=0,totalDuration=0;
  const ordered=route.map(idx=>{
   const d=distanceM(previous,idx),t=duration(previous,idx);
   if(Number.isFinite(d))totalDistance+=d;if(Number.isFinite(t))totalDuration+=t;
   previous=idx;return stops[hasDepot?idx-1:idx];
  });
  if(hasDepot){const d=distanceM(previous,0),t=duration(previous,0);if(Number.isFinite(d))totalDistance+=d;if(Number.isFinite(t))totalDuration+=t;}
  return {stops:ordered,distanceKm:totalDistance/1000,durationMin:totalDuration/60};
 }catch(err){console.warn('Live road-time optimization unavailable; keeping server route order.',err);return null;}
 finally{if(timer!==null)clearTimeout(timer);}
}
function navInstruction(step){const m=step?.maneuver||{},type=m.type||'continue',mod=(m.modifier||'').replace(/_/g,' '),road=step?.name?' onto '+step.name:'';if(type==='depart')return 'Start'+road;if(type==='arrive'){const stop=rowsForNavigation()[getRouteProgress()],remaining=_navFix&&stop?distance(_navFix,{lat:Number(stop.lat),lng:Number(stop.lng)}):Infinity,accuracy=Number(_navFix?.acc);return remaining<=35&&Number.isFinite(accuracy)&&accuracy<=35?'You have reached the customer':'Continue to the customer';}if(type==='turn')return 'Turn '+(mod||'ahead')+road;if(type==='continue'||type==='new name')return 'Continue'+road;if(type==='roundabout'||type==='rotary')return 'Enter the roundabout'+(m.exit?' and take exit '+m.exit:'')+road;if(type==='merge')return 'Merge '+mod+road;if(type==='fork')return 'Keep '+mod+' at the fork'+road;if(type==='on ramp')return 'Take the ramp'+road;if(type==='off ramp')return 'Take the exit'+road;if(type==='end of road')return 'At the end of the road, turn '+mod+road;if(type==='uturn')return 'Make a U-turn'+road;return String(type).replace(/_/g,' ')+road;}
function showNavStep(){
 const step=_navSteps[_navStep],instruction=step?navInstruction(step):'Follow the highlighted road to the customer';
 const maneuver=step?.maneuver?.location,stop=rowsForNavigation()[getRouteProgress()],isArrival=step?.maneuver?.type==='arrive',remaining=isArrival&&_navFix&&stop?distance(_navFix,{lat:Number(stop.lat),lng:Number(stop.lng)}):(maneuver&&_navFix?distanceAlongRouteToManeuver(_navFix,{lat:maneuver[1],lng:maneuver[0]},_navRouteCoords):null);
 const type=step?.maneuver?.type||'continue',modifier=step?.maneuver?.modifier||'';
 const glyph=type==='arrive'?'●':type==='uturn'?'↶':type==='roundabout'||type==='rotary'?'⟳':modifier.includes('left')?'↰':modifier.includes('right')?'↱':type==='fork'?'↗':'↑';
 $('routeNavManeuverIcon').textContent=glyph;
 $('routeNavInstruction').textContent=instruction;
 const metres=remaining===null?null:Math.max(0,Math.round(remaining));
 const stage=metres===null?0:metres<=18?4:metres<=60?3:metres<=200?2:metres<=500?1:0;
 $('routeNavInstructionDistance').textContent=metres===null?'Waiting for accurate turn distance':isArrival?(metres<=35&&Number.isFinite(Number(_navFix?.acc))&&Number(_navFix.acc)<=35?'ARRIVED':'Customer in '+inAppNavDistance(metres)):stage===4?'TURN NOW':stage===3?'Prepare to turn · '+inAppNavDistance(metres):stage===2?'Get ready · '+inAppNavDistance(metres):metres<=500?'Upcoming · '+inAppNavDistance(metres):'In '+inAppNavDistance(metres);
 const voiceKey=_navStep+':'+stage;
 if(step&&stage>0&&!['continue','new name','depart'].includes(type)&&_navSpoken!==voiceKey&&$('routeNavVoice').checked&&'speechSynthesis' in window){
  _navSpoken=voiceKey;
  try{speechSynthesis.cancel();const phrase=isArrival?(metres<=35&&Number.isFinite(Number(_navFix?.acc))&&Number(_navFix.acc)<=35?'You have reached the customer.':'Customer in '+inAppNavDistance(metres)+'. Continue to the customer.'):(stage===4?'Turn now. '+instruction:stage===3?'Prepare to turn in '+inAppNavDistance(metres)+'. '+instruction:'In '+inAppNavDistance(metres)+', '+instruction);speechSynthesis.speak(new SpeechSynthesisUtterance(phrase));}catch(_){}
 }
}
function setNavStatus(message){$('routeNavStatus').textContent=message;}
function initialBearing(a,b){const rad=Math.PI/180,lat1=a.lat*rad,lat2=b.lat*rad,dLng=(b.lng-a.lng)*rad,y=Math.sin(dLng)*Math.cos(lat2),x=Math.cos(lat1)*Math.sin(lat2)-Math.sin(lat1)*Math.cos(lat2)*Math.cos(dLng);return(Math.atan2(y,x)*180/Math.PI+360)%360;}
function navCameraFollow(latlng,heading){if(_navMapLibre&&_navActive)return;
 if(!_publishedMap||!_navFollow)return;
 if(Number.isFinite(heading)&&typeof _publishedMap.setHeading==='function')_publishedMap.setHeading(heading,{ease:.25,deadzone:1});
 const size=_publishedMap.getSize(),current=_publishedMap.latLngToContainerPoint(latlng),target=L.point(size.x*.5,size.y*.68);
 const offset=current.subtract(target);
 if(Math.abs(offset.x)>1||Math.abs(offset.y)>1)_publishedMap.panBy(offset,{animate:true,duration:.35});
}
function ensureLeafletNavigationFallback(){
 const el=$('routeNavMap');if(!el||!window.L)return false;if(_navFallbackMap)return true;
 try{_navFallbackMap=L.map(el,{zoomControl:true,scrollWheelZoom:true,doubleClickZoom:true,touchZoom:true,zoomSnap:.5,zoomDelta:1,maxZoom:22}).setView(_navFix?[_navFix.lat,_navFix.lng]:[21.15,79.3],18);
 L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:22,maxNativeZoom:19,keepBuffer:4,updateWhenIdle:true,attribution:'© OpenStreetMap contributors'}).addTo(_navFallbackMap);
 if(_navFix){const icon=L.divIcon({className:'nav-map-fallback-marker',html:'<span>▲</span>',iconSize:[38,38],iconAnchor:[19,19]});_navFallbackMarker=L.marker([_navFix.lat,_navFix.lng],{icon,interactive:false,zIndexOffset:2000}).addTo(_navFallbackMap);}
 requestAnimationFrame(()=>_navFallbackMap&&_navFallbackMap.invalidateSize(true));setTimeout(()=>_navFallbackMap&&_navFallbackMap.invalidateSize(true),300);setNavStatus('Using the in-app road-map fallback. Live GPS and route guidance remain active.');return true;
 }catch(e){_navFallbackMap=null;setNavStatus('Navigation map unavailable: '+(e.message||e));return false;}
}
function ensureNavigationMap(){
 const el=$('routeNavMap');if(!el)return false;if(_navMapLibre)return true;if(!window.maplibregl)return ensureLeafletNavigationFallback();
 try{
  _navMapLibre=new maplibregl.Map({container:el,style:'https://tiles.openfreemap.org/styles/liberty',center:_navFix?[_navFix.lng,_navFix.lat]:[79.3,21.15],zoom:18.2,pitch:55,bearing:Number.isFinite(_navCameraBearing)?_navCameraBearing:0,antialias:true,attributionControl:true,dragRotate:true,touchPitch:true,cooperativeGestures:false});
  _navMapLibre.addControl(new maplibregl.NavigationControl({showCompass:true,showZoom:false,visualizePitch:true}),'top-right');
  _navMapLibre.on('load',()=>{
   _navMapReady=true;
   try{_navMapLibre.addSource('samruddhi-nav-route',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
    _navMapLibre.addLayer({id:'samruddhi-nav-route-casing',type:'line',source:'samruddhi-nav-route',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#fff','line-width':13,'line-opacity':.9}});
    _navMapLibre.addLayer({id:'samruddhi-nav-route-line',type:'line',source:'samruddhi-nav-route',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#1676e8','line-width':7,'line-opacity':.98}});
    _navMapRouteSet=true;
   }catch(e){setNavStatus('Navigation map loaded; route layer is retrying.');}
   if(_navFix)updateNavigationMap(_navFix,true);
   if(_navRouteLine&&_navRouteLine.getLatLngs)setNavigationRouteGeometry(_navRouteLine.getLatLngs().map(p=>[p.lng,p.lat]));
   setTimeout(()=>{try{_navMapLibre&&_navMapLibre.resize();}catch(_){}},100);
  });
  _navMapLibre.on('error',e=>{const err=e?.error;if(!_navMapReady&&err&&!e?.sourceId&&!e?.tile){const failed=_navMapLibre;_navMapLibre=null;try{failed?.remove();}catch(_){}setNavStatus('3D map style failed; switching to the road-map fallback.');ensureLeafletNavigationFallback();if(_navFix)updateNavigationMap(_navFix,true);if(_navRouteCoords.length)setNavigationRouteGeometry(_navRouteCoords);}else if(err)setNavStatus('Map tile/network issue: '+err.message+' · keeping navigation active and retrying tiles.');});
  return true;
 }catch(e){try{_navMapLibre?.remove();}catch(_){}_navMapLibre=null;setNavStatus('3D map unavailable; switching to road-map fallback.');return ensureLeafletNavigationFallback();}
}
function setNavigationRouteGeometry(coords){
 if(!Array.isArray(coords)||coords.length<2)return;
 if(_navMapLibre&&_navMapReady&&_navMapRouteSet){try{_navMapLibre.getSource('samruddhi-nav-route').setData({type:'FeatureCollection',features:[{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:coords}}]});return;}catch(_){}}
 if(_navFallbackMap){try{if(_navFallbackRoute)_navFallbackMap.removeLayer(_navFallbackRoute);_navFallbackRoute=L.polyline(coords.map(p=>[p[1],p[0]]),{color:'#1676e8',weight:7,opacity:.95,lineCap:'round'}).addTo(_navFallbackMap);}catch(_){}}
}
function distanceToNavigationRoute(point,coords){
 if(!point||!Array.isArray(coords)||coords.length<2)return 0;
 const latScale=111320,lonScale=111320*Math.cos(Number(point.lat)*Math.PI/180);
 let best=Infinity;
 for(let i=1;i<coords.length;i++){
  const ax=(coords[i-1][0]-point.lng)*lonScale,ay=(coords[i-1][1]-point.lat)*latScale;
  const bx=(coords[i][0]-point.lng)*lonScale,by=(coords[i][1]-point.lat)*latScale;
  const dx=bx-ax,dy=by-ay,len=dx*dx+dy*dy;
  const t=len?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/len)):0;
  const d=Math.hypot(ax+t*dx,ay+t*dy);if(d<best)best=d;
 }
 return best;
}
function distanceAlongRouteToManeuver(current,target,coords){
 if(!current||!target||!Array.isArray(coords)||coords.length<2)return distance(current,target);
 const locate=point=>{
  const latScale=111320,lonScale=111320*Math.cos(point.lat*Math.PI/180);let best={error:Infinity,index:0,t:0};
  for(let i=1;i<coords.length;i++){
   const ax=(coords[i-1][0]-point.lng)*lonScale,ay=(coords[i-1][1]-point.lat)*latScale;
   const bx=(coords[i][0]-point.lng)*lonScale,by=(coords[i][1]-point.lat)*latScale;
   const dx=bx-ax,dy=by-ay,len=dx*dx+dy*dy,t=len?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/len)):0;
   const error=Math.hypot(ax+t*dx,ay+t*dy);if(error<best.error)best={error,index:i-1,t};
  }
  return best;
 };
 const a=locate(current),b=locate(target);
 if(b.index<a.index||(b.index===a.index&&b.t<a.t))return distance(current,target);
 const segmentLength=i=>distance({lat:coords[i][1],lng:coords[i][0]},{lat:coords[i+1][1],lng:coords[i+1][0]});
 if(a.index===b.index)return Math.max(0,(b.t-a.t)*segmentLength(a.index));
 let total=(1-a.t)*segmentLength(a.index);
 for(let i=a.index+1;i<b.index;i++)total+=segmentLength(i);
 total+=b.t*segmentLength(b.index);
 return total;
}
function updateNavigationMap(fix,immediate=false){
 if(!_navActive||!fix||!ensureNavigationMap())return;
 if(!_navMapLibre&&_navFallbackMap){
  const ll=[fix.lat,fix.lng];
  if(!_navFallbackMarker){const icon=L.divIcon({className:'nav-map-fallback-marker',html:'<span>▲</span>',iconSize:[38,38],iconAnchor:[19,19]});_navFallbackMarker=L.marker(ll,{icon,interactive:false,zIndexOffset:2000}).addTo(_navFallbackMap);}
  else _navFallbackMarker.setLatLng(ll);
  const arrow=_navFallbackMarker.getElement()?.querySelector('span');
  if(arrow&&Number.isFinite(fix.heading))arrow.style.transform='rotate('+fix.heading+'deg)';
  if(_navFollow){
   const now=Date.now();
   if(immediate||now-_navMapLastCameraAt>=650){
    _navMapLastCameraAt=now;
    _navFallbackMap.setView(ll,Math.max(18,Math.min(20,_navFallbackMap.getZoom()||18)),{animate:!immediate,duration:.4});
   }
  }
  return;
 }
 if(!_navMapMarker){
  const node=document.createElement('div');node.className='nav-map-vehicle';node.innerHTML='<span></span>';
  _navMapMarker=new maplibregl.Marker({element:node,anchor:'center',rotationAlignment:'viewport'}).setLngLat([fix.lng,fix.lat]).addTo(_navMapLibre);
 }else _navMapMarker.setLngLat([fix.lng,fix.lat]);
 const now=Date.now();
 const canAnimateCamera=_navFollow&&(immediate||now-_navMapLastCameraAt>=650);
 if(Number.isFinite(fix.heading)&&canAnimateCamera)_navCameraBearing=fix.heading;
 // In heading-up mode the map itself rotates to the travel bearing. The vehicle
 // symbol must stay upright on screen; rotating it by the absolute compass bearing
 // as well causes the old double-rotation bug (e.g. a north arrow while facing east).
 const mapBearing=Number(_navMapLibre.getBearing?.()||0);
 const markerBearing=_navFollow?0:(Number.isFinite(fix.heading)?fix.heading-mapBearing:0);
 const arrow=_navMapMarker.getElement()?.querySelector('span');
 if(arrow&&Number.isFinite(markerBearing))arrow.style.transform='rotate('+markerBearing+'deg)';
 if(!canAnimateCamera)return;
 _navMapLastCameraAt=now;
 const opts={center:[fix.lng,fix.lat],zoom:Math.max(18.2,Math.min(20,_navMapLibre.getZoom()||18.2)),pitch:55,duration:immediate?0:400,essential:true};
 if(Number.isFinite(_navCameraBearing))opts.bearing=_navCameraBearing;
 try{_navMapLibre.easeTo(opts);}catch(_){}
}
function onNavPosition(pos){
 const c=pos?.coords||pos,lat=Number(c?.latitude??c?.lat),lng=Number(c?.longitude??c?.lng),acc=Number(c?.accuracy??c?.acc),ts=Number(pos?.timestamp)||Date.now(),age=Date.now()-ts;
 if(!Number.isFinite(lat)||lat < -90||lat>90||!Number.isFinite(lng)||lng < -180||lng>180||(Number.isFinite(acc)&&(acc<=0||acc>150))||age>20000||age < -5000)return;
 const previous=_navFix;
 let heading=Number(c?.heading),speed=Number(c?.speed);
 if(!Number.isFinite(heading)||heading<0)heading=null;
 if(!Number.isFinite(speed)||speed<0)speed=null;
 // Stationary Android bearings are often noisy or default to zero; hold the last trusted camera heading.
 if(speed!==null&&speed<0.8)heading=previous?.heading??_navCameraBearing??null;
 if(heading===null&&previous&&distance(previous,{lat,lng})>=4){
  const moved=distance(previous,{lat,lng}),elapsed=Math.max(.5,(ts-previous.ts)/1000),derivedSpeed=moved/elapsed;
  if(derivedSpeed>=.8)heading=initialBearing(previous,{lat,lng});
  if(speed===null)speed=derivedSpeed;
 }
 _navFix={lat,lng,acc:Number.isFinite(acc)?acc:null,ts,heading,speed};
 if(!_navActive)return;
 const ll=[lat,lng];
 if(_publishedMap&&!_navMarker){
  const icon=L.divIcon({className:'route-nav-position-wrap',html:'<div class="route-nav-position">▲</div>',iconSize:[30,30],iconAnchor:[15,15]});
  _navMarker=L.marker(ll,{icon,interactive:false,zIndexOffset:2000}).addTo(_publishedMap);
  _navAccuracy=L.circle(ll,{radius:Math.min(100,Math.max(5,acc||20)),color:'#1676e8',weight:1,opacity:.25,fillOpacity:.05,interactive:false}).addTo(_publishedMap);
 }else if(_publishedMap&&_navMarker){
  _navMarker.setLatLng(ll);_navAccuracy?.setLatLng(ll);_navAccuracy?.setRadius(Math.min(100,Math.max(5,acc||20)));
 }
 const arrow=_navMarker?.getElement()?.querySelector('.route-nav-position');
 if(arrow&&Number.isFinite(heading))arrow.style.transform='rotate('+heading+'deg)';
 $('routeNavGps').textContent='GPS '+(acc?'±'+Math.round(acc)+' m':'connected')+(speed!==null&&speed>=.8?' · '+Math.round(speed*3.6)+' km/h':'');
 if(_navFollow&&_publishedMap)navCameraFollow(ll,heading);updateNavigationMap(_navFix);
 const stop=rowsForNavigation()[getRouteProgress()];
 if(stop){
  const remaining=distance(_navFix,{lat:Number(stop.lat),lng:Number(stop.lng)}),arrived=remaining<=35&&Number.isFinite(acc)&&acc<=35;
  $('routeNavTargetDistance').textContent=arrived?'Arrived near customer · '+inAppNavDistance(remaining):inAppNavDistance(remaining)+' to customer';
  if(arrived&&!_navCompleting){setNavStatus('You have reached the customer. Confirm the cylinder delivery here.');$('routeNavNext').textContent='✓ Mark Done — Cylinder Delivered';$('routeNavNext').disabled=false;$('routeNavNext').onclick=()=>completeCurrentNavigationStop();}
  else if(!arrived){$('routeNavNext').disabled=true;$('routeNavNext').textContent='Mark Done appears on arrival';$('routeNavNext').onclick=null;}
  const next=_navSteps[_navStep+1];
  if(next?.maneuver?.location&&Number.isFinite(acc)&&acc<=35&&distance(_navFix,{lat:next.maneuver.location[1],lng:next.maneuver.location[0]})<20&&_navStep<_navSteps.length-1){_navStep++;_navSpoken=-1;}
  showNavStep();
  const deviation=Number.isFinite(acc)&&acc<=35?distanceToNavigationRoute(_navFix,_navRouteCoords):0;
  if(deviation>55&&Date.now()-_navLastRerouteAt>12000){_navLastRerouteAt=Date.now();_navRouteOrigin=null;setNavStatus('You appear to be off the planned road. Recalculating a route from your current GPS position…');}
  if(!_navBusy&&(!_navRouteOrigin||distance(_navRouteOrigin,_navFix)>75||Date.now()-_navRouteAt>60000||deviation>55))fetchInAppDirections();
 }
}
function completeCurrentNavigationStop(){
 const stop=rowsForNavigation()[getRouteProgress()];
 if(!_navActive||!stop||!_navFix)return;
 const accuracy=Number(_navFix.acc),remaining=distance(_navFix,{lat:Number(stop.lat),lng:Number(stop.lng)});
 if(remaining>35||!Number.isFinite(accuracy)||accuracy>35){setNavStatus('GPS must confirm arrival within 35 m with accuracy of 35 m or better before Mark Done is enabled.');$('routeNavNext').disabled=true;return;}
 const booking=state.rows.find(r=>String(r.booking)===String(stop.booking_key));
 if(!booking){setNavStatus('Assigned booking is not loaded. Refresh bookings before completing it.');return;}
 const key=completionKey(booking,state.rows.indexOf(booking));
 if(state.done.has(key)){setNavStatus('This booking is already delivered.');$('routeNavNext').disabled=true;return;}
 _navCompleting=true;$('routeNavNext').disabled=true;$('routeNavNext').textContent='Saving delivery…';completeBooking(booking,key,$('routeNavNext')).finally(()=>{_navCompleting=false;});
}
function startNavGps(){if(window.AndroidLocation&&typeof window.AndroidLocation.setNavigationMode==='function')try{window.AndroidLocation.setNavigationMode(true);}catch(e){console.warn('Native high-rate navigation mode unavailable',e);}if(_navWatchId===null&&navigator.geolocation)try{_navWatchId=navigator.geolocation.watchPosition(onNavPosition,e=>setNavStatus('Waiting for live GPS: '+(e.message||'check precise location permission')),{enableHighAccuracy:true,maximumAge:500,timeout:12000});}catch(_){}const askNative=()=>{if(_navActive&&window.AndroidLocation&&typeof window.AndroidLocation.getCurrentLocation==='function')requestNativeGps(onNavPosition,()=>{});};askNative();if(!_navNativeTimer)_navNativeTimer=setInterval(askNative,10000);if(!_navTrackTimer)_navTrackTimer=setInterval(async()=>{if(!_navActive||_navTrackBusy||!window.AndroidLocation||typeof window.AndroidLocation.getTrackSamples!=='function')return;_navTrackBusy=true;try{const samples=await requestNativeTrackSamples();const latest=samples.filter(p=>Number(p.captured_at)>_navLastNativeTrackTs).sort((a,b)=>Number(a.captured_at)-Number(b.captured_at)).pop();if(latest){_navLastNativeTrackTs=Number(latest.captured_at);onNavPosition({coords:{latitude:Number(latest.lat),longitude:Number(latest.lng),accuracy:Number(latest.accuracy_m),speed:latest.speed_mps==null?null:Number(latest.speed_mps),heading:latest.bearing_deg==null?null:Number(latest.bearing_deg)},timestamp:_navLastNativeTrackTs});}}catch(e){console.warn('Native navigation track read failed',e);}finally{_navTrackBusy=false;}},2000);if(_gpsFix&&Date.now()-_gpsFix.ts<15000)onNavPosition({coords:{latitude:_gpsFix.lat,longitude:_gpsFix.lng,accuracy:_gpsFix.acc},timestamp:_gpsFix.ts});}
function stopNavGps(){if(window.AndroidLocation&&typeof window.AndroidLocation.setNavigationMode==='function')try{window.AndroidLocation.setNavigationMode(false);}catch(e){console.warn('Could not restore normal shift GPS cadence',e);}if(_navWatchId!==null&&navigator.geolocation){navigator.geolocation.clearWatch(_navWatchId);_navWatchId=null;}if(_navNativeTimer){clearInterval(_navNativeTimer);_navNativeTimer=null;}if(_navTrackTimer){clearInterval(_navTrackTimer);_navTrackTimer=null;}_navTrackBusy=false;}
async function fetchInAppDirections(){
 const stop=rowsForNavigation()[getRouteProgress()];
 if(!_navActive||!stop||!_navFix||_navBusy||!navigator.onLine)return;
 if(_navRouteOrigin&&distance(_navRouteOrigin,_navFix)<100&&Date.now()-_navRouteAt<75000)return;
 // Acquire the request lock before waiting for the public router's rate-limit gap.
 // The old order allowed several GPS callbacks to queue duplicate route requests.
 _navBusy=true;
 const stopKey=String(stop.booking_key),origin={lat:_navFix.lat,lng:_navFix.lng,acc:_navFix.acc,ts:_navFix.ts};
 try{
  const delay=Math.max(0,1100-(Date.now()-_routeOverviewAt));
  if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
  if(!_navActive||String(rowsForNavigation()[getRouteProgress()]?.booking_key)!==stopKey)return;
  _routeOverviewAt=Date.now();
  setNavStatus('Calculating road directions inside Samruddhi DeliveryApp…');
  const url=ROUTING_BASE+origin.lng+','+origin.lat+';'+Number(stop.lng)+','+Number(stop.lat)+'?overview=full&geometries=geojson&steps=true';
  const data=await fetchRoutingData(url),route=data.routes?.[0],leg=route?.legs?.[0];
  if(!route?.geometry?.coordinates?.length||!leg)throw new Error('No road route returned');
  if(!_navActive||String(rowsForNavigation()[getRouteProgress()]?.booking_key)!==stopKey)return;
  _navRouteCoords=route.geometry.coordinates;
  setNavigationRouteGeometry(_navRouteCoords);
  _navSteps=(leg.steps||[]).filter(x=>x.maneuver&&x.maneuver.type!=='depart');
  _navStep=0;_navSpoken=-1;_navRouteOrigin=origin;_navRouteAt=Date.now();
  showNavStep();
  $('routeNavTargetDistance').textContent=inAppNavDistance(route.distance)+' road route · '+Math.max(1,Math.round(route.duration/60))+' min estimate';
  setNavStatus('Live road guidance active via '+data._provider+'. Turn alerts: 500 m, 200 m, 60 m and turn now.');
 }catch(e){
  if(_navActive)setNavStatus('Road directions temporarily unavailable: '+(e.message||'network error')+'. Your live location and stop pin remain on this in-app map.');
 }finally{
  _navBusy=false;
  // If the rider moved substantially while the router was responding, refresh from
  // the newest accepted fix rather than leaving turn guidance anchored to an old point.
  if(_navActive&&_navFix&&_navRouteOrigin&&distance(_navRouteOrigin,_navFix)>100&&navigator.onLine&&Date.now()-_navLastRerouteAt>12000){
   _navLastRerouteAt=Date.now();
   setTimeout(()=>{if(_navActive&&!_navBusy)fetchInAppDirections();},250);
  }
 }
}
function clearNavLayers(){
 if(_publishedMap)[_navMarker,_navAccuracy,_navRouteLine].forEach(x=>{if(x)try{_publishedMap.removeLayer(x);}catch(_){}});
 if(_navFallbackMap){try{if(_navFallbackMarker)_navFallbackMap.removeLayer(_navFallbackMarker);if(_navFallbackRoute)_navFallbackMap.removeLayer(_navFallbackRoute);}catch(_){}}
 if(_navMapLibre&&_navMapReady&&_navMapRouteSet){try{_navMapLibre.getSource('samruddhi-nav-route').setData({type:'FeatureCollection',features:[]});}catch(_){}}
 _navMarker=null;_navAccuracy=null;_navRouteLine=null;_navFallbackMarker=null;_navFallbackRoute=null;
 _navRouteOrigin=null;_navRouteCoords=[];_navSteps=[];_navStep=0;_navSpoken=-1;
}
function startInAppNavigation(index=getRouteProgress()){const rows=rowsForNavigation();if(!rows.length){setNavStatus('No assigned pending bookings with usable GPS are available yet.');return;}if(index<0||index>=rows.length)return;_navActive=true;_navFollow=true;$('publishedRoutePanel').classList.add('navigation-active');setRouteProgress(index);renderPublishedRouteMap();$('publishedRouteNavigation').hidden=false;$('routeNavMap').hidden=false;ensureNavigationMap();setTimeout(()=>{try{_navMapLibre&&_navMapLibre.resize();_navFallbackMap&&_navFallbackMap.invalidateSize(true);if(_navFix)updateNavigationMap(_navFix,true);}catch(_){}},120);if(_navFix)updateNavigationMap(_navFix,true);$('publishedRouteStart').disabled=true;$('publishedRouteStart').textContent='Navigation running';$('routeNavStop').hidden=false;$('routeNavFollow').textContent='Following location';$('publishedRouteStatus').textContent='In-app turn-by-turn navigation is active.';setNavStatus('Getting live GPS location…');startNavGps();if(_navFix)fetchInAppDirections();}
function stopInAppNavigation(){_navActive=false;$('publishedRoutePanel').classList.remove('navigation-active');$('routeNavMap').hidden=true;stopNavGps();if('speechSynthesis' in window)try{speechSynthesis.cancel();}catch(_){}clearNavLayers();$('publishedRouteStart').disabled=false;$('publishedRouteStart').textContent='Start in-app navigation';$('routeNavStop').hidden=true;$('routeNavFollow').textContent='Navigation paused';setNavStatus('Navigation paused. Stop progress is saved; delivery status was not changed.');}
function navigateToRouteStop(index){
 const rows=rowsForNavigation();
 if(!rows[index])throw new Error('This stop has no usable GPS coordinates.');
 if(!_navActive){startInAppNavigation(index);return;}
 setRouteProgress(index);_navRouteOrigin=null;_navSteps=[];_navStep=0;
 if(_publishedMap&&_navRouteLine){try{_publishedMap.removeLayer(_navRouteLine);}catch(_){}}
 _navRouteLine=null;_navRouteCoords=[];
 if(_navMapLibre&&_navMapReady&&_navMapRouteSet){try{_navMapLibre.getSource('samruddhi-nav-route').setData({type:'FeatureCollection',features:[]});}catch(_){}}
 renderPublishedRouteMap();
 if(_navFix)fetchInAppDirections();
}
function renderRouteNavigation(){const panel=$('publishedRouteNavigation');if(!panel)return;const rows=rowsForNavigation();if(!rows.length){panel.hidden=true;return;}panel.hidden=false;const index=getRouteProgress(),stop=rows[index],assigned=new Map(state.rows.map(r=>[String(r.booking),r]));const booking=assigned.get(String(stop.booking_key));$('routeNavProgress').textContent='STOP '+(index+1)+' OF '+rows.length;const batchEl=$('routeNavBatch');if(batchEl)batchEl.textContent=currentNavigationBatchLabel();$('routeNavCustomer').textContent=booking?.name||('Consumer '+stop.consumer_no);$('routeNavMeta').textContent='Consumer '+stop.consumer_no+(booking?.area?' · '+booking.area:'')+(booking?.address?' · '+booking.address:'');$('routeNavProgressFill').style.width=((index+1)/rows.length*100)+'%';$('publishedRouteStart').disabled=_navActive;$('publishedRouteStart').textContent=_navActive?'Navigation running':'Start in-app navigation';$('publishedRouteStart').onclick=()=>startInAppNavigation(index);$('routeNavStop').hidden=!_navActive;$('routeNavStop').onclick=stopInAppNavigation;$('routeNavNext').disabled=true;$('routeNavNext').textContent='Follow route to customer';$('routeNavNext').onclick=null;$('routeNavRestart').onclick=()=>{const active=_navActive;if(active)stopNavGps();setRouteProgress(0);_navRouteOrigin=null;_navSteps=[];_navStep=0;renderPublishedRouteMap();if(active)startNavGps();setNavStatus('Route reset to Stop 1. No delivery record was changed.');};$('routeNavFollow').onclick=()=>{_navFollow=!_navFollow;$('routeNavFollow').textContent=_navFollow?'Following location':'Follow location';if(_navFollow&&_navFix)navCameraFollow([_navFix.lat,_navFix.lng],_navFix.heading);};if(!_navActive){$('routeNavInstruction').textContent='Ready to navigate';$('routeNavInstructionDistance').textContent='Tap Start in-app navigation';}}
function routeOverviewKey(){const info=state.publishedRouteInfo||{};return String(info.id||info.route_id||info.route_version||info.published_at||localDateKey())+':'+rowsForNavigation().map(x=>String(x.booking_key)+':'+x.lat+','+x.lng).join('|');}
function renderPublishedRouteMap(){const panel=$('publishedRoutePanel');if(!panel)return;const allStops=state.publishedRoute.slice().sort((a,b)=>Number(a.stop_order)-Number(b.stop_order)),stops=allStops.filter(s=>!!getCoords(s));if(!allStops.some(s=>!!getCoords(s))){panel.hidden=true;return;}panel.hidden=false;$('publishedRouteTitle').textContent='Live route · assigned pending bookings';$('publishedRouteSummary').textContent=stops.length+' GPS-ready stops'+(state.publishedRouteInfo?.total_distance_km?' · '+Number(state.publishedRouteInfo.total_distance_km).toFixed(2)+' km estimated':'')+'. Bookings without a saved pin stay in your assigned list; GPS is captured automatically when you mark delivery done.';renderRouteNavigation();const rows=allStops,navRows=rowsForNavigation(),activeStop=navRows[getRouteProgress()],assigned=new Map(state.rows.map(r=>[String(r.booking),r]));$('publishedRouteStops').replaceChildren();rows.filter(stop=>!!getCoords(stop)).forEach((stop,i)=>{const booking=assigned.get(String(stop.booking_key)),hasGps=true,navIndex=navRows.findIndex(x=>String(x.booking_key)===String(stop.booking_key));const item=document.createElement('div');item.className='route-stop-row'+(hasGps&&String(stop.booking_key)===String(activeStop?.booking_key)?' route-stop-active':'')+(!hasGps?' route-stop-no-gps':'');const badge=document.createElement('span');badge.className='route-stop-badge';badge.textContent=String(i+1);const info=document.createElement('div');info.className='route-stop-info';const name=document.createElement('b');name.textContent=(booking?.name||('Consumer '+stop.consumer_no))+(hasGps&&stop.location_verified===false?' · CAPTURED · REVIEW PAUSED':'');const sub=document.createElement('small');sub.textContent='Consumer '+stop.consumer_no+(booking?.area?' · '+booking.area:'')+(!hasGps?' · GPS NOT AVAILABLE — capture entrance location to enable navigation':'');info.append(name,sub);item.append(badge,info);const nav=document.createElement('button');nav.type='button';nav.className='route-stop-nav';nav.textContent=hasGps?(navIndex===getRouteProgress()?'Current stop':'Go to stop'):'GPS missing';nav.disabled=!hasGps;nav.onclick=()=>navigateToRouteStop(navIndex);item.append(nav);$('publishedRouteStops').append(item);});if(!window.L){$('publishedRouteStatus').textContent='Map library did not load. Check internet.';return;}const points=[];if(state.depot&&Number.isFinite(Number(state.depot.lat))&&Number.isFinite(Number(state.depot.lng)))points.push({lat:Number(state.depot.lat),lng:Number(state.depot.lng),label:'D',kind:'depot'});rows.forEach((s,i)=>{const c=getCoords(s);if(c)points.push({lat:c.lat,lng:c.lng,label:String(i+1),kind:'stop',stop:s,active:String(s.booking_key)===String(activeStop?.booking_key)});});const mapEl=$('publishedRouteMap');if(!points.some(p=>p.kind==='stop')){mapEl.hidden=true;if(_publishedMap){_publishedMap.remove();_publishedMap=null;_publishedMarkers=null;_publishedTileLayer=null;_publishedRoadLine=null;_routeOverviewKey='';} $('publishedRouteStatus').textContent='No valid customer GPS pins are available yet. All '+allStops.length+' assigned pending bookings remain listed below; capture the customer entrance location to enable navigation.';return;}mapEl.hidden=false;if(!_publishedMap){
 _publishedMap=L.map('publishedRouteMap',{zoomControl:true,scrollWheelZoom:true,doubleClickZoom:true,touchZoom:true,zoomSnap:0.5,zoomDelta:1,maxZoom:22,rotate:typeof L.Map.prototype.setHeading==='function',rotateControl:false,touchRotate:true,shiftKeyRotate:true}).setView([points[0].lat,points[0].lng],16);
 try{
  _publishedTileLayer=typeof L.maplibreGL==='function'?L.maplibreGL({style:'https://tiles.openfreemap.org/styles/liberty'}).addTo(_publishedMap):null;
  if(_publishedTileLayer)_publishedTileLayer.on('error',()=>{
   if(!_publishedMap)return;
   try{if(_publishedTileLayer)_publishedMap.removeLayer(_publishedTileLayer);}catch(_){}
   _publishedTileLayer=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:22,maxNativeZoom:19,keepBuffer:4,updateWhenIdle:true,attribution:'© OpenStreetMap contributors'}).addTo(_publishedMap);
   $('publishedRouteStatus').textContent='MapLibre road tiles unavailable. OpenStreetMap road fallback is active.';
  });
 }catch(_){_publishedTileLayer=null;}
 if(!_publishedTileLayer)_publishedTileLayer=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:22,maxNativeZoom:19,keepBuffer:4,updateWhenIdle:true,attribution:'Tiles © Esri'}).addTo(_publishedMap);
 _publishedMarkers=L.layerGroup().addTo(_publishedMap);
}_publishedMapToken++;const token=_publishedMapToken;_publishedMarkers.clearLayers();if(_publishedRoadLine){_publishedMap.removeLayer(_publishedRoadLine);_publishedRoadLine=null;}const latlngs=points.map(p=>[p.lat,p.lng]);points.forEach(p=>{if(_navActive&&p.kind==='stop'&&!p.active)return;const html=p.kind==='depot'?'<div class="route-map-marker depot">D</div>':'<div class="route-map-marker'+(p.active?' active':'')+'">'+p.label+'</div>';const icon=L.divIcon({className:'route-map-marker-wrap',html,iconSize:[30,30],iconAnchor:[15,15]});const marker=L.marker([p.lat,p.lng],{icon});marker.bindPopup(p.kind==='depot'?'Starting / ending depot':'Stop '+p.label+' · Consumer '+p.stop.consumer_no+(p.stop.location_verified===false?' · CAPTURED · REVIEW PAUSED':''));_publishedMarkers.addLayer(marker);});if(_navRouteLine&&_navActive)_publishedMap.addLayer(_navRouteLine);if(_navActive&&_publishedRoadLine){_publishedMap.removeLayer(_publishedRoadLine);_publishedRoadLine=null;}const key=routeOverviewKey();if(points.length>=2&&_routeOverviewKey!==key){_routeOverviewKey=key;const wait=Math.max(0,1100-(Date.now()-_routeOverviewAt));$('publishedRouteStatus').textContent='Calculating road directions for your live pending route…';setTimeout(()=>{if(token!==_publishedMapToken)return;_routeOverviewAt=Date.now();fetchRoutingData(ROUTING_BASE+points.map(p=>p.lng+','+p.lat).join(';')+'?overview=full&geometries=geojson&steps=false').then(data=>{if(token!==_publishedMapToken||_navActive)return;const route=data.routes?.[0];if(!route?.geometry?.coordinates?.length)throw new Error('no road route');_publishedRoadLine=L.polyline(route.geometry.coordinates.map(c=>[c[1],c[0]]),{color:'#1676e8',weight:5,opacity:.85}).addTo(_publishedMap);$('publishedRouteStatus').textContent='Live road route via '+data._provider+' · '+(route.distance/1000).toFixed(2)+' km · '+Math.max(1,Math.round(route.duration/60))+' min estimated. In-app navigation available.';}).catch(()=>$('publishedRouteStatus').textContent='Road overview unavailable. All numbered approved stops remain visible; navigation will still show each published stop on this map.');},wait);}else if(points.length<2)$('publishedRouteStatus').textContent='Only one GPS stop is available. '+(state.publishedRouteInfo?.missing_gps_count||0)+' other pending booking(s) still need GPS.';if(latlngs.length){if(!_navActive)_publishedMap.fitBounds(L.latLngBounds(latlngs),{padding:[28,28],maxZoom:18});else if(_navFix&&_navFollow){_publishedMap.setView([_navFix.lat,_navFix.lng],Math.max(18,_publishedMap.getZoom()),{animate:false});navCameraFollow([_navFix.lat,_navFix.lng],_navFix.heading);}}requestAnimationFrame(()=>_publishedMap&&_publishedMap.invalidateSize(true));setTimeout(()=>_publishedMap&&_publishedMap.invalidateSize(true),250);}

async function refreshLiveRoute(showMessage=false,resetProgress=false){
 if(!state.token)return false;
 const result=await api({action:'route_manage',op:'list',route_date:localDateKey()});
 const stops=Array.isArray(result.stops)?result.stops:[],located=stops.filter(s=>!!getCoords(s)),missing=stops.filter(s=>!getCoords(s));
 const road=await optimizeLiveRouteByRoadTime(located);
 const ordered=road?[...road.stops,...missing]:stops;
 state.publishedRoute=ordered.map((s,i)=>({...s,stop_order:i+1}));
 state.publishedRouteInfo={...(result.route||{}),optimization_method:road?'road_network_travel_time':'server_straight_line_fallback',...(road?{total_distance_km:Number(road.distanceKm.toFixed(2)),drive_minutes:Math.round(road.durationMin)}:{})};
 state.sortMode=stops.length?'published':'assigned';
 if(resetProgress){setRouteProgress(0);if(_navActive){_navRouteOrigin=null;_navSteps=[];_navStep=0;_navSpoken=-1;if(_navRouteLine&&_publishedMap){_publishedMap.removeLayer(_navRouteLine);_navRouteLine=null;}}}
 updateRouteControl();render();
 if(resetProgress&&_navActive&&_navFix)fetchInAppDirections();
 if(showMessage)$('message').textContent='Live route generated from '+stops.length+' assigned pending booking(s): '+located.length+' route-eligible GPS stops; '+missing.length+' still need GPS or office verification. '+(road?'Optimized by road travel time.':(located.length<2?'Road-time optimization is not needed for fewer than two GPS stops.':'Using server route order; road-time service unavailable or route too large.'))+' No daily publishing or booking transfer required.';
 return true;
}
function updateRouteControl(){
 const assigned=new Map(state.rows.map(r=>[String(r.booking),r]));
 const matched=state.publishedRoute.filter(s=>{const r=assigned.get(String(s.booking_key));return !!r&&String(r.consumer)===String(s.consumer_no)&&!!getCoords(s)});
 const pending=state.rows.filter((r,i)=>!state.done.has(completionKey(r,i))).length;
 $('sortBtn').disabled=!matched.length;
 $('sortBtn').textContent='Refresh live route ('+matched.length+' GPS / '+pending+' pending)';
}
function sortRows(rows){
 if(state.sortMode==='published'&&state.publishedRoute.length){
  const order=new Map(state.publishedRoute.map(x=>[String(x.booking_key),{order:Number(x.stop_order),consumer:String(x.consumer_no)}]));
  const matched=rows.filter(r=>{const x=order.get(String(r.booking));return !!x&&x.consumer===String(r.consumer)}).sort((a,b)=>order.get(String(a.booking)).order-order.get(String(b.booking)).order);
  const matchedKeys=new Set(matched.map(r=>String(r.booking)));
  return matched.concat(rows.filter(r=>!matchedKeys.has(String(r.booking))));
 }
 // Allocation and unoptimized booking order are office-controlled. Never locally
 // reorder bookings by a partial set of customer coordinates on a delivery phone.
 return rows;
}
function completionKey(r,index=0){return r.booking?`booking:${r.booking}`:`fallback:${r.consumer}|${r.area}|${r.address}|${r.phone}|${r.qty}|${index}`}
async function completeBooking(r,key,button){
 if(state.done.has(key))return;
 const record={booking_key:String(r.booking||''),consumer_no:String(r.consumer||''),qty:Math.max(1,Number(r.qty)||1),completed_at:null};
 if(!record.booking_key||!record.consumer_no){alert('Booking identity is incomplete. Refresh bookings and contact the office.');return}
 button.disabled=true;button.textContent='Getting location…';
 let gpsSaved=false,gpsMessage='';
 // Every physical delivery gets its own fresh visit observation. A GPS point captured
 // earlier for initial mapping must never be reused to verify a later delivery.
 const gpsResult=await captureGps(r,button,'delivery_after_mark_delivered',{silent:true,autoPin:true});
 gpsSaved=!!gpsResult?.saved;
 gpsMessage=gpsResult?.message||'';
 // Never complete a delivery without a fresh, valid GPS observation for this visit.
 if(!gpsSaved&&!gpsResult?.queued){button.disabled=false;button.textContent='Retry Mark Done';$('message').textContent='Delivery NOT marked done. Valid GPS (1–30 m) is required. '+gpsMessage;return;}
 // Start the completion window only after the operator confirms the map pin.
 record.completed_at=new Date().toISOString();
 button.textContent='Saving delivery…';
 try{
  if(!navigator.onLine)throw new Error('OFFLINE_QUEUE');
  await flushPendingGps();
  const gpsQueued=state.pendingGps.some(x=>String(x.booking_key||'')===record.booking_key&&String(x.consumer_no)===record.consumer_no);
  const result=await api({action:'delivery_completion',op:'save',...record});
  if(!result.success)throw new Error(result.error||'Delivery could not be saved');
  state.done.add(key);
  state.pendingCompletions=state.pendingCompletions.filter(x=>x.booking_key!==record.booking_key);
  persist();
  // Completion immediately removes this booking from the server-generated route
  // and recalculates the best sequence for the remaining assigned pending stops.
  let routeRefreshed=false;
  try{routeRefreshed=await refreshLiveRoute(false,true);}catch(routeError){console.warn('Delivery saved; live route refresh will retry on booking refresh',routeError);}
  render();
  const check=result.location_check||{};
  let note=gpsSaved?'Delivery saved with this visit GPS recorded.':(gpsQueued?'Delivery saved. GPS was captured and is waiting to sync.':('Delivery saved. GPS not captured: '+(gpsMessage||'location signal was weak')+'. You can capture it later using GPS-only search.'));
  if(check.result==='temporary_approved')note+=' Temporary location verified after 3 consistent deliveries and is now eligible for route planning.';
  else if(check.result==='provisional')note+=' Temporary location is provisional ('+(check.temporary_confirmation_count||2)+' consistent deliveries). One more consistent delivery will make it route-eligible.';
  else if(check.result==='candidate')note+=' First location observation recorded; more consistent deliveries are needed.';
  else if(check.result==='deviation')note+=' LOCATION DEVIATION: '+Math.round(check.distance_m||0)+' m from the office-approved pin. An exception has been recorded for office review.';
  else if(check.result==='nearby_warning')note+=' Location warning: '+Math.round(check.distance_m||0)+' m from the approved pin. An exception has been recorded for office review.';
  else if(check.result==='outlier_review')note+=' This visit differs from the temporary location cluster and has been flagged for office review.';
  else if(check.result==='same_day_repeat')note+=' This is another booking on the same day; it does not count as a separate location confirmation.';
  $('message').textContent=note+(routeRefreshed?' Remaining pending route recalculated automatically.':' Route will refresh on next booking refresh.');
 }catch(err){
  if(err.message==='OFFLINE_QUEUE'||!navigator.onLine){
   if(!state.pendingCompletions.some(x=>x.booking_key===record.booking_key))state.pendingCompletions.push(record);
   state.done.add(key);
   state.publishedRoute=state.publishedRoute.filter(s=>String(s.booking_key)!==String(record.booking_key)).map((s,i)=>({...s,stop_order:i+1}));
   if(state.publishedRouteInfo){state.publishedRouteInfo.stop_count=state.publishedRoute.length;state.publishedRouteInfo.gps_stop_count=state.publishedRoute.filter(s=>!!getCoords(s)).length;state.publishedRouteInfo.missing_gps_count=state.publishedRoute.length-state.publishedRouteInfo.gps_stop_count;}
   setRouteProgress(0);persist();updateRouteControl();render();
   $('message').textContent='Delivery saved on this phone and waiting to sync. This stop was removed from your route; the remaining route will be recalculated when the delivery syncs. GPS '+(gpsSaved?'is queued for sync.':'was not available; capture it later from GPS-only search.');
  }else{
   button.disabled=false;button.textContent='Retry Mark Done';alert(err.message||'Could not save delivery. It has not been marked done.');
  }
 }
}
async function flushPendingGps(){
 if(!state.token||!navigator.onLine||!state.pendingGps.length)return;
 const queue=[...state.pendingGps];
 for(const item of queue){
  try{
   await api({action:'gps_capture',...item});
   state.pendingGps=state.pendingGps.filter(x=>!(String(x.booking_key||'')===String(item.booking_key||'')&&String(x.consumer_no)===String(item.consumer_no)));
  }catch(err){if(/Session expired|invalid/i.test(err.message))break;else break;}
 }
 persist();
}
async function flushPendingCompletions(){
 if(!state.token||!navigator.onLine)return;
 await flushPendingGps();
 if(!state.pendingCompletions.length){persist();return}
 const queue=[...state.pendingCompletions];let syncedAny=false;
 for(const item of queue){
  try{
   const result=await api({action:'delivery_completion',op:'save',...item});
   if(result.success){state.pendingCompletions=state.pendingCompletions.filter(x=>x.booking_key!==item.booking_key);syncedAny=true;}
  }catch(err){if(/Session expired|invalid/i.test(err.message))break;}
 }
 if(syncedAny){try{await refreshLiveRoute(false,true);}catch(e){console.warn('Live route refresh after queued completion failed',e);}}
 persist();render();
}
function createBookingCard(r,i){
 const key=completionKey(r,state.rows.indexOf(r)),done=state.done.has(key),el=document.createElement('article');
 el.className='booking'+(done?' done':'');
 const head=document.createElement('div');head.className='booking-head';
 const no=document.createElement('div');no.className='stopno';no.textContent=i+1;
 const details=document.createElement('div'),customer=document.createElement('div');customer.className='customer';customer.textContent=r.name;
 const sub=document.createElement('div');sub.className='small';sub.textContent='Consumer '+(r.consumer||'—')+(r.area?' · '+r.area:'');
 details.append(customer,sub);head.append(no,details);
 const addr=document.createElement('div');addr.className='address';addr.textContent=r.address||'Address unavailable in booking data';
 const actions=document.createElement('div');actions.className='actions';
 const view=document.createElement('button');view.className='detail-btn';view.textContent='Details / GPS';view.onclick=()=>openDetail(r);
 const mark=document.createElement('button');mark.className='done-btn';
 const queued=state.pendingCompletions.some(x=>String(x.booking_key)===String(r.booking));
 mark.textContent=done?(queued?'Delivered · waiting to sync':'Delivered · synced'):'Mark Done';mark.disabled=done;mark.onclick=()=>completeBooking(r,key,mark);
 actions.append(view,mark);el.append(head,addr,actions);return el;
}
function render(){
 renderPublishedRouteMap();
 const query=$('search').value.trim().toLowerCase();
 const rows=sortRows(state.rows.filter(r=>[r.consumer,r.name,r.area,r.address,r.phone,r.booking].join(' ').toLowerCase().includes(query)));
 const pending=rows.filter(r=>!state.done.has(completionKey(r,state.rows.indexOf(r))));
 const delivered=rows.filter(r=>state.done.has(completionKey(r,state.rows.indexOf(r))));
 $('assignedCount').textContent=state.rows.length;
 $('pendingCount').textContent=state.rows.filter((r,i)=>!state.done.has(completionKey(r,i))).length;
 $('doneCount').textContent=state.rows.filter((r,i)=>state.done.has(completionKey(r,i))).length;
 const parent=$('bookingList');parent.replaceChildren();
 const addSection=(heading,items,emptyText)=>{
  const section=document.createElement('section');section.className='booking-group';
  const title=document.createElement('h2');title.className='booking-group-title';title.textContent=heading+' ('+items.length+')';
  const list=document.createElement('div');list.className='booking-list';
  if(!items.length){const empty=document.createElement('div');empty.className='empty';empty.textContent=emptyText;list.append(empty);}
  else items.forEach((r,i)=>list.append(createBookingCard(r,i)));
  section.append(title,list);parent.append(section);
 };
 addSection('Pending deliveries',pending,'No pending assigned bookings match your search.');
 addSection('Delivered',delivered,'No delivered bookings match your search.');
}
function openDetail(r){state.selected=r;$('stopDetail').replaceChildren();const title=document.createElement('h2');title.className='detail-title';title.textContent=r.name;const small=document.createElement('div');small.className='small';small.textContent=`Consumer ${r.consumer||'—'} · ${r.area||'Area not provided'}`;$('stopDetail').append(title,small);const grid=document.createElement('div');grid.className='detail-grid';const fields=[['Booking No.',r.booking],['Phone',r.phone],['Address',r.address],['Quantity',r.qty]];fields.forEach(([label,value])=>{const div=document.createElement('div'),span=document.createElement('span'),b=document.createElement('b');span.textContent=label;b.textContent=value||'—';div.append(span,b);grid.append(div)});$('stopDetail').append(grid);if(r.phone){const call=document.createElement('a');call.href='tel:'+r.phone.replace(/[^0-9+]/g,'');call.className='nav-button';call.textContent='Call customer';call.style.display='block';call.style.textAlign='center';call.style.textDecoration='none';call.style.padding='12px';call.style.borderRadius='12px';$('stopDetail').append(call)}const routeIndex=rowsForNavigation().findIndex(s=>String(s.booking_key)===String(r.booking));const nav=document.createElement('button');nav.type='button';nav.className='nav-button';nav.textContent=routeIndex>=0?'Navigate to this stop in Samruddhi app':'This stop has no GPS in the live pending route';nav.disabled=routeIndex<0;nav.style.display='block';nav.style.width='100%';nav.style.textAlign='center';nav.style.padding='12px';nav.style.borderRadius='12px';nav.style.marginTop='8px';nav.onclick=()=>{if(routeIndex>=0){navigateToRouteStop(routeIndex);$('stopDialog').close();}};$('stopDetail').append(nav);const gps=document.createElement('section');gps.className='gps-panel';const gtitle=document.createElement('h3');gtitle.textContent='Capture customer GPS';const gdesc=document.createElement('p');gdesc.className='gps-status';const idx=state.rows.indexOf(r);const isDone=state.done.has(completionKey(r,idx));gdesc.textContent=r.manualGpsLookup?'GPS-only capture. This does not require a booking or change delivery status.':(isDone?'Capture a better customer location for office review. Existing office-approved coordinates are protected.':'Mark Done will attempt GPS automatically; use this button only if you want to capture location without marking delivered.');const btn=document.createElement('button');btn.className='gps-button';btn.textContent='Capture GPS only';btn.disabled=!r.consumer;btn.onclick=()=>captureGps(r,btn,r.manualGpsLookup?'delivery_manual_lookup':(isDone?'delivery_after_mark_delivered':'delivery_initial_mapping'));gps.append(gtitle,gdesc,btn);$('stopDetail').append(gps);$('stopDialog').showModal()}
$('closeDialog').onclick=()=>{if(state.pinPickerCancel)state.pinPickerCancel();$('stopDialog').close()};$('stopDialog').addEventListener('click',e=>{if(e.target===$('stopDialog')){if(state.pinPickerCancel)state.pinPickerCancel();$('stopDialog').close()}});

function chooseGpsPin(r,best){
 if(!window.L)return Promise.resolve(null);
 return new Promise(resolve=>{
  const dlg=$('pinPickerDialog'),mapEl=$('pinPickerMap');
  $('pinPickerConsumer').textContent=(r.name||'Customer')+' · Consumer '+r.consumer;
  $('pinPickerAccuracy').textContent='Device GPS accuracy: ±'+best.acc.toFixed(1)+' metres. Drag the pin or tap the map to select the actual main entrance.';
  let map=null,marker=null,street=null,streetFallback=null,satellite=null,layer='street',finished=false;
  const finish=value=>{
   if(finished)return;finished=true;state.pinPickerCancel=null;
   dlg.removeEventListener('cancel',onCancel);
   if(map){map.remove();map=null;}
   if(dlg.open)dlg.close();
   resolve(value);
  };
  const onCancel=()=>finish(null);
  state.pinPickerCancel=()=>finish(null);
  dlg.addEventListener('cancel',onCancel,{once:true});
  try{
   dlg.showModal();
   map=L.map(mapEl,{zoomControl:true,scrollWheelZoom:true,doubleClickZoom:true,touchZoom:true,zoomSnap:0.5,zoomDelta:1,maxZoom:22}).setView([best.lat,best.lng],18);
   streetFallback=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:22,maxNativeZoom:19,keepBuffer:4,updateWhenIdle:true,attribution:'© OpenStreetMap contributors'});
   try{street=typeof L.maplibreGL==='function'?L.maplibreGL({style:'https://tiles.openfreemap.org/styles/liberty'}):streetFallback;}
   catch(_){street=streetFallback;}
   let streetFailed=street===streetFallback; // OpenFreeMap failures use the OpenStreetMap raster fallback.
   streetFallback.on('tileload',()=>{if(layer==='street'&&streetFailed)$('pinPickerCoords').textContent='OpenStreetMap road tiles loaded. Drag the pin to the customer entrance.';});
   streetFallback.on('tileerror',()=>{if(layer==='street')$('pinPickerCoords').textContent='Road map fallback tiles could not load. Pin coordinates remain editable; check the internet connection.';});
   if(street!==streetFallback)street.on('error',()=>{
    streetFailed=true;
    // A late MapLibre road error may arrive after the user has switched to satellite.
    // Record the failure, but only attach the OSM fallback while road mode is active.
    if(layer==='street'&&map){
     if(map.hasLayer(street))map.removeLayer(street);
     if(!map.hasLayer(streetFallback))streetFallback.addTo(map);
     $('pinPickerCoords').textContent='Road map fallback active. You can continue adjusting the entrance pin.';
    }
   });
   satellite=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:22,maxNativeZoom:19,keepBuffer:5,updateWhenIdle:true,attribution:'Tiles © Esri'});
   satellite.on('tileload',()=>{if(layer==='satellite')$('pinPickerCoords').textContent='Satellite imagery tiles loaded. Drag the pin to the customer entrance.';});
   satellite.on('tileerror',()=>{if(layer==='satellite')$('pinPickerCoords').textContent='Satellite imagery could not load. Switch to Road map; the entrance pin remains adjustable.';});
   street.addTo(map);marker=L.marker([best.lat,best.lng],{draggable:true}).addTo(map);
   const update=()=>{
    const p=marker.getLatLng(),offset=distance({lat:best.lat,lng:best.lng},{lat:p.lat,lng:p.lng});
    const accuracyOk=Number.isFinite(best.acc)&&best.acc>0&&best.acc<=30;
    $('pinPickerManualLat').value=p.lat.toFixed(6);$('pinPickerManualLng').value=p.lng.toFixed(6);
    $('pinPickerCoords').textContent='Entrance pin offset: '+Math.round(offset)+' m from GPS'+(offset>500?' · Move within 500 m':'')+(!accuracyOk?' · GPS accuracy must be 30 m or better before saving':'');
    $('pinPickerCoords').classList.toggle('pin-too-far',offset>500||!accuracyOk);$('pinPickerConfirm').disabled=offset>500||!accuracyOk;
   };
   marker.on('dragend',update);map.on('click',e=>{marker.setLatLng(e.latlng);update();});
   $('pinPickerStreet').onclick=()=>{if(layer!=='street'){if(map.hasLayer(satellite))map.removeLayer(satellite);if(streetFailed)streetFallback.addTo(map);else street.addTo(map);layer='street';map.invalidateSize(true);}};
   $('pinPickerSatellite').onclick=()=>{if(layer!=='satellite'){if(map.hasLayer(street))map.removeLayer(street);if(map.hasLayer(streetFallback))map.removeLayer(streetFallback);satellite.addTo(map);layer='satellite';map.invalidateSize(true);}};
   $('pinPickerClose').onclick=()=>finish(null);$('pinPickerCancel').onclick=()=>finish(null);
   $('pinPickerRetry').onclick=()=>finish({retry:true});
   $('pinPickerApplyManual').onclick=()=>{
    const latText=$('pinPickerManualLat').value.trim(),lngText=$('pinPickerManualLng').value.trim(),lat=Number(latText),lng=Number(lngText);
    if(!latText||!lngText||!Number.isFinite(lat)||lat < -90||lat > 90||!Number.isFinite(lng)||lng < -180||lng > 180){
     $('pinPickerCoords').textContent='Enter valid latitude (-90 to 90) and longitude (-180 to 180).';
     $('pinPickerCoords').classList.add('pin-too-far');$('pinPickerConfirm').disabled=true;return;
    }
    marker.setLatLng([lat,lng]);map.setView([lat,lng],Math.max(19,map.getZoom()));update();
   };
   $('pinPickerConfirm').onclick=()=>{const p=marker.getLatLng();finish({lat:p.lat,lng:p.lng});};
   update();
   requestAnimationFrame(()=>{if(map){map.invalidateSize(true);map.setView([best.lat,best.lng],18);}});
   setTimeout(()=>{if(map)map.invalidateSize(true);},350);
   setTimeout(()=>{if(map)map.invalidateSize(true);},900);
  }catch(e){finish(null);}
 });
}
window.__nativeGpsCallbacks=window.__nativeGpsCallbacks||{};
function requestNativeGps(onPosition,onError){
 if(!window.AndroidLocation||typeof window.AndroidLocation.getCurrentLocation!=='function')return false;
 const id='native_'+Date.now()+'_'+Math.random().toString(36).slice(2,10);
 window.__nativeGpsCallbacks[id]=(lat,lng,acc,ts,error,speed,bearing)=>{
  delete window.__nativeGpsCallbacks[id];
  if(error){onError({code:2,message:String(error)});return;}
  onPosition({coords:{latitude:Number(lat),longitude:Number(lng),accuracy:Number(acc),speed:speed==null?null:Number(speed),heading:bearing==null?null:Number(bearing)},timestamp:Number(ts)||Date.now()});
 };
 try{window.AndroidLocation.getCurrentLocation(id);setTimeout(()=>{delete window.__nativeGpsCallbacks[id]},35000);return true;}
 catch(e){delete window.__nativeGpsCallbacks[id];onError({code:2,message:e.message||'Native Android GPS request failed'});return false;}
}
async function captureGps(r,button,captureMode='delivery_initial_mapping',options={}){
 const browserGps=!!navigator.geolocation;
 const nativeGps=!!(window.AndroidLocation&&typeof window.AndroidLocation.getCurrentLocation==='function');
 if(!browserGps&&!nativeGps){const msg='No location provider is available. Open the official app in Chrome or the Samruddhi Android app.';if(!options.silent)alert(msg);return {saved:false,message:msg}}
 const detail=$('stopDetail');
 const status=detail?detail.querySelector('.gps-status'):null;
 button.disabled=true;button.textContent='Finding best GPS…';
 try{
  // Delivery captures use the same stationary-cluster rule as the consumer location form.
  // Never average moving coordinates; require a stable stop before showing the entrance pin.
  const requiresStableStop=String(captureMode||'').startsWith('delivery_');
  const stableStop=requiresStableStop?await waitForStableStopFix(30000):null;
  if(requiresStableStop&&!stableStop){const d=window.__lastSamruddhiGpsDiagnostics||{};const detail=d.callbacks?(' Received '+d.callbacks+' GPS callback(s); best reported accuracy '+(d.bestAccuracy==null?'unknown':Math.round(d.bestAccuracy)+' m')+'; eligible readings '+(d.eligible||0)+'; rejected for accuracy '+(d.rejectedAccuracy||0)+'; permission '+(d.permission||'unknown')+'.'):(' No GPS callbacks received; permission '+(d.permission||'unknown')+'. '+(d.lastError||'No browser or Android location response.'));throw new Error('GPS capture diagnostics: '+detail+' No delivery GPS was saved. Check precise location permission and keep this screen open outdoors; retry only after the cause is corrected.');}
  const best=stableStop||await new Promise((resolve,reject)=>{
   let watchId=null,deadline=null,bestFix=null,finished=false,startedAt=Date.now();
   const finish=(err)=>{
    if(finished)return;finished=true;
    if(watchId!==null&&navigator.geolocation)navigator.geolocation.clearWatch(watchId);
    if(deadline!==null)clearTimeout(deadline);
    if(err)reject(err);else resolve(bestFix);
   };
   deadline=setTimeout(()=>finish(bestFix&&bestFix.acc>0&&bestFix.acc<=1000?null:new Error('No valid location fix received within 40 seconds. Check Android Location and precise permission, move outdoors, then retry.')),40000);
   const acceptPosition=pos=>{
    if(finished)return;
    const c=pos.coords,acc=Number(c.accuracy);
    if(!Number.isFinite(acc)||acc<=0||acc>1000)return;
    const fix={lat:Number(c.latitude),lng:Number(c.longitude),acc,ts:Number(pos.timestamp)||Date.now()};
    if(!Number.isFinite(fix.lat)||fix.lat < -90||fix.lat > 90||!Number.isFinite(fix.lng)||fix.lng < -180||fix.lng > 180||
       fix.ts>Date.now()+5000||Date.now()-fix.ts>10000)return;
    if(!bestFix||fix.acc<bestFix.acc)bestFix=fix;
    button.textContent='Best GPS '+Math.round(bestFix.acc)+' m…';
    if(status)status.textContent='Improving GPS fix · best so far '+Math.round(bestFix.acc)+' m';
    const elapsed=Date.now()-startedAt;if((bestFix.acc<=7&&elapsed>=3000)||(bestFix.acc<=10&&elapsed>=5000)||(bestFix.acc<=30&&elapsed>=15000))finish();
   };
   let nativeRequested=false;
   const acceptError=err=>{if(err.code===1&&!nativeRequested)finish(new Error('Browser location permission denied. Allow precise location or use the Samruddhi Android app.'));else if(status)status.textContent='One location provider is unavailable; waiting for the other provider…';};
   // Start native fused location independently before browser geolocation.
   try{nativeRequested=requestNativeGps(acceptPosition,err=>{if(status)status.textContent='Native location: '+(err.message||'unavailable')+'; checking browser location…';});}catch(_){nativeRequested=false;}
   if(browserGps){
    try{watchId=navigator.geolocation.watchPosition(acceptPosition,acceptError,{enableHighAccuracy:true,timeout:25000,maximumAge:0});}catch(_){watchId=null;}
    try{navigator.geolocation.getCurrentPosition(acceptPosition,acceptError,{enableHighAccuracy:true,timeout:20000,maximumAge:0});}catch(_){ }
    // Network-assisted coarse fix is a secondary candidate, never a relaxed save rule.
    try{navigator.geolocation.getCurrentPosition(acceptPosition,acceptError,{enableHighAccuracy:false,timeout:15000,maximumAge:0});}catch(_){ }
   }
   if(!nativeRequested&&!browserGps)finish(new Error('No supported location provider is available on this device.'));
  });
  if(!best||!Number.isFinite(best.acc)||best.acc<=0||best.acc>1000)throw new Error('No valid GPS coordinate was received. Keep Location enabled and retry.');
  const accuracy=best.acc;
  let pin={lat:best.lat,lng:best.lng};
  // Every capture mode uses the same movable entrance-pin confirmation workflow.
  // A <=7 m fix may open the map immediately; otherwise the bounded refinement/cluster rules apply.
  // The raw device measurement remains separate from the manually selected entrance coordinate.
  const selected=options.autoPin?{lat:best.lat,lng:best.lng}:await chooseGpsPin(r,best);
  if(selected?.retry){if(status)status.textContent='Refreshing GPS…';return await captureGps(r,button,captureMode,options);}
  if(!selected){if(status)status.textContent='Map selection cancelled or GPS accuracy is above 30 m. No location was submitted.';button.textContent='Capture GPS again';return {saved:false,message:'Pin confirmation unavailable. GPS accuracy must be 30 m or better.'};}
  pin=selected;
  const payload={booking_key:String(r.booking||''),consumer_no:r.consumer,raw_lat:best.lat,raw_lng:best.lng,pin_lat:pin.lat,pin_lng:pin.lng,lat:pin.lat,lng:pin.lng,acc:accuracy,
   // Keep the device GPS fix separate from the entrance pin selected on the map.
   readings:(best.samples||[{lat:best.lat,lng:best.lng,acc:accuracy,ts:best.ts}]),capture_mode:captureMode};
  try{
   const result=await api({action:'gps_capture',...payload});
   if(!r.manualGpsLookup)state.gpsCaptured.add(completionKey(r,state.rows.indexOf(r)));
   persist();
   if(status)status.textContent='Best GPS saved · '+Math.round(accuracy)+' m accuracy · ready for route optimization (office verification paused).';
   button.textContent='GPS saved · '+Math.round(accuracy)+' m';
   const msg=(result.message||'Best available GPS fix saved.')+' Accuracy: about '+Math.round(accuracy)+' metres.';
   if(!options.silent)alert(msg);
   return {saved:true,message:msg,accuracy};
  }catch(err){
   const networkFailure=!navigator.onLine||/failed to fetch|networkerror|load failed/i.test(err.message||'');
   if(!networkFailure)throw err;
   if(!state.pendingGps.some(x=>String(x.booking_key||'')===String(payload.booking_key||'')&&x.consumer_no===payload.consumer_no))state.pendingGps.push(payload);
   if(!r.manualGpsLookup)state.gpsCaptured.add(completionKey(r,state.rows.indexOf(r)));
   persist();
   if(status)status.textContent='Best GPS captured · '+Math.round(accuracy)+' m · waiting for internet sync.';
   button.textContent='GPS queued · '+Math.round(accuracy)+' m';
   const msg='Best GPS captured on this phone and queued to sync. Accuracy: about '+Math.round(accuracy)+' metres.';
   if(!options.silent)alert(msg);
   return {saved:false,queued:true,message:msg,accuracy};
  }
 }catch(err){
  const msg=err?.message||'GPS capture failed.';
  if(status)status.textContent=msg;
  button.textContent='Retry GPS';
  if(!options.silent)alert(msg);
  return {saved:false,message:msg};
 }finally{button.disabled=false}
}

// In-app web release updates: no APK download is required for hosted HTML/JS/CSS releases.
// Native Android binary changes still require an Android package update.
async function setupInAppUpdates(){
 if(!('serviceWorker' in navigator)||location.protocol==='file:')return;
 const bar=$('appUpdateBar'),status=$('appUpdateStatus'),button=$('appForceUpdate');
 if(!bar||!status||!button)return;
 bar.hidden=false;
 let registration=null,reloading=false;
 const setStatus=(message,available=false)=>{
  status.textContent=message;
  button.textContent=available?'Update now':'Force update';
  button.disabled=false;
 };
 navigator.serviceWorker.addEventListener('controllerchange',()=>{
  if(reloading)return;reloading=true;
  status.textContent='Update installed. Refreshing app…';
  setTimeout(()=>location.reload(),250);
 });
 try{
  registration=await navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'});
  await navigator.serviceWorker.ready;
  registration.addEventListener('updatefound',()=>{
   const worker=registration.installing;if(!worker)return;
   worker.addEventListener('statechange',()=>{
    if(worker.state==='installed'&&navigator.serviceWorker.controller){
     setStatus('New app version downloaded. Applying update…',true);
     if(registration.waiting)registration.waiting.postMessage({type:'SKIP_WAITING'});
    }
   });
  });
  if(registration.waiting){setStatus('An app update is ready to install.',true);}
  else setStatus('Build '+APP_BUILD+' loaded.');
  button.addEventListener('click',async()=>{
   button.disabled=true;status.textContent='Checking and downloading the latest app version…';
   try{
    await registration.update();
    if(registration.waiting){registration.waiting.postMessage({type:'SKIP_WAITING'});status.textContent='Installing update…';}
    else if(registration.installing){status.textContent='Downloading update… app will refresh automatically.';}
    else setStatus('Build '+APP_BUILD+' is current.');
   }catch(error){setStatus('Update check failed. Check internet and tap Force update again.');}
  });
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')registration.update().catch(()=>{});});
 }catch(error){setStatus('In-app update service unavailable. Check internet and reopen the app.');}
}

setupInAppUpdates();
restore();
