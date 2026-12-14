package site.veridian.telephonie

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.CallLog
import android.telephony.PhoneNumberUtils
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import com.google.android.material.card.MaterialCardView
import site.veridian.telephonie.contrat.Contrat
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.concurrent.Executors

/**
 * Les appels enregistrés : recherche, filtre, liste par jour, lecteur en bas d'écran (avance, recul, vitesse),
 * transcription, partage, rappel. Un appel décroché sans enregistrement est affiché comme tel.
 */
class AppelsActivity : Activity() {
    private lateinit var v: Vues
    private val ui = Handler(Looper.getMainLooper())
    private val fond = Executors.newSingleThreadExecutor()
    private val zone = ZoneId.of("Europe/Paris")
    private val heure = DateTimeFormatter.ofPattern("HH:mm")
    private val dateLongue = DateTimeFormatter.ofPattern("EEEE d MMMM, HH:mm", java.util.Locale.FRENCH)

    private var toutes: List<Historique.Ligne> = emptyList()
    private var requete = ""
    private var filtre = Historique.Filtre.TOUS
    private val elements = ArrayList<Any>()

    private lateinit var resume: TextView
    private lateinit var vide: TextView
    private lateinit var liste: ListView
    private lateinit var puces: LinearLayout
    private val adaptateur = Adaptateur()

    private var lecteur: MediaPlayer? = null
    private var enCours: Historique.Ligne? = null
    private var vitesse = 1f
    private lateinit var panneau: MaterialCardView
    private lateinit var lTitre: TextView
    private lateinit var lSous: TextView
    private lateinit var lPosition: TextView
    private lateinit var lTotal: TextView
    private lateinit var lBarre: SeekBar
    private lateinit var lJouer: TextView
    private lateinit var lVitesse: TextView
    private var glisse = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        v = Vues(this)
        val racine = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setBackgroundColor(Vues.FOND); fitsSystemWindows = true
        }
        val tete = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(v.dp(16), v.dp(12), v.dp(16), 0) }
        tete.addView(v.ligne(v.titre("Appels enregistrés"), v.petitBouton("Retour") { finish() }))
        resume = v.texte("Lecture…", petit = true, gris = true)
        tete.addView(resume)
        tete.addView(EditText(this).apply {
            hint = "Rechercher un nom ou un numéro"; isSingleLine = true; textSize = 16f
            setTextColor(Vues.BRUN); setHintTextColor(Vues.GRIS)
            setPadding(v.dp(14), v.dp(12), v.dp(14), v.dp(12))
            background = GradientDrawable().apply { cornerRadius = v.dp(14).toFloat(); setColor(Vues.BLANC); setStroke(v.dp(1), Vues.TRAIT) }
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                .apply { setMargins(0, v.dp(10), 0, 0) }
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun afterTextChanged(s: Editable?) { requete = s?.toString() ?: ""; appliquer() }
            })
        })
        puces = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, v.dp(10), 0, v.dp(4)) }
        tete.addView(puces)
        racine.addView(tete)

        liste = ListView(this).apply {
            divider = null; adapter = adaptateur; clipToPadding = false
            setPadding(v.dp(16), 0, v.dp(16), v.dp(16))
            setOnItemClickListener { _, _, pos, _ -> (elements[pos] as? Historique.Ligne)?.let { choisir(it) } }
        }
        vide = v.texte("", gris = true).apply { gravity = Gravity.CENTER; setPadding(v.dp(24), v.dp(40), v.dp(24), 0); visibility = View.GONE }
        racine.addView(vide)
        racine.addView(liste, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        panneau = construirePanneau()
        racine.addView(panneau)
        setContentView(racine)
        dessinerPuces()
    }

    override fun onResume() { super.onResume(); charger() }

    override fun onStop() {
        super.onStop()
        lecteur?.takeIf { it.isPlaying }?.pause(); majJouer()
    }

    override fun onDestroy() {
        super.onDestroy(); ui.removeCallbacksAndMessages(null); lecteur?.release(); lecteur = null; fond.shutdown()
    }

    // ------------------------------------------------------------ données

    private fun charger() {
        fond.execute {
            val r = try { lire() } catch (e: Exception) { Journal.log("appels : lecture impossible : ${e.message}"); null }
            ui.post {
                if (r == null) { resume.text = "Le journal d'appels n'est pas lisible : autorisez-le depuis l'accueil."; return@post }
                toutes = r; appliquer()
            }
        }
    }

    private fun lire(): List<Historique.Ligne> {
        val dossier = Synchro.de(this).reglages.dossierEnregistrements
        val fichiers = (dossier.listFiles { f -> f.name.endsWith(".ogg") }?.toList() ?: emptyList()).mapNotNull { f ->
            Contrat.lireNomJemrec(f.nameWithoutExtension)?.let { (debut, sens) ->
                Historique.Fichier(debut, if (sens == "ENTRANT") Historique.Sens.ENTRANT else Historique.Sens.SORTANT, f.path, f.length())
            }
        }
        val exclus = NonSuivi.liste(this)
        val depuis = (fichiers.minOfOrNull { it.debutMs } ?: System.currentTimeMillis()) - 86_400_000L
        val appels = ArrayList<Historique.Appel>()
        contentResolver.query(CallLog.Calls.CONTENT_URI, arrayOf(CallLog.Calls.DATE, CallLog.Calls.NUMBER,
            CallLog.Calls.DURATION, CallLog.Calls.TYPE, CallLog.Calls.CACHED_NAME), "${CallLog.Calls.DATE} >= ?",
            arrayOf(depuis.toString()), "${CallLog.Calls.DATE} DESC")?.use { c ->
            while (c.moveToNext()) {
                val sens = when (c.getInt(3)) {
                    CallLog.Calls.INCOMING_TYPE -> Historique.Sens.ENTRANT
                    CallLog.Calls.OUTGOING_TYPE -> Historique.Sens.SORTANT
                    else -> continue
                }
                val numero = c.getString(1)
                if (NonSuivi.exclu(numero, exclus)) continue
                appels += Historique.Appel(c.getLong(0), numero, c.getString(4), c.getInt(2), sens)
            }
        }
        return Historique.lignes(appels, fichiers) { n ->
            if (n.isNullOrBlank()) "Numéro masqué" else PhoneNumberUtils.formatNumber(n, "FR") ?: n
        }
    }

    private fun appliquer() {
        val visibles = Historique.filtrer(toutes, requete, filtre)
        elements.clear()
        for (j in Historique.parJour(visibles, System.currentTimeMillis(), zone)) { elements.add(j.libelle); elements.addAll(j.lignes) }
        resume.text = Historique.resume(toutes)
        vide.text = when {
            toutes.none { it.statut != Historique.Statut.AVANT_ENREGISTREMENT } -> "Aucun appel enregistré pour l'instant. Le prochain appel décroché apparaîtra ici."
            else -> "Aucun appel ne correspond."
        }
        vide.visibility = if (visibles.isEmpty()) View.VISIBLE else View.GONE
        adaptateur.notifyDataSetChanged()
        dessinerPuces()
    }

    private fun dessinerPuces() {
        puces.removeAllViews()
        for ((f, nom) in listOf(Historique.Filtre.TOUS to "Tous", Historique.Filtre.ENREGISTRES to "Enregistrés",
            Historique.Filtre.NON_ENREGISTRES to "Non enregistrés")) {
            val actif = f == filtre
            puces.addView(v.puce(nom, if (actif) Vues.AMBRE else Vues.GRIS_FOND, if (actif) Vues.BLANC else Vues.BRUN).apply {
                textSize = 14f; setPadding(v.dp(14), v.dp(8), v.dp(14), v.dp(8))
                setOnClickListener { filtre = f; appliquer() }
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, 0, v.dp(8), 0) })
        }
    }

    // ------------------------------------------------------------ liste

    private inner class Adaptateur : BaseAdapter() {
        override fun getCount() = elements.size
        override fun getItem(p: Int) = elements[p]
        override fun getItemId(p: Int) = p.toLong()
        override fun getViewTypeCount() = 2
        override fun getItemViewType(p: Int) = if (elements[p] is String) 0 else 1
        override fun isEnabled(p: Int) = elements[p] is Historique.Ligne
        override fun getView(p: Int, recyclee: View?, parent: ViewGroup): View {
            val e = elements[p]
            if (e is String) return v.section(e)
            return rangee(e as Historique.Ligne)
        }
    }

    private fun rangee(l: Historique.Ligne): View {
        val choisie = enCours?.let { it.ms == l.ms && it.fichier?.chemin == l.fichier?.chemin } == true
        val carte = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            setPadding(v.dp(12), v.dp(12), v.dp(12), v.dp(12))
            background = GradientDrawable().apply {
                cornerRadius = v.dp(16).toFloat(); setColor(if (choisie) Vues.ORANGE_FOND else Vues.BLANC); setStroke(v.dp(1), Vues.TRAIT)
            }
            layoutParams = android.widget.AbsListView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        carte.addView(avatar(l.titre), LinearLayout.LayoutParams(v.dp(44), v.dp(44)))
        val milieu = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(v.dp(12), 0, v.dp(8), 0) }
        milieu.addView(v.texte(l.titre, gras = true).apply { isSingleLine = true; ellipsize = android.text.TextUtils.TruncateAt.END })
        val fleche = if (l.sens == Historique.Sens.ENTRANT) "↙ Entrant" else "↗ Sortant"
        val h = Instant.ofEpochMilli(l.ms).atZone(zone).format(heure)
        milieu.addView(v.texte("$fleche · $h · ${Historique.duree(l.dureeS.takeIf { it > 0 } ?: dureeFichier(l))}", petit = true, gris = true))
        carte.addView(milieu, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        carte.addView(when (l.statut) {
            Historique.Statut.ENREGISTRE -> rond(if (choisie && lecteur?.isPlaying == true) "❚❚" else "▶", Vues.AMBRE, Vues.BLANC)
            else -> v.puce("Non enregistré", Vues.ORANGE_FOND, Vues.ORANGE)
        })
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(0, v.dp(4), 0, v.dp(4))
            addView(carte)
        }
    }

    /** Durée d'un fichier sans appel associé : estimée sur l'Opus (~16 kbit/s), seulement pour l'affichage. */
    private fun dureeFichier(l: Historique.Ligne) = ((l.fichier?.octets ?: 0L) / 2_000L).toInt()

    private fun avatar(nom: String): TextView {
        val couleurs = intArrayOf(0xFFB5651D.toInt(), 0xFF6B8E23.toInt(), 0xFF4682B4.toInt(), 0xFF8B4C8B.toInt(), 0xFFC0504D.toInt(), 0xFF2E8B87.toInt())
        val lettre = nom.firstOrNull { it.isLetter() }?.uppercase() ?: "#"
        return rond(lettre, couleurs[(nom.hashCode() and 0x7fffffff) % couleurs.size], Vues.BLANC).apply { textSize = 18f }
    }

    private fun rond(t: String, fondCouleur: Int, texte: Int, taille: Int = 44): TextView = TextView(this).apply {
        text = t; gravity = Gravity.CENTER; setTextColor(texte); textSize = 16f; setTypeface(typeface, Typeface.BOLD)
        background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(fondCouleur) }
        layoutParams = LinearLayout.LayoutParams(v.dp(taille), v.dp(taille))
        minWidth = v.dp(taille); minHeight = v.dp(taille)
    }

    // ------------------------------------------------------------ lecteur

    private fun construirePanneau(): MaterialCardView {
        val c = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(v.dp(18), v.dp(14), v.dp(18), v.dp(14)) }
        lTitre = v.texte("", gras = true).apply { isSingleLine = true; ellipsize = android.text.TextUtils.TruncateAt.END }
        lSous = v.texte("", petit = true, gris = true)
        c.addView(lTitre); c.addView(lSous)
        lBarre = SeekBar(this).apply {
            setPadding(0, v.dp(8), 0, v.dp(4))
            progressTintList = android.content.res.ColorStateList.valueOf(Vues.AMBRE)
            thumbTintList = android.content.res.ColorStateList.valueOf(Vues.AMBRE)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(s: SeekBar?, p: Int, deUtilisateur: Boolean) { if (deUtilisateur) lPosition.text = Historique.chrono(p) }
                override fun onStartTrackingTouch(s: SeekBar?) { glisse = true }
                override fun onStopTrackingTouch(s: SeekBar?) { glisse = false; lecteur?.seekTo(s?.progress ?: 0) }
            })
        }
        c.addView(lBarre)
        lPosition = v.texte("0:00", petit = true, gris = true)
        lTotal = v.texte("0:00", petit = true, gris = true).apply { gravity = Gravity.END }
        c.addView(v.ligne(lPosition, lTotal))
        val commandes = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER; setPadding(0, v.dp(6), 0, v.dp(6)) }
        fun marge(vue: View, taille: Int = 48) = commandes.addView(vue, LinearLayout.LayoutParams(v.dp(taille), v.dp(taille)).apply { setMargins(v.dp(10), 0, v.dp(10), 0) })
        marge(rond("−10", Vues.GRIS_FOND, Vues.BRUN).apply { textSize = 14f; setOnClickListener { decaler(-10_000) } })
        lJouer = rond("▶", Vues.AMBRE, Vues.BLANC, 60).apply { textSize = 22f; setOnClickListener { basculer() } }
        marge(lJouer, 60)
        marge(rond("+10", Vues.GRIS_FOND, Vues.BRUN).apply { textSize = 14f; setOnClickListener { decaler(10_000) } })
        lVitesse = rond("1×", Vues.GRIS_FOND, Vues.BRUN).apply { textSize = 14f; setOnClickListener { changerVitesse() } }
        marge(lVitesse)
        c.addView(commandes)
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        for ((nom, quoi) in listOf<Pair<String, () -> Unit>>("Texte" to { transcription() }, "Partager" to { partager() },
            "Rappeler" to { rappeler() })) {
            actions.addView(v.petitBouton(nom, quoi).apply { maxLines = 1 }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(v.dp(4), 0, v.dp(4), 0) })
        }
        c.addView(actions)
        return MaterialCardView(this).apply {
            radius = v.dp(24).toFloat(); cardElevation = v.dp(8).toFloat(); strokeWidth = v.dp(1); strokeColor = Vues.TRAIT
            setCardBackgroundColor(Vues.BLANC); visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                .apply { setMargins(v.dp(8), 0, v.dp(8), v.dp(8)) }
            addView(c)
        }
    }

    private fun choisir(l: Historique.Ligne) {
        val f = l.fichier
        if (f == null) {
            AlertDialog.Builder(this).setTitle("Appel non enregistré")
                .setMessage("Cet appel a été décroché, mais l'enregistreur ne tournait pas à ce moment-là (le plus souvent : " +
                    "téléphone sans Wi-Fi après un redémarrage). L'accueil de l'app dit s'il reste quelque chose à régler.")
                .setPositiveButton("Rappeler") { _, _ -> enCours = l; rappeler() }.setNegativeButton("Fermer", null).show()
            return
        }
        if (enCours?.fichier?.chemin == f.chemin && lecteur != null) { basculer(); return }
        lecteur?.release(); lecteur = null
        val m = MediaPlayer()
        try {
            m.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            m.setDataSource(f.chemin); m.prepare()
        } catch (e: Exception) {
            m.release(); Journal.log("appels : lecture impossible de ${File(f.chemin).name} : ${e.message}")
            Toast.makeText(this, "Ce fichier ne peut pas être lu.", Toast.LENGTH_LONG).show(); return
        }
        m.setOnCompletionListener { majJouer(); lBarre.progress = lBarre.max; lPosition.text = lTotal.text }
        lecteur = m; enCours = l
        lTitre.text = l.titre
        lSous.text = listOfNotNull(Instant.ofEpochMilli(l.ms).atZone(zone).format(dateLongue).replaceFirstChar { it.uppercase() },
            l.numero?.let { PhoneNumberUtils.formatNumber(it, "FR") ?: it }.takeIf { it != l.titre }).joinToString(" · ")
        lBarre.max = m.duration; lBarre.progress = 0
        lPosition.text = "0:00"; lTotal.text = Historique.chrono(m.duration)
        panneau.visibility = View.VISIBLE
        demarrer()
    }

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
        m.seekTo(p); lBarre.progress = p; lPosition.text = Historique.chrono(p)
    }

    private fun changerVitesse() {
        vitesse = Historique.vitesseSuivante(vitesse)
        lVitesse.text = Historique.libelleVitesse(vitesse)
        lecteur?.takeIf { it.isPlaying }?.let { it.playbackParams = it.playbackParams.setSpeed(vitesse) }
    }

    private fun majJouer() {
        if (!::lJouer.isInitialized) return
        lJouer.text = if (lecteur?.isPlaying == true) "❚❚" else "▶"
        adaptateur.notifyDataSetChanged()
    }

    private val avancer = object : Runnable {
        override fun run() {
            val m = lecteur ?: return
            if (!glisse) { lBarre.progress = m.currentPosition; lPosition.text = Historique.chrono(m.currentPosition) }
            if (m.isPlaying) ui.postDelayed(this, 250)
        }
    }

    private fun transcription() {
        val f = enCours?.fichier ?: return
        val texte = Synchro.de(this).transcriptions.texte(File(f.chemin))
        val corps = texte.ifBlank { "Pas encore de transcription pour cet appel. Elle se fait sur le téléphone, branché et au repos, puis part au CRM." }
        val vue = ScrollView(this).apply {
            addView(v.texte(corps).apply { setPadding(v.dp(22), v.dp(8), v.dp(22), v.dp(8)); setTextIsSelectable(true) })
        }
        AlertDialog.Builder(this).setTitle(enCours?.titre ?: "Transcription").setView(vue)
            .setPositiveButton("Fermer", null).show()
    }

    private fun partager() {
        val f = enCours?.fichier ?: return
        val uri = try { FileProvider.getUriForFile(this, "$packageName.fichiers", File(f.chemin)) } catch (e: Exception) {
            Journal.log("appels : partage impossible : ${e.message}"); null
        } ?: return
        startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
            type = "audio/ogg"; putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, "Appel ${enCours?.titre ?: ""}".trim())
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }, "Partager l'enregistrement"))
    }

    private fun rappeler() {
        val n = enCours?.numero
        if (n.isNullOrBlank()) { Toast.makeText(this, "Numéro inconnu.", Toast.LENGTH_SHORT).show(); return }
        startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(n))))
    }
}
