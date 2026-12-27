"""Compara ciclos de escrita e leitura do EPG em SQLite.

Uso: python scripts/bench-epg-sync.py --samples 3
Usa a mesma grelha sintética de bench-db-ynotv.py. Cada medição começa com
uma cópia da base inicial. Inclui os commits e os índices, sem disco, rede,
XML, IPC, reprodução ou concorrência. Não acede à base de dados da aplicação.
"""

import argparse
import re
import runpy
import sqlite3
import statistics
import time
from contextlib import closing
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
FIXTURE = runpy.run_path(str(ROOT / "scripts/bench-db-ynotv.py"))
SOURCES = [f"src{i}" for i in range(FIXTURE["SOURCES"])]
CUTOFF = FIXTURE["CUTOFF"]
RUST = (ROOT / "packages/app/src-tauri/src/epg_streaming.rs").read_text(encoding="utf-8")
SYNC = (ROOT / "packages/ui/src/db/sync.ts").read_text(encoding="utf-8")
SCHEMA = (ROOT / "packages/ui/src/db/index.ts").read_text(encoding="utf-8")


def extract(pattern, code):
    match = re.search(pattern, code, re.DOTALL)
    if not match:
        raise ValueError(f"Rever o benchmark. A aplicação mudou em {pattern}")
    return match[1]


# Usar as instruções reais da aplicação, incluindo o UPSERT e o DELETE com pins.
WIPE = extract(r'const PIN_AWARE_SOURCE_PROGRAMS_WIPE: &str =\s*"([^"]+)"', RUST)
INSERT = extract(r'fn insert_programs_batch_inner_conn\(.*?tx.prepare\(\s*"([^"]+)"', RUST)
BATCH = int(extract(r'const BATCH_SIZE: usize = (\d+)', RUST))
COVERAGE = extract(r'const EPG_COVERAGE_SQL: &str =\s*"([^"]+)"', RUST)
UPCOMING = extract(r'async function getStreamIdsWithUpcomingPrograms.*?`([^`]+)`', SYNC)
OLD_UPCOMING = "SELECT DISTINCT stream_id FROM programs WHERE source_id = ? AND end >= ?"
INDEXES = {name: sql for sql, name in re.findall(
    r'`(CREATE INDEX IF NOT EXISTS (idx_programs_\w+) ON [^`]+)`', SCHEMA)}
SECONDARY = re.findall(r'"(idx_programs_\w+)"', extract(
    r'const PROGRAMS_INDEXES_TO_DROP: [^=]+ = \[(.*?)\];', RUST))
STREAM_INDEX = "idx_programs_stream_source_end"
OLD_INDEX = "CREATE INDEX idx_programs_stream ON programs(stream_id)"


def batches(cursor):
    return list(iter(lambda: cursor.fetchmany(BATCH), []))


def seed_data(db):
    FIXTURE["populate"](db)
    db.execute("CREATE TABLE epg_channel_overrides (stream_id TEXT PRIMARY KEY, epg_source_id TEXT)")
    # Os IDs de produção usam a data de início. Reutilizá-los na segunda
    # passagem exercita também o caminho de conflito para grelhas incompletas.
    db.execute("UPDATE programs SET id = stream_id || '_' || start")
    db.commit()
    main = {}
    extra = {}
    for source in SOURCES:
        main[source] = batches(db.execute("SELECT * FROM programs WHERE source_id = ?", (source,)))
        extra[source] = batches(db.execute("""
            SELECT c.stream_id || '_' || t.start, c.stream_id, 'Extra ' || t.n,
                   '', 'Descricao de teste', t.start, t.end, c.source_id
              FROM channels c CROSS JOIN slots t
             WHERE c.source_id = ? AND c.stream_id NOT IN (
                 SELECT stream_id FROM programs WHERE source_id = ? AND end >= ?
             )
        """, (source, source, CUTOFF)))
    return main, extra


def read_coverage(db, current, mapping=False):
    if mapping and not current:
        return {key[0] for key, end in FIXTURE["read"](db, False).items() if end and end >= CUTOFF}
    sql = COVERAGE if mapping else UPCOMING if current else OLD_UPCOMING
    return {row[0] for source in SOURCES for row in db.execute(sql, (source, CUTOFF))
            if not mapping or row[4]}


def write_rows(db, rows):
    for batch in rows:
        db.execute("BEGIN IMMEDIATE")
        db.executemany(INSERT, batch)
        db.commit()


def cycle(db, current, scenario, main, extra):
    bulk = scenario != "single"
    link = scenario == "bulk+link"
    sources = SOURCES if bulk else SOURCES[:1]
    start = time.perf_counter()
    if bulk:
        for name in SECONDARY:
            db.execute(f"DROP INDEX IF EXISTS {name}")
    for source in sources:
        db.execute(WIPE, (source,))
        db.commit()
        write_rows(db, main[source])
    primary = time.perf_counter()
    if link:
        # syncGlobalEpgLinkStandalone regista a cobertura antes e depois do
        # preenchimento. O parser também identifica os canais em falta.
        before = read_coverage(db, current)
        mapped = read_coverage(db, current, mapping=True)
        for source in sources:
            write_rows(db, extra[source])
        after = read_coverage(db, current)
    filled = time.perf_counter()
    if bulk:
        for name in SECONDARY:
            db.execute(INDEXES[name])
    end = time.perf_counter()
    if link and (before != mapped or not before < after or
                 len(after) != len(sources) * FIXTURE["CHANNELS"]):
        raise ValueError("Cobertura incorreta na passagem suplementar")
    rows = db.execute("SELECT stream_id, COUNT(*), COUNT(end), MAX(end) FROM programs "
                      "GROUP BY stream_id ORDER BY stream_id").fetchall()
    result = (rows, before, after) if link else rows
    return [1000 * t for t in (primary - start, filled - primary, end - filled, end - start)], result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=int, default=3)
    scenarios = ("single", "bulk", "bulk+link")
    parser.add_argument("--scenario", choices=scenarios,
                        help="Uma fonte, todas as fontes ou todas com um EPG suplementar")
    args = parser.parse_args()
    if args.samples < 1:
        parser.error("--samples deve ser positivo")
    print(f"SQLite {sqlite3.sqlite_version}, {args.samples} pares alternados por cenário", flush=True)
    with closing(sqlite3.connect(":memory:")) as seed:
        main_rows, extras = seed_data(seed)
        for label, groups in [("principal", main_rows), ("suplementar", extras)]:
            count = sum(len(batch) for group in groups.values() for batch in group)
            print(f"{label} nas {len(SOURCES)} fontes: {count} programas", flush=True)
        # Nos ciclos normais a fonte é atualizada com todos os índices ativos.
        # Em syncAllSources a reconstrução ocorre depois dos links globais.
        for scenario in ([args.scenario] if args.scenario else scenarios):
            times = [[], []]
            for i in range(args.samples):
                results = []
                for current in ((False, True) if i % 2 == 0 else (True, False)):
                    with closing(sqlite3.connect(":memory:")) as db:
                        seed.backup(db)
                        db.execute("PRAGMA temp_store=MEMORY")
                        db.execute(INDEXES[STREAM_INDEX] if current else OLD_INDEX)
                        for name in SECONDARY:
                            db.execute(INDEXES[name])
                        elapsed, result = cycle(db, current, scenario, main_rows, extras)
                        times[current].append(elapsed)
                        results.append(result)
                if results[0] != results[1]:
                    raise ValueError(f"Resultados diferentes em {scenario}")
            print(f"{scenario}    medianas em ms    anterior    atual    variação", flush=True)
            for j, phase in enumerate(["principal", "suplementar", "recriar índices", "total"]):
                old, new = (statistics.median(s[j] for s in group) for group in times)
                if (scenario == "single" and j != 3) or (scenario == "bulk" and j == 1):
                    continue
                print(f"  {phase:22} {old:9.1f} {new:9.1f} {new/old-1:+9.1%}", flush=True)


if __name__ == "__main__":
    main()
