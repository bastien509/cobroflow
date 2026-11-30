package com.petiht.cobroflow

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RulesTest {
    private val today = "2026-11-30" // a Monday

    @Test fun promiseDates() {
        assertEquals("2026-12-04", Rules.parsePromiseDate("Estoy esperando que me paguen mañana. El viernes te transfiero.", today)?.first)
        assertEquals("2026-12-01", Rules.parsePromiseDate("mañana te deposito", today)?.first)
        assertEquals("2026-12-15", Rules.parsePromiseDate("te pago el 15 de diciembre", today)?.first)
        assertEquals("2026-12-03", Rules.parsePromiseDate("en 3 días", today)?.first)
        assertNull(Rules.parsePromiseDate("ok gracias", today))
    }

    @Test fun money() {
        assertEquals(45000.0, Rules.parseMoney("RD$45,000.00")!!, 0.0)
        assertEquals(45000.5, Rules.parseMoney("45.000,50")!!, 0.0)
        assertEquals(45000.0, Rules.parseMoney("45 mil")!!, 0.0)
        assertEquals(listOf(20000.0, 25000.0), Rules.findAmounts("te mando 20 mil hoy y RD$25,000 el viernes 15/12"))
    }

    @Test fun priorityOrder() {
        val pedro = Account("p", "Pedro Construcción", amount = 85000.0, due = "2026-11-10", contacts = 2)
        val maria = Account("m", "Maria Supplies", amount = 12500.0, due = "2026-11-20", promise = Promise("2026-12-04"))
        val ana = Account("a", "Ana Ferretería", amount = 40000.0, due = "2026-11-01", disputed = true)
        val list = Rules.todayList(listOf(pedro, maria, ana), 10, today)
        assertEquals("Pedro Construcción", list.first().first.customer)
        assertFalse(list.any { it.first.id == "m" })
        assertEquals("resolve", list.first { it.first.id == "a" }.second.action)
    }

    @Test fun redactionRoundTrip() {
        val src = "Carlos Trading (Carlos Pérez, 809-555-1234, cédula 001-1234567-8) debe RD$45,000."
        val r = Rules.redact(src, listOf("Carlos Trading" to "CLIENTE", "Carlos Pérez" to "CONTACTO"))
        assertFalse(r.text.contains("Carlos") || r.text.contains("809") || r.text.contains("001-1234567"))
        assertTrue(r.text.contains("RD$45,000"))
        assertEquals(src, Rules.restore(r.text, r.map))
    }

    @Test fun receipts() {
        val accounts = listOf(Account("c", "Carlos Trading", amount = 45000.0))
        val pays = listOf(Payment("x", reference = "BR90455120", amount = 5000.0, confirmed = true))
        val biz = Biz("Materiales Cibao SRL")
        val ok = Rules.verifyReceipt(mapOf("amount" to "RD$ 45,000.00", "date" to "29/11/2026 10:41 a. m.", "reference" to "BHD-9081123", "beneficiary" to "Materiales Cibao SRL", "status" to "Completada"), accounts, pays, biz, null, today)
        assertEquals("match", ok.verdict)
        val dup = Rules.verifyReceipt(mapOf("amount" to "45000", "date" to "2026-11-29", "reference" to "BR90455120"), accounts, pays, biz, null, today)
        assertEquals("suspicious", dup.verdict)
        val ben = Rules.verifyReceipt(mapOf("amount" to "45000", "date" to "2026-11-29", "reference" to "X1234567", "beneficiary" to "Juan Gómez"), accounts, pays, biz, null, today)
        assertTrue(ben.flags.any { it.code == "beneficiary_mismatch" })
    }

    @Test fun guard() {
        val a = Account("c", "Carlos Trading", amount = 45000.0)
        assertTrue(Rules.guard("Hola Carlos, tu saldo es RD$45,000. ¿Puedes pagar esta semana?", a).ok)
        assertTrue(Rules.guard("Hola Carlos, debes RD$54,000.", a).problems.contains("wrong_amount"))
        assertTrue(Rules.guard("Paga RD$45,000 o llamamos a tu abogado", a).problems.contains("threat"))
        assertTrue(Rules.guard(Rules.template(a, Biz("Materiales Cibao"), "amable", today), a).ok)
    }

    @Test fun intents() {
        assertTrue(Rules.ruleIntents("El viernes te transfiero").contains("promise_to_pay"))
        assertEquals("claims_paid", Rules.ruleIntents("Ya hice la transferencia. Te mando el comprobante.").first())
        assertEquals("opt_out", Rules.ruleIntents("NO").first())
    }
}
