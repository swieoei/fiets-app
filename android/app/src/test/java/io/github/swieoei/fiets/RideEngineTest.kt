package io.github.swieoei.fiets

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Nep-ritten: dezelfde regels als de web-app, zonder telefoon of fiets. */
class RideEngineTest {
    private val m = 111_195.0 // meter per graad breedte

    /** Punt `meters` ten noorden van het startpunt, op tijdstip t (ms). */
    private fun fix(t: Long, meters: Double, speed: Float? = 6f, acc: Float = 5f) =
        Fix(52.0 + meters / m, 5.0, acc, speed, t)

    @Test
    fun gewoneRitTeltAfstandTijdEnMax() {
        val e = RideEngine()
        e.start(0)
        for (i in 0..60) e.onFix(fix(i * 1000L, i * 6.0), "River") // 6 m/s = 21,6 km/u, 1 minuut
        assertEquals(360.0, e.dist, 1.0)
        assertEquals(60_000L, e.moving)
        assertEquals(21.6, e.maxSpeed, 0.01)
        assertEquals(0.36, e.byMode["River"]!!, 0.001)
        assertEquals(21.6, e.speed, 0.01)
        assertTrue(e.gps.startsWith("GPS actief"))
    }

    @Test
    fun gpsRuisBijStilstandTeltNiet() {
        val e = RideEngine()
        e.start(0)
        // telefoon ligt stil: punten springen 3-8 m heen en weer, GPS meldt bijna geen snelheid
        for (i in 0..120) e.onFix(fix(i * 1000L, if (i % 2 == 0) 0.0 else 8.0, speed = 0.3f, acc = 6f), "Breeze")
        assertEquals(0.0, e.dist, 0.0)
        assertEquals(0L, e.moving)
        assertEquals(0.0, e.speed, 0.0)
    }

    @Test
    fun onnauwkeurigePuntenTellenNiet() {
        val e = RideEngine()
        e.start(0)
        e.onFix(fix(0, 0.0), "River")
        e.onFix(fix(1000, 6.0, acc = 50f), "River")
        assertEquals(0.0, e.dist, 0.0)
        assertTrue(e.gps.startsWith("Wachten op beter GPS-signaal"))
    }

    @Test
    fun onrealistischeSprongTeltNiet() {
        val e = RideEngine()
        e.start(0)
        e.onFix(fix(0, 0.0), "River")
        e.onFix(fix(1000, 500.0, speed = 6f), "River") // 500 m in 1 s
        assertEquals(0.0, e.dist, 0.0)
    }

    @Test
    fun naVijfMinutenStilstandStoptRitZonderDieStilstand() {
        val e = RideEngine()
        e.start(0)
        for (i in 0..120) e.onFix(fix(i * 1000L, i * 6.0), "River") // 2 min rijden
        val stop = 120_000L
        for (i in 121..400) e.onFix(fix(i * 1000L, 720.0, speed = 0f), "River") // daarna stilstand
        assertFalse(e.idleExpired(stop + RideEngine.IDLE_STOP - 1))
        assertTrue(e.idleExpired(stop + RideEngine.IDLE_STOP))
        val r = e.finish("River")!!
        assertEquals(stop, r.end)
        assertEquals(2.0, r.mins, 0.001)
        assertEquals(0.72, r.km, 0.002)
        assertEquals("River", r.mode)
        assertFalse(e.active)
        // meters op het scherm weer op nul voor de volgende rit
        assertEquals(0.0, e.dist, 0.0)
        assertEquals(0L, e.moving)
        assertEquals(0.0, e.maxSpeed, 0.0)
        assertTrue(e.byMode.isEmpty())
    }

    @Test
    fun teKorteRitWordtNietOpgeslagen() {
        val e = RideEngine()
        e.start(0)
        for (i in 0..5) e.onFix(fix(i * 1000L, i * 6.0), "River") // 30 m
        assertNull(e.finish("River"))
    }

    @Test
    fun pauzeTeltNietMee() {
        val e = RideEngine()
        e.start(0)
        for (i in 0..30) e.onFix(fix(i * 1000L, i * 6.0), "River")
        e.pause()
        for (i in 31..90) e.onFix(fix(i * 1000L, i * 6.0), "River") // doorgefietst tijdens pauze
        assertFalse(e.idleExpired(10 * 60_000L)) // gepauzeerd: geen automatische stop
        e.resume(91_000L)
        for (i in 91..120) e.onFix(fix(i * 1000L, i * 6.0), "River")
        assertEquals(180.0 + 174.0, e.dist, 1.0) // 30 s voor en 29 s na de pauze
    }

    @Test
    fun kmPerStandEnHoofdstand() {
        val e = RideEngine()
        e.start(0)
        for (i in 0..100) e.onFix(fix(i * 1000L, i * 6.0), if (i <= 30) "Breeze" else "Rocket")
        val r = e.finish("River")!!
        assertEquals(0.18, r.modes["Breeze"]!!, 0.001)
        assertEquals(0.42, r.modes["Rocket"]!!, 0.001)
        assertEquals("Rocket", r.mode)
    }

    @Test
    fun zonderGpsSnelheidAlleenNauwkeurigePunten() {
        val e = RideEngine()
        e.start(0)
        for (i in 0..10) e.onFix(fix(i * 1000L, i * 6.0, speed = null, acc = 20f), "River") // wifi-locatie
        assertEquals(0.0, e.dist, 0.0)
        for (i in 11..20) e.onFix(fix(i * 1000L, i * 15.0, speed = null, acc = 10f), "River")
        assertTrue(e.dist > 100)
    }

    @Test
    fun herstelNaHerstartGaatVerder() {
        val e = RideEngine()
        e.restore(1200.0, 240_000L, 25.0, 1_000L, 250_000L, false, mapOf("River" to 1.2))
        assertTrue(e.active)
        e.onFix(fix(251_000L, 0.0), "River")
        e.onFix(fix(252_000L, 6.0), "River")
        assertEquals(1206.0, e.dist, 1.0)
        assertEquals(241_000L, e.moving)
    }

    // ---------- de fiets meet zelf (trip en snelheid van de aandrijving) ----------

    /** Rijden met één meting per 0,4 s (20 km/u = 2,2 m per meting). Geeft de laatst gemelde tripstand terug. */
    private fun rijd(e: RideEngine, van: Long, tot: Long, trip0: Int = 0, kmh: Double = 20.0, mode: String = "River"): Int {
        var t = van; var m = trip0.toDouble(); var laatste = trip0
        while (t <= tot) { laatste = m.toInt(); e.onWheel(kmh, laatste, t, mode); t += 400; m += kmh / 3.6 * 0.4 }
        return laatste
    }

    @Test
    fun fietsMeetZonderGps() {
        val e = RideEngine()
        e.start(0)
        val trip = rijd(e, 0, 300_000) // 5 min 20 km/u zonder één GPS-punt, telefoon in de zak
        assertEquals(1667.0, e.dist, 5.0)
        assertEquals(300_000.0, e.moving.toDouble(), 1_000.0)
        assertEquals(20.0, e.maxSpeed, 0.01)
        assertEquals(20.0, e.speed, 0.01)
        assertEquals("Meet via de fiets", e.gps)
        assertFalse(e.idleExpired(301_000L))
        val r = e.finish("River")!!
        assertEquals(trip / 1000.0, r.km, 0.01)
        assertEquals(300_000L, r.end)
    }

    @Test
    fun gpsTeltNietDubbelAlsDeFietsMeet() {
        val e = RideEngine()
        e.start(0)
        for (i in 0..60) {
            val t = i * 1000L
            e.onWheel(21.6, i * 6, t, "River")
            e.onWheel(21.6, i * 6 + 2, t + 400, "River")
            e.onFix(fix(t + 500, i * 6.0), "River")
        }
        assertEquals(362.0, e.dist, 1.0)
        assertEquals(0.362, e.byMode["River"]!!, 0.001)
    }

    @Test
    fun gpsNeemtHetOverZonderFietsgegevens() {
        val e = RideEngine()
        e.start(0)
        rijd(e, 0, 10_000, kmh = 21.6) // 60 m via de fiets
        for (i in 10..40) e.onFix(fix(i * 1000L, i * 6.0), "River") // fiets stil na 10 s: GPS verder
        // tot 15 s na de laatste fietsmeting telt GPS niet, daarna wel (vanaf het laatste GPS-punt)
        assertEquals(60.0 + (40 - 15) * 6.0, e.dist, 7.0)
        assertTrue(e.gps.startsWith("GPS actief"))
    }

    @Test
    fun verbindingWegMetersKomenErBij() {
        val e = RideEngine()
        e.start(0)
        val trip = rijd(e, 0, 60_000, kmh = 18.0) // 300 m
        rijd(e, 100_000, 160_000, trip0 = trip + 200, kmh = 18.0) // 40 s weg, fiets telde 200 m door
        assertEquals(300.0 + 200.0 + 300.0, e.dist, 5.0)
    }

    @Test
    fun fietsUitEnWeerAanBegintTripOpNul() {
        val e = RideEngine()
        e.start(0)
        rijd(e, 0, 60_000, trip0 = 5_000, kmh = 18.0) // 300 m
        rijd(e, 90_000, 150_000, trip0 = 0, kmh = 18.0) // 30 s uit, teller weer op 0: 300 m
        assertEquals(600.0, e.dist, 5.0)
    }

    @Test
    fun naLangeOnderbrekingOpnieuwBeginnen() {
        val e = RideEngine()
        e.start(0)
        e.onWheel(18.0, 100, 0, "River")
        e.onWheel(18.0, 4_000, 10 * 60_000L, "River") // 10 min niets: die 3,9 km hoort niet bij deze rit
        assertEquals(0.0, e.dist, 0.0)
        e.onWheel(18.0, 4_002, 10 * 60_000L + 400, "River")
        assertEquals(2.0, e.dist, 0.0)
    }

    @Test
    fun onmogelijkeTripsprongTeltNiet() {
        val e = RideEngine()
        e.start(0)
        e.onWheel(18.0, 100, 0, "River")
        e.onWheel(18.0, 900, 400, "River") // 800 m in 0,4 s
        assertEquals(0.0, e.dist, 0.0)
    }

    @Test
    fun tripTellerRond() {
        val e = RideEngine()
        e.start(0)
        e.onWheel(18.0, 65_530, 0, "River")
        e.onWheel(18.0, 4, 2_000, "River")
        assertEquals(10.0, e.dist, 0.0)
    }

    @Test
    fun stilstandMetFietsStoptNaVijfMinuten() {
        val e = RideEngine()
        e.start(0)
        val trip = rijd(e, 0, 60_000, kmh = 18.0)
        var t = 60_400L
        while (t < 60_000L + RideEngine.IDLE_STOP) { e.onWheel(0.0, trip, t, "River"); t += 400 }
        assertFalse(e.idleExpired(60_000L + RideEngine.IDLE_STOP - 1_000))
        assertTrue(e.idleExpired(60_000L + RideEngine.IDLE_STOP))
        val r = e.finish("River")!!
        assertEquals(60_000L, r.end)
        assertEquals(1.0, r.mins, 0.01)
    }

    @Test
    fun pauzeMetFietsTeltNietMee() {
        val e = RideEngine()
        e.start(0)
        val a = rijd(e, 0, 60_000, kmh = 18.0)
        e.pause()
        val b = rijd(e, 60_400, 120_000, trip0 = a, kmh = 18.0)
        e.resume(120_000)
        rijd(e, 120_400, 180_000, trip0 = b, kmh = 18.0)
        assertEquals(600.0, e.dist, 10.0)
    }

    @Test
    fun herstelMetTripGaatVerder() {
        val e = RideEngine()
        e.restore(1200.0, 240_000L, 25.0, 1_000L, 250_000L, false, mapOf("River" to 1.2), trip = 900, tripAt = 250_000L)
        e.onWheel(18.0, 950, 262_000L, "River") // 12 s later 50 m verder
        assertEquals(1250.0, e.dist, 0.0)
    }
}
