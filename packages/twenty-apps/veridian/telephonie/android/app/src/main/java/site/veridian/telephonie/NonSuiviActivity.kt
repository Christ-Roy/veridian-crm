package site.veridian.telephonie

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.provider.ContactsContract
import android.text.InputType
import android.view.Gravity
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

/** Écran « Ne pas suivre » : contacts (sélecteur Android) ou numéros dont rien ne part au CRM. */
class NonSuiviActivity : Activity() {
    private lateinit var racine: LinearLayout
    private lateinit var saisie: EditText

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        racine = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(48, 48, 48, 48) }
        setContentView(ScrollView(this).apply { addView(racine) })
        afficher()
    }

    private fun afficher() {
        racine.removeAllViews()
        racine.addView(TextView(this).apply {
            text = "Ne pas suivre"; textSize = 22f
        })
        racine.addView(TextView(this).apply {
            text = "Pour les contacts et numéros ci-dessous, rien ne part au CRM : ni appels, ni SMS, ni MMS, ni messages " +
                "vocaux, ni transcriptions, et aucun enregistrement n'est gardé sur ce téléphone."
            textSize = 14f
        })
        racine.addView(Button(this).apply {
            text = "Choisir un contact"; isAllCaps = false
            setOnClickListener {
                startActivityForResult(Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI), CODE_CONTACT)
            }
        })
        saisie = EditText(this).apply { hint = "Ou un numéro, ex. 06 12 34 56 78"; inputType = InputType.TYPE_CLASS_PHONE }
        racine.addView(saisie)
        racine.addView(Button(this).apply {
            text = "Ajouter ce numéro"; isAllCaps = false
            setOnClickListener { ajouter(saisie.text.toString()) }
        })
        val exclus = NonSuivi.liste(this).sorted()
        racine.addView(TextView(this).apply {
            text = if (exclus.isEmpty()) "Aucun contact exclu." else "Exclus (${exclus.size}) :"
            gravity = Gravity.START; textSize = 16f; setPadding(0, 32, 0, 8)
        })
        for (c in exclus) {
            racine.addView(Button(this).apply {
                text = "$c  ·  retirer"; isAllCaps = false
                setOnClickListener { NonSuivi.retirer(this@NonSuiviActivity, c); afficher() }
            })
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
