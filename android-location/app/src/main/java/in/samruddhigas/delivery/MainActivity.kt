package com.samruddhigas.delivery

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import org.json.JSONArray
import android.os.Bundle
import android.os.Build
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource

class MainActivity : Activity() {
    private lateinit var web: WebView
    private var pendingCallback: String? = null
    private var permissionInFlight = false
    private var pendingShiftStart = false
    private var pendingShiftUser: String? = null
    private var pendingShiftSession: String? = null
    private val permissionRequest = 7001
    private val notificationPermissionRequest = 7002
    private val appUrl = "https://samruddhigas.github.io/locate/deliveryapp/"

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.databaseEnabled = true
        web.settings.setGeolocationEnabled(true)
        web.settings.allowFileAccess = false
        web.webViewClient = WebViewClient()
        web.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
                val granted = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                callback.invoke(origin, granted, false)
            }
        }
        web.addJavascriptInterface(NativeLocationBridge(), "AndroidLocation")
        setContentView(web)
        web.loadUrl(appUrl)
        requestFineLocationIfNeeded()
    }


    private fun launchShiftService() {
        val user = pendingShiftUser ?: return
        val session = pendingShiftSession ?: return
        val intent = Intent(this, ShiftLocationService::class.java)
            .putExtra("delivery_man", user)
            .putExtra("track_session_id", session)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(intent) else startService(intent)
        pendingShiftStart = false
        pendingShiftUser = null
        pendingShiftSession = null
    }

    private fun requestFineLocationIfNeeded() {
        val fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!fine && !permissionInFlight) { permissionInFlight = true; ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), permissionRequest) }
    }

    inner class NativeLocationBridge {
        @JavascriptInterface
        fun startShiftTracking(userName: String, trackSessionId: String) {
            runOnUiThread {
                if (userName.isBlank() || userName.length > 100 || !trackSessionId.matches(Regex("[0-9a-fA-F-]{36}"))) return@runOnUiThread
                pendingShiftUser = userName
                pendingShiftSession = trackSessionId
                val fine = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                if (!fine) { pendingShiftStart = true; requestFineLocationIfNeeded(); return@runOnUiThread }
                if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    // Android allows a location foreground service without drawer notification permission.
                    // Ask for notification visibility, but never block the GPS tracking service on that choice.
                    ActivityCompat.requestPermissions(this@MainActivity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), notificationPermissionRequest)
                }
                launchShiftService()
            }
        }

        @JavascriptInterface
        fun stopShiftTracking() { runOnUiThread { stopService(Intent(this@MainActivity, ShiftLocationService::class.java)) } }

        @JavascriptInterface
        fun setNavigationMode(enabled: Boolean) {
            runOnUiThread {
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return@runOnUiThread
                val intent = Intent(this@MainActivity, ShiftLocationService::class.java).putExtra("navigation_mode", enabled)
                // Navigation mode is requested from the visible DeliveryApp activity. Use the
                // foreground-service start path on Android 8+ so a service restart cannot fail
                // with BackgroundServiceStartNotAllowedException.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(intent) else startService(intent)
            }
        }

        @JavascriptInterface
        fun getTrackSamples(callbackId: String) {
            runOnUiThread {
                if (!callbackId.matches(Regex("[A-Za-z0-9_-]{1,100}"))) return@runOnUiThread
                val prefs = getSharedPreferences("samruddhi_shift_gps", MODE_PRIVATE)
                val raw = synchronized(ShiftLocationService.QUEUE_LOCK) { prefs.getString(ShiftLocationService.KEY_RECENT, "[]") ?: "[]" }
                val safe = org.json.JSONObject.quote(raw)
                web.evaluateJavascript("window.__nativeTrackCallbacks&&window.__nativeTrackCallbacks['" + callbackId + "']&&window.__nativeTrackCallbacks['" + callbackId + "'](" + safe + ");", null)
            }
        }


        @JavascriptInterface
        fun getPendingTrackSamples(callbackId: String) {
            runOnUiThread {
                if (!callbackId.matches(Regex("[A-Za-z0-9_-]{1,100}"))) return@runOnUiThread
                val prefs = getSharedPreferences("samruddhi_shift_gps", MODE_PRIVATE)
                val raw = synchronized(ShiftLocationService.QUEUE_LOCK) { prefs.getString(ShiftLocationService.KEY_POINTS, "[]") ?: "[]" }
                val safe = org.json.JSONObject.quote(raw)
                web.evaluateJavascript("window.__nativeTrackCallbacks&&window.__nativeTrackCallbacks['" + callbackId + "']&&window.__nativeTrackCallbacks['" + callbackId + "'](" + safe + ");", null)
            }
        }

        @JavascriptInterface
        fun clearTrackSamples() {
            synchronized(ShiftLocationService.QUEUE_LOCK) {
                getSharedPreferences("samruddhi_shift_gps", MODE_PRIVATE).edit()
                    .putString(ShiftLocationService.KEY_POINTS, "[]")
                    .putString(ShiftLocationService.KEY_RECENT, "[]")
                    .remove(ShiftLocationService.KEY_OWNER)
                    .remove(ShiftLocationService.KEY_SESSION)
                    .putBoolean(ShiftLocationService.KEY_ACTIVE, false).apply()
            }
        }

        @JavascriptInterface
        fun ackTrackSamples(count: Int) {
            synchronized(ShiftLocationService.QUEUE_LOCK) {
                val prefs = getSharedPreferences("samruddhi_shift_gps", MODE_PRIVATE)
                val points = try { JSONArray(prefs.getString(ShiftLocationService.KEY_POINTS, "[]") ?: "[]") } catch (_: Exception) { JSONArray() }
                val remaining = JSONArray()
                for (i in count.coerceIn(0, points.length()) until points.length()) remaining.put(points.getJSONObject(i))
                prefs.edit().putString(ShiftLocationService.KEY_POINTS, remaining.toString()).apply()
            }
        }

        @JavascriptInterface
        fun getCurrentLocation(callbackId: String) {
            runOnUiThread {
                if (!callbackId.matches(Regex("[A-Za-z0-9_-]{1,100}"))) return@runOnUiThread
                val fine = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                if (!fine) {
                    pendingCallback = callbackId
                    requestFineLocationIfNeeded()
                    return@runOnUiThread
                }
                fetchFusedLocation(callbackId)
            }
        }
    }

    private fun isFreshLocation(location: Location): Boolean {
        val age = System.currentTimeMillis() - location.time
        return location.latitude.isFinite() && location.longitude.isFinite() &&
            location.latitude in -90.0..90.0 && location.longitude in -180.0..180.0 &&
            location.accuracy.isFinite() && location.accuracy > 0f &&
            age >= -5_000L && age <= 10_000L
    }

    private fun fetchFusedLocation(callbackId: String) {
        val client = LocationServices.getFusedLocationProviderClient(this)
        val cancellation = CancellationTokenSource()
        val handler = Handler(Looper.getMainLooper())
        var completed = false
        // Bound stalled fused-location Tasks and fall back to GPS/network providers.
        val fallback = Runnable {
            if (!completed) {
                completed = true
                cancellation.cancel()
                fetchPlatformLocation(callbackId, null)
            }
        }
        handler.postDelayed(fallback, 8_000L)
        client.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, cancellation.token)
            .addOnSuccessListener { location ->
                if (completed) return@addOnSuccessListener
                completed = true
                handler.removeCallbacks(fallback)
                if (location != null && isFreshLocation(location) && location.accuracy <= 10f) {
                    sendGps(callbackId, location)
                } else {
                    fetchPlatformLocation(callbackId, location?.takeIf { isFreshLocation(it) })
                }
            }
            .addOnFailureListener {
                if (completed) return@addOnFailureListener
                completed = true
                handler.removeCallbacks(fallback)
                fetchPlatformLocation(callbackId, null)
            }
    }

    @SuppressLint("MissingPermission")
    private fun fetchPlatformLocation(callbackId: String, initial: Location?) {
        val manager = getSystemService(LOCATION_SERVICE) as LocationManager
        val handler = Handler(Looper.getMainLooper())
        val startedAt = System.currentTimeMillis()
        var best: Location? = initial
        var finished = false

        lateinit var listener: LocationListener
        lateinit var timeout: Runnable
        fun finish() {
            if (finished) return
            finished = true
            try { manager.removeUpdates(listener) } catch (_: Exception) { }
            handler.removeCallbacks(timeout)
            val result = best
            if (result != null && isFreshLocation(result)) sendGps(callbackId, result)
            else sendGpsError(callbackId, "Android GPS and network providers returned no fresh location")
        }

        timeout = Runnable { finish() }
        listener = LocationListener { location ->
            if (!finished && isFreshLocation(location) &&
                (best == null || location.accuracy < best!!.accuracy)) best = location
            val candidate = best
            if (!finished && candidate != null && ((candidate.accuracy <= 7f && System.currentTimeMillis() - startedAt >= 3_000) ||
                    (candidate.accuracy <= 10f && System.currentTimeMillis() - startedAt >= 5_000) ||
                    (candidate.accuracy <= 30f && System.currentTimeMillis() - startedAt >= 15_000))) finish()
        }

        var requested = false
        for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
            try {
                if (manager.isProviderEnabled(provider)) {
                    manager.requestLocationUpdates(provider, 1_000L, 0f, listener, Looper.getMainLooper())
                    requested = true
                }
            } catch (_: Exception) { }
        }
        if (!requested) { finish(); return }
        handler.postDelayed(timeout, 20_000L)
    }

    private fun sendGps(callbackId: String, location: Location) {
        val speed = if (location.hasSpeed()) location.speed.toDouble().toString() else "null"
        val bearing = if (location.hasBearing()) location.bearing.toDouble().toString() else "null"
        val js = "window.__nativeGpsCallbacks&&window.__nativeGpsCallbacks['" + callbackId + "']&&window.__nativeGpsCallbacks['" + callbackId + "'](" + location.latitude + "," + location.longitude + "," + location.accuracy + "," + location.time + ",null," + speed + "," + bearing + ");"
        web.post { web.evaluateJavascript(js, null) }
    }

    private fun sendGpsError(callbackId: String, message: String) {
        val safe = message.replace("\\", "\\\\").replace("'", "\\'").replace("\n", " ")
        val js = "window.__nativeGpsCallbacks&&window.__nativeGpsCallbacks['" + callbackId + "']&&window.__nativeGpsCallbacks['" + callbackId + "'](null,null,0,Date.now(),'" + safe + "');"
        web.post { web.evaluateJavascript(js, null) }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == notificationPermissionRequest) {
            // The foreground location service is started independently of this optional permission.
            // POST_NOTIFICATIONS only controls whether its notification appears in the drawer.
        }
        if (requestCode == permissionRequest) {
            permissionInFlight = false
            if (pendingShiftStart && grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                pendingShiftStart = false
                if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), notificationPermissionRequest)
                }
                launchShiftService()
            } else if (pendingShiftStart) pendingShiftStart = false
            val callback = pendingCallback
            pendingCallback = null
            if (callback != null) {
                if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) fetchFusedLocation(callback)
                else sendGpsError(callback, "Precise location permission was denied in Android")
            }
        }
    }

    override fun onBackPressed() {
        if (::web.isInitialized && web.canGoBack()) web.goBack() else super.onBackPressed()
    }
}
