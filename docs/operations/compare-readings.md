# Blinded pilot screening

This local comparison uses private copies of the provisional dossier. Store
all inputs and outputs on a protected device outside the repository. They are
not encrypted by this tool. No service is contacted or updated.

1. Freeze the first JSON export from [offline drafts](offline-drafts.md).
   Run the first command and inspect the five permitted fields (ID, title, source URL, questions, version). Give a fresh
   reader only the packet, the common screening rules and access to the papers.
   Do not share earlier conclusions, annotations, reviewer identity, the roster
   rationale, or any view of results. Isolate workspaces where possible.
2. Ask the second reader to return one JSON object per candidate in a list.
   Require id, esiti (four S/N/? answers in packet order), proposta (Core,
   Core condizionato, Contestuale, Esclusione or Da completare), motivi (four
   reasons with locators), versione, locator (HTTPS), copertura (testo,
   parziale, abstract or non disponibile), and sintesi. Use the same version
   as the packet. Record unresolved versions and missing evidence explicitly.
3. Save the second reading before examining differences. Keep original files
   with the comparison and record the actual reader configuration separately.
   Run the second command on the same packet. No output is overwritten.

```sh
python3 -m scripts.curation.compare_readings "$HOME/first.json" "$HOME/packet.json"
python3 -m scripts.curation.compare_readings "$HOME/first.json" "$HOME/comparison.json" --packet "$HOME/packet.json" --second "$HOME/second.json"
```

The pair key is the candidate ID. The comparison rejects missing, additional
or duplicate records. Source URLs and edition labels are compared literally after trimming version
whitespace. Check that the version field only contains neutral bibliographic
metadata before distribution. For an already collected four-field pilot packet,
append `--legacy-packet` to the comparison command. This requires manual edition
review for every case and does not invent a version in the original packet. Equal URLs cannot
establish identical PDF bytes. Verify both versions, locators, scope and
reasoning manually even when answers match. Check coverage of reader A
against the original dossier. Hashes identify the files, not reader independence.

Report exact proposal matches separately from the four criteria. The main
counts include uncertainty as a category. The determinate subset drops every
pair with at least one question mark. Cohen's unweighted kappa is null when
undefined. Pooled criteria share papers and do not form independent trials.
No score measures accuracy or replaces adjudication. This process cannot
issue F3/F5, approval, taxonomy or publication receipts.
