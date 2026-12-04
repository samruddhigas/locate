package com.samruddhigas.delivery

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import org.json.JSONArray
import org.json.JSONObject

class ShiftLocationService : Service() {
    private val prefs by lazy { getSharedPreferences("samruddhi_shift_gps", MODE_PRIVATE) }
    private val fused by lazy { LocationServices.getFusedLocationProviderClient(this) }
    private var callback: LocationCallback? = null
    private var lastSavedAt = 0L
    private var navigationMode = false

    override fun onCreate() {
        super.onCreate()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Delivery shift location", NotificationManager.IMPORTANCE_LOW)
            )
        }
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("Samruddhi delivery shift tracking")
            .setContentText("Location is collected only while signed in for your delivery shift.")
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        else startForeground(NOTIFICATION_ID, notification)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val owner = intent?.getStringExtra("delivery_man")
        val session = intent?.getStringExtra("track_session_id")
        synchronized(QUEUE_LOCK) {
            val oldOwner = prefs.getString(KEY_OWNER, null)
            val oldSession = prefs.getString(KEY_SESSION, null)
            if (owner != null && session != null) {
                if (oldOwner != owner || oldSession != session) {
                    prefs.edit().putString(KEY_POINTS, "[]").putString(KEY_RECENT, "[]").apply()
                }
                prefs.edit().putString(KEY_OWNER, owner).putString(KEY_SESSION, session).putBoolean(KEY_ACTIVE, true).apply()
            } else if (oldOwner.isNullOrBlank() || oldSession.isNullOrBlank()) {
                stopSelf()
                return START_NOT_STICKY
            } else {
                prefs.edit().putBoolean(KEY_ACTIVE, true).apply()
            }
        }
        val requestedNavigationMode = intent?.getBooleanExtra("navigation_mode", navigationMode) ?: navigationMode
        if (requestedNavigationMode != navigationMode) {
            navigationMode = requestedNavigationMode
            callback?.let { fused.removeLocationUpdates(it) }
            callback = null
        }
        if (callback == null) beginUpdates()
        return START_STICKY
    }

    @Suppress("MissingPermission")
    private fun beginUpdates() {
        val fine = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!fine && !coarse) { stopSelf(); return }
        val intervalMs = if (navigationMode) 1000L else 5000L
        val minIntervalMs = if (navigationMode) 750L else 2500L
        val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, intervalMs)
            .setMinUpdateIntervalMillis(minIntervalMs).setMinUpdateDistanceMeters(0f).setWaitForAccurateLocation(false).build()
        callback = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) { result.locations.forEach { savePoint(it) } }
        }
        try { fused.requestLocationUpdates(request, callback!!, mainLooper) } catch (_: SecurityException) { stopSelf() }
    }

    private fun savePoint(location: Location) {
        synchronized(QUEUE_LOCK) {
        if (!prefs.getBoolean(KEY_ACTIVE, false)) return
        val now = System.currentTimeMillis()
        val minimumSaveInterval = if (navigationMode) 1000L else 5000L
        if (now - lastSavedAt < minimumSaveInterval) return
        val lat=location.latitude; val lng=location.longitude; val accuracy=location.accuracy.toDouble()
        if (!lat.isFinite() || lat !in -90.0..90.0 || !lng.isFinite() || lng !in -180.0..180.0 || !accuracy.isFinite() || accuracy<=0.0 || accuracy>1000.0) return
        val points=try { JSONArray(prefs.getString(KEY_POINTS,"[]") ?: "[]") } catch (_:Exception) { JSONArray() }
        val sample=JSONObject().put("lat",lat).put("lng",lng).put("accuracy_m",accuracy).put("captured_at",location.time)
            .put("speed_mps",if(location.hasSpeed()) location.speed.toDouble() else JSONObject.NULL)
            .put("bearing_deg",if(location.hasBearing()) location.bearing.toDouble() else JSONObject.NULL)
            .put("provider",location.provider ?: "fused")
        points.put(sample)
        val trimmed=JSONArray(); val start=(points.length()-MAX_POINTS).coerceAtLeast(0)
        for(i in start until points.length()) trimmed.put(points.getJSONObject(i))
        val recent=try { JSONArray(prefs.getString(KEY_RECENT,"[]") ?: "[]") } catch (_:Exception) { JSONArray() }
        recent.put(sample)
        val recentTrimmed=JSONArray(); val recentStart=(recent.length()-MAX_RECENT).coerceAtLeast(0)
        for(i in recentStart until recent.length()) recentTrimmed.put(recent.getJSONObject(i))
        prefs.edit().putString(KEY_POINTS,trimmed.toString()).putString(KEY_RECENT,recentTrimmed.toString()).apply()
        lastSavedAt=now
        }
    }

    override fun onDestroy() {
        callback?.let { fused.removeLocationUpdates(it) }; callback=null
        navigationMode = false
        synchronized(QUEUE_LOCK) { prefs.edit().putBoolean(KEY_ACTIVE, false).apply() }
        stopForeground(STOP_FOREGROUND_REMOVE); super.onDestroy()
    }
    override fun onBind(intent: Intent?): IBinder? = null
    companion object { const val CHANNEL_ID="samruddhi_delivery_shift_location"; const val NOTIFICATION_ID=4107; const val KEY_POINTS="buffered_points"; const val KEY_RECENT="recent_points"; const val KEY_OWNER="delivery_owner"; const val KEY_SESSION="track_session"; const val KEY_ACTIVE="tracking_active"; const val MAX_POINTS=5000; const val MAX_RECENT=60; val QUEUE_LOCK=Any() }
}