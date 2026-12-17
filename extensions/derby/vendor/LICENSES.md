# Bundled files

The Derby network server speaks DRDA, which only Derby's own JDBC client speaks, so the extension runs a small Java helper with that client (see `../README.md`). These files are inside the extension:

| File | What it is | Version | License |
|---|---|---|---|
| `derbyclient-10.15.2.0.jar` | Apache Derby network client JDBC driver (`org.apache.derby:derbyclient`), unchanged from Maven Central | 10.15.2.0 | Apache License 2.0 |
| `derbyshared-10.15.2.0.jar` | Apache Derby shared classes the client needs (`org.apache.derby:derbyshared`), unchanged from Maven Central | 10.15.2.0 | Apache License 2.0 |
| `../helper/derby-helper.jar` | The extension's own helper, built from `../helper/src/studio/derby/DerbyHelper.java` by `../helper/build.sh` | 0.1.0 | Apache License 2.0 |

Checksums of the Maven Central jars (SHA-1 as published there, SHA-256 of the same files):

| File | SHA-1 | SHA-256 |
|---|---|---|
| `derbyclient-10.15.2.0.jar` | `60ad423e9d7acba99a13b8684927206e94c31e03` | `f70d0bffda12dbffc3a348b82828ea9ccb329ca02d4c2cd86399362fcbc0c1f1` |
| `derbyshared-10.15.2.0.jar` | `ff2dfb3e2a92d593cf111baad242d156947abbc1` | `55365ab97e698080c6ccec65dbf7b8c63e4b4b77ad08f794d11458b1f2ea272c` |

10.15.2.0 is the newest Derby client that runs on Java 9 and later (10.16 needs Java 17, 10.17 Java 19 or later); it talks to Derby 10.16 and 10.17 servers too (tested).

The Apache License 2.0 text and Derby's NOTICE are inside each Derby jar (`META-INF/LICENSE`, `META-INF/NOTICE`): "Apache Derby, Copyright 2004-2020 The Apache Software Foundation. This product includes software developed by The Apache Software Foundation (http://www.apache.org/)." The full license is at https://www.apache.org/licenses/LICENSE-2.0.
