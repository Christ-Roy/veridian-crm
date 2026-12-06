package site.veridian.telephonie

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.provider.Settings
import android.widget.LinearLayout
import android.widget.Toast
import site.veridian.telephonie.capture.Onboarding
import site.veridian.telephonie.capture.Onboarding.Etape

/** Mise en route pas à pas : chaque autorisation vérifiée en direct, « Fait » ou « Activer ». Logique inchangée. */
class OnboardingActivity : Activity() {
    private lateinit var v: Vues
    private lateinit var racine: LinearLayout

    private val permissions = listOfNotNull(Manifest.permission.READ_CALL_LOG, Manifest.permission.READ_SMS,
        Manifest.permission.RECEIVE_SMS, Manifest.permission.RECEIVE_MMS, Manifest.permission.READ_CONTACTS,
        Manifest.permission.READ_PHONE_STATE,
        if (Build.VERSION.SDK_INT >= 33) Manifest.permission.POST_NOTIFICATIONS else null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        v = Vues(this)
        val (defilement, colonne) = v.page()
        racine = colonne
        setContentView(defilement)
    }

    override fun onResume() { super.onResume(); afficher() }

    private fun etat() = Onboarding.Etat(
        permissions = permissions.all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED },
        fichiers = Environment.isExternalStorageManager(),
        batterie = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName),
        miseAJour = packageManager.canRequestPackageInstalls(),
        enregistreur = Reglages(this).jemrecPresent || site.veridian.telephonie.capture.Appairage.estConnecte(),
        crm = Reglages(this).configure,
    )

    private fun afficher() {
        racine.removeAllViews()
        val etat = etat()
        val complet = Onboarding.complet(etat)
        racine.addView(v.ligne(v.titre("Mise en route"), v.petitBouton("Retour") { finish() }))
        racine.addView(v.texte(if (complet) "Tout est prêt. Les appels et SMS partent au CRM sans rien faire."
            else "Quelques réglages restent à faire. Touchez « Activer » : l'écran correspondant s'ouvre.", gris = true))
        for (e in Etape.entries) carte(e, etat)
        if (complet) {
            racine.addView(v.bouton("Tester la connexion au CRM") { tester() })
            racine.addView(v.bouton("Terminer", plein = false) { finish() })
        }
    }

    private fun carte(e: Etape, etat: Onboarding.Etat) {
        val ok = when (e) {
            Etape.PERMISSIONS -> etat.permissions
            Etape.FICHIERS -> etat.fichiers
            Etape.BATTERIE -> etat.batterie
            Etape.MISES_A_JOUR -> etat.miseAJour
            Etape.ENREGISTREUR -> etat.enregistreur
            Etape.CRM -> etat.crm
        }
        val (titre, corps) = when (e) {
            Etape.PERMISSIONS -> "Téléphone et messages" to "Journal d'appels, SMS, contacts, état d'appel, notifications."
            Etape.FICHIERS -> "Fichiers des enregistrements" to "Pour lire les enregistrements de JemRec et les nôtres."
            Etape.BATTERIE -> "Ne pas arrêter l'app" to "Sans cela, Android peut couper l'envoi en arrière-plan."
            Etape.MISES_A_JOUR -> "Mises à jour automatiques" to "Autorise l'app à se mettre à jour elle-même, une seule fois."
            Etape.ENREGISTREUR -> "Enregistreur des appels" to "JemRec, ou notre enregistreur après une association (voir la notice)."
            Etape.CRM -> "Connexion à votre Twenty" to "Se connecter avec Twenty, dans le navigateur."
        }
        val conteneur = v.carte(racine, fond = if (ok) Vues.VERT_FOND else Vues.BLANC)
        conteneur.addView(v.ligne(
            v.texte(titre, gras = true),
            if (ok) v.puce("Fait", Vues.VERT_FOND, Vues.VERT) else v.puce("À faire", Vues.ORANGE_FOND, Vues.ORANGE)))
        conteneur.addView(v.texte(corps, petit = true, gris = true))
        if (!ok) conteneur.addView(v.bouton("Activer") { activer(e) })
    }

    private fun activer(e: Etape) {
        when (e) {
            Etape.PERMISSIONS -> {
                val a = permissions.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
                requestPermissions(a.toTypedArray(), CODE_PERMISSIONS)
            }
            Etape.FICHIERS -> startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$packageName")))
            Etape.BATTERIE -> startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
            Etape.MISES_A_JOUR -> startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            Etape.ENREGISTREUR -> startActivity(Intent(this, site.veridian.telephonie.capture.MiseEnRouteActivity::class.java))
            Etape.CRM -> startActivity(Intent(this, ConnexionActivity::class.java))
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        afficher()
    }

    private fun tester() {
        Thread {
            val texte = try {
                Synchro.de(this).acces.jeton()
                "Connexion au CRM prouvée : le jeton est valide."
            } catch (e: Exception) { "Connexion non prouvée : ${e.message}" }
            runOnUiThread { Toast.makeText(this, texte, Toast.LENGTH_LONG).show() }
        }.start()
    }

    companion object { private const val CODE_PERMISSIONS = 77 }
}
