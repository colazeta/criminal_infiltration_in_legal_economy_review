# Statistiche giornaliere della ricerca

Questa pagina spiega quali numeri vengono raccolti dalla sorveglianza accademica
quotidiana, come vengono calcolati e che cosa **non** possono dimostrare. La
[pagina pubblica delle statistiche](https://colazeta.github.io/criminal_infiltration_in_legal_economy_review/stats.html)
mostra i dati aggregati della ricerca. Il [registro provvisorio](paper-register.md)
espone separatamente i soli campi bibliografici autorizzati.

Il monitor verifica la presenza del batch programmato per l’ultima data
conclusa a Roma. Un esito parziale o fallito documenta un tentativo. Un
batch straordinario non sostituisce quello programmato. I giorni precedenti
restano nel calendario e il giorno in corso può essere ancora aperto. Il solo
identificativo giornaliero non distingue le due finestre di ricerca. Per
verificarle occorrono i rispettivi checkpoint e i risultati delle query.

## A quale domanda rispondono?

Le statistiche servono a capire:

1. se la ricerca quotidiana è stata eseguita correttamente;
2. quanti risultati ha dovuto esaminare;
3. quante occorrenze ripetute sono state ricondotte allo stesso risultato;
4. quanti risultati erano già conosciuti;
5. quanti nuovi candidati sono entrati nella coda di revisione umana;
6. quale fonte ha aggiunto candidati che l'altra non aveva trovato.

Non misurano direttamente la qualità scientifica del corpus. Un nuovo candidato
non è ancora un paper eleggibile e un paper eleggibile non è automaticamente
pubblicato.

## Come circolano i dati

```mermaid
flowchart TD
    A["Ricerca quotidiana"] --> B["Commento aggregato nel ledger #30"]
    B --> C["Validazione dello schema e dell'autore"]
    C --> D["JSON pubblico senza metadati dei candidati"]
    D --> E["Pagina statistiche GitHub Pages"]
```

Il [ledger GitHub #30](https://github.com/colazeta/criminal_infiltration_in_legal_economy_review/issues/30)
contiene un commento strutturato per ogni batch `ACADEMIC-YYYY-MM-DD`. La
pubblicazione giornaliera accetta soltanto commenti dell'autore autorizzato e
conformi a [`schema/surveillance-run.schema.json`](../../schema/surveillance-run.schema.json).
Le nuove finestre usano il contratto run v3 e il marker `<!-- surveillance-run:v3 -->`;
v1/v2 restano storico immutabile con la propria provenance. La versione dello
schema del run è distinta dalla versione dell’export pubblico con calendario.
Ogni commento usa un involucro canonico composto da una sola riga tecnica,
marker e oggetto JSON: testo aggiuntivo non viene accettato, così il ledger non
diventa accidentalmente una seconda copia dei metadati dei candidati.

## L'unità di osservazione

Una riga equivale a **una giornata di sorveglianza**, calcolata in
`Europe/Rome`. Sia l'inizio sia la fine della finestra devono ricadere nella
data dichiarata: non è possibile comprimere una ricerca di più giorni in una
sola riga quotidiana. Ogni fonte attesa compare una volta con uno stato
esplicito:

- `completed`: tutte le query pianificate della fonte sono terminate;
- `failed`: la fonte non ha prodotto un risultato utilizzabile;
- `not_run`: la fonte non è stata avviata.

Lo stato complessivo del contratto corrente dipende dal singolo provider finale
selezionato per il batch:

- `completed` se il provider finale ha completato tutte le query pianificate;
- `partial` se ha completato almeno una query, ma non tutte;
- `failed` se nessuna query è completa.

Nel v3 il provider finale è normalmente Parallel Search; Exa può essere scelto
solo quando positivamente disponibile e materialmente utile. Un tentativo
incompleto di un provider diverso resta provenance diagnostica e non viene
reinterpretato come zero. I contratti storici v1/v2 conservano invece la propria
semantica originaria senza reinterpretazioni retroattive.

Solo una giornata `completed` alimenta i conteggi di volume e novità. In una
giornata parziale o fallita, i totali sono `null`: non vengono trasformati in
zero. Se una finestra di 7 o 30 giorni non contiene neppure una giornata
completa, anche i relativi totali sono `null`; diventano zero soltanto quando
almeno una ricerca completa ha misurato davvero zero.

## Le tre metriche principali

| Metrica | Formula | Decisione che supporta |
|---|---|---|
| **Nuovi candidati** | lavori non già noti inviati alla issue di intake | Quanto nuovo materiale plausibile è entrato nella coda umana? |
| **Tasso di nuovi candidati** | `intake_candidates / unique_results` | Quale quota dei risultati unici produce un candidato nuovo e persistente? |
| **Completezza delle fonti** | fonti completate / fonti attese | Possiamo interpretare i conteggi oppure una parte della ricerca è fallita? |

La quota è `null` quando il denominatore è zero. Una ricerca completata con zero
risultati è invece registrata come uno zero reale.

## I conteggi diagnostici

I numeri seguono questo percorso. Non devono essere sommati come se fossero la
stessa cosa.

| Passaggio | Definizione |
|---|---|
| **Occorrenze restituite** | Ogni risultato di ogni query; lo stesso lavoro può comparire molte volte |
| **Risultati unici** | Record rimasti dopo la riconciliazione interna di DOI, identificatori e titolo/anno |
| **Già noti** | Risultati unici presenti nel registro o in una precedente issue di intake |
| **Nuovi candidati** | Risultati non già noti valutati come `plausible_core`, `plausible_contextual` o `uncertain` e persistiti in una issue di intake |
| **Non inoltrati** | Risultati non già noti che non hanno superato il triage di intake; non sono esclusioni scientifiche e non alimentano il tasso di nuovi candidati |
| **Identità irrisolta** | Record che non possono essere confrontati con sufficiente affidabilità |

Per una giornata completa deve valere questa riconciliazione:

```text
risultati unici = già noti + nuovi candidati + non inoltrati + identità irrisolta
```

Vengono inoltre conservati il numero di possibili duplicati e i conflitti di
metadati. Sono indicatori di cautela, non paper aggiuntivi.

## Confronto tra le fonti

Il contratto v3 corrente registra esattamente un provider finale per batch:
normalmente Parallel Search, oppure Exa quando positivamente disponibile e
materialmente utile. Consensus resta escluso dal processo. Una fonte aggiuntiva
richiede prima una modifica revisionata di governance, schema e validazione. Per ciascuna fonte vengono registrati:

- query pianificate e completate;
- occorrenze restituite;
- risultati unici all'interno della fonte;
- candidati intercettati;
- candidati trovati soltanto da quella fonte;
- limiti, cap, errori e codice del fallimento.

Con un solo provider finale nel v3, candidati intercettati, candidati esclusivi
e totale persistito devono coincidere. Questo non misura un contributo marginale
rispetto a una seconda fonte. Nel solo storico a due fonti, i candidati condivisi possono
comparire in entrambe le righe. Nella tabella pubblica, esecuzioni e query descrivono la salute
tecnica della fonte anche nelle giornate parziali; occorrenze, risultati e
candidati vengono invece sommati soltanto per giornate interamente complete.
La riconciliazione storica a due fonti viene mantenuta soltanto per i run v1.
Il denominatore di completezza del ciclo OA è una fonte attesa per giornata;
nel calendario storico rimane due. Un giorno OA mancante pesa una giornata
attesa, non scompare dal denominatore.

## Finestre temporali

La proiezione v2 del calendario OA copre ogni giorno dal 9 settembre 2026 alla data esplicita di build (`--as-of`), in Europe/Rome. Il calendario storico separato parte dal 31 agosto 2026. Il ledger originale resta distinto. La completezza include i giorni attesi mancanti; l’assenza non diventa zero. L’ultima data del ledger e quella della proiezione sono mostrate separatamente. I volumi legacy restano definiti dal loro contratto v1; i tentativi legacy non sono misurati.

Il grafico compare soltanto dopo almeno otto giornate complete. Prima di quella
soglia vengono mostrate schede e tabella: pochi punti non vengono presentati
come una tendenza.

## Confine con i cicli formali

La sorveglianza quotidiana è un canale di allerta. Non sostituisce E1, E2 ed E3 e
non entra nella regola di arresto. Le metriche di saturazione usano soltanto
cicli formali completi, con tutti i nuovi candidati valutati e nessun errore di
recupero irrisolto.

## Protezione dei dati e verificabilità

Il ledger contiene anche il riferimento canonico all'eventuale issue di intake
per lo stesso batch nello stesso repository. URL e numero devono coincidere. Il
workflow recupera anche quella issue e verifica autore, tipo, titolo e campo
`Batch ID`; il ledger #30, una pull request o un'issue di un altro batch non
possono convalidare il conteggio dei candidati. La sezione `Candidate records`
è un manifest JSON: ogni elemento ha un ID univoco legato al batch e campi
controllati, e la lunghezza dell'array deve coincidere con
`intake_candidates`. Testo segnaposto o un totale dichiarato senza record non
sono accettati. Anche valutazioni intake e attribuzione alle fonti vengono
riconciliate con i conteggi aggregati. Le tre salvaguardie dell'issue devono
essere tutte spuntate. Il workflow verifica inoltre che il commit dichiarato
esista nel repository e appartenga alla storia di `main`, così la versione del
registro usata per la deduplicazione resta auditabile. Il log delle query nella
issue di intake è un secondo manifest JSON: il numero di query per fonte deve
coincidere con quelle pianificate e ogni `query_id` citato da un candidato deve
esistere e appartenere alla fonte dichiarata. L'issue deve essere stata creata
durante la finestra e il commento nel ledger dopo la sua chiusura, sempre nello
stesso giorno di Roma. Un commento modificato non viene più considerato
append-only ed è rifiutato. L'inventario live e paginato di tutte le issue deve
inoltre trovare esattamente una sola issue con il titolo del batch, coincidente
con il numero registrato nel ledger, oppure zero issue quando il run dichiara
zero candidati. Un commento che inizia come un run giornaliero ma ha marker o
involucro malformati blocca il deploy anziché sparire dalla serie. Il JSON pubblico
espone soltanto conteggi, stato tecnico, data e
l'informazione che una issue è stata creata; non ne pubblica il collegamento.

Una issue di intake valida attiva inoltre un flusso repository separato che
valida il ledger completo prima di preparare il suo ingresso nella coda editoriale. Questo secondo
passaggio conserva la provenienza ma non modifica i conteggi del ledger, non
assegna eleggibilità e non pubblica metadati dei candidati.

Né il ledger né il JSON pubblico contengono:

- titoli, autori, DOI o abstract dei candidati;
- query complete;
- note dei revisori o citazioni probatorie;
- decisioni di eleggibilità o pubblicazione.

Il workflow non accetta commenti duplicati per la stessa data, record con conti
che non tornano o commenti strutturati di autori non autorizzati. Se il ledger
non può essere letto o validato, il nuovo sito non viene pubblicato e resta
online l'ultimo rilascio valido.

## File tecnici

- Contratto del singolo run: `schema/surveillance-run.schema.json`
- Contratto dell'export: `schema/research-stats.schema.json`
- Validazione e calcolo: `scripts/metrics/surveillance.py`
- Recupero del ledger: `scripts/metrics/fetch_surveillance_ledger.py`
- Generazione JSON: `scripts/metrics/build_research_stats.py`
- Pagina pubblica: `site/stats.html`

La specifica implementata e i gate di avvio V2 sono descritti in [Review V2 delivery](review-v2-delivery.md).


La proiezione pubblicata segnala un ritardo superiore a 26 ore anche senza righe
iniziali. Il calendario non può dichiarare completata una data senza ledger né
lasciarla pianificata dopo le 07:20 locali. I conteggi intake misurano issue
create: il completamento della ricerca non certifica l'importazione nella coda,
che resta verificabile nel workflow separato.


## Same-day extraordinary execution amendment — 2026-09-08

The owner-approved [extraordinary-run policy](extraordinary-runs.md) adds independently identified manual executions and
explicit publisher/repository acquisition origins. It supersedes the former
requirement to wait until the next calendar day and the Zenodo-only acquisition
restriction. Daily IDs, schedules, historic records and scientific approval gates
remain unchanged. Public statistics v3 shows extraordinary executions separately;
they never fill scheduled-day gaps. Read that policy before a manual run.

## Superseding operational registration instruction — 2026-09-08

The owner requires papers to enter the visible operational register before individual analysis and labelling. New intake uses run/manifest v3 and may record access as unknown. The mandatory verified-OA rule above applies to historical v2 intake and to admission into the assessed OA corpus, not to provisional registration. See [paper-register.md](paper-register.md). No scientific approval is implied.
