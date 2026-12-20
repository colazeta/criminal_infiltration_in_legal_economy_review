import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from scripts.curation.provisional_reviews import ROOT, packets, save


class OfflineDraftTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)/'test.sqlite'
        row = json.loads(json.dumps(packets(blind=True)[0]))
        row['titolo'] = row.pop('bibliography')['title']
        row.update(autori='sample', versione='v1', proposta='Contestuale',
                   contributo='test', esiti='SS?S', domanda='test', metodo='test',
                   risultati='test', motivi=['test']*4, limiti='test', verifica='test',
                   riscontro='', stato='draft')
        self.r = row

    def test_revision_and_replay(self):
        self.assertEqual(save(self.path, [self.r])['added'], 1)
        self.assertEqual(save(self.path, [self.r])['added'], 0)
        self.assertEqual(save(self.path, [dict(self.r, limiti='changed')])['revisions'], 2)

    def test_no_partial_or_public_write(self):
        for bad in (dict(self.r, input_sha256='wrong'), dict(self.r, proposta='Core'),
                    dict(self.r, motivi=[]), dict(self.r, approved=True), self.r):
            with self.assertRaises(ValueError):
                save(self.path, [self.r, bad])
        self.assertFalse(self.path.exists())
        with self.assertRaises(ValueError):
            save(ROOT/'unsafe.sqlite', [self.r])

    def test_modified_body(self):
        save(self.path, [self.r])
        db = sqlite3.connect(self.path)
        with db:
            db.execute("UPDATE drafts SET body='{}'")
        db.close()
        with self.assertRaises(ValueError):
            save(self.path, [self.r])
