package site.veridian.telephonie

import android.Manifest
import android.os.Build
import site.veridian.telephonie.contrat.MiseAJour

/**
 * L'édition installée, dite par son seul identifiant d'application. L'édition client ne lit ni SMS, ni MMS, ni notifications,
 * ni messagerie vocale, par aucune voie (le shell du téléphone compris) : c'est ce que promet son manifeste à Google.
 */
object Edition {
    val courante = MiseAJour.Edition.de(BuildConfig.APPLICATION_ID)
    val sms get() = courante.sms

    fun selon(complete: String, client: String) = if (sms) complete else client

    /** Les autorisations demandées à l'écran : celles du manifeste de cette édition. */
    val permissions: List<String> = listOfNotNull(Manifest.permission.READ_CALL_LOG,
        Manifest.permission.READ_SMS.takeIf { sms }, Manifest.permission.RECEIVE_SMS.takeIf { sms }, Manifest.permission.RECEIVE_MMS.takeIf { sms },
        Manifest.permission.READ_CONTACTS, Manifest.permission.READ_PHONE_STATE,
        Manifest.permission.POST_NOTIFICATIONS.takeIf { Build.VERSION.SDK_INT >= 33 })

    fun lit(flux: Synchro.Flux) = sms || flux == Synchro.Flux.APPELS
}
