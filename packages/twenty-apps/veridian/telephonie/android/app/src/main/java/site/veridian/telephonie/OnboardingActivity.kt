package site.veridian.telephonie

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.google.android.material.button.MaterialButton
import com.google.android.material.card.MaterialCardView
import site.veridian.telephonie.capture.Onboarding
import site.veridian.telephonie.capture.Onboarding.Etape

/** Mise en route au premier lancement : chaque autorisation vérifiée en direct, coche ou bouton « Activer ». */
class OnboardingActivity : Activity() {
    private lateinit var racine: LinearLayout
    private val demandees = mutableMapOf<Int, Boolean>()

    private val permissions = listOfNotNull(Manifest.permission.READ_CALL_LOG, Manifest.permission.READ_SMS,
        Manifest.permission.RECEIVE_SMS, Manifest.permission.RECEIVE_MMS, Manifest.permission.READ_CONTACTS,
        Manifest.permission.READ_PHONE_STATE,
        if (Build.VERSION.SDK_INT >= 33) Manifest.permission.POST_NOTIFICATIONS else null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        racine = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(48, 48, 48, 48) }
        setContentView(ScrollView(this).apply { addView(racine) })
    }

    override fun onResume() { super.onResume(); afficher() }

    private fun etat() = Onboarding.Etat(
        permissions = permissions.all { checkSelfPermission(it) == android.content.pm.PackageManager.PERMISSION_GRANTED },
        fichiers = Environment.isExternalStorageManager(),
        batterie = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName),
        miseAJour = packageManager.canRequestPackageInstalls(),
        enregistreur = Reglages(this).jemrecPresent || site.veridian.telephonie.capture.Appairage.estConnecte(),
        crm = Reglages(this).configure,
    )

    private fun afficher() {
        racine.removeAllViews()
        val etat = etat()
        titre("Mise en route")
        texte(if (Onboarding.complet(etat)) "Tout est prêt. Les appels et SMS partent au CRM sans rien faire."
            else "Quelques autorisations restent à donner. Touchez « Activer » : l'écran correspondant s'ouvre.")
        for (e in Etape.values()) carte(e, etat)
        if (Onboarding.complet(etat)) {
            bouton("Tester la connexion au CRM") { tester() }
            bouton("Terminer") { finish() }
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
        val carte = MaterialCardView(this).apply {
            radius = 24f; cardElevation = 2f; setContentPadding(32, 24, 32, 24)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, 24, 0, 0) }
        }
        val ligne = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        ligne.addView(TextView(this).apply { text = (if (ok) "✓  " else "○  ") + titre; textSize = 18f })
        ligne.addView(TextView(this).apply { text = corps; textSize = 14f })
        if (!ok) ligne.addView(MaterialButton(this).apply { text = "Activer"; setOnClickListener { activer(e) } })
        carte.addView(ligne)
        racine.addView(carte)
    }

    private fun activer(e: Etape) {
        when (e) {
            Etape.PERMISSIONS -> {
                val a = permissions.filter { checkSelfPermission(it) != android.content.pm.PackageManager.PERMISSION_GRANTED }
                requestPermissions(a.toTypedArray(), CODE_PERMISSIONS)
            }
            Etape.FICHIERS -> startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$packageName")))
            Etape.BATTERIE -> startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
            Etape.MISES_A_JOUR -> startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            Etape.ENREGISTREUR -> startActivity(Intent(this, site.veridian.telephonie.capture.MiseEnRouteActivity::class.java))
            Etape.CRM -> startActivity(Intent(this, AccueilActivity::class.java))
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
            runOnUiThread { toast(texte) }
        }.start()
    }

    private fun toast(t: String) = android.widget.Toast.makeText(this, t, android.widget.Toast.LENGTH_LONG).show()

    private fun titre(t: String) = racine.addView(TextView(this).apply { text = t; textSize = 24f; gravity = Gravity.START })
    private fun texte(t: String) = racine.addView(TextView(this).apply { text = t; textSize = 15f; setPadding(0, 16, 0, 16) })
    private fun bouton(t: String, action: () -> Unit) = racine.addView(MaterialButton(this).apply { text = t; setOnClickListener { action() } })

    companion object { private const val CODE_PERMISSIONS = 77 }
}
