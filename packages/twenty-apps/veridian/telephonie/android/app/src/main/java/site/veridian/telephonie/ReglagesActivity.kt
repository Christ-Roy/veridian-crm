package site.veridian.telephonie

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import site.veridian.telephonie.contrat.MiseAJour
import site.veridian.telephonie.contrat.Retenue
import java.io.File

/**
 * Les réglages, à part de l'accueil : envoi, personnes et numéros, options, mises à jour, connexion, et tout le
 * technique, replié en bas. Les choix sont les mêmes qu'avant (mêmes dialogues de confirmation, même journal).
 */
class ReglagesActivity : Activity() {
    private lateinit var v: Vues
    private lateinit var racine: LinearLayout
    private val ui = Handler(Looper.getMainLooper())
    private var detailsOuverts = false
    private var texteDetails: TextView? = null
    private var texteMaj: TextView? = null
    private var toucheSecrete = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        v = Vues(this)
        val (defilement, colonne) = v.page()
        racine = colonne
        setContentView(defilement)
        if (savedInstanceState == null) { installerSiDemande(intent); envoyerSiDemande(intent) }
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); installerSiDemande(intent); envoyerSiDemande(intent) }

    private fun envoyerSiDemande(demande: Intent?) {
        if (demande?.getBooleanExtra(ENVOYER, false) != true) return
        demande.removeExtra(ENVOYER)
        if (reglages.miroir) ui.post { if (!isDestroyed) basculerEnvoi(true) }
    }

    private fun installerSiDemande(demande: Intent?) {
        if (demande?.getBooleanExtra(INSTALLER, false) != true) return
        demande.removeExtra(INSTALLER)
        Synchro.de(this).misesAJour.verifierMaintenant()
        toast("Installation lancée. Si Google Play Protect s'affiche, touchez « Analyser l'appli ».")
    }

    override fun onResume() { super.onResume(); afficher(); ui.postDelayed(rafraichirDetails, 3000) }
    override fun onPause() { super.onPause(); ui.removeCallbacks(rafraichirDetails) }

    /** L'état de la mise à jour et le bloc technique (s'il est ouvert) se relisent toutes les 3 s ; le reste ne bouge pas. */
    private val rafraichirDetails = object : Runnable {
        override fun run() {
            texteDetails?.text = texteDetails()
            texteMaj?.text = etatMaj()
            ui.postDelayed(this, 3000)
        }
    }

    private val reglages get() = Synchro.de(this).reglages

    private fun afficher() {
        racine.removeAllViews()
        texteDetails = null
        racine.addView(v.ligne(
            v.titre("Réglages"),
            v.petitBouton("Retour") { finish() }))

        // Envoi : la pause du tout.
        racine.addView(v.section("ENVOI"))
        val envoi = v.carte(racine)
        val actif = !reglages.miroir
        envoi.addView(v.interrupteur("Envoyer au CRM", actif) { basculerEnvoi(it) })
        envoi.addView(v.texte(
            if (actif) "Chaque appel${Edition.selon(", SMS et MMS", "")} part dans votre CRM dans les secondes qui suivent."
            else "En pause : rien n'est envoyé au CRM tant que vous ne réactivez pas l'envoi.", petit = true, gris = true))

        ceQuiPart()

        // Personnes et numéros.
        racine.addView(v.section("JAMAIS AU CRM"))
        val personnes = v.carte(racine)
        personnes.addView(v.ligne(
            v.texte("Ne pas suivre", gras = true),
            v.petitBouton("Gérer") { startActivity(Intent(this, NonSuiviActivity::class.java)) }))
        personnes.addView(v.texte("Les contacts et numéros de cette liste ne partent jamais au CRM.", petit = true, gris = true))

        etat()

        // Ce que la loi demande à qui enregistre, là où l'enregistrement se règle.
        racine.addView(v.section("ENREGISTRER UN APPEL"))
        val loi = v.carte(racine)
        loi.addView(v.texte(getString(R.string.loi_informer_titre), gras = true))
        loi.addView(v.texte(getString(R.string.loi_informer), petit = true, gris = true))
        loi.addView(v.espace(10))
        loi.addView(v.texte(getString(R.string.loi_effacer_titre), gras = true))
        loi.addView(v.texte(getString(R.string.loi_effacer), petit = true, gris = true))

        // Options.
        racine.addView(v.section("OPTIONS"))
        val options = v.carte(racine)
        val transcription = reglages.transcriptionVoulue
        options.addView(v.interrupteur("Transcrire les appels enregistrés", transcription) { basculerTranscription(it) })
        options.addView(v.texte(
            if (reglages.modele.exists()) "Prête, sur le téléphone. Rien n'est envoyé à un service extérieur."
            else "Le modèle (640 Mo) se télécharge une seule fois, en Wi-Fi.", petit = true, gris = true))
        if (Edition.sms) optionMessagerie(options)

        // Mises à jour : une seule action cohérente.
        racine.addView(v.section("MISES À JOUR"))
        val maj = v.carte(racine)
        maj.addView(v.ligne(
            v.texte("Version ${versionCourte()}", gras = true),
            v.petitBouton("Vérifier") { Synchro.de(this).misesAJour.verifierMaintenant(); texteMaj?.text = etatMaj() }))
        texteMaj = v.texte(etatMaj(), petit = true, gris = true).also { maj.addView(it) }
        val silencieuse = MiseAJourApp.silencieuse(this)
        maj.addView(v.interrupteur("Mises à jour automatiques", reglages.majAuto) { activerMaj(it) })
        maj.addView(v.texte(
            if (silencieuse) "Installées seules, sans rien vous demander."
            else "Android demande votre accord, une seule fois : touchez « Autoriser », puis activez la source.",
            petit = true, gris = true))
        if (!silencieuse) maj.addView(v.petitBouton("Autoriser") {
            startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
        }.also { it.layoutParams = LinearLayout.LayoutParams(-2, -2).apply { topMargin = v.dp(8) } })
        maj.addView(v.espace(10))
        maj.addView(v.interrupteur("Recevoir les versions d'essai", reglages.canalMaj == MiseAJour.Canal.ESSAI) { essai(it) })
        maj.addView(v.texte("Téléchargées en Wi-Fi, jamais pendant un appel.", petit = true, gris = true))

        // Connexion.
        racine.addView(v.section("CONNEXION"))
        val connexion = v.carte(racine)
        connexion.addView(v.texte(
            if (reglages.configure) "Compte : ${reglages.url}" else "Pas encore connecté à votre Twenty.", gras = true))
        connexion.addView(v.bouton("Changer de CRM", plein = false) { startActivity(Intent(this, ConnexionActivity::class.java)) })
        connexion.addView(v.bouton("Refaire la mise en route pas à pas", plein = false) {
            startActivity(Intent(this, OnboardingActivity::class.java)) })

        // Détails techniques : repliés par défaut.
        racine.addView(v.section("DÉTAILS TECHNIQUES"))
        val repli = v.carte(racine)
        val contenu = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; visibility = if (detailsOuverts) View.VISIBLE else View.GONE }
        repli.addView(v.bouton(if (detailsOuverts) "Masquer les détails" else "Afficher les détails", plein = false) {
            detailsOuverts = !detailsOuverts; afficher()
        })
        repli.addView(contenu)
        if (detailsOuverts) {
            val t = v.texte(texteDetails(), petit = true, gris = true)
            t.typeface = android.graphics.Typeface.MONOSPACE
            t.setTextIsSelectable(true)
            // Interrupteur caché : sept touches sur ce texte affichent la bascule de l'enregistreur (test, un appel).
            t.setOnClickListener {
                toucheSecrete++
            }
            texteDetails = t
            contenu.addView(t)
        }
    }

    /** L'enregistrement, la connexion et les derniers envois : l'accueil n'en montre qu'une ligne quand tout va. */
    private fun etat() {
        racine.addView(v.section("ÉTAT"))
        val carte = v.carte(racine)
        for ((i, c) in Accueil.cartes(entreeAccueil(this)).withIndex()) {
            if (i > 0) carte.addView(v.espace(10))
            carte.addView(v.ligne(v.texte(c.titre, gras = true), when (c.signe) {
                Accueil.Signe.OK -> v.puce("✓", Vues.VERT_FOND, Vues.VERT)
                Accueil.Signe.ATTENTION -> v.puce("À régler", Vues.ORANGE_FOND, Vues.ORANGE)
                Accueil.Signe.NEUTRE -> null
            }))
            carte.addView(v.texte(c.texte, petit = true, gris = true))
        }
    }

    private fun texteDetails(): String {
        val s = Synchro.de(this)
        val delais = File(filesDir, "delais.tsv").takeIf { it.exists() }?.readLines()?.takeLast(5)?.joinToString("\n") ?: "aucun"
        val journal = File(filesDir, "journal.log").takeIf { it.exists() }?.readLines()?.takeLast(25)?.joinToString("\n") ?: ""
        return "Version : ${MiseAJourApp.version(this)}\n" +
            "Canal : ${reglages.canalMaj.libelle}\n" +
            "Mises à jour : ${s.misesAJour.etat}\n" +
            "Enregistrement : ${Enregistreur.instance?.resume() ?: "non vérifié"}\n" +
            "Transcription : ${s.transcriptions.resume()}\n" +
            (if (Edition.sms) "Messagerie : ${s.adb.etat}\n" else "") +
            "En attente d'envoi : ${s.base.taille()} · fichiers : ${s.base.taille("televersements")}\n" +
            "Appareil : ${android.os.Build.MODEL} (${reglages.appareil})\n\n" +
            "Délais (s) :\n$delais\n\nJournal :\n$journal"
    }


    private fun versionCourte() = packageManager.getPackageInfo(packageName, 0).versionName ?: "?"

    private fun etatMaj() = Synchro.de(this).misesAJour.etat.replaceFirstChar { it.uppercase() }

    private fun toast(t: String) = Toast.makeText(this, t, Toast.LENGTH_LONG).show()

    // ------------------------------------------------------------------ actions (mêmes dialogues qu'avant)

    private fun basculerEnvoi(actif: Boolean) {
        if (!actif) {
            AlertDialog.Builder(this).setTitle("Mettre l'envoi en pause ?")
                .setMessage("Plus rien ne sera envoyé au CRM tant que vous ne réactivez pas l'envoi.")
                .setPositiveButton("Mettre en pause") { _, _ ->
                    reglages.mode = "miroir"; Journal.log("envoi coupé depuis l'écran (pause, confirmée)")
                    ServiceSynchro.demarrer(this, origine = "écran"); afficher()
                }
                .setNegativeButton("Annuler") { _, _ -> afficher() }.setOnCancelListener { afficher() }.show()
            return
        }
        val choix = arrayOf("Tout l'historique du téléphone", "Les 30 derniers jours", "À partir de maintenant")
        AlertDialog.Builder(this).setTitle("Envoyer au CRM depuis quand ?").setItems(choix) { _, i ->
            val depuis = when (i) { 0 -> 0L; 1 -> System.currentTimeMillis() - 30L * 86_400_000; else -> System.currentTimeMillis() - 60_000 }
            reglages.poserTexte("historique_depuis_ms", depuis.toString())
            val s = Synchro.de(this)
            reglages.mode = "ecriture"
            s.base.oublierTout(); s.signalerTout(complet = true)
            ServiceSynchro.demarrer(this, origine = "écran")
            Journal.log("envoi activé depuis l'écran (${choix[i]})")
            afficher()
        }.setOnCancelListener { afficher() }.show()
    }

    private fun basculerTranscription(actif: Boolean) {
        if (!actif) {
            // Option lourde : sa coupure se confirme (le 13/11/2026, une coupure involontaire a privé dix appels de texte).
            AlertDialog.Builder(this).setTitle("Arrêter la transcription ?")
                .setMessage("Les appels enregistrés n'auront plus de texte dans le CRM tant que l'option reste coupée.")
                .setPositiveButton("Arrêter") { _, _ -> reglages.poserDrapeau("transcription", false, "écran, confirmé"); afficher() }
                .setNegativeButton("Annuler") { _, _ -> afficher() }.setOnCancelListener { afficher() }.show()
            return
        }
        reglages.poserDrapeau("transcription", true, "écran")
        Thread { Synchro.de(this).let { it.rattraper(origine = "option activée"); it.reveillerTranscription() } }.start()
        if (!reglages.modele.exists()) {
            AlertDialog.Builder(this).setTitle("Télécharger le modèle ?")
                .setMessage("La transcription se fait sur le téléphone, sans rien envoyer à un service extérieur. " +
                    "Elle demande un modèle de 640 Mo, téléchargé une fois, en Wi-Fi seulement (Hugging Face, somme vérifiée).")
                .setPositiveButton("Télécharger") { _, _ -> toast(Modele.lancer(this)); afficher() }
                .setNegativeButton("Plus tard") { _, _ -> afficher() }.show()
        } else afficher()
    }

    private fun activerMessagerie(actif: Boolean) {
        reglages.poserDrapeau("messagerie", actif, "écran")
        if (actif) aideMessagerie()
        Synchro.de(this).signaler(Synchro.Flux.MESSAGERIE)
        afficher()
    }

    private fun activerMaj(actif: Boolean) {
        reglages.poserDrapeau("maj_auto", actif, "écran")
        if (actif) Synchro.de(this).misesAJour.evenement("écran")
        afficher()
    }

    private fun essai(actif: Boolean) {
        reglages.poserTexte("canal_maj", (if (actif) MiseAJour.Canal.ESSAI else MiseAJour.Canal.STABLE).valeur)
        Journal.log("mise à jour : canal ${reglages.canalMaj.valeur} (écran)")
        Synchro.de(this).misesAJour.evenement("canal changé")
        afficher()
    }

    /** Les deux choix côte à côte : quels appels, et de qui. Un choix réglé dans le CRM pour l'espace se voit et ne se change pas ici. */
    private fun ceQuiPart() {
        val espace = reglages.espace
        racine.addView(v.section("CE QUI PART AU CRM"))
        if (!espace.vide) v.carte(racine, fond = Vues.VERT_FOND).addView(v.texte(
            "Réglé dans votre CRM${reglages.url?.let { " (${Uri.parse(it).host?.substringBefore('.')})" } ?: ""}, pour tous les téléphones de cet espace.", petit = true))

        val sens = v.carte(racine)
        sens.addView(v.texte("Quels appels ?", gras = true))
        sens.addView(v.choix(Retenue.Appels.entries.map { it to it.libelle }, reglages.appels, espace.appels == null) { choisir(appels = it) })
        if (Edition.sms) sens.addView(v.texte("Les SMS ne dépendent pas de ce choix.", petit = true, gris = true))

        val qui = v.carte(racine)
        val tous = reglages.inconnus == Retenue.Mode.TOUT
        qui.addView(v.texte("De qui ?", gras = true))
        qui.addView(v.choix(listOf(false to "Seulement les personnes présentes dans le CRM", true to Retenue.Mode.TOUT.libelle), tous, espace.inconnus == null) {
            choisir(inconnus = if (it) Retenue.Mode.TOUT else Retenue.Mode.FICHE) })
        if (!tous) {
            qui.addView(v.interrupteur("Garder une ligne pour les appels inconnus", reglages.inconnus == Retenue.Mode.FICHE, espace.inconnus == null) {
                choisir(inconnus = if (it) Retenue.Mode.FICHE else Retenue.Mode.RIEN) })
            qui.addView(v.texte("Numéro, date et durée seulement : ni nom, ni audio, ni texte.", petit = true, gris = true))
        }
        qui.addView(v.texte(if (tous) "Appels ${Edition.selon("et messages ", "")}de tous les numéros partent dans votre CRM."
            else "Le reste attend sur le téléphone, et part dès que la personne est ajoutée au CRM.", petit = true, gris = true).apply { setPadding(0, v.dp(8), 0, 0) })

        if (!Edition.sms) return
        val chiffrees = v.carte(racine)
        chiffrees.addView(v.interrupteur("Conversations chiffrées (avancé)", reglages.conversationsVoulues, espace.conversationsChiffrees == null) { basculerConversations(it) })
        chiffrees.addView(v.texte("Android cache aux applications les messages des conversations chiffrées de Google Messages (RCS). Cette option les lit " +
            "par le débogage du téléphone, comme la messagerie vocale, et les envoie dans votre CRM." +
            (if (reglages.conversationsVoulues && !reglages.conversationsActives) " Pour l'instant en attente : activez d'abord la messagerie vocale, plus bas." else ""),
            petit = true, gris = true))
    }

    private fun optionMessagerie(options: LinearLayout) {
        options.addView(v.espace(10))
        val messagerie = reglages.messagerieActive
        options.addView(v.interrupteur("Messagerie vocale (avancé)", messagerie) { activerMessagerie(it) })
        options.addView(v.texte("Lit les messages vocaux de l'opérateur, avec le débogage du téléphone lui-même.",
            petit = true, gris = true))
        if (messagerie) options.addView(v.petitBouton("Comment l'activer") { aideMessagerie() }
            .also { it.layoutParams = LinearLayout.LayoutParams(-2, -2).apply { topMargin = v.dp(8) } })
    }

    private fun choisir(appels: Retenue.Appels? = null, inconnus: Retenue.Mode? = null, conversations: Boolean? = null) {
        Thread { Synchro.de(this).choisir("écran", appels, inconnus, conversations); ui.post { if (!isDestroyed) afficher() } }.start()
    }

    private fun basculerConversations(actif: Boolean) {
        if (!actif) { choisir(conversations = false); return }
        AlertDialog.Builder(this).setTitle("Envoyer aussi les conversations chiffrées ?")
            .setMessage("Android les protège volontairement des autres applications. Une fois l'option activée, leur texte et leurs pièces jointes " +
                "partent dans votre CRM, où les membres de votre espace peuvent les lire. Il faut l'accès de débogage du téléphone (en Wi-Fi).")
            .setPositiveButton("Activer") { _, _ -> choisir(conversations = true) }
            .setNegativeButton("Annuler") { _, _ -> afficher() }.setOnCancelListener { afficher() }.show()
    }

    private fun aideMessagerie() {
        val commandes = "pkg install -y android-tools\nadb pair 127.0.0.1:PORT_D_APPAIRAGE CODE\nadb connect 127.0.0.1:PORT\nadb tcpip 5555"
        AlertDialog.Builder(this).setTitle("Messagerie vocale (avancé)")
            .setMessage("Android réserve la messagerie vocale aux apps système. L'app la lit par le débogage du téléphone " +
                "lui-même, sans ordinateur :\n\n1. Réglages, À propos du téléphone : touchez 7 fois « Numéro de build ».\n" +
                "2. Réglages, Système, Options pour les développeurs : activez « Débogage sans fil ».\n" +
                "3. Installez Termux (F-Droid), ouvrez-le, et tapez les commandes copiées par le bouton ci-dessous " +
                "(PORT et CODE : « Associer l'appareil avec un code »).\n" +
                "4. Revenez ici : une fenêtre « Autoriser le débogage ? » apparaît, cochez « Toujours autoriser ».\n\n" +
                "Ensuite l'app rouvre seule l'accès après chaque redémarrage (en Wi-Fi). Tout le reste fonctionne sans cette option.")
            .setPositiveButton("Copier les commandes") { _, _ ->
                getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("commandes", commandes))
                toast("Commandes copiées")
            }.setNegativeButton("Fermer", null).show()
    }

    companion object {
        /** Posé par la notification de mise à jour : l'installation repart, téléphone en main. */
        const val INSTALLER = "installer"
        /** Posé par l'accueil quand rien ne part encore : la question « depuis quand ? » s'ouvre tout de suite. */
        const val ENVOYER = "envoyer"
    }
}
