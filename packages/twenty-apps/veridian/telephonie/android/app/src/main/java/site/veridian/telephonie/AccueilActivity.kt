package site.veridian.telephonie

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.CallLog
import android.provider.Settings
import android.telephony.PhoneNumberUtils
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import android.widget.Toast
import site.veridian.telephonie.capture.MiseEnRouteActivity
import site.veridian.telephonie.contrat.Contrat
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.concurrent.Executors

/**
 * L'accueil : les appels enregistrés avec leur texte, directement (Robert, 28/12/2026 : « sur la page racine on veut les
 * enregistrements directement, avec les transcripts »). Une ligne dit que tout fonctionne ; s'il y a quelque chose à régler,
 * une carte le dit avec le bouton qui le règle. Un appel décroché sans enregistrement est affiché comme tel.
 */
class AccueilActivity : Activity() {
    private lateinit var v: Vues
    private val ui = Handler(Looper.getMainLooper())
    private val fond = Executors.newSingleThreadExecutor()
    private val zone = ZoneId.of("Europe/Paris")
    private val heure = DateTimeFormatter.ofPattern("HH:mm")

    private var toutes: List<Historique.Ligne> = emptyList()
    private var lues = false
    private var requete = ""
    private var filtre = Historique.Filtre.TOUS
    private val elements = ArrayList<Any>()
    private val adaptateur = Adaptateur()

    private lateinit var zoneEtat: LinearLayout
    private lateinit var resume: TextView
    private lateinit var vide: TextView
    private lateinit var puces: LinearLayout
    private lateinit var lecteur: LecteurAppel
    private var etatAffiche: String? = null
    private var journalVu = -1L

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        v = Vues(this)
        lecteur = LecteurAppel(this, v, zone) { adaptateur.notifyDataSetChanged() }
        val racine = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setBackgroundColor(Vues.FOND); fitsSystemWindows = true
        }
        val tete = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, v.dp(8), 0, 0) }
        tete.addView(v.ligne(v.titre("Vos appels"), v.petitBouton("Réglages") { startActivity(Intent(this, ReglagesActivity::class.java)) }))
        zoneEtat = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        tete.addView(zoneEtat)
        tete.addView(EditText(this).apply {
            hint = "Un nom, un numéro, un mot de l'appel"; isSingleLine = true; textSize = 16f
            setTextColor(Vues.BRUN); setHintTextColor(Vues.GRIS)
            setPadding(v.dp(14), v.dp(12), v.dp(14), v.dp(12))
            background = GradientDrawable().apply { cornerRadius = v.dp(14).toFloat(); setColor(Vues.BLANC); setStroke(v.dp(1), Vues.TRAIT) }
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                .apply { setMargins(0, v.dp(10), 0, 0) }
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun afterTextChanged(s: Editable?) { requete = s?.toString() ?: ""; appliquer() }
            })
        })
        puces = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, v.dp(10), 0, v.dp(4)) }
        tete.addView(puces)
        resume = v.texte("Lecture…", petit = true, gris = true)
        tete.addView(resume)
        vide = v.texte("", gris = true).apply { gravity = Gravity.CENTER; setPadding(v.dp(8), v.dp(40), v.dp(8), 0); visibility = View.GONE }
        tete.addView(vide)

        val liste = ListView(this).apply {
            divider = null; clipToPadding = false
            setPadding(v.dp(16), 0, v.dp(16), v.dp(16))
            // L'en-tête défile avec les appels : fixe, il ne leur laissait aucune place en paysage (vu sur un écran de 1080 px).
            descendantFocusability = ViewGroup.FOCUS_AFTER_DESCENDANTS
            addHeaderView(tete, null, false)
            adapter = adaptateur
            setOnItemClickListener { parent, _, pos, _ -> (parent.getItemAtPosition(pos) as? Historique.Ligne)?.let { lecteur.ouvrir(it, ecouter = false) } }
        }
        racine.addView(liste, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        racine.addView(lecteur.panneau)
        setContentView(racine)
        // Le clavier ne s'ouvre que si on touche la recherche.
        racine.isFocusableInTouchMode = true; racine.requestFocus()
        dessinerPuces()
        ServiceSynchro.demarrer(this, origine = "écran")
    }

    override fun onResume() { super.onResume(); afficherEtat(); charger(); ui.postDelayed(rafraichir, 4000) }
    override fun onPause() { super.onPause(); ui.removeCallbacks(rafraichir) }
    override fun onStop() { super.onStop(); lecteur.pause() }
    override fun onDestroy() { super.onDestroy(); ui.removeCallbacksAndMessages(null); lecteur.detruire(); fond.shutdown() }

    /** L'état se relit toutes les 4 s, la liste quand l'app a fait quelque chose (appel fini, texte prêt). */
    private val rafraichir = object : Runnable {
        override fun run() {
            afficherEtat()
            if (Journal.change != journalVu) charger()
            ui.postDelayed(this, 4000)
        }
    }

    // ------------------------------------------------------------ état : une ligne, ou ce qu'il faut régler

    private fun afficherEtat() {
        val entree = entreeAccueil(this)
        val verdict = Accueil.decrire(entree)
        val signature = "$verdict"
        if (signature == etatAffiche) return
        etatAffiche = signature
        zoneEtat.removeAllViews()
        if (verdict.ton == Accueil.Ton.OK) {
            zoneEtat.addView(v.texte(Accueil.ligneEtat(entree), petit = true).apply { setTextColor(Vues.VERT) })
            return
        }
        val carte = v.carte(zoneEtat, fond = Vues.ORANGE_FOND)
        carte.addView(v.texte(verdict.titre, gras = true).apply { setTextColor(Vues.ORANGE) })
        carte.addView(v.texte(verdict.detail, petit = true))
        verdict.action?.let { action -> carte.addView(v.bouton(verdict.libelleAction ?: "Régler") { agir(action) }) }
    }

    // ------------------------------------------------------------ données

    private fun charger() {
        journalVu = Journal.change
        fond.execute {
            val r = try { lire() } catch (e: Exception) { Journal.log("appels : lecture impossible : ${e.message}"); null }
            ui.post {
                if (isDestroyed) return@post
                if (r == null) { journalVu = Journal.change; resume.text = "Le journal d'appels n'est pas lisible : autorisez-le ci-dessus."; return@post }
                if (lues && r == toutes) return@post
                lues = true; toutes = r; lecteur.actualiser(r); appliquer()
            }
        }
    }

    private fun lire(): List<Historique.Ligne> {
        val dossier = Synchro.de(this).reglages.dossierEnregistrements
        val fichiers = (dossier.listFiles { f -> f.name.endsWith(".ogg") }?.toList() ?: emptyList()).mapNotNull { f ->
            Contrat.lireNomJemrec(f.nameWithoutExtension)?.let { (debut, sens) ->
                Historique.Fichier(debut, if (sens == "ENTRANT") Historique.Sens.ENTRANT else Historique.Sens.SORTANT, f.path, f.length())
            }
        }
        val exclus = NonSuivi.liste(this)
        val depuis = (fichiers.minOfOrNull { it.debutMs } ?: System.currentTimeMillis()) - 86_400_000L
        val appels = ArrayList<Historique.Appel>()
        contentResolver.query(CallLog.Calls.CONTENT_URI, arrayOf(CallLog.Calls.DATE, CallLog.Calls.NUMBER,
            CallLog.Calls.DURATION, CallLog.Calls.TYPE, CallLog.Calls.CACHED_NAME), "${CallLog.Calls.DATE} >= ?",
            arrayOf(depuis.toString()), "${CallLog.Calls.DATE} DESC")?.use { c ->
            while (c.moveToNext()) {
                val sens = when (c.getInt(3)) {
                    CallLog.Calls.INCOMING_TYPE -> Historique.Sens.ENTRANT
                    CallLog.Calls.OUTGOING_TYPE -> Historique.Sens.SORTANT
                    else -> continue
                }
                val numero = c.getString(1)
                if (NonSuivi.exclu(numero, exclus)) continue
                appels += Historique.Appel(c.getLong(0), numero, c.getString(4), c.getInt(2), sens)
            }
        }
        val transcriptions = Synchro.de(this).transcriptions
        val attendues = transcriptions.lireDemandes().mapTo(HashSet()) { it.stem }
        val active = Synchro.de(this).reglages.transcriptionActive
        return Historique.marquerEffaces(Historique.lignes(appels, fichiers) { n ->
            if (n.isNullOrBlank()) "Numéro masqué" else PhoneNumberUtils.formatNumber(n, "FR") ?: n
        }, Synchro.de(this).effacements.debuts()).map { l ->
            val audio = l.fichier?.let { File(it.chemin) } ?: return@map l
            l.copy(texte = Historique.Texte(transcriptions.texte(audio), audio.nameWithoutExtension in attendues || (active && transcriptions.aTranscrire(audio))))
        }
    }

    private fun appliquer() {
        val visibles = Historique.filtrer(toutes, requete, filtre)
        elements.clear()
        for (j in Historique.parJour(visibles, System.currentTimeMillis(), zone)) { elements.add(j.libelle); elements.addAll(j.lignes) }
        resume.text = Historique.resume(toutes)
        vide.text = when {
            toutes.none { it.statut != Historique.Statut.AVANT_ENREGISTREMENT } -> if (MoteurEtat.demon(this) == EtatDemon.NON_ACTIVE)
                "L'enregistrement des appels n'est pas activé (facultatif). Pour réécouter et lire vos appels ici : Réglages, « Refaire la mise en route pas à pas »."
                else "Aucun appel enregistré pour l'instant. Le prochain appel décroché apparaîtra ici."
            else -> "Aucun appel ne correspond."
        }
        vide.visibility = if (lues && visibles.isEmpty()) View.VISIBLE else View.GONE
        adaptateur.notifyDataSetChanged()
        dessinerPuces()
    }

    private fun dessinerPuces() {
        puces.removeAllViews()
        for ((f, nom) in listOf(Historique.Filtre.TOUS to "Tous", Historique.Filtre.ENREGISTRES to "Enregistrés",
            Historique.Filtre.NON_ENREGISTRES to "Non enregistrés")) {
            val actif = f == filtre
            puces.addView(v.puce(nom, if (actif) Vues.AMBRE else Vues.GRIS_FOND, if (actif) Vues.BLANC else Vues.BRUN).apply {
                textSize = 14f; setPadding(v.dp(14), v.dp(8), v.dp(14), v.dp(8))
                setOnClickListener { filtre = f; appliquer() }
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, 0, v.dp(8), 0) })
        }
    }

    // ------------------------------------------------------------ liste

    private inner class Adaptateur : BaseAdapter() {
        override fun getCount() = elements.size
        override fun getItem(p: Int) = elements[p]
        override fun getItemId(p: Int) = p.toLong()
        override fun getViewTypeCount() = 2
        override fun getItemViewType(p: Int) = if (elements[p] is String) 0 else 1
        override fun isEnabled(p: Int) = elements[p] is Historique.Ligne
        override fun getView(p: Int, recyclee: View?, parent: ViewGroup): View {
            val e = elements[p]
            if (e is String) return v.section(e)
            return rangee(e as Historique.Ligne)
        }
    }

    /** Un appel : qui, quand, les premiers mots, et ▶ pour écouter. Toucher la ligne ouvre le texte entier dans le lecteur. */
    private fun rangee(l: Historique.Ligne): View {
        val choisie = lecteur.enCours?.let { it.ms == l.ms && it.fichier?.chemin == l.fichier?.chemin } == true
        val carte = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(v.dp(12), v.dp(12), v.dp(12), v.dp(12))
            background = GradientDrawable().apply {
                cornerRadius = v.dp(16).toFloat(); setColor(if (choisie) Vues.ORANGE_FOND else Vues.BLANC); setStroke(v.dp(1), Vues.TRAIT)
            }
        }
        val haut = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        haut.addView(avatar(l.titre), LinearLayout.LayoutParams(v.dp(44), v.dp(44)))
        val milieu = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(v.dp(12), 0, v.dp(8), 0) }
        milieu.addView(v.texte(l.titre, gras = true).apply { isSingleLine = true; ellipsize = android.text.TextUtils.TruncateAt.END })
        val fleche = if (l.sens == Historique.Sens.ENTRANT) "↙ Entrant" else "↗ Sortant"
        val h = Instant.ofEpochMilli(l.ms).atZone(zone).format(heure)
        milieu.addView(v.texte("$fleche · $h · ${Historique.duree(l.dureeS.takeIf { it > 0 } ?: dureeFichier(l))}", petit = true, gris = true))
        haut.addView(milieu, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        haut.addView(when (l.statut) {
            Historique.Statut.ENREGISTRE -> v.rond(if (choisie && lecteur.joue) "❚❚" else "▶", Vues.AMBRE, Vues.BLANC).apply {
                contentDescription = if (choisie && lecteur.joue) "Pause" else "Écouter l'appel"
                setOnClickListener { lecteur.ouvrir(l, ecouter = true) }
            }
            Historique.Statut.EFFACE -> v.puce("Effacé", Vues.GRIS_FOND, Vues.GRIS)
            else -> v.puce("Non enregistré", Vues.ORANGE_FOND, Vues.ORANGE)
        })
        carte.addView(haut)
        Historique.sousTitre(l)?.let { t ->
            val ecrit = l.texte.contenu.isNotBlank()
            carte.addView(v.texte(t, petit = true, gris = !ecrit).apply {
                maxLines = 2; ellipsize = android.text.TextUtils.TruncateAt.END; setPadding(0, v.dp(8), 0, 0)
            })
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(0, v.dp(4), 0, v.dp(4))
            // ▶ est cliquable à part ; la ligne garde son propre appui.
            descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
            addView(carte)
        }
    }

    /** Durée d'un fichier sans appel associé : estimée sur l'Opus (~16 kbit/s), seulement pour l'affichage. */
    private fun dureeFichier(l: Historique.Ligne) = ((l.fichier?.octets ?: 0L) / 2_000L).toInt()

    private fun avatar(nom: String): TextView {
        val couleurs = intArrayOf(0xFFB5651D.toInt(), 0xFF6B8E23.toInt(), 0xFF4682B4.toInt(), 0xFF8B4C8B.toInt(), 0xFFC0504D.toInt(), 0xFF2E8B87.toInt())
        val lettre = nom.firstOrNull { it.isLetter() }?.uppercase() ?: "#"
        return v.rond(lettre, couleurs[(nom.hashCode() and 0x7fffffff) % couleurs.size], Vues.BLANC).apply { textSize = 18f }
    }

    // ------------------------------------------------------------ réparer

    private fun agir(a: Accueil.Action) {
        when (a) {
            Accueil.Action.AUTORISER -> {
                val manquantes = permissionsVoulues().filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
                requestPermissions(manquantes.toTypedArray(), CODE_PERMISSIONS)
            }
            Accueil.Action.CONNECTER -> startActivity(Intent(this, ConnexionActivity::class.java))
            Accueil.Action.REESSAYER -> {
                Synchro.de(this).preparation.verifier("bouton Réessayer", forcer = true)
                Toast.makeText(this, "Nouvel essai lancé", Toast.LENGTH_SHORT).show()
                afficherEtat()
            }
            Accueil.Action.MISE_EN_ROUTE -> startActivity(Intent(this, MiseEnRouteActivity::class.java))
            Accueil.Action.ENVOI -> startActivity(Intent(this, ReglagesActivity::class.java).putExtra(ReglagesActivity.ENVOYER, true))
            Accueil.Action.WIFI -> startActivity(Intent(Settings.ACTION_WIFI_SETTINGS))
            Accueil.Action.DEBOGAGE -> startActivity(site.veridian.telephonie.capture.DebogageSansFil.ecran())
            Accueil.Action.BATTERIE -> startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:$packageName")))
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        val refusees = permissionsVoulues().filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        // Le service relit tout : ses observateurs et sa lecture d'état d'appel ont besoin des autorisations.
        stopService(Intent(this, ServiceSynchro::class.java)); ServiceSynchro.demarrer(this, origine = "autorisations")
        if (refusees.isNotEmpty() && refusees.none { shouldShowRequestPermissionRationale(it) }) {
            AlertDialog.Builder(this).setTitle("Autorisation bloquée par Android")
                .setMessage("Android bloque le journal d'appels ${Edition.selon("et les SMS ", "")}pour une app installée hors Play Store. " +
                    "Dans l'écran qui va s'ouvrir : menu ⋮ en haut à droite, « Autoriser les paramètres restreints », " +
                    "puis Autorisations, et accordez Journal d'appels, ${Edition.selon("SMS, ", "")}Contacts et Téléphone. Revenez ensuite ici.")
                .setPositiveButton("Ouvrir") { _, _ ->
                    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
                }.setNegativeButton("Plus tard", null).show()
        }
        afficherEtat(); charger()
    }

    companion object {
        private const val CODE_PERMISSIONS = 7

        fun permissionsVoulues() = Edition.permissions

        /** Le nom lisible de chaque autorisation, pour la phrase « Autorisez l'accès à : … ». */
        val LIBELLES = mapOf(
            Manifest.permission.READ_CALL_LOG to "journal d'appels",
            Manifest.permission.READ_SMS to "SMS et MMS",
            Manifest.permission.RECEIVE_SMS to "SMS et MMS",
            Manifest.permission.RECEIVE_MMS to "SMS et MMS",
            Manifest.permission.READ_CONTACTS to "contacts",
            Manifest.permission.READ_PHONE_STATE to "état d'appel",
            "android.permission.POST_NOTIFICATIONS" to "notifications",
        )
    }
}

/** L'état unique (EtatGlobal) plus ce que l'écran affiche en plus : quelles autorisations, quel CRM, les derniers envois. */
fun entreeAccueil(ctx: Context): Accueil.Entree {
    val r = Synchro.de(ctx).reglages
    return Accueil.Entree(
        etat = lireEtatGlobal(ctx),
        autorisationsManquantes = AccueilActivity.permissionsVoulues().filter { ctx.checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
            .mapNotNull { AccueilActivity.LIBELLES[it] }.distinct(),
        crmNom = r.url?.let { Uri.parse(it).host?.substringBefore('.') },
        derniersEnvois = derniersEnvois(ctx),
    )
}

/** Les derniers envois, lus dans le journal des délais : heure et nature, sans contact (ce n'est pas encore affiché). */
private fun derniersEnvois(ctx: Context): List<Accueil.Envoi> =
    File(ctx.filesDir, "delais.tsv").takeIf { it.exists() }?.readLines()?.takeLast(3)?.reversed()?.mapNotNull { ligne ->
        val c = ligne.split(' ', '\t').filter { it.isNotEmpty() }
        if (c.size < 3) null else Accueil.Envoi(c[1].take(5), libelleFlux(c[2]))
    } ?: emptyList()

private fun libelleFlux(f: String) = when (f) {
    "appels" -> "Appel"
    "textMessages", "sms", "proteges" -> "SMS"
    "mms" -> "MMS"
    "messagerie" -> "Message vocal"
    else -> "Envoi"
}
