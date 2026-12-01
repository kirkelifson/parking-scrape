#!/usr/bin/env python3
"""Convert public.parking from a UTF-8 pg_dump archive to a new SQLite file."""

import argparse
from contextlib import closing, contextmanager
import gzip
import os
from pathlib import Path
import re
import sqlite3
import subprocess
from tempfile import TemporaryDirectory

SCHEMA = Path(__file__).resolve().with_name('parking_schema.sql')
COLUMNS = ('id', 'name', 'available', 'total', 'created_at')
IDENTIFIER = r'(?:[a-z_][a-z_0-9$]*|"(?:[^"]|"")+")'
COPY_HEADER = re.compile(rf'COPY ({IDENTIFIER})\.({IDENTIFIER}) \(({IDENTIFIER}(?:, {IDENTIFIER})*)\) FROM stdin;')
# pg_dump/pg_restore data-only bookkeeping lines. Reject any other SQL instead of
# risking treating a line inside a schema definition or string as a COPY command.
DUMP_METADATA = re.compile(
    r"SET [a-z_]+ = (?:[a-z_]+|\d+|'[A-Za-z0-9_-]+');"
    r"|SELECT pg_catalog\.set_config\('search_path', '', false\);"
    r"|SELECT pg_catalog\.setval\('(?:[^'\\]|'')+', -?\d+, (?:true|false)\);"
    r"|\\(?:un)?restrict [A-Za-z0-9]+"
)
COPY_ESCAPE = re.compile(r'\\(.|$)')
ESCAPES = {'b': '\b', 'f': '\f', 'n': '\n', 'r': '\r', 't': '\t', 'v': '\v', '\\': '\\'}
INSERT = 'INSERT INTO parking (id, name, available, total, created_at) VALUES (?, ?, ?, ?, ?)'


@contextmanager
def dump_text(source):
    with source.open('rb') as file:
        magic = file.read(5)
    if magic == b'PGDMP':
        try:
            restore = subprocess.Popen(['pg_restore', '--data-only', '--schema=public', '--table=parking',
                                        '--file=-', '--', str(source)], stdout=subprocess.PIPE,
                                       text=True, encoding='utf-8')
        except FileNotFoundError as exc:
            raise ValueError('Install pg_restore from the PostgreSQL client tools to read a custom dump') from exc
        with restore:
            yield restore.stdout
            if restore.wait():
                raise ValueError(f'pg_restore failed (exit {restore.returncode})')
    else:
        opener = gzip.open if magic.startswith(b'\x1f\x8b') else open
        with opener(source, 'rt', encoding='utf-8') as file:
            yield file


def decode_field(value):
    if value == r'\N':
        return None
    try:
        return COPY_ESCAPE.sub(lambda match: ESCAPES[match[1]], value)
    except KeyError as exc:
        raise ValueError('Unsupported COPY escape; use a standard pg_dump COPY export') from exc


def copy_data(lines):
    for number, raw in lines:
        line = raw.rstrip('\n')
        if line == r'\.':
            return
        yield number, line
    raise ValueError('Unterminated COPY block in dump')


def unquote(identifier):
    return identifier[1:-1].replace('""', '"') if identifier.startswith('"') else identifier


def parking_rows(stream):
    # Read only COPY records, never execute SQL from the dump.
    lines = enumerate(stream, 1)
    found = False
    for number, raw in lines:
        line = raw.rstrip('\n')
        if not line or line.startswith('--') or DUMP_METADATA.fullmatch(line):
            continue
        match = COPY_HEADER.fullmatch(line)
        if not match:
            raise ValueError(f'Line {number}: unsupported dump statement; use pg_dump '
                             '--data-only --table=public.parking without --inserts')
        if (unquote(match[1]), unquote(match[2])) != ('public', 'parking'):
            for _ in copy_data(lines):
                pass
            continue
        found = True
        columns = tuple(unquote(field) for field in re.findall(IDENTIFIER, match[3]))
        if len(columns) != len(COLUMNS) or set(columns) != set(COLUMNS):
            raise ValueError(f'Line {number}: COPY columns do not match the parking schema')
        order = [columns.index(name) for name in COLUMNS]
        for row_number, row in copy_data(lines):
            try:
                fields = row.split('\t')
                if len(fields) != len(COLUMNS):
                    raise ValueError('wrong number of fields')
                id_, name, available, total, stamp = (fields[i] for i in order)
                yield int(id_), decode_field(name), int(available), int(total), decode_field(stamp)
            except ValueError as exc:
                raise ValueError(f'Line {row_number}: invalid parking row ({exc})') from exc
    if not found:
        raise ValueError('No COPY data for public.parking; create a pg_dump without --inserts')


def convert(source, output):
    if output.exists() or output.is_symlink():
        raise FileExistsError(f'{output} already exists; choose a new output file')
    with TemporaryDirectory(prefix='.parking-import-', dir=output.parent) as staging:
        staged = Path(staging) / 'archive.sqlite'
        staged.touch(mode=0o600)
        with closing(sqlite3.connect(staged)) as db:
            db.executescript(SCHEMA.read_text(encoding='utf-8'))
            with db, dump_text(source) as stream:
                inserted = db.executemany(INSERT, parking_rows(stream)).rowcount
            count = db.execute('SELECT count(*) FROM parking').fetchone()[0]
            if count != inserted or db.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
                raise ValueError('SQLite row-count or integrity check failed')
        # Publish only the closed, verified file, without replacing any existing database.
        os.link(staged, output)
    return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dump', type=Path, help='data-only plain SQL (optionally gzipped), or custom-format dump')
    parser.add_argument('output', type=Path, help='path to a new SQLite file')
    args = parser.parse_args()
    try:
        count = convert(args.dump, args.output)
    except (EOFError, OSError, ValueError, sqlite3.Error) as exc:
        parser.exit(1, f'Conversion failed: {exc}\n')
    print(f'Imported {count:,} rows into {args.output} (SQLite quick_check: ok)')


if __name__ == '__main__':
    main()
