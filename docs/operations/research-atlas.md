# Research atlas

The [interactive atlas](https://colazeta.github.io/criminal_infiltration_in_legal_economy_review/atlas.html) uses the current provisional register. One observation is one CandidateRecord. Related manifestations can remain separate. Existing scientific statistics and the inclusion process retain their own denominators. The atlas neither contacts the private store nor assigns a definitive category.

## Which questions can be answered?

- The affiliation map shows institutions attributed to the paper by OpenAlex. It uses their recorded countries. An institutional headquarters can differ from a campus or an author’s location. The education filter includes higher education institutions. There is no author-profile lookup or inference from a publisher address.
- Lines join distinct affiliation countries present on the same record. A single author with two affiliations can create an edge. A paper with three countries contributes to three unordered pairs. Selecting a pair opens exactly the corresponding records.
- The synopsis map highlights countries explicitly connected to the subject or sample in an attributed public reading aid. It uses a conservative English and partial Italian vocabulary. It omits city-only references and ambiguous mentions. The [scientific study geography](study-geography.md) still uses only the evidence-backed study field.
- The classification chart counts one proposed primary contribution per record with such a proposal. Percentages use only that subset. The matrix requires both category and the chosen dimension. A blank intersection cannot establish a research gap.
- Dates refer to publication. The timeline keeps the other filters fixed when comparing years. The optional time sequence accumulates dated records and advances through years with map data. Pause to retain the selected upper limit. The map colour scale and ranking bars rescale for each selection. Compare the labelled counts across frames.
- All filters, current page and map mode can be shared in the URL. CSV contains one row per selected record, its source links and provisional statuses. Local zoom and the search within the institution list are presentation controls.

## Baseline and maintenance

The 12 December 2026 release has 295 candidate records, including 136 with a DOI. OpenAlex supplies usable institutions for 80 records. They identify 94 institutions in 18 countries or territories. Of these, 80 education institutions appear in 76 records. There are 22 records with more than one country of affiliation. Other records have no DOI (159), conflicting or ambiguous identity (27), no usable affiliation (27) or an unavailable response (2). The synopsis layer identifies 10 countries in 25 records. Only 16 records have a primary proposal, six also have a synopsis country and three have an institutional affiliation. These distributions describe availability as much as research activity.

The [ontology mapping](../../ontology/modules/research-atlas.json) uses the existing profile. Each release rebuilds the synopsis layer and categories from the same register and reading aids. Institution rows are a separate dated snapshot. A mismatched record digest or repeated DOI excludes the association. Check and update this snapshot in a bounded maintenance PR, never by contacting the provider from a reader’s browser.

```bash
python3 scripts/curation/build_curator_stats.py
python3 scripts/metrics/atlas_affiliations.py --check
python3 scripts/metrics/atlas_affiliations.py --refresh --checked-at "$(date -u +%F)" --limit 20
python3 -m unittest discover -s tests -p 'test_atlas*.py'
node --check site/atlas.js
node --check site/atlas-model.js
```

The refresh prioritises new or changed records and previously unavailable lookups. The snapshot date is the assembly date. Use the optional recheck flag for a deliberate bounded review of previous results. The builder requires exact DOI and normalised title agreement, checks duplicate and conflict flags and stores only institution IDs, names, types, countries and provenance. Retain the previous snapshot on failure. No private data, author names from the provider, source texts or inferred study locations are added to the register.

The self-contained [Natural Earth](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-details/) basemap uses the public-domain map units, projected to Equal Earth. See the [rebuild script](../../scripts/metrics/atlas_world.py) for the version, checksum and optional offline GIS dependencies. Pages needs no GIS packages. The release verifier compares each served asset, reconstructs the synopsis layer and recomputes coverage from the served register.
