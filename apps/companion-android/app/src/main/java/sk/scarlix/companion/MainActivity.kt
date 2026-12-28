package sk.scarlix.companion

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.GridLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

/**
 * ScarLiX Companion (Milestones 4–5, spec §6.4): portrait, big touch targets,
 * three home choices — Microphone / Sound Pads / Remote Control.
 *
 * Honesty notes: there is no camera QR scanner yet (paste the QR text or
 * type the address + code). The microphone (Milestone 6) captures with
 * AudioRecord at mono 48 kHz PCM16 and streams framed PCM to the desktop;
 * RECORD_AUDIO is requested only when the user starts it from the
 * Microphone screen, streaming shows a live status, and leaving the
 * screen stops capture. Monitoring on the desktop is off by default.
 */
class MainActivity : Activity() {

    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var statusPoller: Runnable? = null
    private val micRunning = AtomicBoolean(false)
    private val micMuted = AtomicBoolean(false)
    private var micThread: Thread? = null
    private var pendingMicStart: (() -> Unit)? = null

    private val prefs by lazy { getSharedPreferences("companion", Context.MODE_PRIVATE) }

    private data class Pairing(
        val host: String,
        val port: Int,
        val token: String,
        val fingerprint: String,
        val desktopName: String,
        val roles: List<String>
    )

    private fun savedPairing(): Pairing? {
        val token = prefs.getString("token", null) ?: return null
        val host = prefs.getString("host", null) ?: return null
        val fingerprint = prefs.getString("fingerprint", null) ?: return null
        return Pairing(
            host = host,
            port = prefs.getInt("port", 38766),
            token = token,
            fingerprint = fingerprint,
            desktopName = prefs.getString("desktopName", "Studio") ?: "Studio",
            roles = (prefs.getString("roles", "") ?: "").split(",").filter { it.isNotBlank() }
        )
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedPairing() != null) showHome() else showPairing()
    }

    override fun onDestroy() {
        stopMicrophone()
        stopStatusPolling()
        io.shutdownNow()
        super.onDestroy()
    }

    // ── small view helpers ──────────────────────────────────────────────────

    private fun column(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(48, 48, 48, 48)
        setBackgroundColor(Color.rgb(18, 18, 24))
    }

    private fun screen(content: LinearLayout) {
        stopStatusPolling()
        setContentView(ScrollView(this).apply { addView(content) })
    }

    private fun title(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 30f
        setTextColor(Color.WHITE)
        gravity = Gravity.CENTER
        setPadding(0, 24, 0, 24)
    }

    private fun label(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 17f
        setTextColor(Color.rgb(210, 210, 220))
        setPadding(0, 12, 0, 12)
    }

    private fun bigButton(text: String, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        textSize = 22f
        minHeight = 160
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { setMargins(0, 12, 0, 12) }
    }

    private fun input(hint: String, numeric: Boolean = false): EditText = EditText(this).apply {
        this.hint = hint
        textSize = 19f
        setTextColor(Color.WHITE)
        setHintTextColor(Color.rgb(140, 140, 155))
        if (numeric) inputType = InputType.TYPE_CLASS_NUMBER
        minHeight = 130
    }

    // ── pairing screen ──────────────────────────────────────────────────────

    private fun showPairing() {
        val root = column()
        root.addView(title("🎶 ScarLiX Companion"))
        root.addView(label(
            "On the studio computer, a parent opens Parent Mode → Connect Phone " +
                "and turns the phone connection on. Then pair this phone here."
        ))
        val qrInput = input("Paste the QR code text (scarlix://pair?...)")
        val hostInput = input("Studio address, e.g. 192.168.1.20")
        val portInput = input("Port (usually 38766)", numeric = true).apply { setText("38766") }
        val codeInput = input("6-digit pairing code", numeric = true)
        val nameInput = input("This phone's name").apply { setText(android.os.Build.MODEL ?: "Android phone") }
        val message = label("")
        root.addView(qrInput)
        root.addView(label("…or type it in:"))
        root.addView(hostInput)
        root.addView(portInput)
        root.addView(codeInput)
        root.addView(nameInput)
        root.addView(bigButton("Pair with the studio") {
            val payload = parsePairingPayload(qrInput.text.toString())
            val deviceName = nameInput.text.toString().trim().ifBlank { "Android phone" }
            if (payload != null) {
                startPairing(payload.host, payload.port, payload.code, payload.secret, payload.fingerprint, deviceName, message)
            } else {
                val host = hostInput.text.toString().trim()
                val port = portInput.text.toString().toIntOrNull() ?: 38766
                val code = codeInput.text.toString().trim()
                if (host.isBlank() || code.length != 6) {
                    message.text = "Paste the QR text, or type the studio address and the 6-digit code."
                } else {
                    startPairing(host, port, code, null, null, deviceName, message)
                }
            }
        })
        root.addView(message)
        screen(root)
    }

    private fun startPairing(
        host: String,
        port: Int,
        code: String,
        secret: String?,
        fingerprint: String?,
        deviceName: String,
        message: TextView
    ) {
        message.text = "Asking the studio…"
        io.execute {
            try {
                val client = CompanionClient(host, port, fingerprint)
                val first = client.pair(code, secret, deviceName)
                if (first.status != 202) {
                    showMessage(message, first.json.optString("error", "Pairing was refused. Check the code and try again."))
                    return@execute
                }
                val desktopName = first.json.optString("desktopName", "Studio")
                val seen = client.seenFingerprint
                if (fingerprint == null && seen != null) client.pinnedFingerprint = seen
                showMessage(
                    message,
                    "Waiting for a parent to approve “$deviceName” on $desktopName…" +
                        (seen?.let { "\nStudio fingerprint: ${it.take(16)}…" } ?: "")
                )
                val requestId = first.json.getString("requestId")
                val pollSecret = first.json.getString("pollSecret")
                repeat(110) {
                    Thread.sleep(1000)
                    val poll = client.pollPairing(requestId, pollSecret)
                    when (poll.json.optString("status")) {
                        "approved" -> {
                            val roles = mutableListOf<String>()
                            val array = poll.json.optJSONArray("roles")
                            if (array != null) for (i in 0 until array.length()) roles.add(array.optString(i))
                            prefs.edit()
                                .putString("host", host)
                                .putInt("port", port)
                                .putString("token", poll.json.getString("token"))
                                .putString("fingerprint", client.pinnedFingerprint ?: seen ?: "")
                                .putString("desktopName", desktopName)
                                .putString("roles", roles.joinToString(","))
                                .apply()
                            main.post { showHome() }
                            return@execute
                        }
                        "denied", "expired" -> {
                            showMessage(message, poll.json.optString("error", "Pairing did not finish. Try again."))
                            return@execute
                        }
                    }
                }
                showMessage(message, "Timed out waiting for approval. Ask for a new code and try again.")
            } catch (e: Exception) {
                showMessage(
                    message,
                    "Could not reach the studio. Check that both devices are on the same home Wi-Fi " +
                        "and the address is right. (${e.message})"
                )
            }
        }
    }

    private fun showMessage(view: TextView, text: String) {
        main.post { view.text = text }
    }

    // ── home / remote / pads / microphone ───────────────────────────────────

    private fun showHome() {
        stopMicrophone()
        val pairing = savedPairing() ?: return showPairing()
        val root = column()
        root.addView(title("🎶 ScarLiX Companion"))
        val status = label("Connecting to ${pairing.desktopName}…")
        root.addView(status)
        root.addView(bigButton("🎤 Microphone") { showMicrophone() })
        root.addView(bigButton("🥁 Sound Pads") { showPads() })
        root.addView(bigButton("🎛️ Remote Control") { showRemote() })
        root.addView(bigButton("Unpair this phone") {
            prefs.edit().clear().apply()
            showPairing()
        })
        screen(root)
        pollStatus(pairing, status)
    }

    private fun showMicrophone() {
        val pairing = savedPairing() ?: return showPairing()
        val root = column()
        root.addView(title("🎤 Microphone"))
        val status = label("Connecting to ${pairing.desktopName}…")
        root.addView(status)
        if ("microphone" !in pairing.roles) {
            root.addView(label(
                "A parent did not give this phone the Microphone role. " +
                    "On the studio: Parent Mode → Connect Phone → revoke and pair again with Microphone ticked."
            ))
            root.addView(bigButton("← Back") { showHome() })
            screen(root)
            pollStatus(pairing, status)
            return
        }
        val permission = label(micPermissionText())
        root.addView(permission)
        root.addView(label(
            "Your voice streams to the studio as an extra microphone track. " +
                "Nothing is captured until you tap Start, the studio shows a live level, " +
                "and leaving this screen stops the microphone. Monitoring on the studio " +
                "speakers is off unless a parent turns it on."
        ))
        val meter = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            minHeight = 64
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { setMargins(0, 16, 0, 16) }
        }
        root.addView(label("Microphone level"))
        root.addView(meter)
        val micState = label("⚪ Microphone is off.")
        root.addView(micState)
        lateinit var startButton: Button
        lateinit var muteButton: Button
        startButton = bigButton("🎤 Start microphone") {
            if (micRunning.get()) {
                stopMicrophone()
                micState.text = "⚪ Microphone stopped."
                meter.progress = 0
                startButton.text = "🎤 Start microphone"
            } else {
                startMicrophone(pairing, micState, meter, permission) {
                    startButton.text = "⏹ Stop microphone"
                }
            }
        }
        root.addView(startButton)
        muteButton = bigButton("🔇 Mute") {
            val muted = !micMuted.get()
            micMuted.set(muted)
            muteButton.text = if (muted) "🔊 Unmute" else "🔇 Mute"
            if (micRunning.get()) {
                micState.text = if (muted) "🔇 Live but muted — the studio hears silence."
                    else "🔴 Live — the studio hears this microphone."
            }
        }
        root.addView(muteButton)
        root.addView(bigButton("← Back (stops microphone)") { showHome() })
        screen(root)
        pollStatus(pairing, status)
    }

    private fun micPermissionText(): String =
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            "✅ Microphone permission is allowed for this app."
        } else {
            "Microphone permission is not allowed yet — Android will ask when you tap Start."
        }

    override fun onRequestPermissionsResult(
        requestCode: Int, permissions: Array<out String>, grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != 6006) return
        val granted = grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED
        val start = pendingMicStart
        pendingMicStart = null
        if (granted) start?.invoke()
    }

    private fun startMicrophone(
        pairing: Pairing,
        micState: TextView,
        meter: ProgressBar,
        permission: TextView,
        onStarted: () -> Unit
    ) {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            // asked only here, on entering Microphone mode and tapping Start
            pendingMicStart = { startMicrophone(pairing, micState, meter, permission, onStarted) }
            micState.text = "Android is asking for microphone permission…"
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 6006)
            return
        }
        permission.text = micPermissionText()
        micMuted.set(false)
        micRunning.set(true)
        micState.text = "Connecting the microphone to ${pairing.desktopName}…"
        onStarted()
        micThread = Thread {
            var recorder: AudioRecord? = null
            try {
                val client = CompanionClient(pairing.host, pairing.port, pairing.fingerprint)
                val start = client.micStart(pairing.token)
                if (start.status != 200) {
                    main.post {
                        micState.text = start.json.optString(
                            "error", "The studio refused the microphone (${start.status}).")
                    }
                    micRunning.set(false)
                    return@Thread
                }
                val sessionId = start.json.getString("sessionId")
                val minBuffer = AudioRecord.getMinBufferSize(
                    48000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
                recorder = AudioRecord(
                    MediaRecorder.AudioSource.MIC, 48000,
                    AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
                    maxOf(minBuffer, 960 * 2 * 8)
                )
                if (recorder.state != AudioRecord.STATE_INITIALIZED) {
                    main.post { micState.text = "⚠️ This phone could not open its microphone." }
                    micRunning.set(false)
                    return@Thread
                }
                recorder.startRecording()
                main.post { micState.text = "🔴 Live — the studio hears this microphone." }
                var lastMeterAt = 0L
                val response = client.streamMicrophone(
                    pairing.token, sessionId,
                    nextFrame = {
                        if (!micRunning.get()) {
                            null
                        } else {
                            val frame = ShortArray(960) // 20 ms at 48 kHz
                            var filled = 0
                            while (filled < frame.size && micRunning.get()) {
                                val read = recorder.read(frame, filled, frame.size - filled)
                                if (read <= 0) break
                                filled += read
                            }
                            if (filled == 0 && !micRunning.get()) {
                                null
                            } else {
                                val now = System.currentTimeMillis()
                                if (now - lastMeterAt >= 100) {
                                    lastMeterAt = now
                                    var peak = 0
                                    for (sample in frame) peak = maxOf(peak, abs(sample.toInt()))
                                    val level = (peak * 100 / 32768).coerceIn(0, 100)
                                    main.post { meter.progress = if (micMuted.get()) 0 else level }
                                }
                                frame
                            }
                        }
                    },
                    isMuted = { micMuted.get() }
                )
                main.post {
                    micState.text = when (response.status) {
                        200 -> "⚪ Microphone stopped. The studio kept what it received."
                        401 -> "⚪ This phone is no longer paired (revoked?). Unpair and pair again."
                        403 -> "⚪ A parent did not give this phone the Microphone role."
                        else -> response.json.optString(
                            "error", "Microphone stream ended (${response.status}).")
                    }
                    meter.progress = 0
                }
            } catch (e: Exception) {
                main.post {
                    micState.text = "⚪ Connection lost — microphone stopped. " +
                        "Same Wi-Fi as ${pairing.desktopName}? Tap Start to try again."
                    meter.progress = 0
                }
            } finally {
                micRunning.set(false)
                try { recorder?.stop() } catch (_: Exception) { }
                recorder?.release()
            }
        }.apply { isDaemon = true; start() }
    }

    private fun stopMicrophone() {
        micRunning.set(false)
        micThread = null
    }

    private fun showRemote() {
        val pairing = savedPairing() ?: return showPairing()
        val root = column()
        root.addView(title("🎛️ Remote Control"))
        val status = label("Connecting…")
        root.addView(status)
        if ("remote-control" !in pairing.roles) {
            root.addView(label("A parent did not give this phone the Remote Control role."))
        } else {
            root.addView(bigButton("▶ Play") { sendCommand(pairing, "play", null, status) })
            root.addView(bigButton("⏸ Pause") { sendCommand(pairing, "pause", null, status) })
            root.addView(bigButton("⏹ Stop") { sendCommand(pairing, "stop", null, status) })
            root.addView(bigButton("● Record") { sendCommand(pairing, "record-start", null, status) })
            root.addView(bigButton("⏹ Stop recording") { sendCommand(pairing, "record-stop", null, status) })
            root.addView(bigButton("Count-in on/off") { sendCommand(pairing, "count-in-toggle", null, status) })
        }
        root.addView(bigButton("← Back") { showHome() })
        screen(root)
        pollStatus(pairing, status)
    }

    private fun showPads() {
        val pairing = savedPairing() ?: return showPairing()
        val root = column()
        root.addView(title("🥁 Sound Pads"))
        val status = label("Connecting…")
        root.addView(status)
        if ("sample-player" !in pairing.roles) {
            root.addView(label("A parent did not give this phone the Sound Pads role."))
            root.addView(bigButton("← Back") { showHome() })
            screen(root)
            pollStatus(pairing, status)
            return
        }
        // Bank chooser + pad grid are rebuilt from the desktop-owned banks
        // (Milestone 5): labels, colours and missing-sample status come from
        // the studio; this phone only sends trigger events.
        val bankRow = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val gridHost = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(bankRow)
        root.addView(gridHost)
        root.addView(label(
            "The sounds play on the studio computer, with the song. " +
                "When ● pads recording is on, taps are captured into the song."
        ))
        root.addView(bigButton("↻ Reconnect / reload banks") { loadBanks(pairing, status, bankRow, gridHost) })
        root.addView(bigButton("← Back") { showHome() })
        screen(root)
        pollStatus(pairing, status)
        loadBanks(pairing, status, bankRow, gridHost)
    }

    private fun loadBanks(pairing: Pairing, status: TextView, bankRow: LinearLayout, gridHost: LinearLayout) {
        io.execute {
            try {
                val client = CompanionClient(pairing.host, pairing.port, pairing.fingerprint)
                val response = client.banks(pairing.token)
                main.post {
                    when (response.status) {
                        200 -> renderBanks(pairing, status, bankRow, gridHost, response.json)
                        401 -> status.text = "⚪ This phone is no longer paired (revoked?). Unpair and pair again."
                        403 -> status.text = "⚪ A parent did not give this phone the Sound Pads role."
                        else -> status.text =
                            response.json.optString("error", "The studio refused that (${response.status}).")
                    }
                }
            } catch (e: Exception) {
                main.post {
                    status.text = "⚪ Connection lost — tap Reconnect when the Wi-Fi is back. " +
                        "Your pairing and bank choice are remembered."
                }
            }
        }
    }

    private fun renderBanks(
        pairing: Pairing,
        status: TextView,
        bankRow: LinearLayout,
        gridHost: LinearLayout,
        json: JSONObject
    ) {
        val banks = json.optJSONArray("banks")
        val selectedId = json.optString("selectedBankId", "")
        val recording = json.optBoolean("padRecording")
        bankRow.removeAllViews()
        gridHost.removeAllViews()
        if (banks == null || banks.length() == 0) {
            gridHost.addView(label("No pad banks on the studio yet. A parent adds them in Parent Mode → Connect Phone."))
            return
        }
        bankRow.addView(label(
            "Bank" + if (recording) " · ● pads recording into the song" else " · pads are not being recorded"
        ))
        var selected: JSONObject? = null
        for (i in 0 until banks.length()) {
            val bank = banks.optJSONObject(i) ?: continue
            val bankId = bank.optString("id")
            if (bankId == selectedId) selected = bank
            bankRow.addView(Button(this).apply {
                text = (if (bankId == selectedId) "● " else "") + bank.optString("label", bankId)
                textSize = 20f
                minHeight = 120
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { setMargins(0, 8, 0, 8) }
                setOnClickListener { selectBank(pairing, status, bankRow, gridHost, bankId) }
            })
        }
        val bank = selected ?: banks.optJSONObject(0) ?: return
        val bankId = bank.optString("id")
        val pads = bank.optJSONArray("pads")
        if (pads == null || pads.length() == 0) {
            gridHost.addView(label("This bank has no pads yet. A parent adds samples on the studio."))
            return
        }
        val grid = GridLayout(this).apply { columnCount = 2 }
        for (i in 0 until pads.length()) {
            val pad = pads.optJSONObject(i) ?: continue
            val padId = pad.optString("id")
            val missing = pad.optString("status") == "missing"
            val colour = try {
                Color.parseColor(pad.optString("color", "#334155"))
            } catch (e: Exception) {
                Color.rgb(51, 65, 85)
            }
            grid.addView(Button(this).apply {
                text = pad.optString("label", padId) + if (missing) "\n(missing file)" else ""
                textSize = 22f
                minHeight = 220
                isEnabled = !missing
                setBackgroundColor(if (missing) Color.rgb(60, 60, 70) else colour)
                setTextColor(Color.WHITE)
                layoutParams = GridLayout.LayoutParams().apply {
                    width = 0
                    columnSpec = GridLayout.spec(GridLayout.UNDEFINED, 1f)
                    setMargins(8, 8, 8, 8)
                }
                setOnClickListener {
                    // immediate visual feedback, then the desktop plays it
                    setBackgroundColor(Color.WHITE)
                    main.postDelayed({ setBackgroundColor(colour) }, 180)
                    sendPad(pairing, bankId, padId, status)
                }
            })
        }
        gridHost.addView(grid)
    }

    private fun selectBank(
        pairing: Pairing,
        status: TextView,
        bankRow: LinearLayout,
        gridHost: LinearLayout,
        bankId: String
    ) {
        io.execute {
            try {
                val client = CompanionClient(pairing.host, pairing.port, pairing.fingerprint)
                val response = client.selectBank(pairing.token, bankId)
                main.post {
                    if (response.status == 200) {
                        status.text = "🥁 Bank: ${response.json.optString("selectedBankLabel", bankId)}"
                        loadBanks(pairing, status, bankRow, gridHost)
                    } else {
                        status.text = response.json.optString(
                            "error", "The studio refused that (${response.status}).")
                    }
                }
            } catch (e: Exception) {
                main.post { status.text = "⚪ Connection lost — reconnecting… Same Wi-Fi?" }
            }
        }
    }

    private fun sendPad(pairing: Pairing, bankId: String, padId: String, view: TextView) {
        io.execute {
            try {
                val client = CompanionClient(pairing.host, pairing.port, pairing.fingerprint)
                val response = client.pad(pairing.token, bankId, padId)
                main.post {
                    view.text = if (response.status == 200) {
                        describeStatus(response.json)
                    } else {
                        response.json.optString("error", "The studio refused that (${response.status}).")
                    }
                }
            } catch (e: Exception) {
                main.post { view.text = "⚪ Connection lost — reconnecting… Same Wi-Fi?" }
            }
        }
    }

    // ── status + commands ───────────────────────────────────────────────────

    private fun describeStatus(json: JSONObject): String {
        val status = json.optJSONObject("status") ?: return "Connected."
        val song = status.optString("songName", "")
        val playing = status.optBoolean("isPlaying")
        val recording = status.optBoolean("isRecording")
        val armed = status.optBoolean("armed")
        val countIn = status.optInt("countInBars")
        return buildString {
            append("🟢 Connected")
            if (song.isNotBlank()) append(" · ♪ $song")
            append(when {
                recording -> " · ● Recording"
                playing -> " · ▶ Playing"
                else -> " · ⏸ Stopped"
            })
            if (armed) append(" · armed")
            if (countIn > 0) append(" · count-in $countIn bar")
            val bankLabel = json.optString("selectedBankLabel", "")
            if (bankLabel.isNotBlank()) append(" · 🥁 $bankLabel")
            if (json.optBoolean("padRecording")) append(" · ● pads recording into the song")
            val mic = json.optJSONObject("mic")
            if (mic != null && mic.optBoolean("streaming")) {
                append(when {
                    mic.optBoolean("recording") -> " · 🎤● phone mic recording into the song"
                    mic.optBoolean("desktopMuted") -> " · 🎤 muted on the studio"
                    else -> " · 🎤 phone mic live"
                })
                val quality = mic.optString("quality", "")
                if (quality == "weak" || quality == "poor") append(" · ⚠️ Wi-Fi $quality")
            }
        }
    }

    private fun pollStatus(pairing: Pairing, view: TextView) {
        stopStatusPolling()
        val poller = object : Runnable {
            override fun run() {
                io.execute {
                    try {
                        val client = CompanionClient(pairing.host, pairing.port, pairing.fingerprint)
                        val response = client.status(pairing.token)
                        main.post {
                            view.text = when (response.status) {
                                200 -> describeStatus(response.json)
                                401 -> "⚪ This phone is no longer paired (revoked?). Unpair and pair again."
                                else -> "⚪ Studio answered ${response.status}."
                            }
                        }
                    } catch (e: Exception) {
                        main.post { view.text = "⚪ Connection lost — reconnecting… Same Wi-Fi as ${pairing.desktopName}?" }
                    }
                }
                main.postDelayed(this, 1500)
            }
        }
        statusPoller = poller
        main.post(poller)
    }

    private fun stopStatusPolling() {
        statusPoller?.let { main.removeCallbacks(it) }
        statusPoller = null
    }

    private fun sendCommand(pairing: Pairing, type: String, padId: String?, view: TextView) {
        io.execute {
            try {
                val client = CompanionClient(pairing.host, pairing.port, pairing.fingerprint)
                val response = client.command(pairing.token, type, padId)
                main.post {
                    view.text = if (response.status == 200) {
                        describeStatus(response.json)
                    } else {
                        response.json.optString("error", "The studio refused that (${response.status}).")
                    }
                }
            } catch (e: Exception) {
                main.post { view.text = "⚪ Connection lost — reconnecting… Same Wi-Fi as ${pairing.desktopName}?" }
            }
        }
    }
}
