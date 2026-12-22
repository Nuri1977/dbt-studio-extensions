# Changelog

## 0.1.0

- First version: Amazon S3 source for Rosetta Inlet. CSV, TSV, JSON lines and JSON objects (gzip too) under a prefix, one table per file group; access key or public bucket; S3-compatible stores by endpoint; its own Signature Version 4 signing; full refresh and incremental by object modified time; tested live against a local S3-compatible server.
