package site.veridian.telephonie

import org.json.JSONArray
import org.json.JSONObject
import site.veridian.telephonie.contrat.Contrat
import site.veridian.telephonie.contrat.Effacement
import java.io.File

/**
 * « Effacer » : le téléphone tout de suite, le CRM dès qu'il répond. Les demandes restent sur le disque jusqu'à ce que la
 * fiche ait été relue sans ce son ni ce texte ; les appels effacés sont retenus pour ne pas s'afficher « non enregistré ».
 */
class Effacements(private val base: Base, private val reglages: Reglages, private val transcriptions: Transcriptions) {

    @Synchronized
    fun demander(audio: File) {
        val stem = audio.nameWithoutExtension
        val d = Effacement.Demande(stem, reglages.url ?: "", System.currentTimeMillis(), Effacement.empreinte(transcriptions.texte(audio)))
        // La demande d'abord : une app arrêtée au milieu reprend l'effacement au lieu de l'oublier.
        ecrire(lire().filterNot { it.stem == stem } + d)
        base.ecrire(EFFACES, JSONArray((effaces() + stem).toList()).toString())
        base.oublierFichier(stem)
        local(stem)
        Journal.log("enregistrement effacé du téléphone, à la demande")
    }

    private fun local(stem: String) {
        transcriptions.retirer(stem)
        for (dossier in listOf(reglages.dossierEnregistrements, transcriptions.dossier))
            dossier.listFiles { f -> f.isFile && f.name.startsWith("$stem.") }?.forEach { it.delete() }
    }

    fun effaces(): Set<String> = try {
        base.lire(EFFACES)?.let { JSONArray(it) }?.let { a -> (0 until a.length()).mapTo(LinkedHashSet()) { a.getString(it) } } ?: emptySet()
    } catch (_: Exception) { emptySet() }

    /** Heures de début des appels effacés. */
    fun debuts(): List<Long> = effaces().mapNotNull { Contrat.lireNomJemrec(it)?.first }

    /** À chaque suivi du CRM. Un refus ou une coupure laisse la demande, reprise au tour suivant. */
    @Synchronized
    fun appliquer(tw: Twenty) {
        val demandes = lire()
        if (demandes.isEmpty()) return
        val gardees = demandes.filter { d ->
            if (d.crm != reglages.url) return@filter false  // un autre CRM : cette fiche n'y est pas
            local(d.stem)  // une transcription en cours a pu finir après l'effacement
            try {
                val filtre = Effacement.filtre(d, reglages.appareil) ?: return@filter false
                val retraits = Effacement.retraits(d, tw.toutLister("appels", filtre))
                for ((id, champs) in retraits) tw.modifier("appels", id, champs)
                if (retraits.isNotEmpty()) Journal.log("enregistrement effacé du CRM (${retraits.size} fiche)")
                !Effacement.finie(d, System.currentTimeMillis(), retraits.isNotEmpty())
            } catch (e: Refus) { Journal.log("effacement refusé par le CRM, repris plus tard : ${e.message}"); true }
        }
        if (gardees != demandes) ecrire(gardees)
    }

    private fun lire(): List<Effacement.Demande> = try {
        base.lire(DEMANDES)?.let { JSONArray(it) }?.let { a -> (0 until a.length()).map { i ->
            a.getJSONObject(i).let { Effacement.Demande(it.getString("stem"), it.getString("crm"), it.getLong("le"), it.optString("empreinte").ifEmpty { null }) } } } ?: emptyList()
    } catch (_: Exception) { emptyList() }

    private fun ecrire(l: List<Effacement.Demande>) = base.ecrire(DEMANDES, JSONArray().also { a ->
        l.forEach { a.put(JSONObject().put("stem", it.stem).put("crm", it.crm).put("le", it.le).put("empreinte", it.empreinte ?: "")) } }.toString())

    companion object { private const val DEMANDES = "effacements"; private const val EFFACES = "effaces" }
}
