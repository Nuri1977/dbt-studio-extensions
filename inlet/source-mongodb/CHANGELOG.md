# Changelog

## 0.2.0

- Has its own driver (mongodb 6.22.0, bundled in `vendor/mongodb.js`) and takes a connection string in the Inlet form, instead of reading through a Studio MongoDB connection from the MongoDB extension. It needs no other extension now. Tested live again with the same counts.

## 0.1.0

- First version: MongoDB source for Rosetta Inlet, reading through a MongoDB connection saved with the MongoDB extension; collections and views keyed by `_id`, columns from a sample of documents, nested values as JSON; full refresh and incremental on a cursor field; tested live on MongoDB 7.0.
