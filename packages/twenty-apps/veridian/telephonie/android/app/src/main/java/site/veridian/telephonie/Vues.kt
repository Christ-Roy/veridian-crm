package site.veridian.telephonie

import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.RadioGroup
import android.widget.ScrollView
import android.widget.TextView
import com.google.android.material.button.MaterialButton
import com.google.android.material.card.MaterialCardView
import com.google.android.material.radiobutton.MaterialRadioButton
import com.google.android.material.switchmaterial.SwitchMaterial

/**
 * Le langage visuel de l'app, en Material 3 (Views) : fond crème, ambre de la marque, cartes, puces d'état, boutons
 * pleins. Tous les écrans passent par ici, pour qu'ils se ressemblent. Aucune logique métier.
 */
class Vues(private val ctx: Context) {
    fun dp(v: Int): Int = (v * ctx.resources.displayMetrics.density).toInt()
    private fun dpf(v: Float) = v * ctx.resources.displayMetrics.density

    /** Une page défilante, vide ; l'écran la remplit avec `ajouter`. */
    fun page(): Pair<ScrollView, LinearLayout> {
        val colonne = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(20), dp(16), dp(40))
        }
        val defilement = ScrollView(ctx).apply {
            setBackgroundColor(FOND)
            // Android 15 et plus (targetSdk 36) : l'écran passe sous la barre d'état. Cette marge garde le titre visible.
            fitsSystemWindows = true
            isFillViewport = true
            addView(colonne, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        return defilement to colonne
    }

    fun titre(t: String): TextView = TextView(ctx).apply {
        text = t; textSize = 26f; setTextColor(BRUN); setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(4), 0, dp(4))
    }

    fun section(t: String): TextView = TextView(ctx).apply {
        text = t; textSize = 14f; setTextColor(AMBRE); setTypeface(typeface, Typeface.BOLD)
        setPadding(dp(4), dp(22), 0, dp(8))
    }

    fun texte(t: String, petit: Boolean = false, gris: Boolean = false, gras: Boolean = false): TextView = TextView(ctx).apply {
        text = t; textSize = if (petit) 14f else 16f
        setTextColor(if (gris) GRIS else BRUN)
        if (gras) setTypeface(typeface, Typeface.BOLD)
        setLineSpacing(dpf(2f), 1f)
        setPadding(0, dp(2), 0, dp(2))
    }

    /** Une carte aux bords doux, ajoutée à `racine` ; son contenu s'ajoute dans le LinearLayout retourné. */
    fun carte(racine: LinearLayout, fond: Int = BLANC, rayon: Int = 20): LinearLayout {
        val conteneur = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(20), dp(18), dp(20), dp(18)) }
        racine.addView(MaterialCardView(ctx).apply {
            radius = dpf(rayon.toFloat()); cardElevation = 0f; strokeWidth = dp(1); strokeColor = TRAIT
            setCardBackgroundColor(fond)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                .apply { setMargins(0, dp(12), 0, 0) }
            addView(conteneur)
        })
        return conteneur
    }

    /** Bouton plein, couleur de la marque, pleine largeur. */
    fun bouton(t: String, plein: Boolean = true, action: () -> Unit): MaterialButton {
        val b = if (plein) MaterialButton(ctx) else MaterialButton(ctx, null, com.google.android.material.R.attr.materialButtonOutlinedStyle)
        return b.apply {
            text = t; isAllCaps = false; textSize = 16f; minHeight = dp(52); cornerRadius = dp(16)
            setTypeface(typeface, Typeface.BOLD)
            if (plein) { setBackgroundColor(AMBRE); setTextColor(BLANC) }
            else { setTextColor(AMBRE); strokeColor = android.content.res.ColorStateList.valueOf(AMBRE) }
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                .apply { setMargins(0, dp(10), 0, 0) }
            setOnClickListener { action() }
        }
    }

    /** Petit bouton discret, à côté d'un texte (pas pleine largeur). */
    fun petitBouton(t: String, action: () -> Unit): MaterialButton =
        MaterialButton(ctx, null, com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
            text = t; isAllCaps = false; textSize = 14f; minHeight = dp(40); cornerRadius = dp(12)
            setTextColor(AMBRE); strokeColor = android.content.res.ColorStateList.valueOf(AMBRE)
            setOnClickListener { action() }
        }

    /** Puce d'état : pastille colorée à texte court (« ✓ », « À régler », « Actif »). */
    fun puce(t: String, fond: Int, texteCouleur: Int): TextView = TextView(ctx).apply {
        text = t; textSize = 13f; setTextColor(texteCouleur); setTypeface(typeface, Typeface.BOLD)
        setPadding(dp(10), dp(4), dp(10), dp(4))
        background = GradientDrawable().apply { cornerRadius = dpf(50f); setColor(fond) }
        gravity = Gravity.CENTER
    }

    /** Pastille ronde : lettre d'un contact, ou bouton du lecteur. */
    fun rond(t: String, fondCouleur: Int, texteCouleur: Int, taille: Int = 44): TextView = TextView(ctx).apply {
        text = t; gravity = Gravity.CENTER; setTextColor(texteCouleur); textSize = 16f; setTypeface(typeface, Typeface.BOLD)
        background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(fondCouleur) }
        layoutParams = LinearLayout.LayoutParams(dp(taille), dp(taille))
        minWidth = dp(taille); minHeight = dp(taille)
    }

    /** Ligne « texte à gauche, valeur ou action à droite ». */
    fun ligne(gauche: View, droite: View?): LinearLayout = LinearLayout(ctx).apply {
        orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
        addView(gauche, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        droite?.let { addView(it, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            .apply { setMargins(dp(12), 0, 0, 0) }) }
    }

    /** Interrupteur : coche posée AVANT le listener, sinon la pose déclencherait l'action. */
    fun interrupteur(t: String, coche: Boolean, actif: Boolean = true, action: (Boolean) -> Unit): SwitchMaterial =
        SwitchMaterial(ctx).apply {
            text = t; textSize = 16f; setTextColor(BRUN); isChecked = coche; isEnabled = actif
            setPadding(0, dp(6), 0, dp(6))
            setOnCheckedChangeListener { _, v -> action(v) }
        }

    /** Un choix parmi quelques-uns, tous visibles : une ligne par possibilité, celle qui vaut est cochée. */
    fun <T> choix(possibles: List<Pair<T, String>>, valeur: T, actif: Boolean = true, action: (T) -> Unit): RadioGroup = RadioGroup(ctx).apply {
        for ((i, p) in possibles.withIndex()) addView(MaterialRadioButton(ctx).apply {
            id = i + 1; text = p.second; textSize = 16f; isEnabled = actif
            setTextColor(if (actif || p.first == valeur) BRUN else GRIS)
            buttonTintList = android.content.res.ColorStateList(arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf()), intArrayOf(GRIS, AMBRE))
            minHeight = dp(48)
        }, RadioGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        check(possibles.indexOfFirst { it.first == valeur } + 1)
        setOnCheckedChangeListener { _, id -> possibles.getOrNull(id - 1)?.let { action(it.first) } }
    }

    fun champ(indice: String, valeur: String, motDePasse: Boolean): EditText = EditText(ctx).apply {
        hint = indice; setText(valeur); isSingleLine = true; textSize = 16f
        setTextColor(BRUN); setHintTextColor(GRIS)
        setPadding(dp(14), dp(12), dp(14), dp(12))
        background = GradientDrawable().apply { cornerRadius = dpf(14f); setColor(FOND); setStroke(dp(1), TRAIT) }
        inputType = if (motDePasse) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            .apply { setMargins(0, dp(10), 0, 0) }
    }

    /** Espace vertical entre deux blocs. */
    fun espace(h: Int = 8): View = View(ctx).apply { layoutParams = LinearLayout.LayoutParams(1, dp(h)) }

    companion object {
        val FOND = 0xFFFBF7EE.toInt()
        val BLANC = 0xFFFFFFFF.toInt()
        val AMBRE = 0xFF8A5A12.toInt()
        val BRUN = 0xFF2B1D0A.toInt()
        val GRIS = 0xFF6B5E4B.toInt()
        val TRAIT = 0xFFE7DCC6.toInt()
        val VERT = 0xFF1E6B34.toInt()
        val VERT_FOND = 0xFFE3F2E6.toInt()
        val ORANGE = 0xFF8A4300.toInt()
        val ORANGE_FOND = 0xFFFDE9CF.toInt()
        val GRIS_FOND = 0xFFF1ECE2.toInt()
    }
}
