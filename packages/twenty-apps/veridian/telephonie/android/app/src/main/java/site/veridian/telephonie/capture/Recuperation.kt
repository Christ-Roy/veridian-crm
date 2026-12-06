package site.veridian.telephonie.capture

import android.content.Context
import site.veridian.telephonie.Journal
import java.io.File
import java.io.FileOutputStream
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.concurrent.Executors

/**
 * Rapatrie les enregistrements du démon dans le dossier de l'app, en Ogg Opus, puis les efface côté démon.
 *
 * Ordre, qui ne change pas : copie complète (longueur vérifiée) → conversion dans un fichier provisoire → rangement
 * sous son nom définitif → seulement alors suppression côté démon. Un échec à n'importe quelle étape laisse le fichier
 * au démon pour la prochaine passe. Une seule passe à la fois (un seul fil).
 */
object Recuperation {
    val PARIS: ZoneId = ZoneId.of("Europe/Paris")
    private val HORODATAGE = DateTimeFormatter.ofPattern("yyyyMMdd_HHmmss").withZone(PARIS)
    private val NOM_DAT = Regex("telephonie_rec_(\\d{1,15})([A-Za-z0-9_.-]*)\\.dat")
    private val fil = Executors.newSingleThreadExecutor { r -> Thread(r, "recuperation").apply { isDaemon = true } }

    /**
     * Le radical du fichier rangé pour un .dat du démon, sans extension. `telephonie_rec_<ms>_in.dat` devient
     * `AAAAMMJJ_HHMMSS_in` (heure de Paris), le nom que [site.veridian.telephonie.contrat.Contrat.lireNomJemrec] lit.
     * Une étiquette de plus (appel rejoint, appel par une messagerie) reste visible dans le nom, et ce nom ne
     * s'associe pas à un appel du journal. Null si ce n'est pas un enregistrement du démon.
     */
    fun radical(nomDat: String): String? {
        val m = NOM_DAT.matchEntire(nomDat) ?: return null
        return HORODATAGE.format(Instant.ofEpochMilli(m.groupValues[1].toLong())) + m.groupValues[2]
    }

    class Bilan(val rapatries: Int, val dejaLa: Int, val echecs: Int)

    /** Une passe complète, bloquante : à appeler hors du fil principal. Une seule à la fois (appelants concurrents). */
    @Synchronized
    fun vider(ctx: Context, dossier: File): Bilan {
        dossier.mkdirs()
        val noms = when (val liste = DaemonClient.liste(ctx)) {
            is Lecture.Ok -> liste.valeur
            // Un démon qui ne répond pas n'est pas une erreur : JemRec enregistre peut-être, ou rien n'est encore lancé.
            is Lecture.NonAbouti -> return Bilan(0, 0, 0)
            is Lecture.Echec -> {
                Journal.log("enregistrements : ${liste.raison}")
                return Bilan(0, 0, 1)
            }
        }
        var rapatries = 0
        var dejaLa = 0
        var echecs = 0
        for (nom in noms) {
            val radical = radical(nom) ?: continue
            val cible = File(dossier, "$radical.ogg")
            val copie = File(dossier, "$radical.dat.part")
            val provisoire = File(dossier, "$radical.ogg.part")
            when (val lu = DaemonClient.recupere(ctx, nom, copie)) {
                is Lecture.NonAbouti -> { echecs++; Journal.log("enregistrement $nom : copie non confirmée (${lu.raison})"); break }
                is Lecture.Echec -> { echecs++; Journal.log("enregistrement $nom : ${lu.raison}"); continue }
                is Lecture.Ok -> Unit
            }
            val paquets = try {
                copie.inputStream().buffered().use { entree ->
                    FileOutputStream(provisoire).buffered().use { sortie -> DatVersOgg.convertir(entree, sortie) }
                }
            } catch (e: Exception) {
                copie.delete(); provisoire.delete(); echecs++
                Journal.erreur("enregistrement $nom : conversion impossible", e)
                continue
            }
            copie.delete()
            if (paquets == 0) {
                // Rien de sonore : rien à garder. Effacé côté démon, puisque le fichier ne vaut rien.
                provisoire.delete()
                effacerCoteDemon(ctx, nom)
                continue
            }
            if (cible.exists()) {
                val identique = cible.readBytes().contentEquals(provisoire.readBytes())
                provisoire.delete()
                if (!identique) {
                    // Deux enregistrements à la même seconde et de même sens : aucun n'est écrasé, le démon garde le sien.
                    echecs++
                    Journal.log("enregistrement $nom : un fichier différent porte déjà le nom ${cible.name}, gardé au démon")
                    continue
                }
                dejaLa++
            } else {
                if (!provisoire.renameTo(cible)) {
                    provisoire.delete(); echecs++
                    Journal.log("enregistrement $nom : rangement impossible")
                    continue
                }
                rapatries++
            }
            // Seulement une fois le fichier rangé à l'app.
            effacerCoteDemon(ctx, nom)
        }
        return Bilan(rapatries, dejaLa, echecs)
    }

    private fun effacerCoteDemon(ctx: Context, nom: String) {
        when (val d = DaemonClient.supprime(ctx, nom)) {
            is Lecture.Ok -> Unit
            is Lecture.Echec -> Journal.log("enregistrement $nom rangé, non effacé au démon : ${d.raison}")
            is Lecture.NonAbouti -> Journal.log("enregistrement $nom rangé, non effacé au démon : ${d.raison}")
        }
    }

    /** En arrière-plan : une passe à la fois, et une seule trace si quelque chose a bougé. */
    fun lancer(ctx: Context, dossier: File, origine: String) {
        val appli = ctx.applicationContext
        fil.execute {
            try {
                val bilan = vider(appli, dossier)
                if (bilan.rapatries + bilan.dejaLa + bilan.echecs > 0) {
                    Journal.log("enregistrements ($origine) : ${bilan.rapatries} rapatrié(s), ${bilan.dejaLa} déjà là, ${bilan.echecs} en échec")
                }
            } catch (e: Exception) {
                Journal.erreur("enregistrements ($origine)", e)
            }
        }
    }
}
