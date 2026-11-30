import { decoderInitiativeIa, decoderContexteIa, encoderContexteIa, EN_TETE_CONTEXTE_IA, EN_TETE_IDENTITE_IA, signerIdentiteIa, verifierIdentiteIa } from 'src/engine/core-modules/veridian-ia/utils/identite-ia.util';
import { middlewareIdentiteIa } from 'src/engine/core-modules/veridian-ia/utils/identite-ia.middleware';
import { buildAiTelemetry } from 'src/engine/metadata-modules/ai/ai-models/utils/build-ai-telemetry.util';
import { mapErrorToStreamError, INITIATIVE_UTILISATEUR_REQUISE_CODE, PAS_DE_BRANCHEMENT_CODE } from 'src/engine/metadata-modules/ai/ai-history/utils/map-error-to-stream-error.util';
import { buildWorkflowAgentRunSpec } from 'src/modules/workflow/workflow-executor/workflow-actions/ai-agent/utils/build-workflow-agent-run-spec.util';
import { resolveWorkflowAiAgentInitiative } from 'src/modules/workflow/workflow-executor/workflow-actions/ai-agent/utils/resolve-workflow-ai-agent-initiative.util';
import { WorkflowTriggerType } from 'src/modules/workflow/workflow-trigger/types/workflow-trigger.type';

// VER-278 : chaque appel au modèle dit s'il vient d'un geste (utilisateur) ou d'un déclencheur (automatique).
const SECRET = 'secret-de-test-initiative-ia-32-octets-minimum';
const WS = '38627be0-428f-4924-aa67-4a35884ba7b4';

describe('initiative IA : contrat et défaut fermé', () => {
  it('une initiative absente ou inconnue compte comme automatique', () => {
    expect(decoderInitiativeIa(undefined)).toBe('automatique');
    expect(decoderInitiativeIa('n-importe-quoi')).toBe('automatique');
    expect(decoderContexteIa(Buffer.from(JSON.stringify({ workspaceId: WS, fil: 'f' })).toString('base64url'))?.initiative).toBe('automatique');
  });

  it('une initiative utilisateur traverse l’en-tête de contexte', () => {
    const headers = encoderContexteIa({ workspaceId: WS, initiative: 'utilisateur' });

    expect(decoderContexteIa(headers[EN_TETE_CONTEXTE_IA])?.initiative).toBe('utilisateur');
  });

  it('le claim initiative est signé : une falsification fait échouer la signature', () => {
    const jeton = signerIdentiteIa(SECRET, { workspaceId: WS, hubUserId: 'h', fil: 'f', initiative: 'automatique' });
    const [h, c, s] = jeton.split('.');
    const claims = JSON.parse(Buffer.from(c, 'base64url').toString('utf8'));
    const falsifie = Buffer.from(JSON.stringify({ ...claims, initiative: 'utilisateur' })).toString('base64url');

    expect(verifierIdentiteIa(jeton, SECRET, { workspaceId: WS })).toMatchObject({ ok: true, claims: { initiative: 'automatique' } });
    expect(verifierIdentiteIa(`${h}.${falsifie}.${s}`, SECRET)).toEqual({ ok: false, raison: 'signature fausse' });
  });

  it('un jeton sans claim initiative est refusé par le vérificateur', () => {
    const iat = Math.floor(Date.now() / 1000);
    const claims = { iss: 'veridian-crm', aud: 'https://app.veridian.site/api/ia/v1', workspace_id: WS, hub_user_id: 'h', fil: 'f', iat, exp: iat + 60, jti: 'j' };
    const signe = `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`;
    const { createHmac } = require('crypto');
    const jeton = `${signe}.${createHmac('sha256', SECRET).update(signe).digest('base64url')}`;

    expect(verifierIdentiteIa(jeton, SECRET)).toEqual({ ok: false, raison: 'initiative absente ou inconnue' });
  });

  it('le middleware signe l’initiative portée par le contexte', async () => {
    process.env.VERIDIAN_IA_IDENTITE_SECRET = SECRET;
    const contexte = encoderContexteIa({ workspaceId: WS, initiative: 'utilisateur' });
    const mw = middlewareIdentiteIa('veridian');
    const out = await mw.transformParams!({ type: 'generate', params: { headers: { ...contexte } } } as never);
    const jeton = (out as { headers: Record<string, string> }).headers[EN_TETE_IDENTITE_IA];

    expect(verifierIdentiteIa(jeton, SECRET)).toMatchObject({ ok: true, claims: { initiative: 'utilisateur' } });
  });

  it('l’appel de tour porte l’initiative jusqu’à l’en-tête', () => {
    const { headers } = buildAiTelemetry({ functionId: 'agent-execution', workspaceId: WS, initiative: 'utilisateur' });

    expect(decoderContexteIa(headers[EN_TETE_CONTEXTE_IA])?.initiative).toBe('utilisateur');
    const auto = buildAiTelemetry({ functionId: 'agent-execution', workspaceId: WS, initiative: 'automatique' });

    expect(decoderContexteIa(auto.headers[EN_TETE_CONTEXTE_IA])?.initiative).toBe('automatique');
  });

  it('un workflow lancé à la main est un geste, les autres déclencheurs ne le sont pas', () => {
    expect(resolveWorkflowAiAgentInitiative(WorkflowTriggerType.MANUAL)).toBe('utilisateur');
    expect(resolveWorkflowAiAgentInitiative(WorkflowTriggerType.DATABASE_EVENT)).toBe('automatique');
    expect(resolveWorkflowAiAgentInitiative(WorkflowTriggerType.CRON)).toBe('automatique');
    expect(resolveWorkflowAiAgentInitiative(WorkflowTriggerType.WEBHOOK)).toBe('automatique');
    expect(resolveWorkflowAiAgentInitiative(null)).toBe('automatique');
  });

  it('la spec de run emporte l’initiative choisie par son producteur', () => {
    const step = { id: 's1', name: 'Étape', settings: { input: { agentId: 'a1', prompt: 'x' } } } as never;

    expect(buildWorkflowAgentRunSpec({ step, applicationId: 'app', initiative: 'automatique' }).initiative).toBe('automatique');
    expect(buildWorkflowAgentRunSpec({ step, applicationId: 'app', initiative: 'utilisateur' }).initiative).toBe('utilisateur');
  });

  it('pas_de_branchement du Hub garde son code, même si Twenty réécrit le statut en 400', () => {
    const sansIA = Object.assign(new Error('Bad Request'), { statusCode: 400, responseBody: '{"error":{"code":"pas_de_branchement"}}' });

    expect(mapErrorToStreamError(sansIA).code).toBe(PAS_DE_BRANCHEMENT_CODE);
    expect(PAS_DE_BRANCHEMENT_CODE).toBe('pas_de_branchement');
  });

  it('le refus 403 du Hub devient un code dédié avec son message, les autres erreurs restent génériques', () => {
    const refus = Object.assign(new Error('Forbidden'), { statusCode: 403, responseBody: '{"error":"initiative_utilisateur_requise"}' });

    expect(mapErrorToStreamError(refus)).toEqual({ code: INITIATIVE_UTILISATEUR_REQUISE_CODE, message: "Cette action automatique demande une clé d'API." });
    const autre403 = Object.assign(new Error('Forbidden'), { statusCode: 403, responseBody: '{"error":"hub_refuse"}' });

    expect(mapErrorToStreamError(autre403).code).toBe('STREAM_EXECUTION_FAILED');
    const refusSansCode = Object.assign(new Error('initiative_utilisateur_requise'), { statusCode: 500 });

    expect(mapErrorToStreamError(refusSansCode).code).toBe('STREAM_EXECUTION_FAILED');
  });
});
