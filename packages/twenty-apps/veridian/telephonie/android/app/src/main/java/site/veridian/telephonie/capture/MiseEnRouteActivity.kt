package site.veridian.telephonie.capture

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Typeface
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import site.veridian.telephonie.R

/**
 * Mise en route guidée, une étape à la fois, sans PC :
 *  1. options pour développeurs (lues sur le téléphone : on passe si elles sont déjà là) ;
 *  2. « Débogage sans fil » (ce n'est pas une option que l'app peut activer seule) ;
 *  3. « Associer l'appareil avec un code » : le seul geste irréductible, le code se tape ici ;
 *  4. connexion à soi-même et démarrage du démon ; puis « Enregistrement prêt ».
 *
 * Chaque étape se relit sur le téléphone à chaque retour (onResume) : on ne croit pas un bouton, on regarde l'état.
 */
class MiseEnRouteActivity : Activity() {

    private enum class Etape { ACCUEIL, OPTIONS, DEBOGAGE, APPAIRAGE, CONNEXION, PRETE }

    private val portee = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var racine: LinearLayout
    private var etape = Etape.ACCUEIL
    private var erreur: String? = null
    private var enCours = false
    private var portAppairage: Int? = null
    private var vuePort: TextView? = null
    private var champCode: EditText? = null
    private var champIp: EditText? = null
    private var champPort: EditText? = null
    private var recherche: Job? = null
    /** La découverte mDNS n'a rien trouvé au bout de [DELAI_MDNS_MS] : on propose la saisie à la main. */
    private var mdnsEchoue = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        racine = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(24), dp(18), dp(32))
        }
        setContentView(ScrollView(this).apply { addView(racine) })
        afficher()
    }

    override fun onResume() {
        super.onResume()
        if (!enCours) avancerSiFait()
        afficher()
        if (etape == Etape.APPAIRAGE) demarrerRecherche()
        verifierDemon()
    }

    /** Le code se tape dans le volet : au retour, l'enregistreur tourne déjà et le guide restait à l'étape du code. */
    private fun verifierDemon() {
        if (enCours || etape == Etape.ACCUEIL || etape == Etape.PRETE) return
        portee.launch {
            val tourne = withContext(Dispatchers.IO) { Decisions.reponseDemon(Lancement.sonde()) && !DaemonClient.autreInstallation(this@MiseEnRouteActivity) }
            if (tourne && !enCours && etape != Etape.ACCUEIL) { recherche?.cancel(); changer(Etape.PRETE) }
        }
    }

    override fun onPause() {
        super.onPause()
        recherche?.cancel()
        recherche = null
    }

    override fun onDestroy() {
        super.onDestroy()
        portee.cancel()
    }

    companion object {
        /** Au-delà, le mDNS est jugé muet (Wi-Fi qui bloque la découverte) et la saisie manuelle est proposée. */
        private const val DELAI_MDNS_MS = 15_000L
    }

    /** Une étape déjà accomplie sur le téléphone passe toute seule. */
    private fun avancerSiFait() {
        when (etape) {
            Etape.OPTIONS -> if (optionsActives()) etape = Etape.DEBOGAGE
            Etape.DEBOGAGE -> if (debogageActif()) etape = Etape.APPAIRAGE
            else -> {}
        }
    }

    // ------------------------------------------------------------------ état réel du téléphone

    private fun optionsActives(): Boolean =
        Settings.Global.getInt(contentResolver, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1

    /** Le réglage du débogage sans fil ; lisible par toute app, son activation ne l'est pas. */
    private fun debogageActif(): Boolean =
        Settings.Global.getInt(contentResolver, "adb_wifi_enabled", 0) == 1

    private fun wifiAllume(): Boolean {
        val cm = getSystemService(ConnectivityManager::class.java)
        return cm.allNetworks.any { cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true }
    }

    // ------------------------------------------------------------------ affichage

    private fun afficher() {
        val codeTape = champCode?.text?.toString().orEmpty()
        val ipTape = champIp?.text?.toString().orEmpty()
        val portTape = champPort?.text?.toString().orEmpty()
        racine.removeAllViews()
        champCode = null
        champIp = null
        champPort = null
        vuePort = null

        when (etape) {
            Etape.ACCUEIL -> {
                titre(getString(R.string.mise_accueil_titre))
                texte(getString(R.string.mise_accueil_corps))
                texte(getString(R.string.loi_informer), petit = true)
                bouton(getString(R.string.mise_commencer)) { changer(Etape.OPTIONS) }
            }

            Etape.OPTIONS -> {
                etapeNumero(1)
                titre(getString(R.string.mise_options_titre))
                texte(getString(R.string.mise_options_corps, Build.VERSION.RELEASE))
                texte(getString(R.string.mise_options_masquees), petit = true)
                bouton(getString(R.string.mise_ouvrir_apropos)) { ouvrir(Settings.ACTION_DEVICE_INFO_SETTINGS) }
                bouton(getString(R.string.mise_ouvrir_options)) { ouvrirOptions() }
                bouton(getString(R.string.mise_suivant)) {
                    if (optionsActives()) changer(Etape.DEBOGAGE)
                    else { erreur = getString(R.string.mise_options_pas_encore); afficher() }
                }
            }

            Etape.DEBOGAGE -> {
                etapeNumero(2)
                titre(getString(R.string.mise_debogage_titre))
                texte(getString(R.string.mise_debogage_corps))
                if (!wifiAllume()) texte(getString(R.string.mise_debogage_wifi), gras = true)
                bouton(getString(R.string.mise_ouvrir_options)) { ouvrirOptions() }
                bouton(getString(R.string.mise_suivant)) {
                    if (debogageActif()) changer(Etape.APPAIRAGE)
                    else { erreur = getString(R.string.mise_debogage_pas_encore); afficher() }
                }
            }

            Etape.APPAIRAGE -> {
                etapeNumero(3)
                titre(getString(R.string.mise_appairage_titre))
                texte(getString(R.string.mise_appairage_corps))
                // Le volet de notifications reçoit le code : le dialogue des réglages reste ouvert dessous.
                SaisieCodeNotification.afficher(this, getString(R.string.mise_appairage_volet))
                bouton(getString(R.string.mise_ouvrir_options)) { ouvrirOptions() }
                vuePort = texte(getString(portAppairage?.let { R.string.mise_appairage_port_trouve }
                    ?: R.string.mise_appairage_port_absent), petit = true)
                if (mdnsEchoue && portAppairage == null) texte(getString(R.string.mise_appairage_mdns_echec), gras = true)
                texte(getString(R.string.mise_appairage_manuel_aide), petit = true)
                // Texte normal : le clavier décimal ne laisse pas taper le point de l'adresse (vu sur émulateur, « 10.0216 »).
                // La validation IPv4 reste faite au moment d'associer (Decisions).
                champIp = champ(getString(R.string.mise_appairage_ip_indice), ipTape, InputType.TYPE_CLASS_TEXT)
                champPort = champ(getString(R.string.mise_appairage_port_indice), portTape, InputType.TYPE_CLASS_NUMBER)
                champCode = champ(getString(R.string.mise_appairage_code), codeTape, InputType.TYPE_CLASS_NUMBER)
                bouton(getString(R.string.mise_associer)) { associer() }
                texte(getString(R.string.mise_appairage_astuce), petit = true)
            }

            Etape.CONNEXION -> {
                etapeNumero(4)
                titre(getString(R.string.mise_connexion_titre))
                if (enCours) {
                    texte(getString(R.string.mise_connexion_cours))
                } else {
                    bouton(getString(R.string.mise_reessayer)) { lancerConnexion() }
                    bouton(getString(R.string.mise_revenir_association)) { changer(Etape.APPAIRAGE) }
                }
            }

            Etape.PRETE -> {
                titre(getString(R.string.mise_prete_titre))
                texte(getString(R.string.mise_prete_corps))
                bouton(getString(R.string.mise_terminer)) { finish() }
            }
        }

        erreur?.let { texte(it, gras = true) }
    }

    private fun changer(nouvelle: Etape) {
        etape = nouvelle
        erreur = null
        afficher()
    }

    // ------------------------------------------------------------------ actions

    /** Cherche en continu le port du dialogue d'appairage ; il change à chaque ouverture. */
    private fun demarrerRecherche() {
        if (recherche?.isActive == true) return
        mdnsEchoue = false
        recherche = portee.launch {
            val debut = System.currentTimeMillis()
            while (isActive) {
                val port = Appairage.trouverPort(applicationContext, Appairage.TYPE_APPAIRAGE, 3_000)
                if (port != portAppairage) {
                    portAppairage = port
                    vuePort?.text = getString(
                        if (port != null) R.string.mise_appairage_port_trouve else R.string.mise_appairage_port_absent
                    )
                }
                if (port == null && !mdnsEchoue && System.currentTimeMillis() - debut >= DELAI_MDNS_MS) {
                    mdnsEchoue = true
                    afficher()
                }
                delay(1_000)
            }
        }
    }

    /**
     * Associe avec le code. Adresse et port saisis à la main s'ils le sont (secours du mDNS), sinon le port trouvé
     * par la découverte, sur la boucle locale.
     */
    private fun associer() {
        val code = champCode?.text?.toString()?.trim().orEmpty()
        val ip = champIp?.text?.toString()?.trim().orEmpty()
        val portSaisi = champPort?.text?.toString()?.trim().orEmpty()
        if (!Decisions.codeValide(code)) {
            erreur = getString(R.string.mise_appairage_format); afficher(); return
        }
        // Toujours ce téléphone (127.0.0.1) : le port d'association est sur l'appareil lui-même. Le port saisi sert de secours
        // au mDNS ; l'adresse IP affichée n'est plus demandée.
        val port: Int = if (portSaisi.isNotEmpty()) {
            if (!Decisions.portValide(portSaisi)) {
                erreur = getString(R.string.mise_appairage_manuel_format); afficher(); return
            }
            portSaisi.toInt().also { Identite.posePortManuel(this, it) }
        } else {
            portAppairage ?: run {
                erreur = getString(R.string.mise_appairage_pas_de_port); afficher(); return
            }
        }
        val hote = Appairage.HOTE
        enCours = true
        erreur = null
        afficher()
        portee.launch {
            val resultat = Appairage.appairer(applicationContext, hote, port, code)
            enCours = false
            when (resultat) {
                is Resultat.Ok -> { etape = Etape.CONNEXION; erreur = null; afficher(); lancerConnexion() }
                is Resultat.Echec -> { erreur = resultat.raison; afficher() }
                is Resultat.NonAbouti -> { erreur = resultat.raison; afficher() }
            }
        }
    }

    private fun lancerConnexion() {
        enCours = true
        erreur = null
        afficher()
        portee.launch {
            val resultat = Lancement.demarrer(applicationContext)
            enCours = false
            when (resultat) {
                is Resultat.Ok -> { etape = Etape.PRETE; erreur = null }
                is Resultat.Echec -> erreur = resultat.raison
                is Resultat.NonAbouti -> erreur = resultat.raison
            }
            afficher()
        }
    }

    private fun ouvrirOptions() {
        try {
            startActivity(horsDeLApp(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS))
        } catch (e: ActivityNotFoundException) {
            ouvrir(Settings.ACTION_SETTINGS)
        }
    }

    private fun ouvrir(action: String) {
        try {
            startActivity(horsDeLApp(action))
        } catch (e: ActivityNotFoundException) {
            startActivity(horsDeLApp(Settings.ACTION_SETTINGS))
        }
    }

    // ------------------------------------------------------------------ vues

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun etapeNumero(n: Int) = texte(getString(R.string.mise_etape, n), petit = true)

    private fun titre(t: String) = racine.addView(TextView(this).apply {
        text = t
        textSize = 22f
        setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(8), 0, dp(10))
    })

    private fun texte(t: String, petit: Boolean = false, gras: Boolean = false): TextView = TextView(this).apply {
        text = t
        textSize = if (petit) 14f else 16f
        if (gras) setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(6), 0, dp(6))
        racine.addView(this)
    }

    private fun bouton(t: String, action: () -> Unit) = racine.addView(Button(this).apply {
        text = t
        isAllCaps = false
        isEnabled = !enCours
        setOnClickListener { action() }
    })

    private fun champ(indice: String, valeur: String, type: Int): EditText = EditText(this).apply {
        hint = indice
        inputType = type
        maxLines = 1
        setText(valeur)
        racine.addView(this)
    }

    /** Dans leur propre tâche : sinon toucher l'icône de l'app ramène aux réglages d'Android, jamais au guide. */
    private fun horsDeLApp(action: String) = Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
}
