import gzip
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'pg_dump_to_sqlite.py'
COPY = 'COPY public.parking (id, name, available, total, created_at) FROM stdin;\n'
END = '\\.\n'


class ConvertDumpTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.dump = self.root / 'parking.sql'
        self.output = self.root / 'parking.sqlite'

    def run_converter(self):
        return subprocess.run([sys.executable, str(SCRIPT), str(self.dump), str(self.output)],
                              capture_output=True, text=True, check=False)

    def test_converts_only_parking_and_preserves_the_original_values(self):
        self.dump.write_text(
            "SET client_encoding = 'UTF8';\nSELECT pg_catalog.set_config('search_path', '', false);\n"
            'COPY public.other (note) FROM stdin;\n' + COPY + END +
            COPY + "7\tDriver's Garage\\tA\\nCafé\\\\West\t0\t1647\t2024-11-03 01:30:00.123456\n" +
            '42\tGarage B\t12\t1289\t\\N\n' + END +
            "SELECT pg_catalog.setval('public.parking_id_seq', 42, true);\n", encoding='utf-8')
        result = self.run_converter()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('2 rows', result.stdout)
        with sqlite3.connect(self.output) as db:
            self.assertEqual(db.execute('SELECT * FROM parking ORDER BY id').fetchall(), [
                (7, "Driver's Garage\tA\nCafé\\West", 0, 1647, '2024-11-03 01:30:00.123456'),
                (42, 'Garage B', 12, 1289, None),
            ])
            self.assertEqual(db.execute('PRAGMA quick_check').fetchone(), ('ok',))
            self.assertEqual(db.execute('INSERT INTO parking (name, available, total) '
                                        "VALUES ('Garage C', 1, 2)").lastrowid, 43)

    def test_reads_a_gzipped_dump_with_quoted_identifiers(self):
        with gzip.open(self.dump, 'wt', encoding='utf-8') as stream:
            stream.write('COPY "public"."parking" ("name", "total", "id", "available", "created_at") FROM stdin;\n'
                         'Garage C\t200\t17\t100\t\\N\n' + END)

        result = self.run_converter()
        self.assertEqual(result.returncode, 0, result.stderr)
        with sqlite3.connect(self.output) as db:
            self.assertEqual(db.execute('SELECT * FROM parking').fetchall(), [(17, 'Garage C', 100, 200, None)])

    def test_truncated_parking_data_leaves_no_output(self):
        self.dump.write_text(COPY + '1\tGarage A\t5\t10\t\\N\n', encoding='utf-8')

        result = self.run_converter()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Unterminated COPY', result.stderr)
        self.assertFalse(self.output.exists())

    def test_duplicate_ids_leave_no_output(self):
        self.dump.write_text(COPY + '5\tGarage A\t5\t10\t\\N\n5\tGarage B\t0\t10\t\\N\n' + END,
                             encoding='utf-8')

        result = self.run_converter()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('UNIQUE constraint failed', result.stderr)
        self.assertFalse(self.output.exists())

    def test_keeps_an_existing_database_untouched(self):
        self.dump.write_text(COPY + END, encoding='utf-8')
        self.output.write_bytes(b'existing archive')

        result = self.run_converter()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('already exists', result.stderr)
        self.assertEqual(self.output.read_bytes(), b'existing archive')

    def test_insert_dump_is_rejected(self):
        self.dump.write_text("INSERT INTO public.parking VALUES (1, 'Garage A', 5, 10, NULL);\n", encoding='utf-8')

        result = self.run_converter()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('without --inserts', result.stderr)
        self.assertFalse(self.output.exists())


    def test_copy_text_in_a_multiline_comment_statement_is_not_imported(self):
        fake = COPY + '99\tFake Garage\t5\t10\t\\N\n' + END
        actual = COPY + '1\tGarage A\t5\t10\t\\N\n' + END
        self.dump.write_text("COMMENT ON TABLE public.parking IS 'Example:\n" + fake + "';\n" + actual,
                             encoding='utf-8')

        result = self.run_converter()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('--data-only', result.stderr)
        self.assertFalse(self.output.exists())


if __name__ == '__main__':
    unittest.main()
