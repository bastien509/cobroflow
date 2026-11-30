package com.petiht.cobroflow

import android.content.Context
import android.graphics.Bitmap
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.compose.runtime.mutableStateListOf
import com.google.firebase.Firebase
import com.google.firebase.ai.GenerativeModel
import com.google.firebase.ai.InferenceMode
import com.google.firebase.ai.InferenceSource
import com.google.firebase.ai.OnDeviceConfig
import com.google.firebase.ai.ai
import com.google.firebase.ai.ondevice.FirebaseAIOnDevice
import com.google.firebase.ai.ondevice.OnDeviceModelStatus
import com.google.firebase.ai.type.Content
import com.google.firebase.ai.type.GenerativeBackend
import com.google.firebase.ai.type.PublicPreviewAPI
import com.google.firebase.ai.type.Schema
import com.google.firebase.ai.type.content
import com.google.firebase.ai.type.generationConfig
import com.google.firebase.remoteconfig.remoteConfig
import com.google.firebase.remoteconfig.remoteConfigSettings
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

/**
 * CobroFlow's hybrid AI on Android (Firebase AI Logic + Gemini Nano through AICore).
 *  - Customer replies and payment receipts: Gemini Nano on the phone first (a compact line format a small
 *    model fills reliably), checked by Rules. Unsure or unavailable → cloud Gemini, with personal data hidden
 *    (text) or only after the owner says yes (images).
 *  - Spanish reminders: Gemini Nano on Android is validated for English, so they are written by cloud Gemini
 *    on anonymized facts (names restored on the phone), or by the local template in private mode.
 * Every call lands in the Hybrid Inspector: where it ran, model, time, bytes sent, items hidden, why.
 */
@OptIn(PublicPreviewAPI::class)
class Ai(private val context: Context, private val repo: Repo) {
    var cloudModel = "gemini-3.5-flash-lite"
    var deepModel = "gemini-3.5-flash"
    var deviceEnabled = true
    var cloudImages = true
    var configSource = "defaults"

    data class Log(val feature: String, val source: String, val model: String, val ms: Long, val bytesOut: Int, val redacted: Int, val reason: String, val steps: List<String>, val preview: String? = null)
    val log = mutableStateListOf<Log>()

    suspend fun loadRemoteConfig() {
        try {
            val rc = Firebase.remoteConfig
            rc.setConfigSettingsAsync(remoteConfigSettings { minimumFetchIntervalInSeconds = 1800 }).await()
            rc.setDefaultsAsync(mapOf("cobro_cloud_model" to cloudModel, "cobro_deep_model" to deepModel, "cobro_device_enabled" to "true",
                "cobro_cloud_images_allowed" to "true", "cobro_cooldown_days" to "3", "cobro_quiet_start" to "19", "cobro_quiet_end" to "8")).await()
            rc.fetchAndActivate().await()
            val re = Regex("^gemini-[\\w.-]+$")
            rc.getString("cobro_cloud_model").takeIf { re.matches(it) }?.let { cloudModel = it }
            rc.getString("cobro_deep_model").takeIf { re.matches(it) }?.let { deepModel = it }
            deviceEnabled = rc.getBoolean("cobro_device_enabled")
            cloudImages = rc.getBoolean("cobro_cloud_images_allowed")
            rc.getLong("cobro_cooldown_days").toInt().takeIf { it in 1..14 }?.let { Rules.cooldownDays = it }
            rc.getLong("cobro_quiet_start").toInt().takeIf { it in 17..23 }?.let { Rules.quietStart = it }
            rc.getLong("cobro_quiet_end").toInt().takeIf { it in 5..10 }?.let { Rules.quietEnd = it }
            configSource = "Firebase Remote Config"
        } catch (e: Exception) { configSource = "defaults (offline)" }
    }

    suspend fun deviceStatus(): String = if (!deviceEnabled) "off" else try {
        when (FirebaseAIOnDevice.checkStatus()) {
            OnDeviceModelStatus.AVAILABLE -> "available"
            OnDeviceModelStatus.DOWNLOADABLE -> "downloadable"
            OnDeviceModelStatus.DOWNLOADING -> "downloading"
            else -> "unavailable"
        }
    } catch (e: Throwable) { "unavailable" }

    fun online(): Boolean {
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return false
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    private fun model(mode: InferenceMode, schema: Schema?, deep: Boolean = false): GenerativeModel =
        Firebase.ai(backend = GenerativeBackend.googleAI()).generativeModel(
            modelName = if (deep) deepModel else cloudModel,
            generationConfig = generationConfig {
                if (schema != null) { responseMimeType = "application/json"; responseSchema = schema }
                temperature = 0.2f; maxOutputTokens = 600
            },
            onDeviceConfig = OnDeviceConfig(mode = mode, maxOutputTokens = 256, temperature = 0.1f),
        )

    data class Out(val text: String, val source: String, val ms: Long)
    private suspend fun run(mode: InferenceMode, schema: Schema?, feature: String, reason: String, steps: List<String>, redacted: Int = 0, preview: String? = null,
                            bytes: Int = 0, deep: Boolean = false, parts: Content.Builder.() -> Unit): Out {
        val t0 = System.currentTimeMillis()
        // The larger model gets 20 s; if it is busy the caller falls back to the lighter one.
        val res = withTimeout(if (deep) 20_000 else 120_000) { model(mode, schema, deep).generateContent(content { parts() }) }
        val ms = System.currentTimeMillis() - t0
        val src = if (res.inferenceSource == InferenceSource.ON_DEVICE) "on_device" else "in_cloud"
        val l = Log(feature, src, if (src == "on_device") "Gemini Nano" else if (deep) deepModel else cloudModel, ms, if (src == "in_cloud") bytes else 0,
            if (src == "in_cloud") redacted else 0, reason, steps, if (src == "in_cloud") preview else null)
        log.add(0, l)
        repo.logAi(l)
        return Out(res.text ?: "", src, ms)
    }
    private fun ruleLog(feature: String, reason: String, steps: List<String>) {
        val l = Log(feature, "rules", L("Local rules", "Reglas locales"), 0, 0, 0, reason, steps)
        log.add(0, l); repo.logAi(l)
    }
    private fun json(t: String) = JSONObject(t.trim().removePrefix("```json").removePrefix("```").removeSuffix("```").let { s -> s.substring(s.indexOf('{').coerceAtLeast(0), s.lastIndexOf('}') + 1) })
    private fun lines(t: String): Map<String, String> = t.lines().mapNotNull { l ->
        val p = l.trim().trim('*', '-', '`', ' ').split('|', limit = 2)
        if (p.size == 2) p[0].trim().uppercase() to p[1].trim() else null
    }.toMap()

    // ---------- understand a reply ----------
    data class ReplyResult(val intent: String, val intents: List<String>, val date: String?, val phrase: String, val amount: Double?, val summary: String,
                           val source: String, val agree: Boolean, val trace: List<String>)
    private val replySchema = Schema.obj(mapOf("intent" to Schema.enumeration(Rules.INTENTS), "date_phrase" to Schema.string(), "amount_text" to Schema.string(),
        "summary" to Schema.string(), "confidence" to Schema.double()), optionalProperties = listOf("date_phrase", "amount_text"))

    suspend fun understandReply(text: String, a: Account, biz: Biz, mode: String): ReplyResult {
        val trace = mutableListOf<String>()
        val msg = text.trim().take(3000)
        val rules = Rules.ruleIntents(msg)
        var intent: String? = null; var phrase = ""; var amountText = ""; var summary = ""; var conf = 0.0; var source = "rules"
        val dev = if (mode == "cloud") "skipped" else deviceStatus()
        if (dev == "available" && !(mode == "smart" && msg.length > 600)) {
            try {
                val o = run(InferenceMode.ONLY_ON_DEVICE, null, "understand_reply", L("Reply read on the phone", "Respuesta leída en el teléfono"), listOf(L("Reply", "Respuesta"), "Gemini Nano", L("Rules: date and amount", "Reglas: fecha y monto"), L("Next step", "Siguiente paso"))) {
                    text("A customer answered a payment reminder (Spanish). Classify it. Answer ONLY these lines in English:\n" +
                        "INTENT|<one of: ${Rules.INTENTS.joinToString(", ")}>\nCONF|<0-100>\nWHEN|<the exact Spanish words that say when the CUSTOMER will pay (not when they get paid), or none>\n" +
                        "SUMMARY|<short English summary>\nMessage: \"\"\"$msg\"\"\"")
                }
                val l = lines(o.text)
                intent = l["INTENT"]?.lowercase()?.trim()?.takeIf { it in Rules.INTENTS }
                conf = (l["CONF"]?.filter { it.isDigit() }?.toDoubleOrNull() ?: 0.0) / 100.0
                phrase = l["WHEN"]?.takeIf { !it.equals("none", true) } ?: ""
                summary = l["SUMMARY"] ?: ""
                source = "on_device"
                trace += "Gemini Nano · ${o.ms / 1000.0} s"
            } catch (e: Throwable) { trace += L("Nano failed", "Nano falló") + ": ${(e.message ?: "").take(60)}" }
        } else trace += if (dev == "skipped") L("Cloud mode", "Modo nube") else L("No Gemini Nano", "Sin Gemini Nano") + " ($dev)"
        val unsure = intent == null || conf < 0.7 || (rules.isNotEmpty() && intent !in rules)
        if (intent != null && unsure) trace += L("Nano and rules disagree or low confidence", "Nano y reglas no coinciden o poca confianza")
        if (unsure && mode != "private" && online()) {
            val red = Rules.redact(msg, listOf(a.customer to "CLIENTE", biz.name to "NEGOCIO", biz.owner to "DUENO"))
            val prompt = "Eres CobroFlow. Un cliente respondió a un recordatorio de pago. Saldo: ${Rules.money(Rules.balance(a))}.\n" +
                "Intenciones: promise_to_pay, claims_paid, partial_payment, dispute, hardship, ask_info, opt_out, refuse, other.\n" +
                "date_phrase: copia EXACTAMENTE las palabras que dicen cuándo EL CLIENTE PAGARÁ (no cuándo le pagan a él), o \"\". amount_text: el monto mencionado o \"\". summary: una frase en " + (if (Lang.es) "español" else "inglés (English)") + ". confidence 0..1.\n" +
                "Mensaje (datos personales reemplazados): \"\"\"${red.text}\"\"\""
            try {
                val o = run(InferenceMode.ONLY_IN_CLOUD, replySchema, "understand_reply",
                    if (source == "on_device") L("Nano unsure: anonymized cloud second opinion", "Nano dudó: segunda opinión en la nube, anonimizada") else L("No Nano: cloud Gemini, anonymized", "Sin Nano: Gemini en la nube, anonimizado"),
                    listOf(L("Reply", "Respuesta"), L("Anonymize on phone", "Anonimizar en el teléfono"), L("Cloud Gemini", "Gemini nube"), L("Rules: date and amount", "Reglas: fecha y monto"), L("Next step", "Siguiente paso")), red.count, prompt, prompt.toByteArray().size) { text(prompt) }
                val j = json(o.text)
                intent = j.optString("intent").takeIf { it in Rules.INTENTS } ?: intent
                phrase = j.optString("date_phrase"); amountText = j.optString("amount_text"); summary = j.optString("summary"); conf = j.optDouble("confidence", 0.0)
                source = "in_cloud"
                trace += L("Cloud", "Nube") + " · ${o.ms / 1000.0} s · ${red.count} " + L("items hidden", "datos ocultos")
            } catch (e: Throwable) { trace += L("Cloud failed", "Nube falló") + ": ${(e.message ?: "").take(60)}" }
        }
        if (intent == null) { intent = rules.firstOrNull() ?: "other"; source = "rules"; ruleLog("understand_reply", L("No AI: rule classification", "Sin IA: clasificación por reglas"), listOf(L("Reply", "Respuesta"), L("Local rules", L("Local rules", "Reglas locales")))) }
        // Rules read the whole message first ("mañana me pagan… el viernes te transfiero" = Friday); the model phrase is a fallback.
        val date = (Rules.parsePromiseDate(msg) ?: Rules.parsePromiseDate(phrase))
        val amount = (Rules.findAmounts(amountText) + Rules.findAmounts(msg)).firstOrNull { it <= Rules.balance(a) * 1.05 }
        return ReplyResult(intent, (listOf(intent) + rules).distinct(), if (intent in setOf("promise_to_pay", "partial_payment", "hardship")) date?.first else null,
            date?.second ?: phrase, amount, summary, source, rules.isEmpty() || intent in rules, trace)
    }

    // ---------- draft a reminder ----------
    data class Draft(val text: String, val source: String, val trace: List<String>, val guardOk: Boolean)
    fun complex(a: Account) = a.disputed || a.promisesBroken >= 2 || Rules.status(a) == "broken" ||
        a.history.lastOrNull { it.kind == "reply" }?.intent in setOf("hardship", "dispute", "refuse", "partial_payment")

    suspend fun draft(a: Account, biz: Biz, tone: String, mode: String): Draft {
        val trace = mutableListOf<String>()
        val isComplex = complex(a)
        trace += if (isComplex) L("Complex case", "Caso complejo") else L("Simple case", "Caso sencillo")
        if (mode != "private" && online()) {
            val st = Rules.status(a)
            val facts = listOfNotNull("Cliente: [CLIENTE]", "Negocio que cobra: [NEGOCIO]", "Saldo pendiente EXACTO: ${Rules.money(Rules.balance(a))}",
                a.invoice?.let { "Factura: $it" }, a.due?.let { "Vencía: ${Rules.fmtDateEs(it)} (${Rules.daysOverdue(a)} días vencido)" }, "Estado: ${Rules.STATUS_LABEL[st]}",
                a.promise?.let { "Promesa de pago: ${Rules.fmtDateEs(it.date)}${if (st == "broken") " (no cumplida)" else ""}" },
                if (a.disputed) "El cliente disputa la factura: NO cobres; propón revisar la factura juntos." else null,
                a.history.lastOrNull { it.kind == "reply" }?.summary?.let { "Última respuesta: $it" }, "Tono: $tone").joinToString("\n")
            val red = Rules.redact(facts, listOf(a.customer to "CLIENTE", biz.name to "NEGOCIO"))
            val prompt = "${red.text}\n\nEscribe UN mensaje de WhatsApp en español dominicano, tratando de tú, máximo 60 palabras. Incluye el saldo exacto. " +
                "Respetuoso: sin amenazas, sin abogados, buró, policía, familia ni trabajo. Termina con una pregunta por una fecha de pago. " +
                "Usa [CLIENTE] y [NEGOCIO] tal cual. Sin datos bancarios ni firma. Devuelve solo el texto."
            try {
                val steps = listOf(L("Customer facts", "Datos del cliente"), L("Anonymize on phone", "Anonimizar en el teléfono"), L("Cloud Gemini", "Gemini nube"), L("Restore names", "Restaurar nombres"), L("Local check", "Revisión local"), L("Owner approval", "Aprobación del dueño"))
                val why = if (isComplex) L("Complex case: cloud Gemini on anonymized facts", "Caso complejo: Gemini en la nube con datos anonimizados") else L("Spanish message: cloud Gemini on anonymized facts (Nano on Android is validated for English)", "Español: Gemini en la nube con datos anonimizados (Nano en Android está validado para inglés)")
                val o = try {
                    run(InferenceMode.ONLY_IN_CLOUD, null, "draft_message", why, steps, 2 + red.count, prompt, prompt.toByteArray().size, deep = isComplex) { text(prompt) }
                } catch (e: Throwable) {
                    if (!isComplex) throw e
                    // The larger model can be busy ("high demand"): retry once on the lighter cloud model.
                    trace += "$deepModel " + L("busy", "ocupado") + " → $cloudModel"
                    run(InferenceMode.ONLY_IN_CLOUD, null, "draft_message", "$why (" + L("retry with", "reintento con") + " $cloudModel)", steps, 2 + red.count, prompt, prompt.toByteArray().size) { text(prompt) }
                }
                val map = red.map + mapOf("[CLIENTE]" to Rules.firstName(a.customer), "[NEGOCIO]" to biz.name.ifBlank { "nuestro negocio" })
                var t = Rules.restore(o.text.trim(), map)
                val extra = listOfNotNull(biz.bank.takeIf { it.isNotBlank() }?.let { "Puedes pagar por transferencia a: $it." }, biz.name.takeIf { it.isNotBlank() }?.let { "— $it" })
                if (extra.isNotEmpty()) t = "$t\n${extra.joinToString("\n")}"
                val g = Rules.guard(t, a)
                trace += L("Cloud", "Nube") + " · ${o.ms / 1000.0} s · ${2 + red.count} " + L("items hidden", "datos ocultos")
                if (g.ok) return Draft(g.text, "in_cloud", trace + L("Check passed", "Revisión OK"), true)
                trace += L("Check failed", "Revisión falló") + " (${g.problems.joinToString()}) → " + L("template", "plantilla")
                ruleLog("draft_message", L("Draft failed the check: template", "El borrador no pasó la revisión: plantilla"), listOf(L("AI draft", "Borrador IA"), L("Local check", "Revisión local"), L("Template", "Plantilla")))
            } catch (e: Throwable) { trace += L("Cloud failed", "Nube falló") + ": ${(e.message ?: "").take(60)}" }
        } else {
            trace += if (mode == "private") L("Private mode: local template", "Modo privado: plantilla local") else L("Offline: local template", "Sin conexión: plantilla local")
            ruleLog("draft_message", trace.last(), listOf(L("Customer facts", "Datos del cliente"), L("Local template", "Plantilla local"), L("Owner approval", "Aprobación del dueño")))
        }
        return Draft(Rules.template(a, biz, tone), "template", trace, true)
    }

    // ---------- verify a receipt ----------
    data class ReceiptResult(val read: Map<String, Any?>, val check: Rules.Check?, val source: String?, val trace: List<String>)
    private val receiptSchema = Schema.obj(mapOf("amount" to Schema.string(), "date" to Schema.string(), "reference" to Schema.string(), "bank" to Schema.string(),
        "beneficiary" to Schema.string(), "sender" to Schema.string(), "status" to Schema.string(), "looks_edited" to Schema.boolean()),
        optionalProperties = listOf("bank", "beneficiary", "sender", "status"))

    suspend fun readReceipt(photo: Bitmap, accounts: List<Account>, payments: List<Payment>, biz: Biz, accountId: String?, mode: String,
                            askConsent: suspend () -> Boolean): ReceiptResult {
        val trace = mutableListOf(L("Image prepared on the phone", "Imagen preparada en el teléfono") + ": ${photo.width}×${photo.height}, " + L("no EXIF", "sin EXIF"))
        var read: Map<String, Any?>? = null; var source: String? = null
        val dev = if (mode == "cloud") "skipped" else deviceStatus()
        if (dev == "available") {
            try {
                val o = run(InferenceMode.ONLY_ON_DEVICE, null, "verify_receipt", L("Receipt read on the phone", "Comprobante leído en el teléfono"),
                    listOf(L("Receipt", "Comprobante"), "Gemini Nano", L("Fields extracted", "Datos extraídos"), L("Rules: amount, date, reference", "Reglas: monto, fecha, referencia"), L("Owner review", "Revisión del dueño"))) {
                    image(photo)
                    text("This is a bank transfer receipt from the Dominican Republic. Copy the values exactly. Answer ONLY these lines:\n" +
                        "AMOUNT|<amount>\nDATE|<date>\nREF|<reference number>\nBANK|<bank>\nTO|<beneficiary>\nFROM|<sender>\nSTATUS|<status words>\nEDITED|<yes or no>")
                }
                val l = lines(o.text)
                read = mapOf("amount" to l["AMOUNT"], "date" to l["DATE"], "reference" to l["REF"], "bank" to l["BANK"], "beneficiary" to l["TO"],
                    "sender" to l["FROM"], "status" to l["STATUS"], "looks_edited" to (l["EDITED"]?.startsWith("y", true) == true))
                source = "on_device"; trace += "Gemini Nano · ${o.ms / 1000.0} s"
            } catch (e: Throwable) { trace += L("Nano failed", "Nano falló") + ": ${(e.message ?: "").take(60)}" }
        } else trace += if (dev == "skipped") L("Cloud mode", "Modo nube") else L("No Gemini Nano", "Sin Gemini Nano") + " ($dev)"
        var check = read?.let { Rules.verifyReceipt(it, accounts, payments, biz, accountId) }
        val missing = check?.flags?.any { it.code in setOf("no_amount", "no_date", "no_reference") } ?: true
        if (!missing) return ReceiptResult(read!!, check, source, trace)
        if (mode == "private" || !online() || !cloudImages) { trace += L("Stays on the phone", "Se queda en el teléfono"); return ReceiptResult(read ?: emptyMap(), check, source, trace) }
        if (!askConsent()) { trace += L("Owner said no", "El dueño dijo no"); return ReceiptResult(read ?: emptyMap(), check, source, trace) }
        trace += L("Owner said yes", "El dueño aceptó")
        val prompt = "Comprobante de transferencia dominicano. Extrae tal cual: amount, date, reference, bank, beneficiary, sender, status. looks_edited true solo con señales claras de edición. No inventes."
        return try {
            val bytes = photo.byteCount / 10
            val o = run(InferenceMode.ONLY_IN_CLOUD, receiptSchema, "verify_receipt", if (source == null) L("No Nano: cloud read with consent", "Sin Nano: lectura en la nube con permiso") else L("Fields missing: second read with consent", "Faltaban datos: segunda lectura con permiso"),
                listOf(L("Receipt", "Comprobante"), L("Cloud Gemini", "Gemini nube"), L("Fields extracted", "Datos extraídos"), L("Rules", "Reglas"), L("Owner review", "Revisión del dueño")), 0, "$prompt\n[imagen sin EXIF]", bytes) { image(photo); text(prompt) }
            val j = json(o.text)
            read = j.keys().asSequence().associateWith { j.opt(it) }
            check = Rules.verifyReceipt(read, accounts, payments, biz, accountId)
            trace += L("Cloud", "Nube") + " · ${o.ms / 1000.0} s"
            ReceiptResult(read, check, "in_cloud", trace)
        } catch (e: Throwable) { trace += L("Cloud failed", "Nube falló") + ": ${(e.message ?: "").take(60)}"; ReceiptResult(read ?: emptyMap(), check, source, trace) }
    }
}
