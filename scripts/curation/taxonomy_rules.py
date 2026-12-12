"""Conservative reading suggestions for source-linked EN/IT synopses.

Rules are about the object of enquiry. No input title, disciplinary topic or
eligibility decision is considered. Numbered sentences refer only to the
published paraphrase. No statistical confidence is asserted.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

LABELS = {
    'aetiology': 'Eziologia', 'diagnosis': 'Diagnosi', 'screening': 'Screening',
    'therapy': 'Terapia', 'prognosis': 'Prognosi', 'prevention': 'Prevenzione',
}


def sentences(text):
    return re.split(r'(?<=[.!?])\s+', text.strip())


def normalise(value):
    s = unicodedata.normalize("NFKD", value.casefold())
    s = ''.join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def has(pattern, text):
    return bool(re.search(r'\b(?:' + pattern + r')\b', text))


@dataclass(frozen=True)
class Claim:
    code: str
    reason: str
    lines: tuple[int, ...]


def material_claims(text):
    parts = [normalise(s) for s in sentences(text)]
    whole = ' '.join(parts)
    criminal = r'(?:mafi\w*|ndrangheta|camorra|yakuza|organi[sz]ed crim\w*|anti mafia|criminal (?:networks?|groups?|infiltration|control|involvement|firms?|organis\w+|participation|entry|influence)|crimin(?:e|alita) organizzat\w*|infiltrazion\w* criminal\w*|criminally connected|racketeering)'
    legal = r'(?:firms?|compan(?:y|ies)|enterprises?|business\w*|industr\w+|ports?|markets?|banks?|public (?:procurement|contracts?|funds)|local governments?|municipalit\w*|councils?|agricultural (?:assets|land)|logistics|casinos?|legal economy|construction|imprese?|impresa|aziend\w+|societa|mercat\w+|appalti|comun[ei]|porti|economia legale)'
    windows = [' '.join(parts[i:i+2]) for i in range(len(parts))]
    if not any(has(criminal, w) and has(legal, w) for w in windows):
        return []
    if has(r'(?:classif\w*|screen\w*) (?:of )?(?:research|abstracts|publications|articles|papers|literature|studies)|unseen (?:abstracts|articles|papers)|systematic review screening', whole):
        return []
    def deferred(t):
        return has(r'cannot|without|did not|does not|not yet|not tested|not evaluated|not validated|no out of sample|no validation|future|could|yet to|remains? (?:necessary|needed|to be)|still needed|should|non (?:testato|validato|ancora verificato)', t)
    claims = []
    for no, sentence in enumerate(parts, 1):
        # Exclude non-claims and reported gaps. Background, policy calls and
        # hypothetical applications must not create even a secondary label.
        segments = re.split(r'\b(?:policy implications|future research|further research|implicazioni di policy|raccomanda di|suggests? that future|recommends?|calls for|could be used|may be used|could help)\b', sentence)
        s = segments[0].strip()
        if not s or deferred(s) or has(r'does not|do not|did not|without (?:examining|testing|evaluating|measuring)|no evidence (?:on|of)|non (?:esamina|analizza|studia|valuta)|not (?:tested|assessed|evaluated)|should (?:test|evaluate|assess)|literature screening|screening of (?:papers|abstracts|publications|articles)', s):
            continue
        if not has(r'(?:examin\w*|studi\w+|analys\w+|analyz\w+|ask\w*|distinguish\w*|test\w*|evaluat\w*|compar\w*|modell?\w*|forecast\w*|assess\w*|estimat\w*|identif\w+|describ\w*|document\w*|measure\w*|investigat\w*|develop\w*|predict\w+|review\w+|focus\w*|show\w*|reports?|finds?|link\w*|explor\w*|demonstrat\w*|argue\w*|explain\w*|validat\w+|build\w*|studia\w*|analizz\w+|esamin\w*|valut\w*|misur\w*|descriv\w*|confront\w*|preved\w*|stima\w*|indag\w+|ricostru\w+|spieg\w+|verific\w+|svilupp\w+|mostra\w*)', s):
            continue

        def add(category, reason, *other):
            if not any(c.code == category for c in claims):
                claims.append(Claim(category, reason, tuple(sorted({no, *other}))))

        procedure = has(r'(?:classifi(?:er|ers|cation model)|machine learning|predictive (?:tool|model)|prediction model|predictor|screening (?:tool|algorithm|procedure|model)|detection (?:tool|algorithm|model)|algoritm\w+|modello predittivo|procedura di screening)', s)
        if procedure and has(r'infiltrat\w*|infiltrazion\w+|mafia linked|criminal (?:ties|connections?|firms?)|mafia firms?', s):
            test = next((i for i, t in enumerate(parts, 1) if abs(i-no) <= 1
                         and has(r'out of sample|held out|unseen|previously (?:unknown|unrecognised|unrecognized|undetected)|before (?:formal )?identification|fuori campione|non ancora (?:identificat\w+|not\w*)|prima del riconoscimento', t)
                         and not deferred(t)), None)
            if test:
                add('screening', 'La procedura mira a individuare casi ancora ignoti o valuta il riconoscimento su osservazioni esterne al campione.', test)

        if (has(r'after (?:formal )?(?:detection|identification|confiscation|seizure|judicial administration)|post (?:identification|confiscation|seizure)|following (?:confiscation|detection|seizure)|already identified|dopo (?:la |il |l )?(?:confisca|sequestro|individuazione|identificazione)|gia identificate', s)
                and has(r'(?:subsequent |long term |future )?(?:survival|recurrence|recidivism|reoffending|relapse|reinfiltration|recoverability|trajectories|trajectory|time to failure|sopravvivenza|recidiva|recuperabilita|reinfiltrazione|traiettori\w+)', s)):
            add('prognosis', 'L’esito studiato è il percorso dell’impresa o il rischio di recidiva dopo l’identificazione del caso.')

        if (has(r'judicial (?:control|administration)|seizure|seized|confiscat\w+|business remediation|asset reassignment|amministrazione giudiziaria|controllo giudiziario|sequestr\w+|confisc\w*|bonifica aziendale', s)
                and has(r'business continuity|continuity preserving|business remediation|reassignment|recovery of (?:the )?(?:affected |seized |confiscated )?(?:companies|firms|businesses)|rehabilitat\w+|reuse|regeneration|break\w* (?:mafia|criminal) control|disrupt\w* (?:established )?(?:mafia|criminal)|weaken\w* criminal|bonifica|continuita aziendale|riutilizzo|risanamento|recupero (?:di|delle|dell)\w*', s)
                and not has(r'spillover\w*|neighbouring|competitors|peer effects|imprese concorrenti',s)):
            add('therapy', 'Il lavoro esamina come interrompere un controllo già instaurato o recuperare attività e beni interessati dalla misura.')

        instrument = has(r'(?:prevent\w*|deterren\w*|safeguards?|due diligence|vetting|barriers?|vettin\w*|controlli preventivi|prevenz\w+|misure preventive|presidi)', s)
        if instrument and has(r'evaluat\w*|test\w*|studi\w*|assess\w*|review\w+|valut\w*|analizz\w*', s):
            target = next((i for i, t in enumerate(parts, 1) if i in (no, no+1)
                           and has(r'before (?:criminal |mafia )?entry|prevent(?:ing)? (?:criminal |mafia )?(?:entry|infiltration)|reduce\w* (?:firms |business )?vulnerabilit\w+|(?:measures|interventions|controls) (?:aimed at|targeting|against) .*access to lawful|ridur\w* (?:la )?vulnerabilita|prima dell ingresso|impedire (?:l )?(?:ingresso|infiltrazione)', t)
                           and not deferred(t) and not has(r'recommend\w*|implications|non esamina', t)),None)
            if target and not has(r'supplier access|contract allocation|business remediation|judicial administration|already infiltrated',s):
                add('prevention', 'La sintesi descrive lo studio di una misura che limita le opportunità di ingresso in attività lecite.', target)

        if not procedure and (
            has(r'(?:why|how|perche|come) (?:and how |and why )?(?:the )?(?:organi[sz]ed crime|criminal (?:actors|groups|organisations|organizations|networks)|mafia\w*|le mafie|la mafia|la criminalita organizzata) (?:groups )?(?:infiltrat\w*|expand\w*|enter\w*|gain\w*|exercise\w* influence|structure control|si infiltr\w*|entr\w*|penetr\w*|acced\w*)', s)
            or has(r'(?:motives|incentives|reasons|drivers|determinants|causes|mechanisms|conditions|pathways|risk factors) (?:for|of|behind|associated with|facilitating|explaining) (?:the )?(?:organi[sz]ed crime |mafia |criminal )?(?:infiltrat\w*|entry|penetration|takeover|market entry|participation)', s)
            or has(r'(?:whether|how) .{1,110}(?:facilitat\w+|increas\w+|enabl\w+|lead\w* to|explain\w+|affect\w*) (?:the )?(?:risk of )?(?:organi[sz]ed crime |mafia |criminal )?(?:entry|infiltration|takeover)', s)
            or has(r'infiltration (?:through|via|techniques|motives)|how mafia actors gain access|how the mafia exercises influence|influence in legitimate industries through|conditions (?:for|associated with) entry|fattori (?:di rischio|che (?:favoriscono|spiegano)) (?:per )?(?:l )?infiltrazione|cause dell infiltrazione|meccanismi (?:di|dell) infiltrazione',s)):
            add('aetiology', 'La domanda riguarda le condizioni, le motivazioni o i meccanismi con cui un interesse criminale entra o si radica nell’economia legale.')

        if (has(r'compar\w+|describ\w*|distinguish\w*|document\w*|characteris\w+|characteriz\w+|examin\w*|assess\w*|measur\w*|analys\w+|profiles?|confront\w+|descriv\w+|analizz\w+',s)
                and has(r'(?:known |identified |connected |infiltrated |mafia |criminally linked |mafia connected |criminally connected |mafia controlled )(?:firms?|businesses|companies|enterprises)|(?:forms|scale|patterns|extent|character|nature) of (?:their |organi[sz]ed |mafia |criminal )*(?:involvement|influence|infiltration|participation) in (?:legitimate|lawful|legal)|organi[sz]ed crime (?:influence|involvement) in (?:legitimate|lawful|legal|profit making)|(?:imprese|aziende) (?:infiltrate|mafiose|gia identificate)', s)
                and not has(r'spillover\w*|peers|neighbouring|effects on|effect on|causes of|determinants|recovery|judicial|confiscat\w+|trajectory|survival|recurrence|predict\w*|competitors|non mafia connected', s)
                and (has(r'characteristics|character|structure|features|patterns|profile\w*|indicators|practices|forms|extent|scale|ratios|balance sheet|reported presence|involvement in legitimate|caratteristiche|indicatori|bilanci|profili',s))):
            add('diagnosis', 'La sintesi descrive caratteristiche e forme osservate del coinvolgimento criminale. Manca una prova di riconoscimento su casi ancora ignoti.')

        if (has(r'spillover\w*|peer effects|effects on (?:competitors|neighbou\w+)|ricadute (?:su|sulle) (?:altre )?imprese',s)
                or has(r'(?:dissolution|dismissal|dissolved|scioglimento)',s) and has(r'violence|bureaucrat\w*|violenza',s)
                or has(r'(?:legality rating|legality certification)',s) and has(r'performance|contract allocation|contract execution',s)):
            add('outside_framework', 'L’esito principale riguarda conseguenze economiche o istituzionali più ampie. La sintesi non documenta una delle sei funzioni come contributo principale.')
    return claims


def classify(text):
    """Return no scientific coding. Independently argued secondary roles only."""
    found = material_claims(text)
    if not found:
        return ('insufficient_evidence', None, [], 'La sintesi non distingue il contributo principale dalle possibili applicazioni. Serve il testo della fonte.', [], 'await_source')
    primary, *others = found
    lines = sorted({n for claim in found for n in claim.lines})
    if others:
        parts = sentences(text)
        if (len(others) != 1 or any(c.code == 'outside_framework' for c in found)
                or max(primary.lines) >= min(others[0].lines)
                or not has(r'(?:also|separately|second (?:study|analysis)|in addition|inoltre|seconda analisi|secondo studio)', normalise(parts[others[0].lines[0]-1]))):
            return ('conflict', None, [], 'La sintesi sostiene più letture senza stabilire una priorità fra ' + ' e '.join(LABELS.get(c.code,'un contributo esterno alla tassonomia') for c in found) + '.', lines, 'exception')
    status = 'outside_framework' if primary.code == 'outside_framework' else 'proposed'
    reason = primary.reason
    if others:
        reason += ' Come contributo secondario emerge ' + LABELS[others[0].code] + '. ' + others[0].reason
    return (status, primary.code if status == 'proposed' else None, [c.code for c in others], reason, lines, 'routine')
