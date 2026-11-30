package com.petiht.cobroflow

import com.google.firebase.Firebase
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.firestore
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.tasks.await

/**
 * Firestore data for one business, the same layout as the web app: /biz/{uid}/accounts, payments, ai_log.
 * Firestore keeps an offline cache on Android by default; writes sync when the phone reconnects.
 */
class Repo {
    private val db = Firebase.firestore
    var uid: String? = null
    val biz = MutableStateFlow(Biz())
    val accounts = MutableStateFlow<List<Account>>(emptyList())
    val payments = MutableStateFlow<List<Payment>>(emptyList())
    val ready = MutableStateFlow(false)

    suspend fun start() {
        val auth = Firebase.auth
        val u = auth.currentUser ?: auth.signInAnonymously().await().user!!
        uid = u.uid
        val root = db.collection("biz").document(u.uid)
        root.addSnapshotListener { s, _ ->
            val d = s?.data ?: emptyMap()
            biz.value = Biz(d["name"] as? String ?: "", d["owner"] as? String ?: "", d["bank"] as? String ?: "", d["tone"] as? String ?: "amable")
        }
        root.collection("accounts").addSnapshotListener { s, _ ->
            accounts.value = s?.documents?.map { doc -> toAccount(doc.id, doc.data ?: emptyMap()) } ?: emptyList()
            ready.value = true
        }
        root.collection("payments").addSnapshotListener { s, _ ->
            payments.value = s?.documents?.map { doc ->
                val d = doc.data ?: emptyMap()
                Payment(doc.id, d["accountId"] as? String, num(d["amount"]), d["date"] as? String ?: "", d["reference"] as? String, d["bank"] as? String, d["confirmed"] == true)
            } ?: emptyList()
        }
    }

    private fun num(v: Any?): Double = (v as? Number)?.toDouble() ?: 0.0
    @Suppress("UNCHECKED_CAST")
    private fun toAccount(id: String, d: Map<String, Any?>): Account {
        val p = d["promise"] as? Map<String, Any?>
        val h = (d["history"] as? List<Map<String, Any?>>)?.map {
            Event(it["kind"] as? String ?: "", it["at"] as? String ?: "", it["intent"] as? String, it["summary"] as? String, (it["amount"] as? Number)?.toDouble(), it["source"] as? String)
        } ?: emptyList()
        return Account(id, d["customer"] as? String ?: "", d["phone"] as? String, d["invoice"] as? String, num(d["amount"]), num(d["paid"]),
            d["issued"] as? String, d["due"] as? String, (p?.get("date") as? String)?.let { Promise(it, p["phrase"] as? String ?: "") },
            (d["promisesBroken"] as? Number)?.toInt() ?: 0, d["disputed"] == true, d["optOut"] == true, d["lastContact"] as? String,
            (d["contacts"] as? Number)?.toInt() ?: 0, h)
    }

    private fun acc(id: String) = db.collection("biz").document(uid!!).collection("accounts").document(id)

    fun update(id: String, patch: Map<String, Any?>, event: Map<String, Any?>? = null) {
        val data = patch.toMutableMap()
        data["updatedAt"] = FieldValue.serverTimestamp()
        if (event != null) data["history"] = FieldValue.arrayUnion(mapOf("at" to Rules.today()) + event.filterValues { it != null })
        acc(id).update(data)
    }

    fun addPayment(p: Map<String, Any?>) {
        db.collection("biz").document(uid!!).collection("payments").add(p.filterValues { it != null } + ("createdAt" to FieldValue.serverTimestamp()))
    }

    fun logAi(l: Ai.Log) {
        val u = uid ?: return
        db.collection("biz").document(u).collection("ai_log").add(mapOf("feature" to l.feature, "source" to l.source, "mode" to "-", "model" to l.model.take(40),
            "ms" to l.ms, "bytesOut" to l.bytesOut, "redacted" to l.redacted, "reason" to l.reason.take(200), "at" to FieldValue.serverTimestamp(), "platform" to "android"))
    }

    /** Synthetic demo data (same as the web): a materials distributor in Santiago. All names and numbers invented. */
    suspend fun seedDemo() {
        val u = uid ?: return
        val t = Rules.today()
        fun d(n: Int) = Rules.addDays(t, n)
        val root = db.collection("biz").document(u)
        root.set(mapOf("name" to "Materiales Cibao SRL", "owner" to "Rafael Peña", "bank" to "Banreservas cta. corriente a nombre de Materiales Cibao SRL", "tone" to "amable")).await()
        fun h(vararg e: Map<String, Any?>) = listOf(mapOf("kind" to "import", "at" to t, "source" to "demo")) + e
        val list = listOf(
            mapOf("customer" to "Pedro Construcción", "phone" to "8095550111", "invoice" to "F-2041", "amount" to 85000, "issued" to d(-50), "due" to d(-20), "contacts" to 2, "history" to h(mapOf("kind" to "message", "at" to d(-12)), mapOf("kind" to "message", "at" to d(-6)))),
            mapOf("customer" to "Carlos Trading", "phone" to "8295550122", "invoice" to "F-2055", "amount" to 45000, "issued" to d(-45), "due" to d(-15), "contacts" to 1, "lastContact" to d(-5), "history" to h()),
            mapOf("customer" to "Maria Supplies", "phone" to "8495550133", "invoice" to "F-2060", "amount" to 12500, "issued" to d(-40), "due" to d(-10), "contacts" to 1, "lastContact" to d(-2), "promise" to mapOf("date" to d(3), "phrase" to "el jueves"), "history" to h(mapOf("kind" to "reply", "at" to d(-2), "intent" to "promise_to_pay", "summary" to L("Promises to pay on Thursday", "Promete pagar el jueves")))),
            mapOf("customer" to "Luis Electronics", "phone" to "8095550144", "invoice" to "F-2063", "amount" to 23000, "paid" to 8000, "issued" to d(-35), "due" to d(-5), "contacts" to 1, "lastContact" to d(-8), "history" to h()),
            mapOf("customer" to "Ferretería Don Bosco", "phone" to "8295550155", "invoice" to "F-1990", "amount" to 132000, "paid" to 32000, "issued" to d(-110), "due" to d(-80), "contacts" to 4, "promisesBroken" to 2, "lastContact" to d(-9), "history" to h(mapOf("kind" to "reply", "at" to d(-9), "intent" to "hardship", "summary" to L("Says business is slow", "Dice que el negocio está flojo")))),
            mapOf("customer" to "Constructora Yaque", "phone" to "8095550166", "invoice" to "F-2012", "amount" to 156000, "issued" to d(-75), "due" to d(-45), "contacts" to 3, "disputed" to true, "lastContact" to d(-4), "history" to h(mapOf("kind" to "reply", "at" to d(-4), "intent" to "dispute", "summary" to L("Says they were billed for 20 extra bags of cement", "Dice que le facturaron 20 sacos de cemento de más")))),
            mapOf("customer" to "Inversiones Gómez", "phone" to "8495550177", "invoice" to "F-2070", "amount" to 67500, "issued" to d(-28), "due" to d(-3), "history" to h()),
            mapOf("customer" to "Colmado La Esquina", "phone" to "8095550188", "invoice" to "F-2072", "amount" to 8900, "issued" to d(-25), "due" to d(-1), "history" to h()),
            mapOf("customer" to "Talleres Rodríguez", "phone" to "8295550199", "invoice" to "F-2066", "amount" to 41000, "issued" to d(-33), "due" to d(-8), "contacts" to 1, "lastContact" to d(-1), "promise" to mapOf("date" to d(-1), "phrase" to "ayer"), "history" to h()),
            mapOf("customer" to "Ana Martínez Diseño", "phone" to "8095550200", "invoice" to "F-2075", "amount" to 18500, "issued" to d(-27), "due" to d(2), "history" to h()),
            mapOf("customer" to "Repuestos El Cibao", "phone" to "8495550211", "invoice" to "F-1975", "amount" to 98000, "issued" to d(-130), "due" to d(-100), "contacts" to 5, "optOut" to true, "history" to h(mapOf("kind" to "reply", "at" to d(-30), "intent" to "opt_out", "summary" to L("Asked not to be messaged", "Pidió que no le escriban")))),
            mapOf("customer" to "Hotel Gurabo", "phone" to "8095550222", "invoice" to "F-2080", "amount" to 74000, "issued" to d(-10), "due" to d(20), "history" to h()),
            mapOf("customer" to "Eventos Tamboril", "phone" to "8295550233", "invoice" to "F-2068", "amount" to 35600, "issued" to d(-31), "due" to d(-6), "contacts" to 1, "lastContact" to d(-6), "history" to h()),
            mapOf("customer" to "Plaza Bella Vista", "phone" to "8095550244", "invoice" to "F-2079", "amount" to 52000, "issued" to d(-14), "due" to d(16), "history" to h()),
        )
        val batch = db.batch()
        for (a in list) batch.set(root.collection("accounts").document(), mapOf("paid" to 0, "promisesBroken" to 0, "contacts" to 0, "disputed" to false, "optOut" to false, "source" to "demo") + a)
        listOf(25000 to d(-2) to "BR90455120", 32000 to d(-9) to "POP7781203", 8000 to d(-8) to "BHD5521098", 18000 to d(-15) to "BR90341177", 26000 to d(-21) to "APAP661204", 16000 to d(-29) to "POP7712004")
            .forEach { (ad, ref) -> batch.set(root.collection("payments").document(), mapOf("amount" to ad.first, "date" to ad.second, "reference" to ref, "verdict" to "match", "confirmed" to true, "flags" to emptyList<String>(), "source" to "demo")) }
        batch.commit().await()
    }
}
