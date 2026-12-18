# Bundled files

GBase 8s servers speak SQLI (the protocol GBase 8s took over from IBM Informix), which only the vendors' own clients speak, so the extension runs a small Java helper with the GBase 8s JDBC driver (see `../README.md`).

| File | What it is | Version | License |
|---|---|---|---|
| `../helper/gbase8s-helper.jar` | The extension's own helper, built from `../helper/src/studio/gbase8s/GBase8sHelper.java` by `../helper/build.sh` | 0.1.0 | Apache License 2.0 |

## The GBase 8s JDBC driver is not bundled

The driver (`com.gbasedbt:jdbc` on Maven Central) is published under the "GBase LICENSE AGREEMENT" (its POM links to `https://gbasedbt.com/licenses/LA.txt`). The jar carries no licence text, and nothing published with it clearly allows passing the jar on inside another product. So this folder holds **no driver jar**: each user downloads it and sets its path as **JDBC driver jar** in the connection's advanced settings.

Where to get it: https://repo1.maven.org/maven2/com/gbasedbt/jdbc/ (pick a version folder, then `jdbc-<version>.jar`). The extension was tested with **3.6.5.218_nobson** (`jdbc-3.6.5.218_nobson.jar`, SHA-1 `6011132eb0cbbf16f28b0ff77518e55cd7f9eddf` as published on Maven Central; the `_nobson` builds leave out the BSON classes, which are only needed for BSON and JSON column types).

## The IBM Informix JDBC driver does not reach GBase 8s 8.8

Although GBase 8s grew out of Informix, IBM's Informix JDBC driver did not work against GBase 8s 8.8 in tests: driver 15.0.1.4 stops at sign-in ("Invalid message type received from the sqlexec process", error -408), and driver 4.50.12 signs in but then fails on `informix.systables` (error -206), because GBase 8s's catalog owner is `gbasedbt`. So this extension takes the GBase 8s driver only.
