package site.veridian.telephonie

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.provider.ContactsContract
import android.text.InputType
import android.widget.LinearLayout
import android.widget.Toast

/** Écran « Ne pas suivre » : contacts (sélecteur Android) ou numéros dont rien ne part au CRM. */
class NonSuiviActivity : Activity() {
    private lateinit var v: Vues
    private lateinit var racine: LinearLayout
    private lateinit var saisie: android.widget.EditText

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        v = Vues(this)
        val (defilement, colonne) = v.page()
        racine = colonne
        setContentView(defilement)
        afficher()
    }

    private fun afficher() {
        racine.removeAllViews()
        racine.addView(v.ligne(v.titre("Ne pas suivre"), v.petitBouton("Retour") { finish() }))
        racine.addView(v.texte("Pour les contacts et numéros ci-dessous, rien ne part au CRM : ni appels, " +
            "${Edition.selon("ni SMS, ni MMS, ni messages vocaux, ", "")}ni transcriptions, et aucun enregistrement n'est gardé sur ce téléphone.", gris = true))

        val ajout = v.carte(racine)
        ajout.addView(v.bouton("Choisir un contact") {
            startActivityForResult(Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI), CODE_CONTACT)
        })
        ajout.addView(v.espace(8))
        ajout.addView(v.texte("Ou un numéro :", petit = true, gris = true))
        saisie = v.champ("Ex. 06 12 34 56 78", "", motDePasse = false).apply { inputType = InputType.TYPE_CLASS_PHONE }
        ajout.addView(saisie)
        ajout.addView(v.bouton("Ajouter ce numéro", plein = false) { ajouter(saisie.text.toString()) })

        val exclus = NonSuivi.liste(this).sorted()
        racine.addView(v.section(if (exclus.isEmpty()) "AUCUN CONTACT EXCLU" else "EXCLUS (${exclus.size})"))
        for (c in exclus) {
            val carte = v.carte(racine)
            carte.addView(v.ligne(
                v.texte(c, gras = true),
                v.petitBouton("Retirer") { NonSuivi.retirer(this, c); afficher() }))
        }
    }

    private fun ajouter(brut: String) {
        if (NonSuivi.ajouter(this, brut)) {
            Journal.log("ne pas suivre : un numéro ajouté")
            afficher()
        } else {
            Toast.makeText(this, "Ce numéro n'est pas reconnu. Saisissez-le avec son indicatif, ex. +33 6 12 34 56 78.", Toast.LENGTH_LONG).show()
        }
    }

    @Deprecated("Sélecteur de contacts Android")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != CODE_CONTACT || resultCode != RESULT_OK) return
        val uri = data?.data ?: return
        contentResolver.query(uri, arrayOf(ContactsContract.CommonDataKinds.Phone.NUMBER), null, null, null)?.use { c ->
            if (c.moveToFirst()) ajouter(c.getString(0) ?: "")
        }
    }

    companion object { private const val CODE_CONTACT = 41 }
}
