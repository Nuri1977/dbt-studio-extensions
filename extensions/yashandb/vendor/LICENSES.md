# Bundled files

YashanDB servers speak YashanDB's own protocol, and there is no client for Node, so the extension runs a small Java helper with YashanDB's JDBC driver (see `../README.md`). These files are inside the extension:

| File | What it is | Version | License |
|---|---|---|---|
| `yashandb-jdbc-1.10.19.jar` | YashanDB JDBC driver (`com.yashandb:yashandb-jdbc`), unchanged from Maven Central | 1.10.19 | Apache License 2.0 |
| `../helper/yashandb-helper.jar` | The extension's own helper, built from `../helper/src/studio/yashandb/YashanHelper.java` by `../helper/build.sh` | 0.1.0 | Apache License 2.0 |

Checksums of the Maven Central jar (SHA-1 as published there, SHA-256 of the same file):

| File | SHA-1 | SHA-256 |
|---|---|---|
| `yashandb-jdbc-1.10.19.jar` | `d1ab9f9a0bbf8c6832ff5931ddeeb5c83d404037` | `8858d381801d82930b2f7ea378e50abcc4ee265fe5d35e073c8d08a379c301bc` |

The driver's Maven Central POM names "The Apache License, Version 2.0", and the jar carries the Apache License 2.0 text itself (`META-INF/LICENSE`); the full license is at https://www.apache.org/licenses/LICENSE-2.0. The jar has no dependencies and targets Java 8, so it runs on the Java 11 or later the helper needs. It also holds classes (`com.yashandb.protocol.jni`) that load native libraries for sign-ins with a hardware key or SM-series ciphers; a user and password sign-in, the only one the extension offers, works without them, and the extension bundles no native library.

It was tested with YashanDB 23.4.7.100 (the `yasdb/yashandb` Docker image). A connection's "JDBC driver jar" setting can point to another `yashandb-jdbc-<version>.jar` instead.
