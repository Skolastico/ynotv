"""Compara a leitura de cobertura do EPG da ynoTV 2.5.7 em SQLite isolado.

Uso: python scripts/bench-db-ynotv.py
Só usa a biblioteca padrão e dados sintéticos em memória. Os tempos incluem
a recolha dos resultados pelo Python, sem rede, disco, IPC ou descodificação.
"""

import platform
import sqlite3
import statistics
import time


SOURCES = 4
CHANNELS = 400  # por fonte
SLOTS = 336  # 7 dias, de meia em meia hora
REPEATS = 9
CUTOFF = "2026-01-04T00:00:00.000Z"

# Duas leituras de epg_streaming.rs, load_channel_mappings_from_db e
# load_stream_end_times. O resultado de MAX só interessa aos canais atuais.
CHANNEL_SQL = "SELECT stream_id, epg_channel_id, name, alias FROM channels WHERE source_id = ?"
MAX_SQL = "SELECT stream_id, MAX(end) FROM programs WHERE source_id = ? GROUP BY stream_id"
SEEK_SQL = """
SELECT c.stream_id, c.epg_channel_id, c.name, c.alias,
       (SELECT MAX(p.end) FROM programs p
        WHERE p.stream_id = c.stream_id AND p.source_id = c.source_id)
FROM channels c WHERE c.source_id = ?
"""


def populate(db):
    db.executescript("""
        CREATE TABLE channels (stream_id TEXT PRIMARY KEY, source_id TEXT,
            epg_channel_id TEXT, name TEXT, alias TEXT);
        CREATE INDEX idx_channels_source ON channels(source_id);
        CREATE TABLE programs (id TEXT PRIMARY KEY, stream_id TEXT, title TEXT,
            subtitle TEXT, description TEXT, start TEXT, end TEXT, source_id TEXT);
        CREATE TABLE slots (n INTEGER PRIMARY KEY, start TEXT, end TEXT);
    """)
    db.executemany("INSERT INTO channels VALUES (?,?,?,?,?)", (
        (f"{s}_{n}", f"src{s}", f"epg{n}", f"Canal {n}", None)
        for s in range(SOURCES) for n in range(CHANNELS)
    ))
    db.executemany("""
        INSERT INTO slots VALUES (?1,
              strftime('%Y-%m-%dT%H:%M:%fZ','2026-01-01',(?1*30) || ' minutes'),
              strftime('%Y-%m-%dT%H:%M:%fZ','2026-01-01',((?1+1)*30) || ' minutes'))
    """, ((n,) for n in range(SLOTS)))
    # Em cada 20 canais, um sem dados, um expirado, um com fins nulos
    # e um a terminar exatamente no limite. Os restantes têm grelha completa.
    db.execute("""
        INSERT INTO programs
        SELECT c.stream_id || '_' || t.n, c.stream_id, 'Programa ' || t.n,
               '', 'Descricao de teste', t.start,
               CASE WHEN c.rowid % 20 = 2 THEN NULL ELSE t.end END, c.source_id
        FROM channels c CROSS JOIN slots t
        WHERE c.rowid % 20 != 0
          AND t.n < CASE c.rowid % 20 WHEN 1 THEN 48 WHEN 3 THEN 144 ELSE ? END
    """, (SLOTS,))
    db.commit()


def read(db, proposed):
    result = {}
    for source in range(SOURCES):
        args = (f"src{source}",)
        if proposed:
            result.update((row[:4], row[4]) for row in db.execute(SEEK_SQL, args))
        else:
            channels = db.execute(CHANNEL_SQL, args).fetchall()
            ends = dict(db.execute(MAX_SQL, args))
            result.update((row, ends.get(row[0])) for row in channels)
    return result


def measure(db, label, reference, proposed=False):
    sql = SEEK_SQL if proposed else MAX_SQL
    print(label)
    for row in db.execute("EXPLAIN QUERY PLAN " + sql, ("src0",)):
        print(" ", row[-1])
    samples = []
    for i in range(REPEATS + 1):
        start = time.perf_counter_ns()
        result = read(db, proposed)
        elapsed = (time.perf_counter_ns() - start) / 1e6
        if result != reference:
            raise ValueError("Resultados diferentes por canal")
        if i:  # uma execução prévia para aquecer a cache
            samples.append(elapsed)
    median = statistics.median(samples)
    print(f"  mediana {median:.3f} ms, min {min(samples):.3f}, max {max(samples):.3f}")
    return median


def index_size(db, columns):
    def pages():
        return (db.execute("PRAGMA page_count").fetchone()[0]
                - db.execute("PRAGMA freelist_count").fetchone()[0])

    before = pages()
    db.execute(f"CREATE INDEX idx_programs_stream ON programs({columns})")
    mib = (pages() - before) * db.execute("PRAGMA page_size").fetchone()[0] / (1024 ** 2)
    print(f"idx_programs_stream ({columns}): {mib:.2f} MiB")


def measure_inserts(db, rows):
    # Mesmo tamanho de lote e mesma instrução de insert_programs_batch_inner_conn.
    # Os novos IDs não colidem. Repõe o estado inicial fora do cronómetro.
    sql = """
        INSERT INTO programs (id, stream_id, title, subtitle, description, start, end, source_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET title = excluded.title, subtitle = excluded.subtitle,
           description = excluded.description, start = excluded.start, end = excluded.end
    """
    samples = []
    for i in range(REPEATS + 1):
        db.execute("BEGIN IMMEDIATE")
        start = time.perf_counter_ns()
        db.executemany(sql, rows)
        elapsed = (time.perf_counter_ns() - start) / 1e6
        db.rollback()
        if i:
            samples.append(elapsed)
    median = statistics.median(samples)
    print(f"  inserção de {len(rows)} registos sem commit: mediana {median:.3f} ms")
    return median


def main():
    print(f"Python {platform.python_version()}, SQLite {sqlite3.sqlite_version}, {REPEATS} amostras")
    # Preparar de novo o EXPLAIN depois de cada alteração de índices.
    db = sqlite3.connect(":memory:", cached_statements=0)
    db.execute("PRAGMA temp_store=MEMORY")
    populate(db)
    total = db.execute("SELECT COUNT(*) FROM programs").fetchone()[0]
    print(f"{SOURCES} fontes, {SOURCES * CHANNELS} canais, {total} programas")
    index_size(db, "stream_id")
    db.executescript("""
        CREATE INDEX idx_programs_time ON programs(start, end);
        CREATE INDEX idx_programs_source ON programs(source_id);
        CREATE INDEX idx_programs_title ON programs(title COLLATE NOCASE);
    """)
    reference = read(db, False)
    covered = sum(end is not None and end >= CUTOFF for end in reference.values())
    if covered != SOURCES * CHANNELS * 17 // 20:
        raise ValueError("Cobertura inesperada nos dados sintéticos")
    print(f"{covered} canais cobertos em {CUTOFF}")
    normal = measure(db, "Atual, com todos os índices", reference)
    db.executescript("""
        DROP INDEX idx_programs_time;
        DROP INDEX idx_programs_source;
        DROP INDEX idx_programs_title;
    """)
    bulk = measure(db, "Atual, durante syncAllSources", reference)
    batch = db.execute("""
        SELECT 'novo_' || id, stream_id, title, subtitle, description, start, end, source_id
        FROM programs ORDER BY rowid LIMIT 25000
    """).fetchall()
    before = measure_inserts(db, batch)
    db.execute("DROP INDEX idx_programs_stream")
    index_size(db, "stream_id, source_id, end")
    seek = measure(db, "Proposta, durante syncAllSources", reference, True)
    after = measure_inserts(db, batch)
    print(f"Razão entre medianas: {bulk/seek:.1f}x em sincronização, "
          f"{normal/seek:.1f}x face à consulta atual com todos os índices.")
    print(f"Mesmo MAX(end) por canal. Tempo de inserção por lote: {(after/before-1):+.1%}.")
    db.close()


if __name__ == "__main__":
    main()
