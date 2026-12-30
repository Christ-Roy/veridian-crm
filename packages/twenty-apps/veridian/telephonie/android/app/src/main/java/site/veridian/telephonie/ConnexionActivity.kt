package site.veridian.telephonie

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Connexion à son Twenty, par le navigateur (seule voie depuis la connexion OAuth). Même logique qu'avant ; seul
 * l'habillage change. Au succès, on revient à l'écran précédent, qui se rafraîchit.
 */
class ConnexionActivity : Activity() {
    private lateinit var v: Vues
    private lateinit var reglages: Reglages
    private lateinit var etat: LinearLayout
    private lateinit var resultat: TextView
    private lateinit var champUrl: EditText
    private val ui = Handler(Looper.getMainLooper())
    private var resultatTest: String? = null
    private var occupe: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        v = Vues(this)
        reglages = Reglages(this)
        val (defilement, racine) = v.page()
        setContentView(defilement)
        racine.addView(v.ligne(v.titre("Connexion à Twenty"), v.petitBouton("Retour") { finish() }))
        racine.addView(v.texte("Vos appels ${Edition.selon("et SMS ", "")}arrivent dans votre Twenty.", gris = true))

        etat = v.carte(racine)
        val navigateur = v.carte(racine)
        navigateur.addView(v.texte("Nom ou adresse de votre CRM", gras = true))
        navigateur.addView(v.texte("Indiquez-le, puis connectez-vous dans le navigateur. Rien n'est envoyé avant la connexion.",
            petit = true, gris = true))
        champUrl = v.champ("Ex. monentreprise", reglages.url ?: "", motDePasse = false)
        navigateur.addView(champUrl)
        navigateur.addView(v.bouton(if (reglages.configure) "Se reconnecter avec Twenty" else "Se connecter avec Twenty") {
            connecterNavigateur()
        })
        navigateur.addView(v.bouton("Tester la connexion", plein = false) { tester() })

        resultat = v.texte("", petit = true, gris = true)
        racine.addView(resultat)
        afficherEtat()
    }

    override fun onResume() { super.onResume(); afficherEtat() }

    private fun afficherEtat() {
        etat.removeAllViews()
        etat.addView(v.texte(
            when {
                occupe != null -> occupe!!
                reglages.configure -> "Connecté à ${reglages.url}"
                else -> "Pas encore connecté à votre Twenty."
            }, gras = true))
        resultat.text = resultatTest.orEmpty()
    }

    private fun urlSaisie(): String? = champUrl.text?.toString()?.trim()?.takeIf { it.isNotEmpty() }?.let { OAuth.normaliser(it) }

    private fun connecterNavigateur() {
        val url = urlSaisie() ?: return toast("Indiquez le nom ou l'adresse de votre CRM")
        occupe = "Ouverture de la connexion…"; afficherEtat()
        Thread {
            try {
                val (session, adresse) = OAuth.preparer(url)
                ui.post {
                    occupe = "Connectez-vous dans le navigateur, puis revenez ici."; afficherEtat()
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(adresse)))
                }
                OAuth.attendre(this, session, reglages)
                val s = Synchro.de(this)
                ui.post { occupe = "Connecté. Préparation de votre CRM…"; afficherEtat() }
                // La préparation part tout de suite et continue seule au-delà de cette attente (service, WorkManager).
                s.reconnecte()
                s.preparation.attendre(120_000)
                val bilan = verifier(Twenty(url, s.acces))
                ui.post { occupe = null; resultatTest = "Connecté par le navigateur.\n$bilan"; afficherEtat(); finish() }
            } catch (e: Exception) {
                Journal.erreur("connexion par le navigateur", e)
                ui.post { occupe = null; resultatTest = "Connexion non aboutie : ${e.message}"; afficherEtat() }
            }
        }.start()
    }

    private fun tester() {
        occupe = "Test en cours…"; afficherEtat()
        Thread {
            val texte = try {
                if (reglages.configure) verifier(Twenty(reglages.url!!, Synchro.de(this).acces))
                else "Connectez-vous d'abord avec Twenty (navigateur)."
            } catch (e: Exception) { "Test non abouti : ${e.message}" }
            ui.post { occupe = null; resultatTest = texte; afficherEtat() }
        }.start()
    }

    /** Prouve la lecture et le droit d'écrire sur Appels et SMS sans rien écrire : une modification d'un identifiant
     *  inexistant rend 404 si l'écriture est permise, 403 sinon (mesuré le 13/11/2026 sur le staging). */
    private fun verifier(tw: Twenty): String {
        val preparation = Synchro.de(this).preparation
        if (preparation.retient) return "… " + preparation.message()
        val lignes = mutableListOf<String>()
        var ok = true
        fun code(e: Exception) = Regex("HTTP (\\d{3})").find(e.message ?: "")?.groupValues?.get(1)?.toInt()
        fun lecture(nom: String, chemin: String) = try { tw.requete("GET", chemin); lignes += "✓ $nom" } catch (e: Refus) {
            ok = false
            lignes += when {
                code(e) == 400 && e.message!!.contains("not found") -> "✗ $nom : l'app Téléphonie n'est pas installée dans ce Twenty"
                code(e) == 403 -> "✗ $nom : droit de lecture refusé"
                else -> "✗ $nom : ${e.message}"
            }
        }
        fun ecriture(nom: String, pluriel: String) = try {
            tw.requete("PATCH", "/rest/$pluriel/00000000-0000-4000-8000-000000000000", emptyMap<String, Any>()); lignes += "✓ $nom"
        } catch (e: Refus) {
            if (code(e) == 404) lignes += "✓ $nom" else { ok = false; lignes += "✗ $nom : ${if (code(e) == 403) "droit d'écriture refusé" else e.message}" }
        }
        lecture("Lecture des personnes", "/rest/people?limit=1")
        lecture("Objet Appels présent", "/rest/appels?limit=1")
        if (Edition.sms) lecture("Objet SMS présent", "/rest/textMessages?limit=1")
        ecriture("Droit d'écrire les appels", "appels")
        if (Edition.sms) ecriture("Droit d'écrire les SMS", "textMessages")
        return (if (ok) "✓ Connexion prête" else "✗ Connexion incomplète") + "\n" + lignes.joinToString("\n")
    }

    private fun toast(t: String) = android.widget.Toast.makeText(this, t, android.widget.Toast.LENGTH_LONG).show()
}
