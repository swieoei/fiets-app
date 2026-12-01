package io.github.swieoei.fiets

import android.content.Context
import android.util.Log
import java.io.File
import java.io.FileWriter
import java.io.Writer
import java.util.Locale

/**
 * Motorlog per rit: alle ruwe waarden van de fiets (alleen als ze veranderen), GPS-snelheid zonder
 * locatie, en gebeurtenissen (verbinding, pauze, markering). Zo is achteraf te zien wat de motor deed.
 * Eén bestand per rit in files/motorlog/<start>.csv, regels "ms sinds start,kanaal,waarde".
 * De laatste [KEEP] ritten blijven bewaard.
 */
class MotorLog(private val dir: File) {
    companion object {
        private const val TAG = "FietsLog"
        private const val KEEP = 30

        fun dir(ctx: Context) = File(ctx.applicationContext.filesDir, "motorlog")

        /** Log van de rit die op [started] begon, of null als die er niet (meer) is. */
        fun read(ctx: Context, started: Long): String? =
            File(dir(ctx), "$started.csv").takeIf { it.exists() }?.readText()
    }

    private var out: Writer? = null
    private var t0 = 0L
    private var lastFlush = 0L
    private val last = HashMap<String, String>()

    /** Begin (of ga verder met) de log van de rit die op [started] begon; [snapshot] = huidige waarden. */
    fun start(started: Long, snapshot: Map<String, String>, now: Long) {
        if (out != null && t0 == started) return
        close()
        try {
            dir.mkdirs()
            val f = File(dir, "$started.csv")
            val fresh = !f.exists()
            out = FileWriter(f, true).buffered()
            t0 = started
            last.clear()
            if (fresh) line(started, "#", "scayo-motorlog 1")
            line(now, "start", "")
            snapshot.forEach { (ch, hex) -> data(ch, hex, now) }
            prune()
        } catch (e: Exception) {
            Log.w(TAG, "log openen: $e")
            out = null
        }
    }

    fun data(ch: String, hex: String, now: Long) {
        if (out == null || last[ch] == hex) return
        last[ch] = hex
        line(now, ch, hex)
    }

    fun event(name: String, now: Long, detail: String = "") = line(now, name, detail)

    /** GPS-snelheid (m/s) en nauwkeurigheid (m), zonder coördinaten. */
    fun gps(f: Fix) = line(f.time, "gps", (f.speed?.let { String.format(Locale.ROOT, "%.2f", it) } ?: "") + ";" + Math.round(f.accuracy))

    /** Rit afgelopen. */
    fun stop(now: Long) {
        line(now, "stop", "")
        close()
    }

    /** Bestand dichtdoen zonder de rit af te sluiten (app stopt even); een herstart gaat verder in hetzelfde bestand. */
    fun close() {
        val o = out ?: return
        out = null
        try { o.flush(); o.close() } catch (_: Exception) {}
    }

    private fun line(now: Long, ch: String, v: String) {
        val o = out ?: return
        try {
            o.write("${now - t0},$ch,$v\n")
            if (now - lastFlush > 5000) { o.flush(); lastFlush = now }
        } catch (e: Exception) {
            Log.w(TAG, "schrijven: $e")
            close()
        }
    }

    private fun prune() {
        val files = dir.listFiles { f -> f.name.endsWith(".csv") } ?: return
        files.sortedByDescending { it.name.removeSuffix(".csv").toLongOrNull() ?: 0 }.drop(KEEP).forEach { it.delete() }
    }
}

private val HEX = "0123456789abcdef".toCharArray()

fun ByteArray.toHex(): String {
    val c = CharArray(size * 2)
    forEachIndexed { i, b ->
        val v = b.toInt() and 0xff
        c[i * 2] = HEX[v ushr 4]
        c[i * 2 + 1] = HEX[v and 0x0f]
    }
    return String(c)
}
