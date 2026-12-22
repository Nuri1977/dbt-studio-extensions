# Changelog

## 0.2.0

- Has its own driver (bundled in `vendor/`) and its own login in the Inlet form, instead of reading through a saved Studio connection. It needs no other extension and Rosetta Inlet 0.3.0 or later. Tested live again with the same counts.

## 0.1.0

- First version: SQL Server source for Rosetta Inlet, reading through a SQL Server connection saved with the SQL Server extension; tables and views with primary keys; full refresh and incremental on a cursor column; tested live on SQL Server 2022.
