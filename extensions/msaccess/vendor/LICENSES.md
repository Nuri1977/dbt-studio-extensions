# Bundled files

There is no Access driver for Node, and Microsoft's own Access database engine runs only on Windows, so the extension runs a small Java helper with UCanAccess, a pure Java JDBC driver for Access files, and the libraries it needs (see `../README.md`). These files are inside the extension, all unchanged from Maven Central:

| File | What it is | Version | License |
|---|---|---|---|
| `ucanaccess-5.4.0.jar` | UCanAccess, the JDBC driver for Access files (`io.github.spannm:ucanaccess`) | 5.4.0 | Apache License 2.0 |
| `jackcess-5.2.0.jar` | Jackcess, which reads and writes the Access file format (`io.github.spannm:jackcess`) | 5.2.0 | Apache License 2.0 |
| `jackcess-encrypt-5.2.0.jar` | Jackcess Encrypt, for files with a database password or encryption (`io.github.spannm:jackcess-encrypt`) | 5.2.0 | Apache License 2.0 |
| `hsqldb-2.7.4.jar` | HSQLDB, the SQL engine UCanAccess runs the queries on (`org.hsqldb:hsqldb`) | 2.7.4 | HSQLDB license (BSD style) |
| `bcprov-jdk18on-1.86.jar` | Bouncy Castle provider, the ciphers Jackcess Encrypt uses (`org.bouncycastle:bcprov-jdk18on`) | 1.86 | Bouncy Castle License (MIT) |
| `../helper/msaccess-helper.jar` | The extension's own helper, built from `../helper/src/studio/msaccess/*.java` by `../helper/build.sh` | 0.1.0 | Apache License 2.0 |

These are the versions UCanAccess 5.4.0 is built against (its POM: Jackcess 5.2.0, Jackcess Encrypt 5.2.0, HSQLDB 2.7.4), with the newest Bouncy Castle 1.x provider. UCanAccess and HSQLDB 2.7 need Java 11 or later.

Checksums (SHA-1 as published on Maven Central and checked against it, SHA-256 of the same files):

| File | SHA-1 | SHA-256 |
|---|---|---|
| `ucanaccess-5.4.0.jar` | `e92ea67c1c7b70915edebcb95935dbe7cd7edb71` | `8fd6a23d99b0d6b61f1b7614c9f24400ed6cd42b7c146495dd6517c13617c482` |
| `jackcess-5.2.0.jar` | `8a68f3bf91ae5eb217eb46d06030c0ff6e9fd8c5` | `9451d6f336cfaa82f5af178d5f6668b933cda4f27e261f29a1faa83630f95775` |
| `jackcess-encrypt-5.2.0.jar` | `39da2f2f07b7e361d9b698b7123c3a206bd9089b` | `d6a315647184ef925cbf75c18e0630f7fab9f3ca52cf99fb46d6255848a431ca` |
| `hsqldb-2.7.4.jar` | `4aad3c109b5b04927d3bc663bf13535f830401ce` | `5fab2bb4384ac06b762638c8fa2740c944b8d080e4796c0c6c2af8b90dd4e5ad` |
| `bcprov-jdk18on-1.86.jar` | `830c8467bed8e4c1148262386b09fc42aedcf262` | `2af190b300cbb0b35e248ccf5f4a06b6072030aeb3da7a98ec73abe5b4cb371f` |

License texts:

- Apache License 2.0 (UCanAccess, Jackcess, Jackcess Encrypt, the helper): https://www.apache.org/licenses/LICENSE-2.0. UCanAccess carries its license and NOTICE in the jar (`META-INF/LICENSE.txt`, `META-INF/NOTICE.txt`); its NOTICE says that some financial functions were adapted from Apache POI (Apache License 2.0) and some metadata methods from HSQLDB (BSD based license).
- HSQLDB: "Copyright (c) 2001-2024, The HSQL Development Group. All rights reserved." under a BSD style license, with the older Hypersonic SQL license for parts of its code; both texts are in the jar (`META-INF/hsqldb_lic.txt`, `META-INF/hypersonic_lic.txt`).
- Bouncy Castle: "Copyright (c) 2000-2026 The Legion of the Bouncy Castle Inc. (https://www.bouncycastle.org)" under the MIT License; the text is in the jar (`META-INF/LICENSE.md`).

"Microsoft" and "Access" are trademarks of Microsoft Corporation. This extension is not made or endorsed by Microsoft; it reads files in the Access format.
