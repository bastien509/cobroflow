package com.petiht.cobroflow

import android.app.Application
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.firebase.Firebase
import com.google.firebase.appcheck.appCheck
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory
import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import java.time.LocalTime
import kotlin.coroutines.resume
import kotlin.math.roundToInt

/** App Check (Play Integrity) attests every Firebase AI Logic and Firestore call from this app. */
class CobroApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Firebase.appCheck.installAppCheckProviderFactory(PlayIntegrityAppCheckProviderFactory.getInstance())
    }
}

// ---------- Theme: light = white command center, dark = navy money desk. Dominican blue + red, green = money back. ----------
data class Pal(val bg: Color, val card: Color, val soft: Color, val line: Color, val ink: Color, val muted: Color, val brand: Color, val onBrand: Color,
               val red: Color, val redSoft: Color, val green: Color, val greenSoft: Color, val amber: Color, val amberSoft: Color, val cloud: Color, val cloudSoft: Color, val hero: Color)
private val LightP = Pal(Color(0xFFF6F7F9), Color.White, Color(0xFFF1F3F7), Color(0xFFE3E6EC), Color(0xFF0B1B33), Color(0xFF5B6678), Color(0xFF002D62), Color.White,
    Color(0xFFCE1126), Color(0xFFFDECEE), Color(0xFF12895A), Color(0xFFE5F5ED), Color(0xFFB26A00), Color(0xFFFDF3E1), Color(0xFF0A4A94), Color(0xFFE7EEF8), Color(0xFF002D62))
private val DarkP = Pal(Color(0xFF0B1B33), Color(0xFF11264A), Color(0xFF183260), Color(0xFF213D6B), Color(0xFFF3F6FB), Color(0xFFB4C1D8), Color(0xFFF5C518), Color(0xFF0B1B33),
    Color(0xFFFF5A6E), Color(0xFF3A1F33), Color(0xFF5BE39A), Color(0xFF143D3A), Color(0xFFF5C518), Color(0xFF3A3622), Color(0xFF7FB4FF), Color(0xFF1B3866), Color(0xFF13325C))
val pal: Pal @Composable get() = if (isSystemInDarkTheme()) DarkP else LightP
val Mono = FontFamily.Monospace

class MainActivity : ComponentActivity() {
    private val repo = Repo()
    private lateinit var ai: Ai
    private val shared = mutableStateOf<Pair<String, Any>?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        Lang.load(this)
        ai = Ai(applicationContext, repo)
        handleShare(intent)
        setContent {
            val p = pal
            val scheme = (if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()).copy(
                primary = p.brand, onPrimary = p.onBrand, background = p.bg, surface = p.card, onSurface = p.ink, onBackground = p.ink,
                surfaceVariant = p.soft, onSurfaceVariant = p.muted, outline = p.line, secondaryContainer = p.cloudSoft, onSecondaryContainer = p.ink,
                surfaceContainer = p.card, surfaceContainerHigh = p.card, surfaceContainerLow = p.soft, error = p.red)
            MaterialTheme(colorScheme = scheme) { App(repo, ai, shared) }
        }
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); handleShare(intent) }
    private fun handleShare(i: Intent?) {
        if (i?.action != Intent.ACTION_SEND) return
        if (i.type?.startsWith("image/") == true) {
            val uri = if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else @Suppress("DEPRECATION") i.getParcelableExtra(Intent.EXTRA_STREAM)
            uri?.let { shared.value = "image" to it }
        } else i.getStringExtra(Intent.EXTRA_TEXT)?.let { shared.value = "text" to it }
    }
}

fun loadBitmap(ctx: android.content.Context, uri: Uri): Bitmap {
    val src = ImageDecoder.createSource(ctx.contentResolver, uri)
    // Re-decoded into a fresh bitmap (no EXIF travels with it) and scaled so text stays readable.
    return ImageDecoder.decodeBitmap(src) { dec, info, _ ->
        dec.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        val m = maxOf(info.size.width, info.size.height)
        if (m > 1280) { val s = 1280f / m; dec.setTargetSize((info.size.width * s).toInt(), (info.size.height * s).toInt()) }
    }
}

@Composable
fun App(repo: Repo, ai: Ai, shared: MutableState<Pair<String, Any>?>) {
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var tab by remember { mutableStateOf("home") }
    var open by remember { mutableStateOf<String?>(null) }
    var mode by remember { mutableStateOf("smart") }
    var device by remember { mutableStateOf("…") }
    var error by remember { mutableStateOf<String?>(null) }
    val accounts by repo.accounts.collectAsState()
    val payments by repo.payments.collectAsState()
    val biz by repo.biz.collectAsState()
    val ready by repo.ready.collectAsState()
    var consent by remember { mutableStateOf<CancellableContinuation<Boolean>?>(null) }
    val askConsent: suspend () -> Boolean = { suspendCancellableCoroutine { c -> consent = c } }

    LaunchedEffect(Unit) {
        try { repo.start() } catch (e: Exception) { error = L("Could not open your account", "No pudimos abrir tu cuenta") + ": ${e.message}" }
        ai.loadRemoteConfig()
        device = ai.deviceStatus()
    }
    LaunchedEffect(shared.value) { if (shared.value != null) { tab = if (shared.value!!.first == "image") "pay" else "today"; open = null } }

    val p = pal
    Scaffold(
        containerColor = p.bg,
        topBar = {
            Header(biz, accounts, device, mode, onMode = { mode = it }, onLang = { Lang.set(ctx, it) })
        },
        bottomBar = {
            if (open == null) NavigationBar(containerColor = p.card) {
                listOf(Triple("home", L("Overview", "Resumen"), Icons.Filled.Home), Triple("today", L("Today", "Hoy"), Icons.Filled.TrackChanges), Triple("pay", L("Payments", "Pagos"), Icons.Filled.ReceiptLong), Triple("hybrid", L("Hybrid", "Híbrido"), Icons.Filled.Memory)).forEach { (k, l, ic) ->
                    NavigationBarItem(selected = tab == k, onClick = { tab = k }, icon = { Icon(ic, null) }, label = { Text(l) },
                        colors = NavigationBarItemDefaults.colors(selectedIconColor = p.brand, selectedTextColor = p.brand, indicatorColor = p.cloudSoft))
                }
            }
        },
    ) { pad ->
        Box(Modifier.padding(pad).fillMaxSize()) {
            when {
                error != null -> Center(error!!)
                !ready -> Center(L("Opening your receivables…", "Abriendo tu cartera…"), spinner = true)
                accounts.isEmpty() -> Welcome { scope.launch { repo.seedDemo() } }
                open != null -> accounts.firstOrNull { it.id == open }?.let { a ->
                    BackHandler { open = null }
                    AccountScreen(a, biz, payments, accounts, ai, repo, mode, askConsent, sharedText = (shared.value?.takeIf { it.first == "text" }?.second as? String)?.also { shared.value = null }) { open = null }
                } ?: run { open = null }
                tab == "home" -> Home(accounts, payments, biz) { open = it }
                tab == "today" -> Today(accounts, shared) { open = it }
                tab == "pay" -> Receipts(accounts, payments, biz, ai, repo, mode, askConsent, (shared.value?.takeIf { it.first == "image" }?.second as? Uri)?.also { shared.value = null })
                tab == "hybrid" -> Inspector(ai, device, mode)
            }
        }
    }
    if (consent != null) AlertDialog(
        onDismissRequest = { consent?.resume(false); consent = null },
        title = { Text(L("Use cloud Gemini?", "¿Usar Gemini en la nube?")) },
        text = { Text(L("Gemini Nano could not read the image on this phone. Send only this image, re-encoded and without location, to cloud Gemini? It is protected by App Check and logged in the Hybrid Inspector.", "Este teléfono no pudo leer bien la imagen con Gemini Nano. ¿Enviar solo esta imagen, re-codificada y sin ubicación, a Gemini en la nube? Va protegida por App Check y queda en el Inspector híbrido.")) },
        confirmButton = { Button(onClick = { consent?.resume(true); consent = null }) { Text(L("Yes, this once", "Sí, esta vez")) } },
        dismissButton = { TextButton(onClick = { consent?.resume(false); consent = null }) { Text("No") } },
    )
}

fun devLabel(s: String) = mapOf("available" to L("ready", "listo"), "downloadable" to L("downloadable", "por descargar"), "downloading" to L("downloading", "descargando"), "unavailable" to L("not available", "no disponible"), "off" to L("off", "apagado")).getOrDefault(s, s)

/**
 * Header (design A): row 1 = business initials, full name, customers · amount receivable, EN·ES pill;
 * row 2 = full-width Private / Hybrid / Cloud switch with icons; row 3 = where the AI runs right now.
 */
@Composable fun Header(biz: Biz, accounts: List<Account>, device: String, mode: String, onMode: (String) -> Unit, onLang: (Boolean) -> Unit) {
    val p = pal
    val name = biz.name.ifBlank { "CobroFlow" }
    val initials = name.split(Regex("\\s+")).filter { it.isNotEmpty() && it.lowercase() !in setOf("srl", "sas", "sa", "de", "la", "el") }.take(2).joinToString("") { it.take(1).uppercase() }
    val open = accounts.filter { Rules.balance(it) > 0 }
    Column(Modifier.fillMaxWidth().background(p.card).statusBarsPadding().padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(Color(0xFF002D62)), contentAlignment = Alignment.Center) {
                Text(initials.ifBlank { "C" }, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
            }
            Column(Modifier.padding(start = 12.dp).weight(1f)) {
                Text(name, fontWeight = FontWeight.Bold, fontSize = 17.sp, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(if (open.isEmpty()) "CobroFlow" else "${open.map { it.customer }.distinct().size} " + L("customers", "clientes") + " · " + Rules.moneyShort(open.sumOf { Rules.balance(it) }),
                    fontSize = 12.sp, color = p.muted, maxLines = 1)
            }
            // EN · ES pill: the current language is filled.
            Row(Modifier.clip(RoundedCornerShape(99.dp)).border(1.dp, p.line, RoundedCornerShape(99.dp)).padding(2.dp)) {
                listOf(false to "EN", true to "ES").forEach { (es, label) ->
                    val on = Lang.es == es
                    Text(label, Modifier.clip(RoundedCornerShape(99.dp)).background(if (on) p.brand else Color.Transparent).clickable { onLang(es) }.padding(horizontal = 9.dp, vertical = 4.dp),
                        color = if (on) p.onBrand else p.muted, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                }
            }
        }
        Row(Modifier.padding(top = 10.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(p.soft).padding(3.dp)) {
            listOf(Triple("private", L("Private", "Privado"), Icons.Filled.Lock), Triple("smart", L("Hybrid", "Híbrido"), Icons.Filled.CallSplit), Triple("cloud", L("Cloud", "Nube"), Icons.Filled.Cloud)).forEach { (k, l, ic) ->
                val on = mode == k
                Row(Modifier.weight(1f).clip(RoundedCornerShape(9.dp)).background(if (on) p.card else Color.Transparent).clickable { onMode(k) }.padding(vertical = 7.dp),
                    horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                    Icon(ic, null, Modifier.size(15.dp), tint = if (on) p.brand else p.muted)
                    Text(l, Modifier.padding(start = 5.dp), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = if (on) p.brand else p.muted)
                }
            }
        }
        val ready = device == "available"
        val (dot, msg) = when {
            mode == "private" -> (if (ready) p.green else p.amber) to (if (ready) L("Private: Gemini Nano only, nothing leaves the phone", "Privado: solo Gemini Nano, nada sale del teléfono") else L("Private: no Nano here, local templates and rules only", "Privado: sin Nano aquí, solo plantillas y reglas locales"))
            ready -> p.green to L("Gemini Nano ready · cloud only when needed, anonymized", "Gemini Nano listo · nube solo si hace falta, anonimizada")
            else -> p.amber to L("Nano not on this phone · cloud without names", "Sin Nano en este teléfono · nube sin nombres")
        }
        Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(7.dp).clip(RoundedCornerShape(99.dp)).background(dot))
            Text(msg, Modifier.padding(start = 6.dp), fontSize = 12.sp, color = p.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable fun Center(t: String, spinner: Boolean = false) = Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) { if (spinner) CircularProgressIndicator(color = pal.brand); Spacer(Modifier.height(12.dp)); Text(t, color = pal.muted) }
}

@Composable fun Card2(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val p = pal
    Column(modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(p.card).border(1.dp, p.line, RoundedCornerShape(14.dp)).padding(14.dp), content = content)
}
@Composable fun Chip2(t: String, fg: Color, bg: Color) = Text(t, Modifier.clip(RoundedCornerShape(99.dp)).background(bg).padding(horizontal = 9.dp, vertical = 3.dp), color = fg, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
@Composable fun SrcChip(s: String?) {
    val p = pal
    when (s) {
        "on_device" -> Chip2(L("● Gemini Nano · on the phone", "● Gemini Nano · en el teléfono"), p.green, p.greenSoft)
        "in_cloud" -> Chip2(L("● Gemini · cloud", "● Gemini · nube"), p.cloud, p.cloudSoft)
        "template" -> Chip2(L("● Local template", "● Plantilla local"), p.muted, p.soft)
        else -> Chip2(L("● Local rules", "● Reglas locales"), p.muted, p.soft)
    }
}
@Composable fun statusChip(st: String) {
    val p = pal
    val (fg, bg) = when (st) { "paid" -> p.green to p.greenSoft; "promised", "due_soon" -> p.amber to p.amberSoft; "partial", "current" -> p.cloud to p.cloudSoft; else -> p.red to p.redSoft }
    Chip2(Rules.STATUS_LABEL[st] ?: st, fg, bg)
}

@Composable fun Welcome(onSeed: () -> Unit) {
    val p = pal
    var busy by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.Center) {
        Chip2(L("Hybrid AI · Firebase AI Logic", "IA híbrida · Firebase AI Logic"), p.cloud, p.cloudSoft)
        Spacer(Modifier.height(14.dp))
        Text(L("Get paid what you are owed, without chasing anyone.", "Cobra lo que te deben, sin perseguir a nadie."), fontSize = 28.sp, fontWeight = FontWeight.Bold, color = p.ink, lineHeight = 32.sp)
        Spacer(Modifier.height(10.dp))
        Text(L("CobroFlow tells you who to collect from today, drafts the WhatsApp reminder, understands the reply and checks receipts. Gemini Nano works on your phone; the cloud only when needed, without names.", "CobroFlow te dice a quién cobrar hoy, redacta el WhatsApp, entiende la respuesta y revisa los comprobantes. Gemini Nano trabaja en tu teléfono; la nube solo cuando hace falta y sin nombres."), color = p.muted)
        Spacer(Modifier.height(20.dp))
        Button(onClick = { busy = true; onSeed() }, enabled = !busy, colors = ButtonDefaults.buttonColors(containerColor = p.red, contentColor = Color.White), modifier = Modifier.fillMaxWidth().height(50.dp)) {
            Text(if (busy) L("Loading…", "Cargando…") else L("Try it with demo data", "Ver con datos de ejemplo"), fontWeight = FontWeight.Bold)
        }
        Text(L("Invented data: a building-materials distributor in Santiago, Dominican Republic, with 14 customers (RD$).", "Datos inventados: un distribuidor de materiales en Santiago con 14 clientes."), fontSize = 12.sp, color = p.muted, modifier = Modifier.padding(top = 10.dp))
    }
}

@Composable fun Home(accounts: List<Account>, payments: List<Payment>, biz: Biz, onOpen: (String) -> Unit) {
    val p = pal
    val m = Rules.metrics(accounts, payments)
    val list = Rules.todayList(accounts, LocalTime.now().hour)
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(p.hero).padding(18.dp)) {
                Text(L("Recovered this month", "Recuperado este mes"), color = Color.White.copy(alpha = .75f), fontSize = 14.sp)
                Text(Rules.money(m.recovered), color = if (isSystemInDarkTheme()) p.green else Color.White, fontSize = 36.sp, fontWeight = FontWeight.Bold, fontFamily = Mono)
                val total = m.recovered + m.outstanding
                Text("${if (total > 0) (m.recovered / total * 100).roundToInt() else 0}% " + L("of receivables collected this month", "de la cartera cobrada este mes"), color = Color(0xFF8FF0BD), fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                Row(Modifier.fillMaxWidth().height(64.dp).padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.Bottom) {
                    val max = (m.weeks.maxOrNull() ?: 1.0).coerceAtLeast(1.0)
                    m.weeks.forEachIndexed { i, w -> Box(Modifier.weight(1f).fillMaxHeight((w / max).toFloat().coerceAtLeast(0.06f)).clip(RoundedCornerShape(4.dp)).background(if (i == 5) Color(0xFF2BD08A) else Color.White.copy(alpha = .22f))) }
                }
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Kpi(L("Receivable", "Por cobrar"), Rules.moneyShort(m.outstanding), p.ink, Modifier.weight(1f)); Kpi(L("Overdue", "Vencido"), Rules.moneyShort(m.overdue), p.red, Modifier.weight(1f))
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Kpi(L("Promised", "Prometido"), Rules.moneyShort(m.promised), p.amber, Modifier.weight(1f)); Kpi(L("Attention today", "Atender hoy"), "${m.attention}", p.ink, Modifier.weight(1f))
            }
        }
        item { Text(L("Who to collect from today", "A quién cobrar hoy"), fontWeight = FontWeight.Bold, fontSize = 18.sp, color = p.ink, modifier = Modifier.padding(top = 6.dp)) }
        items(list.take(5), key = { it.first.id }) { (a, pr) -> AcctRow(a, pr) { onOpen(a.id) } }
    }
}
@Composable fun Kpi(k: String, v: String, c: Color, modifier: Modifier) = Card2(modifier) {
    Text(k, fontSize = 13.sp, color = pal.muted); Text(v, fontSize = 21.sp, fontWeight = FontWeight.SemiBold, color = c, fontFamily = Mono)
}

@Composable fun AcctRow(a: Account, pr: Rules.Priority, onClick: () -> Unit) {
    val p = pal
    val (fg, bg) = if (pr.score >= 60) p.red to p.redSoft else if (pr.score >= 35) p.amber to p.amberSoft else p.green to p.greenSoft
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(p.card).border(1.dp, p.line, RoundedCornerShape(12.dp)).clickable(onClick = onClick).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(46.dp).clip(RoundedCornerShape(12.dp)).background(bg), contentAlignment = Alignment.Center) { Text("${pr.score}", color = fg, fontWeight = FontWeight.Bold, fontFamily = Mono, fontSize = 16.sp) }
        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(a.customer, fontWeight = FontWeight.Bold, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Text(Rules.money(Rules.balance(a)), fontWeight = FontWeight.SemiBold, fontFamily = Mono, color = p.ink, modifier = Modifier.padding(start = 8.dp))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 4.dp)) {
                statusChip(pr.status)
                Text(Rules.ACTION[pr.action] ?: "", fontSize = 12.sp, color = p.muted, maxLines = 1)
            }
            pr.reasons.firstOrNull { it != "paid" }?.let { Text(Rules.REASON[it] ?: it, fontSize = 12.sp, color = p.muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp)) }
        }
    }
}

@Composable fun Today(accounts: List<Account>, shared: MutableState<Pair<String, Any>?>, onOpen: (String) -> Unit) {
    val list = Rules.todayList(accounts, LocalTime.now().hour)
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Text(L("Collect today", "Cobrar hoy"), fontSize = 26.sp, fontWeight = FontWeight.Bold, color = pal.ink)
            Text("${list.size} " + L("customers, ranked by amount, days late, promises and replies.", "clientes, ordenados por monto, atraso, promesas y respuestas."), color = pal.muted)
            if (shared.value?.first == "text") Text(L("Reply shared from WhatsApp: open the customer's account to analyze it.", "Respuesta compartida desde WhatsApp: abre la cuenta del cliente para analizarla."), color = pal.cloud, modifier = Modifier.padding(top = 6.dp))
        }
        items(list, key = { it.first.id }) { (a, pr) -> AcctRow(a, pr) { onOpen(a.id) } }
    }
}

@Composable fun Trace(t: List<String>) = Text(t.joinToString("  →  "), fontSize = 12.sp, color = pal.muted)

@Composable
fun AccountScreen(a: Account, biz: Biz, payments: List<Payment>, accounts: List<Account>, ai: Ai, repo: Repo, mode: String, askConsent: suspend () -> Boolean, sharedText: String?, onBack: () -> Unit) {
    val p = pal
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var tone by remember { mutableStateOf(biz.tone.ifBlank { "amable" }) }
    var draft by remember { mutableStateOf<Ai.Draft?>(null) }
    var text by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf<String?>(null) }
    var reply by remember { mutableStateOf(sharedText ?: "") }
    var rr by remember { mutableStateOf<Ai.ReplyResult?>(null) }
    var rc by remember { mutableStateOf<Ai.ReceiptResult?>(null) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch { busy = "rcpt"; rc = runCatching { ai.readReceipt(loadBitmap(ctx, uri), accounts, payments, biz, a.id, mode, askConsent) }.getOrNull(); busy = null }
    }
    val st = Rules.status(a)
    val block = Rules.canMessage(a, LocalTime.now().hour)
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, L("Back", "Volver"), tint = p.ink) }
            Text(a.customer, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = p.ink, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            statusChip(st)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Kpi(L("Balance", "Saldo"), Rules.money(Rules.balance(a)), p.ink, Modifier.weight(1f))
            Kpi(if (a.promise != null) L("Promise", "Promesa") else if (Rules.daysOverdue(a) > 0) L("${Rules.daysOverdue(a)} days overdue", "Venció hace ${Rules.daysOverdue(a)} días") else L("Due", "Vence"), if (a.promise != null) Rules.fmtShort(a.promise.date) else Rules.fmtShort(a.due), p.ink, Modifier.weight(1f))
        }
        Card2 {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(L("WhatsApp reminder", "Recordatorio por WhatsApp"), fontWeight = FontWeight.Bold, color = p.ink, modifier = Modifier.weight(1f))
                Chip2(if (ai.complex(a)) L("Complex case", "Caso complejo") else L("Simple case", "Caso sencillo"), if (ai.complex(a)) p.amber else p.green, if (ai.complex(a)) p.amberSoft else p.greenSoft)
            }
            if (a.optOut) Text(L("Asked for no messages. CobroFlow does not open WhatsApp: call or visit.", "Pidió no recibir mensajes. CobroFlow no abre WhatsApp: llama o visita."), color = p.red, modifier = Modifier.padding(top = 8.dp))
            else {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                    listOf("amable", "firme", "final").forEach { t -> FilterChip(selected = tone == t, onClick = { tone = t }, label = { Text(t) }) }
                }
                Button(onClick = { scope.launch { busy = "draft"; draft = ai.draft(a, biz, tone, mode); text = draft!!.text; busy = null } }, enabled = busy == null, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Filled.AutoAwesome, null); Spacer(Modifier.width(8.dp)); Text(if (busy == "draft") L("Drafting…", "Redactando…") else L("Draft with AI", "Redactar con IA"))
                }
                draft?.let { d ->
                    Spacer(Modifier.height(10.dp)); SrcChip(d.source); Trace(d.trace)
                    OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth().padding(top = 8.dp), label = { Text(L("Review and edit (Spanish, for the customer)", "Revisa y edita antes de enviar")) })
                    Button(onClick = {
                        ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/${Rules.waNumber(a.phone)}?text=" + Uri.encode(text))))
                        repo.update(a.id, mapOf("lastContact" to Rules.today(), "contacts" to a.contacts + 1), mapOf("kind" to "message", "source" to d.source))
                    }, enabled = block == null && !a.phone.isNullOrBlank(), colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1FAE5A), contentColor = Color.White), modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
                        Text(L("Approve and open WhatsApp", "Aprobar y abrir WhatsApp"), fontWeight = FontWeight.Bold)
                    }
                    if (block == "quiet_hours") Text(L("Rest hours: WhatsApp opens at ${Rules.quietEnd}:00.", "Horario de descanso: WhatsApp se habilita a las ${Rules.quietEnd}:00."), fontSize = 12.sp, color = p.muted)
                    if (block == "cooldown") Text(L("Contacted recently: wait before another reminder.", "Contactado hace poco: espera antes de otro recordatorio."), fontSize = 12.sp, color = p.muted)
                }
            }
        }
        Card2 {
            Text(L("What did the customer reply?", "¿Qué respondió el cliente?"), fontWeight = FontWeight.Bold, color = p.ink)
            OutlinedTextField(reply, { reply = it }, Modifier.fillMaxWidth().padding(top = 8.dp), placeholder = { Text("Estoy esperando que me paguen mañana. El viernes te transfiero.") }, minLines = 2)
            TextButton(onClick = { reply = "Estoy esperando que me paguen mañana. El viernes te transfiero." }) { Text(L("Use an example reply", "Usar una respuesta de ejemplo")) }
            Button(onClick = { scope.launch { busy = "reply"; rr = ai.understandReply(reply, a, biz, mode); busy = null } }, enabled = busy == null && reply.isNotBlank(), modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
                Text(if (busy == "reply") L("Understanding…", "Entendiendo…") else L("Understand reply", "Entender respuesta"))
            }
            rr?.let { r ->
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { SrcChip(r.source); Chip2(if (r.agree) L("AI and rules agree", "IA y reglas coinciden") else L("Check it: they disagree", "Revisa: no coinciden"), if (r.agree) p.green else p.amber, if (r.agree) p.greenSoft else p.amberSoft) }
                Trace(r.trace)
                Text(Rules.INTENT_LABEL[r.intent] ?: r.intent, fontWeight = FontWeight.Bold, fontSize = 17.sp, color = p.ink, modifier = Modifier.padding(top = 6.dp))
                r.date?.let { Text(L("Payment date", "Fecha de pago") + ": ${Rules.fmtDate(it)} (" + L("computed from", "calculada de") + " “${r.phrase}”)", color = p.ink) }
                if (r.summary.isNotBlank()) Text(r.summary, color = p.muted)
                Text(L("Next step", "Siguiente paso") + ": ${Rules.nextStep(r.intent)}", color = p.ink)
                Button(onClick = {
                    val patch = mutableMapOf<String, Any?>()
                    if (r.intent in setOf("promise_to_pay", "partial_payment") && r.date != null) patch["promise"] = mapOf("date" to r.date, "phrase" to r.phrase)
                    if (st == "broken" && patch.containsKey("promise")) patch["promisesBroken"] = a.promisesBroken + 1
                    if (r.intent == "dispute") patch["disputed"] = true
                    if (r.intent == "opt_out") patch["optOut"] = true
                    repo.update(a.id, patch, mapOf("kind" to "reply", "intent" to r.intent, "summary" to r.summary.ifBlank { Rules.INTENT_LABEL[r.intent] }, "source" to r.source))
                    rr = null; reply = ""
                }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) { Text(L("Record", "Registrar")) }
            }
        }
        Card2 {
            Text(L("Verify receipt", "Verificar comprobante"), fontWeight = FontWeight.Bold, color = p.ink)
            OutlinedButton(onClick = { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, enabled = busy == null, modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
                Text(if (busy == "rcpt") L("Reading…", "Leyendo…") else L("Choose the transfer screenshot", "Elegir captura de la transferencia"))
            }
            rc?.let { ReceiptView(it, repo) }
        }
        Card2 {
            Text(L("History", "Historial"), fontWeight = FontWeight.Bold, color = p.ink)
            a.history.reversed().forEach { e -> Text("${Rules.fmtShort(e.at)} · ${Rules.HIST[e.kind] ?: e.kind}${e.intent?.let { " · ${Rules.INTENT_LABEL[it]}" } ?: ""}${e.summary?.let { " — $it" } ?: ""}", fontSize = 13.sp, color = p.muted, modifier = Modifier.padding(top = 4.dp)) }
        }
    }
}

@Composable fun ReceiptView(r: Ai.ReceiptResult, repo: Repo) {
    val p = pal
    val c = r.check
    Spacer(Modifier.height(10.dp))
    if (c == null) { Text(L("Could not read it. Check it by hand against your bank.", "No se pudo leer. Revísalo a mano contra tu banco."), color = p.amber); Trace(r.trace); return }
    val (fg, bg) = when (c.verdict) { "match" -> p.green to p.greenSoft; "review" -> p.amber to p.amberSoft; else -> p.red to p.redSoft }
    Text("${Rules.VERDICT[c.verdict]}${c.account?.let { " · ${it.customer}" } ?: ""}", Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(bg).padding(12.dp), color = fg, fontWeight = FontWeight.Bold, fontSize = 17.sp)
    Row(Modifier.padding(top = 6.dp)) { SrcChip(r.source) }
    Trace(r.trace)
    Text(L("Amount", "Monto") + ": ${c.amount?.let { Rules.money(it) } ?: "—"} · " + L("Date", "Fecha") + ": ${Rules.fmtDate(c.date)} · Ref: ${c.reference.ifBlank { "—" }}", color = p.ink, fontSize = 14.sp, modifier = Modifier.padding(top = 6.dp))
    c.flags.forEach { Text("• ${Rules.FLAG[it.code] ?: it.code}", color = if (it.level == "red") p.red else p.amber, fontSize = 14.sp) }
    if (c.flags.isEmpty()) Text(L("• Amount, date, reference and payee match", "• Monto, fecha, referencia y beneficiario coinciden"), color = p.green, fontSize = 14.sp)
    Text(L("CobroFlow never marks a payment as received from a screenshot alone. Confirm it in your bank.", "CobroFlow nunca marca un pago como recibido solo por una captura. Confirma en tu banco."), fontSize = 12.sp, color = p.muted, modifier = Modifier.padding(top = 6.dp))
    var done by remember { mutableStateOf(false) }
    if (c.account != null && c.amount != null) Button(onClick = {
        val amt = minOf(c.amount, Rules.balance(c.account))
        repo.addPayment(mapOf("accountId" to c.account.id, "amount" to amt, "date" to (c.date ?: Rules.today()), "reference" to c.reference.ifBlank { null }, "verdict" to c.verdict,
            "flags" to c.flags.map { it.code }, "confirmed" to true, "source" to (r.source ?: "manual")))
        repo.update(c.account.id, mapOf("paid" to c.account.paid + amt, "promise" to null), mapOf("kind" to "payment", "amount" to amt))
        done = true
    }, enabled = !done, modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) { Text(if (done) L("Recorded", "Registrado") else L("I saw it in my bank: record", "Ya lo vi en mi banco: registrar")) }
}

@Composable
fun Receipts(accounts: List<Account>, payments: List<Payment>, biz: Biz, ai: Ai, repo: Repo, mode: String, askConsent: suspend () -> Boolean, sharedUri: Uri?) {
    val p = pal
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var res by remember { mutableStateOf<Ai.ReceiptResult?>(null) }
    var img by remember { mutableStateOf<Bitmap?>(null) }
    fun read(bmp: Bitmap?) = scope.launch {
        busy = true
        img = bmp
        res = bmp?.let { ai.readReceipt(it, accounts, payments, biz, null, mode, askConsent) }
        busy = false
    }
    fun go(uri: Uri) = read(runCatching { loadBitmap(ctx, uri) }.getOrNull())
    /** Invented sample receipts bundled with the app (same three cases as the web). */
    fun sample(name: String) = read(runCatching { ctx.assets.open("receipts/$name.jpg").use { android.graphics.BitmapFactory.decodeStream(it) } }.getOrNull())
    LaunchedEffect(sharedUri) { sharedUri?.let { go(it) } }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { it?.let { u -> go(u) } }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Text(L("Verify receipts", "Verificar comprobantes"), fontSize = 26.sp, fontWeight = FontWeight.Bold, color = p.ink)
            Text(L("Upload the screenshot or share it from WhatsApp. CobroFlow checks amount, date, reused reference and payee.", "Sube la captura o compártela desde WhatsApp. CobroFlow revisa monto, fecha, referencia repetida y beneficiario."), color = p.muted)
        }
        item {
            Card2 {
                Button(onClick = { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text(if (busy) L("Reading…", "Leyendo…") else L("Choose screenshot", "Elegir captura")) }
                Text(L("Or try an invented sample receipt:", "O prueba un comprobante de ejemplo:"), fontSize = 13.sp, color = p.muted, modifier = Modifier.padding(top = 10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 6.dp)) {
                    listOf("ok" to L("Correct", "Correcto"), "repetido" to L("Reused ref.", "Ref. repetida"), "otro" to L("Wrong payee", "Otro beneficiario")).forEach { (k, l) ->
                        OutlinedButton(onClick = { sample(k) }, enabled = !busy, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp), modifier = Modifier.weight(1f)) { Text(l, fontSize = 12.sp, maxLines = 1) }
                    }
                }
                img?.let { Image(it.asImageBitmap(), null, Modifier.fillMaxWidth().heightIn(max = 260.dp).padding(top = 10.dp)) }
                res?.let { ReceiptView(it, repo) }
            }
        }
        item { Text(L("Confirmed payments", "Pagos confirmados"), fontWeight = FontWeight.Bold, color = p.ink, fontSize = 18.sp) }
        items(payments.sortedByDescending { it.date }, key = { it.id }) { pay ->
            Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                Text(Rules.fmtShort(pay.date), color = p.muted, modifier = Modifier.width(70.dp))
                Text(accounts.firstOrNull { it.id == pay.accountId }?.customer ?: pay.bank ?: "—", color = p.ink, modifier = Modifier.weight(1f), maxLines = 1)
                Text(Rules.money(pay.amount), fontFamily = Mono, color = p.green)
            }
        }
    }
}

@Composable
fun Inspector(ai: Ai, device: String, mode: String) {
    val p = pal
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Text(L("Hybrid Inspector", "Inspector híbrido"), fontSize = 26.sp, fontWeight = FontWeight.Bold, color = p.ink)
            Text(L("Where each AI call ran, which model, how long it took, what left the phone and why.", "Dónde corrió cada llamada de IA, con qué modelo, cuánto tardó, qué salió del teléfono y por qué."), color = p.muted)
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Kpi(L("On the phone", "En el teléfono"), "${ai.log.count { it.source == "on_device" }}", p.green, Modifier.weight(1f))
                Kpi(L("In the cloud", "En la nube"), "${ai.log.count { it.source == "in_cloud" }}", p.cloud, Modifier.weight(1f))
                Kpi(L("Items hidden", "Datos ocultos"), "${ai.log.sumOf { it.redacted }}", p.amber, Modifier.weight(1f))
            }
        }
        item {
            Card2 {
                Text("Gemini Nano: ${devLabel(device)}", fontWeight = FontWeight.Bold, color = p.ink)
                Text(L("Cloud", "Nube") + ": ${ai.cloudModel} · " + L("complex cases", "casos complejos") + ": ${ai.deepModel}", color = p.muted, fontSize = 13.sp)
                Text(L("Mode", "Modo") + ": ${mapOf("private" to L("Private", "Privado"), "smart" to L("Hybrid", "Híbrido"), "cloud" to L("Cloud", "Nube"))[mode]} · Config: ${ai.configSource}", color = p.muted, fontSize = 13.sp)
                Text(L("App Check (Play Integrity) on every call · owner-only Firestore", "App Check (Play Integrity) en cada llamada · Firestore por dueño"), color = p.muted, fontSize = 13.sp)
                if (device != "available") Text(L("Without Gemini Nano on this phone, CobroFlow uses cloud Gemini with names, phones and ID numbers hidden, and asks before sending an image.", "Sin Gemini Nano en este teléfono, CobroFlow usa Gemini en la nube con nombres, teléfonos y cédulas ocultos, y pide permiso antes de enviar una imagen."), color = p.ink, fontSize = 13.sp, modifier = Modifier.padding(top = 6.dp))
            }
        }
        if (ai.log.isEmpty()) item { Text(L("No calls yet. Open an account and draft a reminder or understand a reply.", "Aún no hay llamadas. Abre una cuenta y redacta un recordatorio o entiende una respuesta."), color = p.muted) }
        items(ai.log) { l ->
            Card2 {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SrcChip(l.source); Spacer(Modifier.width(8.dp))
                    Text(mapOf("draft_message" to L("Draft", "Redactar"), "understand_reply" to L("Understand reply", "Entender respuesta"), "verify_receipt" to L("Receipt", "Comprobante"))[l.feature] ?: l.feature, fontWeight = FontWeight.Bold, color = p.ink, modifier = Modifier.weight(1f))
                    Text("${l.ms / 1000.0} s", fontFamily = Mono, fontSize = 12.sp, color = p.muted)
                }
                Text(l.reason, fontSize = 13.sp, color = p.ink, modifier = Modifier.padding(top = 4.dp))
                Text("${l.model} · ${l.bytesOut} B " + L("sent", "enviados") + " · ${l.redacted} " + L("items hidden", "datos ocultos"), fontSize = 12.sp, color = p.muted, fontFamily = Mono)
                Trace(l.steps)
                l.preview?.let { pv ->
                    var show by remember { mutableStateOf(false) }
                    TextButton(onClick = { show = !show }) { Text(if (show) L("Hide", "Ocultar") else L("See what was sent to the cloud", "Ver lo que se envió a la nube")) }
                    if (show) Text(pv, fontFamily = Mono, fontSize = 11.sp, color = p.ink, modifier = Modifier.fillMaxWidth().background(p.soft).padding(8.dp))
                }
            }
        }
    }
}
