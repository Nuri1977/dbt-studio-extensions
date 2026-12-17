# Bundled files

Virtuoso's SQL port speaks OpenLink's own protocol, which only OpenLink's clients speak, so the extension runs a small Java helper with OpenLink's Virtuoso JDBC driver (see `../README.md`). These files are inside the extension:

| File | What it is | Version | License |
|---|---|---|---|
| `virtjdbc4_3-3.123.jar` | The Virtuoso JDBC driver (JDBC 4.3, `com.openlinksw:virtjdbc4_3`), unchanged from Maven Central | 3.123 | GPL-2.0 with OpenLink's Client Protocol Driver exemption (below) |
| `virtjdbc4_3.COPYING.txt` | The text of the GNU General Public License version 2, as shipped in Virtuoso Open Source (`doc/COPYING`) | - | - |
| `../helper/virtuoso-helper.jar` | The extension's own helper, built from `../helper/src/studio/virtuoso/VirtuosoHelper.java` by `../helper/build.sh` | 0.1.0 | Apache License 2.0 |

Checksums of the Maven Central jar (SHA-1 as published there, SHA-256 of the same file):

| File | SHA-1 | SHA-256 |
|---|---|---|
| `virtjdbc4_3-3.123.jar` | `b476096e55081eae3131523238669e9cb7d20d21` | `d97d54aae9d87e65b08d127d7caf7ddaae20790b985742bc043a638ce173322b` |

Where it comes from: https://repo1.maven.org/maven2/com/openlinksw/virtjdbc4_3/3.123/ (its POM names the GPL-2.0 and the source repository). The same driver, build 3.123, is shipped by Virtuoso Open Source 7.2 itself as `lib/jdbc-4.3/virtjdbc4_3.jar`.

## The licence

The Virtuoso Open Source project (https://github.com/openlink/virtuoso-opensource) is licensed under the GNU General Public License version 2 (June 1991; the only version that applies), with this exemption for its client libraries, from the project's `LICENSE.md`:

> **Client Protocol Driver exemptions**
>
> In addition, as a special exemption, OpenLink Software gives permission to use the unmodified client libraries (ODBC, JDBC, ADO.NET, OleDB, Jena, Sesame and Redland providers) in your own application whether open-source or not, with no obligation to use the GPL on the resulting application. In all other respects you must abide by the terms of the GPL.

So:

- The driver jar is bundled **unmodified**, as that exemption asks, and the rest of the extension (MIT) and its helper (Apache-2.0) do not take on the GPL.
- The jar itself is passed on under the GPL-2.0: its licence text is `virtjdbc4_3.COPYING.txt`, and its source code is the `libsrc/JDBCDriverType4` folder of the Virtuoso Open Source repository (https://github.com/openlink/virtuoso-opensource, branch `develop/7`; the driver's build number 3.123 is in `libsrc/JDBCDriverType4/virtuoso/jdbc/Driver.java`). Copyright (C) 1998-2026 OpenLink Software.

To use another copy of the driver (for example `virtjdbc4_2.jar` or the one in your Virtuoso's `lib/jdbc-4.3/` folder), set **JDBC driver jar** in the connection's advanced settings; the bundled jar is then not used.
