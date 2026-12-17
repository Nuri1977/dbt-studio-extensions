# Bundled files

Informix servers speak SQLI, which only IBM's own clients speak, so the extension runs a small Java helper with IBM's JDBC driver (see `../README.md`).

| File | What it is | Version | License |
|---|---|---|---|
| `../helper/informix-helper.jar` | The extension's own helper, built from `../helper/src/studio/informix/InformixHelper.java` by `../helper/build.sh` | 0.1.0 | Apache License 2.0 |

## The IBM Informix JDBC driver is not bundled

The driver (`com.ibm.informix:jdbc` on Maven Central) is published under the "IBM Informix JDBC Software License Agreement". The jar carries no licence text, its POM only links to the agreement, and the agreement does not clearly allow passing the jar on inside another product. So this folder holds **no driver jar**: each user downloads it and sets its path as **JDBC driver jar** in the connection's advanced settings.

Where to get it: https://repo1.maven.org/maven2/com/ibm/informix/jdbc/ (pick a version folder, then `jdbc-<version>.jar`). The extension was tested with **15.0.1.4** (`jdbc-15.0.1.4.jar`, SHA-1 `603a518fc74464865bc7fa7ff3373855430be776` as published on Maven Central). The driver's POM lists `org.mongodb:bson` as a dependency; it is only needed for Informix's BSON and JSON column types and is not needed for the queries, the Data tree or the database picker. Driver 4.50.x (the older line) works the same way.
