package site.veridian.telephonie

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import site.veridian.telephonie.capture.Appairage
import site.veridian.telephonie.capture.MiseEnRouteActivity
import java.io.File

/**
 * L'écran d'accueil : un seul état en grand (« Tout fonctionne » ou « N choses à régler »), un seul bouton qui règle
 * la première chose, puis trois cartes simples. Les réglages sont ailleurs (ReglagesActivity).
 */
class AccueilActivity : Activity() {
    private lateinit var v: Vues
    private lateinit var racine: LinearLayout
    private val ui = Handler(Looper.getMainLooper())
    private var affiche: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        v = Vues(this)
        val (defilement, colonne) = v.page()
        racine = colonne
        setContentView(defilement)
        ServiceSynchro.demarrer(this, origine = "écran")
    }

    override fun onResume() { super.onResume(); afficher(); ui.postDelayed(rafraichir, 4000) }
    override fun onPause() { super.onPause(); ui.removeCallbacks(rafraichir) }

    /** Relance l'écran quand un état change, sans rien recréer d'inutile. */
    private val rafraichir = object : Runnable {
        override fun run() {
            if (Accueil.decrire(entree()).toString() != affiche) afficher()
            ui.postDelayed(this, 4000)
        }
    }

    private fun entree(): Accueil.Entree {
        val s = Synchro.de(this)
        val r = s.reglages
        val prep = s.preparation.message()
        val manquantes = permissionsVoulues().filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
            .mapNotNull { LIBELLES[it] }.distinct()
        return Accueil.Entree(
            autorisationsManquantes = manquantes,
            crmConfigure = r.configure,
            crmReconnexion = r.reconnexion,
            crmPreparation = if (r.configure && r.reconnexion == null && prep.isNotEmpty()) prep else null,
            crmNom = r.url?.let { Uri.parse(it).host?.substringBefore('.') },
            enregistreurActif = r.jemrecPresent || Appairage.estConnecte(),
            batterieLibre = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName),
            derniersEnvois = derniersEnvois(),
        )
    }

    /** Les derniers envois, lus dans le journal des délais : heure et nature, sans contact (ce n'est pas encore affiché). */
    private fun derniersEnvois(): List<Accueil.Envoi> =
        File(filesDir, "delais.tsv").takeIf { it.exists() }?.readLines()?.takeLast(3)?.reversed()?.mapNotNull { ligne ->
            val c = ligne.split(' ', '\t').filter { it.isNotEmpty() }
            if (c.size < 3) null else Accueil.Envoi(c[1].take(5), libelleFlux(c[2]))
        } ?: emptyList()

    private fun libelleFlux(f: String) = when (f) {
        "appels" -> "Appel"
        "textMessages", "sms" -> "SMS"
        "mms" -> "MMS"
        "messagerie" -> "Message vocal"
        else -> "Envoi"
    }

    private fun afficher() {
        val verdict = Accueil.decrire(entree())
        affiche = verdict.toString()
        racine.removeAllViews()

        // En-tête : nom de l'app, et l'accès aux réglages.
        racine.addView(v.ligne(
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addView(v.titre("Téléphonie CRM"))
                addView(v.texte("Vos appels et SMS vont dans votre CRM.", petit = true, gris = true))
            },
            v.petitBouton("Réglages") { startActivity(Intent(this, ReglagesActivity::class.java)) }))

        // L'état, en grand. Vert quand tout va, orange avec le bouton qui règle la première chose sinon.
        val ok = verdict.ton == Accueil.Ton.OK
        val statut = v.carte(racine, fond = if (ok) Vues.VERT_FOND else Vues.ORANGE_FOND, rayon = 28)
        statut.addView(TextView(this).apply {
            text = if (ok) "${verdict.titre}  ✓" else verdict.titre
            textSize = 26f; setTypeface(typeface, android.graphics.Typeface.BOLD)
            setTextColor(if (ok) Vues.VERT else Vues.ORANGE)
        })
        statut.addView(v.texte(verdict.detail).apply { setPadding(0, v.dp(6), 0, 0) })
        verdict.action?.let { action ->
            statut.addView(v.bouton(verdict.libelleAction ?: "Régler") { agir(action) })
        }

        // Trois cartes simples.
        for (c in verdict.cartes) {
            val conteneur = v.carte(racine)
            conteneur.addView(v.ligne(
                v.texte(c.titre, gras = true),
                when (c.signe) {
                    Accueil.Signe.OK -> v.puce("✓", Vues.VERT_FOND, Vues.VERT)
                    Accueil.Signe.ATTENTION -> v.puce("À régler", Vues.ORANGE_FOND, Vues.ORANGE)
                    Accueil.Signe.NEUTRE -> null
                }))
            conteneur.addView(v.texte(c.texte, petit = true, gris = true))
        }
        racine.addView(v.espace(8))
    }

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
                afficher()
            }
            Accueil.Action.MISE_EN_ROUTE -> startActivity(Intent(this, MiseEnRouteActivity::class.java))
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
                .setMessage("Android bloque le journal d'appels et les SMS pour une app installée hors Play Store. " +
                    "Dans l'écran qui va s'ouvrir : menu ⋮ en haut à droite, « Autoriser les paramètres restreints », " +
                    "puis Autorisations, et accordez Journal d'appels, SMS, Contacts et Téléphone. Revenez ensuite ici.")
                .setPositiveButton("Ouvrir") { _, _ ->
                    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
                }.setNegativeButton("Plus tard", null).show()
        }
        afficher()
    }

    companion object {
        private const val CODE_PERMISSIONS = 7

        fun permissionsVoulues() = listOfNotNull(Manifest.permission.READ_CALL_LOG, Manifest.permission.READ_SMS,
            Manifest.permission.RECEIVE_SMS, Manifest.permission.RECEIVE_MMS, Manifest.permission.READ_CONTACTS,
            Manifest.permission.READ_PHONE_STATE,
            if (Build.VERSION.SDK_INT >= 33) Manifest.permission.POST_NOTIFICATIONS else null)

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
