# Changelog

## 0.2.0

- Reads the file with the DuckDB engine inside Rosetta Studio, by its path only: the choice of a saved Studio DuckDB connection is gone, so the source needs no Studio connection. Tested live again with the same counts.

## 0.1.0

- First version: DuckDB source for Rosetta Inlet. A saved Studio DuckDB connection or a file path; tables and views of every schema (or the ones picked) with their primary keys; full refresh in stable pages and incremental on a cursor column with safe checkpoints; nested types as JSON, 128-bit integers kept whole, blobs as base64.
