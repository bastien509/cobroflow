package com.petiht.cobroflow

import java.text.Normalizer
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * CobroFlow local rules (same behaviour as client/src/rules.js on the web).
 * Numbers, dates, priorities and verdicts are decided here, in plain code, on the phone.
 * The AI only reads and writes language.
 */
data class Promise(val date: String, val phrase: String = "")
data class Event(val kind: String, val at: String, val intent: String? = null, val summary: String? = null, val amount: Double? = null, val source: String? = null)
data class Account(
    val id: String = "", val customer: String = "", val phone: String? = null, val invoice: String? = null,
    val amount: Double = 0.0, val paid: Double = 0.0, val issued: String? = null, val due: String? = null,
    val promise: Promise? = null, val promisesBroken: Int = 0, val disputed: Boolean = false, val optOut: Boolean = false,
    val lastContact: String? = null, val contacts: Int = 0, val history: List<Event> = emptyList(),
)
data class Payment(val id: String = "", val accountId: String? = null, val amount: Double = 0.0, val date: String = "", val reference: String? = null, val bank: String? = null, val confirmed: Boolean = false)
data class Biz(val name: String = "", val owner: String = "", val bank: String = "", val tone: String = "amable")

object Rules {
    fun today(): String = LocalDate.now().toString()
    private fun d(s: String?): LocalDate? = runCatching { LocalDate.parse(s) }.getOrNull()
    fun days(a: String, b: String): Int = ChronoUnit.DAYS.between(d(a), d(b)).toInt()
    fun addDays(s: String, n: Int): String = d(s)!!.plusDays(n.toLong()).toString()

    val MONTHS = listOf("enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre")
    fun fmtDate(s: String?): String = d(s)?.let { "${it.dayOfMonth} de ${MONTHS[it.monthValue - 1]}" } ?: "—"
    fun fmtShort(s: String?): String = d(s)?.let { "${it.dayOfMonth} ${MONTHS[it.monthValue - 1].take(3)}" } ?: "—"

    fun strip(s: String?): String = Normalizer.normalize((s ?: "").lowercase(), Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "")

    // ---------- money ----------
    fun money(n: Double): String = "RD$" + "%,d".format(n.roundToInt())
    fun moneyShort(n: Double): String = when {
        n >= 1e6 -> "RD$" + "%.1f".format(n / 1e6) + "M"
        n >= 1e4 -> "RD$" + (n / 1e3).roundToInt() + "K"
        else -> money(n)
    }
    fun parseMoney(v: String?): Double? {
        var s = strip(v).replace(Regex("rd\\$|us\\$|dop|rd|\\$|pesos?"), "").trim()
        if (s.isEmpty()) return null
        var mult = 1.0
        if (Regex("\\bmillon(es)?\\b").containsMatchIn(s)) { mult = 1e6; s = s.replace(Regex("\\bmillon(es)?\\b"), "") } else if (Regex("\\bmil\\b").containsMatchIn(s)) { mult = 1e3; s = s.replace(Regex("\\bmil\\b"), "") }
        s = s.replace(Regex("\\s"), "")
        if (!Regex("^-?[\\d.,]+$").matches(s)) return null
        val lc = s.lastIndexOf(','); val ld = s.lastIndexOf('.')
        s = when {
            lc >= 0 && ld >= 0 -> if (lc > ld) s.replace(".", "").replace(',', '.') else s.replace(",", "")
            lc >= 0 -> if (Regex(",\\d{3}$").containsMatchIn(s) || s.count { it == ',' } > 1) s.replace(",", "") else s.replace(',', '.')
            ld >= 0 && (s.count { it == '.' } > 1 || (Regex("\\.\\d{3}$").containsMatchIn(s) && mult == 1.0 && s.length > 5)) -> s.replace(".", "")
            else -> s
        }
        return s.toDoubleOrNull()?.let { (it * mult * 100).roundToInt() / 100.0 }
    }
    fun findAmounts(text: String?): List<Double> {
        val s = strip(text)
        val re = Regex("(?:rd\\$|\\$)?\\s?(\\d{1,3}(?:[.,]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)(\\s?(?:mil|millones?))?")
        return re.findAll(s).mapNotNull { m ->
            val before = s.substring(maxOf(0, m.range.first - 3), m.range.first)
            val after = s.substring(m.range.last + 1, min(s.length, m.range.last + 3))
            if (before.matches(Regex(".*\\d/$")) || after.startsWith("/")) return@mapNotNull null
            val n = parseMoney(m.groupValues[1] + m.groupValues[2]) ?: return@mapNotNull null
            if (n < 100 && m.groupValues[2].isEmpty() && !m.value.contains('$')) null else n
        }.toList()
    }

    // ---------- accounts ----------
    fun balance(a: Account) = maxOf(0.0, ((a.amount - a.paid) * 100).roundToInt() / 100.0)
    fun status(a: Account, today: String = today()): String = when {
        balance(a) <= 0 -> "paid"
        a.disputed -> "disputed"
        a.promise != null && a.promise.date >= today -> "promised"
        a.promise != null && a.promise.date < today -> "broken"
        a.paid > 0 -> "partial"
        a.due != null && a.due < today -> "overdue"
        a.due != null && days(today, a.due) <= 3 -> "due_soon"
        else -> "current"
    }
    val STATUS_LABEL = mapOf("paid" to "Pagado", "disputed" to "En disputa", "promised" to "Prometió pagar", "broken" to "Promesa vencida",
        "partial" to "Pago parcial", "overdue" to "Vencido", "due_soon" to "Vence pronto", "current" to "Al día")
    fun daysOverdue(a: Account, today: String = today()) = if (a.due != null && a.due < today) days(a.due, today) else 0

    var cooldownDays = 3; var quietStart = 19; var quietEnd = 8
    fun canMessage(a: Account, hour: Int, today: String = today()): String? = when {
        a.optOut -> "opt_out"
        hour >= quietStart || hour < quietEnd -> "quiet_hours"
        a.lastContact != null && days(a.lastContact, today) < cooldownDays && !(a.promise != null && a.promise.date <= today) -> "cooldown"
        else -> null
    }

    data class Priority(val score: Int, val action: String, val reasons: List<String>, val status: String)
    fun priority(a: Account, maxBalance: Double, hour: Int = 10, today: String = today()): Priority {
        val st = status(a, today)
        val bal = balance(a)
        if (st == "paid") return Priority(0, "none", listOf("paid"), st)
        val r = mutableListOf<String>()
        var score = 35 * sqrt(bal / maxOf(maxBalance, 1.0))
        val od = daysOverdue(a, today)
        if (od > 0) { score += 30.0 * min(od, 90) / 90; r += if (od > 60) "very_late" else "late" }
        if (st == "broken") { score += 15; r += "promise_missed" }
        if (a.promisesBroken > 0) { score += min(a.promisesBroken, 2) * 7; r += "broke_before" }
        if (a.promise?.date == today) { score += 18; r += "promise_today" }
        if (a.contacts >= 2 && a.history.none { it.kind == "reply" }) { score += 10; r += "no_answer" }
        if (st == "partial") { score += 4; r += "paying_in_parts" }
        if (st == "due_soon") { score = maxOf(score, 12.0); r += "due_soon" }
        if (bal >= maxBalance * 0.6) r.add(0, "big_balance")
        var action = "remind"
        when {
            st == "disputed" -> { action = "resolve"; r.add(0, "disputed"); score = maxOf(score * 0.8, 30.0) }
            st == "promised" -> { action = "wait"; r.add(0, "promise_open"); score *= 0.35 }
            st == "current" -> { action = "none"; score *= 0.2 }
            st == "due_soon" -> action = "friendly"
        }
        if (a.optOut) { action = "call"; r.add(0, "opt_out") }
        if (action == "remind" && canMessage(a, hour, today) == "cooldown") { action = "wait"; score *= 0.5; r.add(0, "contacted_recently") }
        return Priority(min(100, score.roundToInt()), action, r.distinct(), st)
    }
    val REASON = mapOf("very_late" to "Más de 60 días vencido", "late" to "Atrasado", "promise_missed" to "No cumplió la promesa", "broke_before" to "Ya incumplió antes",
        "promise_today" to "Prometió pagar hoy", "no_answer" to "No responde", "paying_in_parts" to "Está abonando", "due_soon" to "Vence pronto",
        "big_balance" to "Saldo grande", "disputed" to "Disputa: aclarar primero", "promise_open" to "Promesa vigente", "opt_out" to "Pidió no recibir mensajes: llamar",
        "contacted_recently" to "Contactado hace poco")
    val ACTION = mapOf("remind" to "Enviar recordatorio", "friendly" to "Recordatorio amable", "resolve" to "Aclarar disputa", "wait" to "Esperar", "call" to "Llamar", "none" to "Nada hoy")

    fun todayList(accounts: List<Account>, hour: Int = 10, today: String = today()): List<Pair<Account, Priority>> {
        val open = accounts.filter { balance(it) > 0 }
        val max = open.maxOfOrNull { balance(it) } ?: 1.0
        return open.map { it to priority(it, max, hour, today) }
            .filter { it.second.action in setOf("remind", "friendly", "resolve", "call") }
            .sortedWith(compareByDescending<Pair<Account, Priority>> { it.second.score }.thenByDescending { balance(it.first) })
    }

    data class Metrics(val outstanding: Double, val overdue: Double, val recovered: Double, val promised: Double, val attention: Int, val weeks: List<Double>)
    fun metrics(accounts: List<Account>, payments: List<Payment>, today: String = today()): Metrics {
        val open = accounts.filter { balance(it) > 0 }
        val month = today.take(7)
        val conf = payments.filter { it.confirmed }
        val weeks = (5 downTo 0).map { i -> val end = addDays(today, -7 * i); val start = addDays(end, -6); conf.filter { it.date in start..end }.sumOf { it.amount } }
        return Metrics(
            open.sumOf { balance(it) },
            open.filter { status(it, today) in setOf("overdue", "broken", "partial", "disputed") && it.due != null && it.due < today }.sumOf { balance(it) },
            conf.filter { it.date.startsWith(month) }.sumOf { it.amount },
            open.filter { status(it, today) == "promised" }.sumOf { balance(it) },
            todayList(accounts, 10, today).size, weeks,
        )
    }

    // ---------- Spanish promise dates ----------
    private val WD = mapOf("lunes" to DayOfWeek.MONDAY, "martes" to DayOfWeek.TUESDAY, "miercoles" to DayOfWeek.WEDNESDAY, "jueves" to DayOfWeek.THURSDAY,
        "viernes" to DayOfWeek.FRIDAY, "sabado" to DayOfWeek.SATURDAY, "domingo" to DayOfWeek.SUNDAY)
    private val MK = mapOf("ene" to 1, "feb" to 2, "mar" to 3, "abr" to 4, "may" to 5, "jun" to 6, "jul" to 7, "ago" to 8, "sep" to 9, "set" to 9, "oct" to 10, "nov" to 11, "dic" to 12)

    /** "El viernes te transfiero" → next Friday. The model never makes the date up; this code computes it. */
    fun parsePromiseDate(text: String?, today: String = today()): Pair<String, String>? {
        val s = strip(text); val t = d(today)!!
        val weekday = Regex("\\b(?:el|este|para el|proximo|el proximo)\\s+(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\\b").find(s)
        if (Regex("\\bpasado\\s+manana\\b").containsMatchIn(s)) return t.plusDays(2).toString() to "pasado mañana"
        if (Regex("\\bmanana\\b").containsMatchIn(s) && weekday == null) return t.plusDays(1).toString() to "mañana"
        Regex("\\ben\\s+(\\d{1,2}|un|una|dos|tres|cuatro|cinco)\\s+(dias?|semanas?)\\b").find(s)?.let { m ->
            val n = mapOf("un" to 1, "una" to 1, "dos" to 2, "tres" to 3, "cuatro" to 4, "cinco" to 5)[m.groupValues[1]] ?: m.groupValues[1].toInt()
            return t.plusDays((n * if (m.groupValues[2].startsWith("semana")) 7 else 1).toLong()).toString() to m.value
        }
        Regex("\\b(\\d{1,2})\\s+de\\s+([a-z]+)\\b").find(s)?.let { m ->
            val mo = MK[m.groupValues[2].take(3)] ?: return@let
            var x = runCatching { LocalDate.of(t.year, mo, m.groupValues[1].toInt()) }.getOrNull() ?: return@let
            if (x < t) x = x.plusYears(1)
            return x.toString() to m.value
        }
        Regex("\\b(?:el\\s+)?(?:proximo\\s+)?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\\b").find(s)?.let { m ->
            return t.with(TemporalAdjusters.next(WD[m.groupValues[1]]!!)).toString() to m.value.trim()
        }
        if (Regex("\\bhoy\\b").containsMatchIn(s)) return today to "hoy"
        if (Regex("\\bfin(?:al)?\\s+de(?:l)?\\s+mes\\b").containsMatchIn(s)) return t.with(TemporalAdjusters.lastDayOfMonth()).toString() to "fin de mes"
        if (Regex("\\bquincena\\b").containsMatchIn(s)) return (if (t.dayOfMonth < 15) t.withDayOfMonth(15) else t.with(TemporalAdjusters.lastDayOfMonth())).toString() to "la quincena"
        return null
    }

    // ---------- privacy ----------
    data class Redacted(val text: String, val map: Map<String, String>, val count: Int)
    fun redact(text: String, names: List<Pair<String?, String>>): Redacted {
        var out = text
        val map = LinkedHashMap<String, String>()
        var count = 0
        fun put(tag: String, value: String): String {
            map.entries.firstOrNull { it.value == value }?.let { return it.key }
            val n = map.keys.count { it.startsWith("[$tag") } + 1
            val key = if (n == 1) "[$tag]" else "[${tag}_$n]"
            map[key] = value; return key
        }
        fun sub(re: Regex, tag: String) { out = re.replace(out) { count++; put(tag, it.value) } }
        sub(Regex("[\\w.+-]+@[\\w-]+\\.[\\w.]+"), "EMAIL")
        sub(Regex("\\b\\d{3}-?\\d{7}-?\\d\\b"), "CEDULA")
        sub(Regex("(?:\\+?1[\\s-]?)?\\(?(?:809|829|849)\\)?[\\s-]?\\d{3}[\\s-]?\\d{4}\\b"), "TEL")
        sub(Regex("\\b\\d{9,20}\\b"), "CUENTA")
        for ((name, tag) in names) {
            val n = name?.trim() ?: continue
            if (n.length < 2) continue
            val parts = (listOf(n) + n.split(Regex("\\s+")).filter { it.length > 2 && strip(it) !in STOP }).distinct().sortedByDescending { it.length }
            for (p in parts) {
                val re = Regex("(?<![\\p{L}])" + Regex.escape(p) + "(?![\\p{L}])", RegexOption.IGNORE_CASE)
                out = re.replace(out) { count++; put(tag, if (p == n) n else it.value) }
            }
        }
        return Redacted(out, map, count)
    }
    fun restore(text: String, map: Map<String, String>): String =
        map.entries.sortedByDescending { it.key.length }.fold(text) { acc, e -> acc.replace(e.key, e.value) }
    private val STOP = setOf("srl", "sas", "sa", "del", "los", "las", "de", "la", "el", "trading", "supplies", "construccion", "electronics", "ferreteria",
        "materiales", "comercial", "distribuidora", "grupo", "inversiones", "servicios", "repuestos", "talleres", "eventos", "plaza", "hotel", "colmado")

    // ---------- replies ----------
    val INTENTS = listOf("promise_to_pay", "claims_paid", "partial_payment", "dispute", "hardship", "ask_info", "opt_out", "refuse", "other")
    val INTENT_LABEL = mapOf("promise_to_pay" to "Promete pagar", "claims_paid" to "Dice que ya pagó", "partial_payment" to "Ofrece pago parcial",
        "dispute" to "Disputa la factura", "hardship" to "Dificultad para pagar", "ask_info" to "Pide información", "opt_out" to "Pide no recibir mensajes",
        "refuse" to "Se niega a pagar", "other" to "Otro")
    private val INTENT_RULES = listOf(
        "opt_out" to Regex("\\b(no me (escriban|escribas|manden|molesten)|dejen? de (escribir|mandar|molestar)|no quiero (recibir )?(mas )?mensajes)|^\\s*(no|stop)\\s*$"),
        "refuse" to Regex("\\b(no (voy|pienso) (a )?pagar|no les? debo nada)\\b"),
        "dispute" to Regex("\\b(no (te |les? )?debo|factura (esta |viene )?(mal|equivocada)|cobrando de mas|cobro de mas|no (lo |la |los )?recibi|nunca (me )?llego|devolvi|reclamo|error en (la )?factura)\\b"),
        "claims_paid" to Regex("\\b(ya (te |le |les )?(hice|mande|envie|deposite|transferi|pague|realice)|comprobante|transferencia (hecha|realizada|lista)|ya se (pago|deposito))\\b"),
        "partial_payment" to Regex("\\b(la mitad|una parte|un abono|abonar|abono|cuotas|poco a poco)\\b"),
        "promise_to_pay" to Regex("\\b(te (pago|transfiero|deposito|mando|envio|saldo)|voy a (pagar|transferir|depositar)|sin falta|cuenta con (eso|ello))\\b"),
        "hardship" to Regex("\\b(no tengo|estoy (corto|apretado)|situacion (dificil|complicada)|me (pagan|van a pagar)|esperando que me paguen|dame (un |unos )?(dias|plazo|chance)|mas tiempo)\\b"),
        "ask_info" to Regex("(cuanto (es|debo|te debo)|que factura|estado de cuenta|numero de cuenta|a que cuenta|\\?)"),
    )
    fun ruleIntents(text: String): List<String> { val s = strip(text); return INTENT_RULES.filter { it.second.containsMatchIn(s) }.map { it.first } }
    fun nextStep(intent: String): String = when (intent) {
        "promise_to_pay" -> "Registrar promesa y dar seguimiento"
        "partial_payment" -> "Acordar abonos y registrar el primero"
        "claims_paid" -> "Pedir y verificar el comprobante (no marcar pagado aún)"
        "dispute" -> "Pausar cobro y revisar la factura"
        "hardship" -> "Ofrecer un plan de pagos"
        "ask_info" -> "Enviar factura o estado de cuenta"
        "opt_out" -> "Dejar de enviar mensajes"
        "refuse" -> "Revisión del dueño: llamar o visitar"
        else -> "Leer y decidir"
    }

    // ---------- receipts ----------
    data class Flag(val code: String, val level: String)
    data class Check(val verdict: String, val account: Account?, val kind: String, val amount: Double?, val date: String?, val reference: String, val flags: List<Flag>)
    val FLAG = mapOf("no_amount" to "No se ve el monto", "no_date" to "No se ve la fecha", "future_date" to "La fecha es futura", "old_date" to "Más de 30 días",
        "no_reference" to "Sin referencia", "duplicate_reference" to "Esta referencia ya se usó", "not_completed" to "No aparece como completada",
        "beneficiary_mismatch" to "El beneficiario no es tu negocio", "looks_edited" to "La imagen parece editada", "more_than_owed" to "Mayor que lo adeudado",
        "partial_amount" to "Pago parcial", "no_matching_invoice" to "No coincide con ninguna factura")
    val VERDICT = mapOf("match" to "Coincide", "review" to "Revisar", "suspicious" to "Sospechoso")

    fun cellDate(v: String?, today: String = today()): String? {
        val s = strip(v).trim().replace(Regex("[t,\\s]+\\d{1,2}:\\d{2}.*$"), "").trim()
        Regex("^(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})").find(s)?.let { m -> return runCatching { LocalDate.of(m.groupValues[1].toInt(), m.groupValues[2].toInt(), m.groupValues[3].toInt()).toString() }.getOrNull() }
        Regex("^(\\d{1,2})[-/.](\\d{1,2})(?:[-/.](\\d{2,4}))?$").find(s)?.let { m ->
            val y = m.groupValues[3].takeIf { it.isNotEmpty() }?.toInt()?.let { if (it < 100) 2000 + it else it } ?: today.take(4).toInt()
            return runCatching { LocalDate.of(y, m.groupValues[2].toInt(), m.groupValues[1].toInt()).toString() }.getOrNull()
        }
        Regex("^(\\d{1,2})\\s*(?:de\\s+|-|/|\\s)?([a-z]{3})[a-z]*\\.?(?:\\s*(?:de\\s+|-|/|\\s)?(\\d{2,4}))?$").find(s)?.let { m ->
            val mo = MK[m.groupValues[2]] ?: return null
            val y = m.groupValues[3].takeIf { it.isNotEmpty() }?.toInt()?.let { if (it < 100) 2000 + it else it } ?: today.take(4).toInt()
            return runCatching { LocalDate.of(y, mo, m.groupValues[1].toInt()).toString() }.getOrNull()
        }
        return null
    }
    private fun tokens(s: String?) = strip(s).replace(Regex("[^a-z0-9\\s]"), " ").split(Regex("\\s+")).filter { it.length > 2 && it !in STOP }
    fun nameMatch(a: String?, b: String?): Double? {
        val x = tokens(a); val y = tokens(b).toSet()
        if (x.isEmpty() || y.isEmpty()) return null
        return x.count { it in y }.toDouble() / min(x.size, y.size)
    }

    fun verifyReceipt(r: Map<String, Any?>, accounts: List<Account>, payments: List<Payment>, biz: Biz, accountId: String? = null, today: String = today()): Check {
        val flags = mutableListOf<Flag>()
        val amount = parseMoney(r["amount"]?.toString())
        val date = r["date"]?.toString()?.let { cellDate(it, today) }
        val ref = (r["reference"]?.toString() ?: "").replace(Regex("\\s"), "").uppercase()
        if (amount == null || amount <= 0) flags += Flag("no_amount", "red")
        if (date == null) flags += Flag("no_date", "amber") else if (date > today) flags += Flag("future_date", "red") else if (days(date, today) > 30) flags += Flag("old_date", "amber")
        if (ref.isEmpty()) flags += Flag("no_reference", "amber")
        else if (payments.any { (it.reference ?: "").replace(Regex("\\s"), "").uppercase() == ref }) flags += Flag("duplicate_reference", "red")
        val st = r["status"]?.toString() ?: ""
        if (Regex("pendiente|en proceso|programad|rechazad|fallid|pending|failed", RegexOption.IGNORE_CASE).containsMatchIn(st)) flags += Flag("not_completed", "red")
        val ben = r["beneficiary"]?.toString()
        if (!ben.isNullOrBlank() && biz.name.isNotBlank() && maxOf(nameMatch(ben, biz.name) ?: 1.0, nameMatch(ben, biz.owner) ?: 0.0) < 0.5) flags += Flag("beneficiary_mismatch", "red")
        if (r["looks_edited"] == true) flags += Flag("looks_edited", "red")
        val open = accounts.filter { balance(it) > 0 }
        var acct = accountId?.let { id -> open.firstOrNull { it.id == id } }
        if (acct == null && amount != null) acct = open.firstOrNull { kotlin.math.abs(balance(it) - amount) < 1 }
            ?: r["sender"]?.toString()?.let { s -> open.firstOrNull { (nameMatch(s, it.customer) ?: 0.0) >= 0.5 } }
        var kind = "none"
        if (acct != null && amount != null) {
            val bal = balance(acct)
            kind = if (kotlin.math.abs(bal - amount) < 1) "exact" else if (amount < bal) "partial" else "over"
            if (kind == "over") flags += Flag("more_than_owed", "amber")
            if (kind == "partial") flags += Flag("partial_amount", "amber")
        } else if (amount != null) flags += Flag("no_matching_invoice", "amber")
        val verdict = if (flags.any { it.level == "red" }) "suspicious" else if (flags.any { it.level == "amber" }) "review" else "match"
        return Check(verdict, acct, kind, amount, date, ref, flags)
    }

    // ---------- messages ----------
    const val OPT_OUT = "Si prefieres no recibir estos recordatorios, responde NO."
    private val THREAT = Regex("\\b(demanda|abogad|tribunal|policia|carcel|buro|datacredito|embarg|verguenza|familia|jefe|amenaz)", RegexOption.IGNORE_CASE)
    fun firstName(c: String) = c.trim().split(Regex("\\s+")).firstOrNull()?.takeIf { it.length > 2 && strip(it) !in STOP } ?: c.trim()

    data class Guard(val ok: Boolean, val text: String, val problems: List<String>)
    fun guard(text: String, a: Account): Guard {
        var t = text.trim().trim('"', '“', '”')
        val p = mutableListOf<String>()
        val want = balance(a).roundToInt()
        val amounts = findAmounts(t).map { it.roundToInt() }
        if (want !in amounts) p += "wrong_amount"
        if (THREAT.containsMatchIn(strip(t))) p += "threat"
        if (t.length > 700) p += "too_long"
        if (!Regex("responde\\s+no\\b").containsMatchIn(strip(t))) t = "$t\n$OPT_OUT"
        return Guard(p.isEmpty(), t, p)
    }
    fun template(a: Account, biz: Biz, tone: String, today: String = today()): String {
        val bal = money(balance(a)); val inv = a.invoice?.let { " (factura $it)" } ?: ""
        val hi = "Hola ${firstName(a.customer)}"
        val body = when {
            status(a, today) == "broken" -> "$hi, el ${fmtDate(a.promise?.date)} quedamos en recibir el pago de $bal$inv y aún no lo vemos reflejado. ¿Nos confirmas una nueva fecha?"
            tone == "final" -> "$hi, el saldo de $bal$inv tiene ${daysOverdue(a, today)} días vencido. Necesitamos acordar el pago esta semana para mantener tu crédito activo. ¿Qué día puedes pagar?"
            tone == "firme" -> "$hi, la factura de $bal$inv venció el ${fmtDate(a.due)}. Te pedimos realizar el pago o indicarnos una fecha exacta esta semana."
            else -> "$hi, esperamos que estés bien. Queríamos dar seguimiento a $bal$inv${a.due?.let { ", que venció el ${fmtDate(it)}" } ?: ""}. ¿Podrías confirmarnos si tienes previsto realizar el pago esta semana?"
        }
        val extra = listOfNotNull(biz.bank.takeIf { it.isNotBlank() }?.let { "Puedes pagar por transferencia a: $it." }, biz.name.takeIf { it.isNotBlank() }?.let { "— $it" })
        return (listOf(body) + extra + OPT_OUT).joinToString("\n")
    }
    fun waNumber(phone: String?): String {
        var d = (phone ?: "").filter { it.isDigit() }
        if (d.length == 10 && (d.startsWith("809") || d.startsWith("829") || d.startsWith("849"))) d = "1$d"
        return d
    }
}
