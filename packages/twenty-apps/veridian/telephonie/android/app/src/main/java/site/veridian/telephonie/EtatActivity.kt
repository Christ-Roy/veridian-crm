package site.veridian.telephonie

import android.app.Activity
import android.os.Bundle
import android.widget.ScrollView
import android.widget.TextView
import java.io.File

/** Un écran de lecture seule : mode, file, adb, derniers délais et dernières lignes du journal. */
class EtatActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ServiceSynchro.demarrer(this, origine = "écran")
        val s = Synchro.de(this)
        val delais = File(filesDir, "delais.tsv").takeIf { it.exists() }?.readLines()?.takeLast(10)?.joinToString("\n") ?: "aucun"
        val journal = File(filesDir, "journal.log").takeIf { it.exists() }?.readLines()?.takeLast(40)?.joinToString("\n") ?: ""
        val texte = "Version : ${MiseAJourApp.version(this)} · canal ${s.reglages.canalMaj.libelle} · ${s.misesAJour.etat}\n" +
            "Mode : ${s.reglages.mode}\nEn file : ${s.base.taille()} · fichiers : ${s.base.taille("televersements")}\n" +
            "Messagerie (adb) : ${s.adb.etat}\nModèle : ${if (s.reglages.modele.exists()) "présent" else "absent"}\n\n" +
            "Derniers délais (s) :\n$delais\n\nJournal :\n$journal"
        // Interrupteur caché : sept touches sur le texte d'état l'affichent (bascule vers l'enregistreur intégré, test).
        val contenu = android.widget.LinearLayout(this).apply { orientation = android.widget.LinearLayout.VERTICAL; setPadding(32, 48, 32, 32) }
        val etat = TextView(this).apply { text = texte; textSize = 12f }
        contenu.addView(etat)
        var touches = 0
        etat.setOnClickListener {
            touches++
            if (touches == 7) contenu.addView(interrupteurBascule())
        }
        setContentView(ScrollView(this).apply { addView(contenu) })
    }

    private fun interrupteurBascule(): android.widget.Button {
        fun libelle() = "Enregistreur : ${if (site.veridian.telephonie.capture.BasculeEtat.modeMaintenant(this) == site.veridian.telephonie.capture.Bascule.INTEGRE) "intégré (test, un appel)" else "automatique"}"
        return android.widget.Button(this).apply {
            text = libelle()
            setOnClickListener {
                val integre = site.veridian.telephonie.capture.BasculeEtat.modeMaintenant(this@EtatActivity) == site.veridian.telephonie.capture.Bascule.INTEGRE
                site.veridian.telephonie.capture.BasculeEtat.poser(this@EtatActivity,
                    if (integre) site.veridian.telephonie.capture.Bascule.AUTO else site.veridian.telephonie.capture.Bascule.INTEGRE)
                text = libelle()
            }
        }
    }
}
