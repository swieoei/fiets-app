package io.github.swieoei.fiets

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import java.util.UUID

class MotorLogTest {
    private fun tmp() = Files.createTempDirectory("motorlog").toFile()

    @Test
    fun logtAlleenVeranderingenMetTijdSindsStart() {
        val dir = tmp()
        val log = MotorLog(dir)
        log.start(1_000L, mapOf("fd6d-05" to "f8ec0100ffffffff640300"), 1_500L)
        log.data("cp", "20000000", 2_000L)
        log.data("cp", "20000000", 2_400L) // zelfde waarde: niet nog eens
        log.data("cp", "2000c800", 2_800L)
        log.gps(Fix(52.0, 5.0, 6f, 5.25f, 3_000L))
        log.gps(Fix(52.0, 5.0, 40f, null, 3_500L))
        log.event("mark", 3_600L)
        log.stop(4_000L)
        val lines = java.io.File(dir, "1000.csv").readLines()
        assertEquals(
            listOf(
                "0,#,scayo-motorlog 1", "500,start,", "500,fd6d-05,f8ec0100ffffffff640300",
                "1000,cp,20000000", "1800,cp,2000c800", "2000,gps,5.25;6", "2500,gps,;40", "2600,mark,", "3000,stop,",
            ),
            lines,
        )
    }

    @Test
    fun naHerstartVerderInHetzelfdeBestand() {
        val dir = tmp()
        MotorLog(dir).apply { start(1_000L, emptyMap(), 1_000L); data("bat", "40", 1_100L); close() }
        MotorLog(dir).apply { start(1_000L, mapOf("bat" to "40"), 9_000L); data("bat", "3f", 9_100L); stop(9_200L) }
        val lines = java.io.File(dir, "1000.csv").readLines()
        assertEquals("0,#,scayo-motorlog 1", lines[0])
        assertEquals(1, lines.count { it.startsWith("0,#") })
        assertTrue(lines.contains("8000,start,"))
        assertTrue(lines.contains("8100,bat,3f"))
    }

    @Test
    fun bewaartDeLaatsteDertigRitten() {
        val dir = tmp()
        val log = MotorLog(dir)
        for (i in 1..35) { log.start(i * 1000L, emptyMap(), i * 1000L); log.stop(i * 1000L + 1) }
        val names = dir.listFiles()!!.map { it.name }.toSet()
        assertEquals(30, names.size)
        assertTrue("35000.csv" in names)
        assertTrue("6000.csv" in names)
        assertTrue("5000.csv" !in names)
    }

    @Test
    fun kanaalnamen() {
        assertEquals("fd6d-07", BikeGatt.channel(BikeGatt.FAZUA_MODE))
        assertEquals("fd6d-0b", BikeGatt.channel(UUID.fromString("0000000b-abab-4499-b9d7-d0efc0d06477")))
        assertEquals("cp", BikeGatt.channel(BikeGatt.CP_MEAS))
        assertEquals("csc", BikeGatt.channel(BikeGatt.CSC_MEAS))
        assertEquals("bat", BikeGatt.channel(BikeGatt.BAT_LEVEL))
        assertNull(BikeGatt.channel(UUID.fromString("f1480301-0cb6-4a08-9e5d-e53e946dd203")))
        assertEquals("00ff10", byteArrayOf(0, -1, 16).toHex())
    }
}
