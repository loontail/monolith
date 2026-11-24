# Fixtures

Only Parquet files live here; every other sample is built by the tests.

- `sample.snappy.parquet`: format version 1, two row groups of 500 rows, Snappy, dictionary and plain pages.
- `sample.zstd-v2.parquet`: format version 2, one row group of 1000 rows; zstd, gzip, Brotli and LZ4 columns; plain, dictionary, delta and RLE pages.

Both were written by a throwaway program with the `parquet` crate 60.2.0 (Apache-2.0), which is not a dependency of this workspace. The columns are `id` INT64, `name` optional UTF-8 (`name <id % 100>`, null for every id with `id % 7 = 1`), `score` optional DOUBLE (`id / 2`), `ok` BOOLEAN (`id` is even), `day` DATE (2024-03-01 plus `id` days), `at` TIMESTAMP_MILLIS (2023-11-14 22:13:20 plus `id` seconds), `price` DECIMAL(9,2) (`id / 100`) and `big` INT64 (`id * 2000`). The data is synthetic.
