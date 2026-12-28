package sk.scarlix.companion

import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.URL
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

/**
 * HTTPS client for the desktop companion service (Milestones 4–5, spec §6).
 *
 * Trust model: the desktop uses a per-install self-signed certificate.
 * This client pins its SHA-256 fingerprint — delivered inside the QR
 * payload when pairing by QR, or learned on first contact and stored when
 * pairing by typed code (the parent's approval on the desktop is the gate
 * either way). Once a fingerprint is pinned, any other certificate is
 * rejected, so another device on the Wi-Fi cannot impersonate the studio.
 */
class CompanionClient(
    val host: String,
    val port: Int,
    /** pinned fingerprint, lowercase hex; null only during first pairing */
    var pinnedFingerprint: String?
) {
    /** fingerprint seen on the most recent connection */
    var seenFingerprint: String? = null
        private set

    data class Response(val status: Int, val json: JSONObject)

    private fun sslContext(): SSLContext {
        val trustManager = object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {
                throw CertificateException("client certificates are not used")
            }

            override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
                if (chain.size != 1) throw CertificateException("expected the studio certificate")
                val fingerprint = MessageDigest.getInstance("SHA-256")
                    .digest(chain[0].encoded)
                    .joinToString("") { "%02x".format(it) }
                seenFingerprint = fingerprint
                val pinned = pinnedFingerprint
                if (pinned != null && !fingerprint.equals(pinned, ignoreCase = true)) {
                    throw CertificateException("studio fingerprint mismatch")
                }
            }

            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
        }
        return SSLContext.getInstance("TLS").apply {
            init(null, arrayOf<TrustManager>(trustManager), null)
        }
    }

    private fun connection(path: String, method: String): HttpsURLConnection {
        val connection = URL("https://$host:$port$path").openConnection() as HttpsURLConnection
        connection.sslSocketFactory = sslContext().socketFactory
        // Identity is the pinned fingerprint, not a DNS name: the studio is
        // reached by LAN address and its certificate is self-signed.
        connection.hostnameVerifier = javax.net.ssl.HostnameVerifier { _, _ -> pinnedFingerprint != null || seenFingerprint != null }
        connection.requestMethod = method
        connection.connectTimeout = 5000
        connection.readTimeout = 10000
        return connection
    }

    fun request(
        method: String,
        path: String,
        body: JSONObject? = null,
        headers: Map<String, String> = emptyMap()
    ): Response {
        val connection = connection(path, method)
        connection.setRequestProperty("Content-Type", "application/json")
        for ((name, value) in headers) connection.setRequestProperty(name, value)
        if (body != null) {
            connection.doOutput = true
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        }
        val status = connection.responseCode
        val stream = if (status in 200..299) connection.inputStream else connection.errorStream
        val text = stream?.let {
            BufferedReader(InputStreamReader(it, Charsets.UTF_8)).use { reader -> reader.readText() }
        } ?: "{}"
        connection.disconnect()
        return Response(status, JSONObject(text.ifBlank { "{}" }))
    }

    /** Step 1 of pairing: present the code (and QR secret when available). */
    fun pair(code: String, secret: String?, deviceName: String): Response {
        val body = JSONObject()
            .put("code", code)
            .put("deviceName", deviceName)
        if (secret != null) body.put("secret", secret)
        return request("POST", "/v1/pair", body)
    }

    /** Step 2: poll until the parent approves or denies on the desktop. */
    fun pollPairing(requestId: String, pollSecret: String): Response =
        request("GET", "/v1/pair/$requestId", headers = mapOf("x-poll-secret" to pollSecret))

    fun status(token: String): Response =
        request("GET", "/v1/status", headers = mapOf("Authorization" to "Bearer $token"))

    fun command(token: String, type: String, padId: String? = null): Response {
        val body = JSONObject().put("type", type)
        if (padId != null) body.put("padId", padId)
        return request("POST", "/v1/command", body, mapOf("Authorization" to "Bearer $token"))
    }

    /** Desktop-owned pad banks: IDs, labels, colours, ready/missing status.
     *  Sample file paths never leave the desktop (spec §6.6). */
    fun banks(token: String): Response =
        request("GET", "/v1/banks", headers = mapOf("Authorization" to "Bearer $token"))

    /** Choose this phone's bank; the desktop remembers it across reconnects. */
    fun selectBank(token: String, bankId: String): Response =
        request(
            "POST", "/v1/bank", JSONObject().put("bankId", bankId),
            mapOf("Authorization" to "Bearer $token")
        )

    /** Open a phone-microphone session (Milestone 6): mono 48 kHz PCM16,
     *  20 ms frames. Only a phone with the Microphone role may do this. */
    fun micStart(token: String): Response =
        request(
            "POST", "/v1/mic/start",
            JSONObject()
                .put("sampleRate", 48000)
                .put("channels", 1)
                .put("encoding", "pcm_s16le")
                .put("frameMs", 20),
            mapOf("Authorization" to "Bearer $token")
        )

    fun micStop(token: String, sessionId: String): Response =
        request(
            "POST", "/v1/mic/stop",
            JSONObject().put("sessionId", sessionId),
            mapOf("Authorization" to "Bearer $token")
        )

    /**
     * Stream framed PCM to the desktop over one chunked HTTPS POST (same
     * pinned TLS as pairing). Frame format mirrors companion-mic.ts:
     * 24-byte header ("SLXM", version, flags, header length, sequence,
     * capture timestamp µs, sample count) + PCM16LE payload. [nextFrame]
     * returns 960 samples per call, or null to end the stream cleanly;
     * [isMuted] marks frames as muted (silence is sent, state is visible
     * on both ends). Blocks until the stream ends; call off the UI thread.
     */
    fun streamMicrophone(
        token: String,
        sessionId: String,
        nextFrame: () -> ShortArray?,
        isMuted: () -> Boolean
    ): Response {
        val connection = connection("/v1/mic/stream?session=$sessionId", "POST")
        connection.readTimeout = 0
        connection.doOutput = true
        connection.setChunkedStreamingMode(4096)
        connection.setRequestProperty("Content-Type", "application/vnd.scarlix.pcm")
        connection.setRequestProperty("Authorization", "Bearer $token")
        val startedNs = System.nanoTime()
        var seq = 0
        connection.outputStream.use { out ->
            while (true) {
                val samples = nextFrame() ?: break
                val muted = isMuted()
                val header = ByteBuffer.allocate(24).order(ByteOrder.LITTLE_ENDIAN)
                header.put("SLXM".toByteArray(Charsets.US_ASCII))
                header.put(1.toByte())
                header.put(if (muted) 1.toByte() else 0.toByte())
                header.putShort(24)
                header.putInt(seq)
                header.putLong((System.nanoTime() - startedNs) / 1000)
                header.putInt(samples.size)
                out.write(header.array())
                val payload = ByteBuffer.allocate(samples.size * 2).order(ByteOrder.LITTLE_ENDIAN)
                for (sample in samples) payload.putShort(if (muted) 0 else sample)
                out.write(payload.array())
                out.flush()
                seq++
            }
        }
        val status = connection.responseCode
        val stream = if (status in 200..299) connection.inputStream else connection.errorStream
        val text = stream?.let {
            BufferedReader(InputStreamReader(it, Charsets.UTF_8)).use { reader -> reader.readText() }
        } ?: "{}"
        connection.disconnect()
        return Response(status, JSONObject(text.ifBlank { "{}" }))
    }

    /** Send one pad trigger event; the desktop plays the sound locally. */
    fun pad(token: String, bankId: String, padId: String, velocity: Int = 115): Response =
        request(
            "POST", "/v1/command",
            JSONObject()
                .put("type", "pad")
                .put("bankId", bankId)
                .put("padId", padId)
                .put("velocity", velocity),
            mapOf("Authorization" to "Bearer $token")
        )
}

/** Parsed `scarlix://pair?...` QR payload (see companion-protocol.ts). */
data class PairingPayload(
    val host: String,
    val port: Int,
    val code: String,
    val secret: String,
    val fingerprint: String,
    val desktopName: String
)

fun parsePairingPayload(text: String): PairingPayload? {
    return try {
        val uri = android.net.Uri.parse(text.trim())
        if (uri.scheme != "scarlix" || uri.host != "pair") return null
        if (uri.getQueryParameter("v") != "1") return null
        val host = uri.getQueryParameter("h") ?: return null
        val port = uri.getQueryParameter("p")?.toIntOrNull() ?: return null
        val code = uri.getQueryParameter("c") ?: return null
        val secret = uri.getQueryParameter("s") ?: return null
        val fingerprint = uri.getQueryParameter("fp") ?: return null
        if (!code.matches(Regex("[0-9]{6}"))) return null
        if (!fingerprint.matches(Regex("[0-9a-f]{64}"))) return null
        PairingPayload(host, port, code, secret, fingerprint, uri.getQueryParameter("d") ?: "")
    } catch (e: Exception) {
        null
    }
}
