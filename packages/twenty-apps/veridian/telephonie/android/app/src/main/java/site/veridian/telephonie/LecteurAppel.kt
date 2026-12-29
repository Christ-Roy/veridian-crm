package site.veridian.telephonie

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.telephony.PhoneNumberUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import androidx.core.widget.TextViewCompat
import com.google.android.material.card.MaterialCardView
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * Le lecteur en bas de l'accueil : l'appel choisi, son texte affiché tout de suite, écoute (avance, recul, vitesse),
 * partage et rappel. [change] : l'écran redessine sa liste (appel choisi, lecture ou pause).
 */
class LecteurAppel(private val ecran: Activity, private val v: Vues, private val zone: ZoneId, private val change: () -> Unit) {
    private val ui = Handler(Looper.getMainLooper())
    private val dateLongue = DateTimeFormatter.ofPattern("EEEE d MMMM, HH:mm", java.util.Locale.FRENCH)
    private var lecteur: MediaPlayer? = null
    var enCours: Historique.Ligne? = null; private set
    val joue get() = lecteur?.isPlaying == true
    private var vitesse = 1f
    private var glisse = false

    private val titre = v.texte("", gras = true).apply { isSingleLine = true; ellipsize = android.text.TextUtils.TruncateAt.END }
    private val sous = v.texte("", petit = true, gris = true)
    private val texte = v.texte("").apply { textSize = 15f; setTextIsSelectable(true) }
    private val cadreTexte = object : ScrollView(ecran) {
        override fun onMeasure(largeur: Int, hauteur: Int) = super.onMeasure(largeur,
            MeasureSpec.makeMeasureSpec((resources.displayMetrics.heightPixels * 0.28).toInt(), MeasureSpec.AT_MOST))
    }.apply { isScrollbarFadingEnabled = false; addView(texte) }
    private val position = v.texte("0:00", petit = true, gris = true)
    private val total = v.texte("0:00", petit = true, gris = true).apply { gravity = Gravity.END }
    private val barre = SeekBar(ecran).apply {
        setPadding(v.dp(8), v.dp(8), v.dp(8), v.dp(4))
        contentDescription = "Position dans l'appel"
        progressTintList = android.content.res.ColorStateList.valueOf(Vues.AMBRE)
        thumbTintList = android.content.res.ColorStateList.valueOf(Vues.AMBRE)
        setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(s: SeekBar?, p: Int, deUtilisateur: Boolean) { if (deUtilisateur) position.text = Historique.chrono(p) }
            override fun onStartTrackingTouch(s: SeekBar?) { glisse = true }
            override fun onStopTrackingTouch(s: SeekBar?) { glisse = false; lecteur?.seekTo(s?.progress ?: 0) }
        })
    }
    private val jouer = v.rond("▶", Vues.AMBRE, Vues.BLANC, 60).apply { textSize = 22f; setOnClickListener { basculer() } }
    private val boutonVitesse = v.rond("1×", Vues.GRIS_FOND, Vues.BRUN).apply { textSize = 14f; contentDescription = "Vitesse de lecture"; setOnClickListener { changerVitesse() } }
    val panneau: MaterialCardView = construire()

    private fun construire(): MaterialCardView {
        val c = LinearLayout(ecran).apply { orientation = LinearLayout.VERTICAL; setPadding(v.dp(18), v.dp(12), v.dp(18), v.dp(12)) }
        c.addView(v.ligne(titre, v.rond("✕", Vues.GRIS_FOND, Vues.BRUN, 36).apply { contentDescription = "Fermer le lecteur"; setOnClickListener { fermer() } }))
        c.addView(sous)
        c.addView(cadreTexte, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, v.dp(6), 0, v.dp(2)) })
        c.addView(barre)
        c.addView(v.ligne(position, total))
        val commandes = LinearLayout(ecran).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER; setPadding(0, 0, 0, v.dp(6)) }
        fun poser(vue: View, taille: Int = 48) = commandes.addView(vue, LinearLayout.LayoutParams(v.dp(taille), v.dp(taille)).apply { setMargins(v.dp(10), 0, v.dp(10), 0) })
        poser(v.rond("−10", Vues.GRIS_FOND, Vues.BRUN).apply { textSize = 14f; contentDescription = "Reculer de 10 secondes"; setOnClickListener { decaler(-10_000) } })
        poser(jouer, 60)
        poser(v.rond("+10", Vues.GRIS_FOND, Vues.BRUN).apply { textSize = 14f; contentDescription = "Avancer de 10 secondes"; setOnClickListener { decaler(10_000) } })
        poser(boutonVitesse)
        c.addView(commandes)
        val actions = LinearLayout(ecran).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        for ((nom, quoi) in listOf<Pair<String, () -> Unit>>("Texte" to { pleinTexte() }, "Partager" to { partager() }, "Rappeler" to { enCours?.let { rappeler(it) } }, "Effacer" to { effacer() }))
            actions.addView(v.petitBouton(nom, quoi).apply {
                // Quatre boutons sur la largeur : un mot trop long rétrécit au lieu d'être coupé (« Plein texte » s'affichait « Plein », 28/12/2026).
                maxLines = 1; setPadding(v.dp(4), 0, v.dp(4), 0)
                TextViewCompat.setAutoSizeTextTypeUniformWithConfiguration(this, 9, 14, 1, TypedValue.COMPLEX_UNIT_SP)
            }, LinearLayout.LayoutParams(0, v.dp(48), 1f).apply { setMargins(v.dp(4), 0, v.dp(4), 0) })
        c.addView(actions)
        return MaterialCardView(ecran).apply {
            radius = v.dp(24).toFloat(); cardElevation = v.dp(8).toFloat(); strokeWidth = v.dp(1); strokeColor = Vues.TRAIT
            setCardBackgroundColor(Vues.BLANC); visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                .apply { setMargins(v.dp(8), 0, v.dp(8), v.dp(8)) }
            addView(c)
        }
    }

    /** Ouvre l'appel : son texte se lit tout de suite, l'écoute attend un appui sur ▶ sauf si [ecouter]. */
    fun ouvrir(l: Historique.Ligne, ecouter: Boolean) {
        val f = l.fichier
        if (l.statut == Historique.Statut.EFFACE) {
            AlertDialog.Builder(ecran).setTitle("Enregistrement effacé").setMessage("Le son et le texte de cet appel ont été effacés, à votre demande.")
                .setPositiveButton("Fermer", null).show()
            return
        }
        if (f == null) {
            AlertDialog.Builder(ecran).setTitle("Appel non enregistré")
                .setMessage("Cet appel a été décroché, mais l'enregistreur ne tournait pas à ce moment-là (le plus souvent : " +
                    "téléphone sans Wi-Fi après un redémarrage). L'accueil de l'app dit s'il reste quelque chose à régler.")
                .setPositiveButton("Rappeler") { _, _ -> rappeler(l) }.setNegativeButton("Fermer", null).show()
            return
        }
        if (enCours?.fichier?.chemin == f.chemin && lecteur != null) { if (ecouter) basculer(); return }
        lecteur?.release(); lecteur = null
        val m = MediaPlayer()
        try {
            m.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            m.setDataSource(f.chemin); m.prepare()
        } catch (e: Exception) {
            m.release(); Journal.log("appels : lecture impossible de ${File(f.chemin).name} : ${e.message}")
            Toast.makeText(ecran, "Ce fichier ne peut pas être lu.", Toast.LENGTH_LONG).show(); return
        }
        m.setOnCompletionListener { majJouer(); barre.progress = barre.max; position.text = total.text }
        lecteur = m; enCours = l
        titre.text = l.titre
        sous.text = listOfNotNull(Instant.ofEpochMilli(l.ms).atZone(zone).format(dateLongue).replaceFirstChar { it.uppercase() },
            l.numero?.let { PhoneNumberUtils.formatNumber(it, "FR") ?: it }.takeIf { it != l.titre }).joinToString(" · ")
        ecrireTexte(l); cadreTexte.scrollTo(0, 0)
        barre.max = m.duration; barre.progress = 0
        position.text = "0:00"; total.text = Historique.chrono(m.duration)
        panneau.visibility = View.VISIBLE
        if (ecouter) demarrer() else majJouer()
    }

    /** La liste vient d'être relue : la transcription a pu arriver pendant que l'appel est ouvert. */
    fun actualiser(lignes: List<Historique.Ligne>) {
        val chemin = enCours?.fichier?.chemin ?: return
        val l = lignes.firstOrNull { it.fichier?.chemin == chemin } ?: return
        if (l.texte != enCours?.texte) ecrireTexte(l)
        enCours = l
    }

    private fun ecrireTexte(l: Historique.Ligne) {
        val lisible = Historique.lisible(l.texte.contenu)
        texte.text = lisible.ifEmpty {
            if (l.texte.enPreparation) "Texte en préparation : il s'affichera ici dès qu'il sera prêt." else "Pas de texte pour cet appel." }
        texte.setTextColor(if (lisible.isEmpty()) Vues.GRIS else Vues.BRUN)
    }

    fun pause() { lecteur?.takeIf { it.isPlaying }?.pause(); majJouer() }

    fun fermer() {
        ui.removeCallbacks(avancer); lecteur?.release(); lecteur = null; enCours = null
        panneau.visibility = View.GONE; change()
    }

    fun detruire() { ui.removeCallbacksAndMessages(null); lecteur?.release(); lecteur = null }

    private fun demarrer() {
        val m = lecteur ?: return
        if (m.currentPosition >= m.duration - 200) m.seekTo(0)
        m.start()
        if (vitesse != 1f) m.playbackParams = m.playbackParams.setSpeed(vitesse)
        majJouer(); ui.removeCallbacks(avancer); ui.post(avancer)
    }

    private fun basculer() {
        val m = lecteur ?: return
        if (m.isPlaying) { m.pause(); majJouer() } else demarrer()
    }

    private fun decaler(ms: Int) {
        val m = lecteur ?: return
        val p = (m.currentPosition + ms).coerceIn(0, m.duration)
        m.seekTo(p); barre.progress = p; position.text = Historique.chrono(p)
    }

    private fun changerVitesse() {
        vitesse = Historique.vitesseSuivante(vitesse)
        boutonVitesse.text = Historique.libelleVitesse(vitesse)
        lecteur?.takeIf { it.isPlaying }?.let { it.playbackParams = it.playbackParams.setSpeed(vitesse) }
    }

    private fun majJouer() {
        jouer.text = if (joue) "❚❚" else "▶"
        jouer.contentDescription = if (joue) "Pause" else "Écouter"
        change()
    }

    private val avancer = object : Runnable {
        override fun run() {
            val m = lecteur ?: return
            if (!glisse) { barre.progress = m.currentPosition; position.text = Historique.chrono(m.currentPosition) }
            if (m.isPlaying) ui.postDelayed(this, 250)
        }
    }

    private fun pleinTexte() {
        val vue = ScrollView(ecran).apply {
            addView(v.texte(texte.text.toString()).apply { setPadding(v.dp(22), v.dp(8), v.dp(22), v.dp(8)); setTextIsSelectable(true) })
        }
        AlertDialog.Builder(ecran).setTitle(enCours?.titre ?: "Texte de l'appel").setView(vue).setPositiveButton("Fermer", null).show()
    }

    private fun partager() {
        val f = enCours?.fichier ?: return
        val uri = try { FileProvider.getUriForFile(ecran, "${ecran.packageName}.fichiers", File(f.chemin)) } catch (e: Exception) {
            Journal.log("appels : partage impossible : ${e.message}"); null
        } ?: return
        ecran.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
            type = "audio/ogg"; putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, "Appel ${enCours?.titre ?: ""}".trim())
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }, "Partager l'enregistrement"))
    }

    private fun effacer() {
        val f = enCours?.fichier ?: return
        AlertDialog.Builder(ecran).setTitle("Effacer cet enregistrement ?")
            .setMessage("Le son et le texte de l'appel sont effacés de ce téléphone et de la fiche de votre CRM, pour toute l'équipe. " +
                "L'appel reste, avec sa date et sa durée. C'est définitif.")
            .setPositiveButton("Effacer") { _, _ ->
                fermer()
                Thread {
                    val ok = try { Synchro.de(ecran).effacerEnregistrement(File(f.chemin)); !File(f.chemin).exists() }
                        catch (e: Exception) { Journal.erreur("effacement", e); false }
                    ui.post { Toast.makeText(ecran, if (ok) "Effacé du téléphone. Votre CRM suit dès qu'il répond." else "L'enregistrement n'a pas pu être effacé.", Toast.LENGTH_LONG).show(); change() }
                }.start()
            }.setNegativeButton("Annuler", null).show()
    }

    private fun rappeler(l: Historique.Ligne) {
        val n = l.numero
        if (n.isNullOrBlank()) { Toast.makeText(ecran, "Numéro inconnu.", Toast.LENGTH_SHORT).show(); return }
        ecran.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(n))))
    }
}
